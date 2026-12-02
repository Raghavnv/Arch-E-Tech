"""Turn a label image (one class per pixel, see render.CLASSES) into Arch-E-Tech plan elements.

    elements, info = vectorize(mask, px_per_m=None)

* Walls: wall, door and window pixels together form the wall lines (openings sit inside walls).
  Long horizontal and vertical bands are found with morphological opening, each band becomes a
  wall along its centre line, and ends are stretched to meet the walls they nearly touch.
  Diagonal walls are not recovered yet.
* Doors and windows: each blob is placed on the nearest wall, along it, as wide as the blob.
* Rooms: the open space between walls is split into regions; each region takes the room type
  most of its pixels have, and is stored as its bounding rectangle (the app's rooms are
  rectangles) with its true area.
* Text (optional, from ocr.read_text): a room name inside a room sets its type ("TOI." -> bathroom,
  "M. BEDROOM" -> master bedroom, "STUDY", "DINING" ...), and room dimensions ("12'0\" x 10'6\"")
  give the scale.
* Scale: pixels per metre come from the caller (calibration), else from dimension text, else from
  the wall thickness, assuming walls are WALL_M thick.

Output uses the app's conventions: 20 units = 1 m, walls 8 units thick, doors / windows lie on
the wall centre line, rooms are {left, top = centre y, width, height}.
"""
from __future__ import annotations

import math
import uuid

import cv2
import numpy as np

from .ocr import NAMES as TEXT_NAMES
from .ocr import parse_dimensions, room_kind
from .render import CLASSES

C = {name: i for i, name in enumerate(CLASSES)}
ROOM_CLASSES = ("living", "bedroom", "kitchen", "bathroom", "balcony", "other_room")
U = 20                  # app units per metre
ORIGIN = 100            # app units: where the plan's top-left corner goes
WALL_M = 0.23           # assumed wall thickness (a 9" brick wall) when nothing better is known
TEXT_PRIORITY = ("living", "dining", "master_bedroom", "bedroom", "kitchen", "study", "bathroom", "closet",
                 "utility", "hallway", "balcony", "patio", "terrace", "deck", "parking")
OUTDOOR_KINDS = {"balcony", "patio", "terrace", "deck"}
NAMES = {"living": "Living Room", "kitchen": "Kitchen", "bathroom": "Bathroom", "balcony": "Balcony",
         "dining": "Dining Room", "hallway": "Hallway", "utility": "Utility", "closet": "Walk-in Closet",
         "patio": "Patio", "terrace": "Terrace", "deck": "Deck", "parking": "Parking"}


def _id(kind):
    return f"{kind}_{uuid.uuid4().hex[:7]}"


def wall_thickness(wall: np.ndarray) -> float:
    """Typical wall thickness in pixels: twice the median distance-to-edge along the wall middles."""
    if wall.sum() < 20:
        return 0.0
    dist = cv2.distanceTransform(wall.astype(np.uint8), cv2.DIST_L2, 3)
    # local maxima of the distance map lie on the middle of each wall
    ridge = (dist >= cv2.dilate(dist, np.ones((3, 3), np.uint8))) & (dist > 0.5)
    return float(np.median(dist[ridge]) * 2) if ridge.any() else 0.0


def dominant_angle(wall: np.ndarray) -> float:
    """The drawing's tilt in degrees (-45..45), from the long straight lines along its walls.

    Each line's direction is folded onto 0..90 degrees (walls meet at right angles), the most common
    direction is found, and the lines near it are averaged, weighted by length."""
    img = (wall > 0).astype(np.uint8) * 255
    h, w = img.shape
    edges = cv2.Canny(img, 50, 150)
    min_len = max(25, int(0.06 * min(h, w)))
    lines = cv2.HoughLinesP(edges, 1, np.pi / 720, threshold=30, minLineLength=min_len, maxLineGap=4)
    if lines is None or len(lines) < 3:
        return 0.0
    lines = np.asarray(lines).reshape(-1, 4).astype(np.float64)
    x0, y0, x1, y1 = lines[:, 0], lines[:, 1], lines[:, 2], lines[:, 3]
    length = np.hypot(x1 - x0, y1 - y0)
    ang = np.degrees(np.arctan2(y1 - y0, x1 - x0)) % 90
    ang = np.where(ang >= 45, ang - 90, ang)                    # -45..45, 0 = axis-aligned
    hist, edges_ = np.histogram(ang, bins=180, range=(-45, 45), weights=length)
    hist = np.convolve(np.concatenate([hist[-2:], hist, hist[:2]]), np.ones(5), mode="valid")
    mode = edges_[int(np.argmax(hist))] + 0.25
    near = np.abs(((ang - mode) + 45) % 90 - 45) <= 1.0
    if not near.any():
        return 0.0
    diff = ((ang[near] - mode) + 45) % 90 - 45
    return float(mode + np.average(diff, weights=length[near]))


def straighten(mask: np.ndarray, angle: float) -> tuple[np.ndarray, np.ndarray]:
    """Rotate a label image by -angle (nearest neighbour, so labels stay labels), growing the canvas.
    Returns (straightened mask, the 2x3 matrix taking original pixels to straightened ones)."""
    h, w = mask.shape
    m = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1.0)
    c, s_ = abs(m[0, 0]), abs(m[0, 1])
    W, H = int(h * s_ + w * c) + 2, int(h * c + w * s_) + 2
    m[0, 2] += W / 2 - w / 2
    m[1, 2] += H / 2 - h / 2
    return cv2.warpAffine(mask, m, (W, H), flags=cv2.INTER_NEAREST, borderValue=0), m


def _bands(solid: np.ndarray, t: float, horizontal: bool):
    """Wall segments (x0, y0, x1, y1) in pixels along one axis, on their centre lines."""
    min_len = max(4, int(round(t * 2.2)))
    kernel = np.ones((1, min_len), np.uint8) if horizontal else np.ones((min_len, 1), np.uint8)
    runs = cv2.morphologyEx(solid, cv2.MORPH_OPEN, kernel)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(runs, connectivity=4)
    segs = []
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        along, across = (w, h) if horizontal else (h, w)
        if along < min_len or across > max(3 * t, t + 6):
            continue            # too short for a wall, or a solid blob much thicker than one
        ys, xs = np.nonzero(labels == i)
        if horizontal:
            cy = float(np.median(ys))
            segs.append((float(xs.min()), cy, float(xs.max() + 1), cy))
        else:
            cx = float(np.median(xs))
            segs.append((cx, float(ys.min()), cx, float(ys.max() + 1)))
    return segs


def _snap_ends(h_segs, v_segs, t):
    """Stretch wall ends to the centre line of a perpendicular wall they nearly reach."""
    reach = max(3.0, t * 1.2)
    h_out, v_out = [list(s) for s in h_segs], [list(s) for s in v_segs]
    for h in h_out:
        for v in v_out:
            vx, vy0, _, vy1 = v
            hx0, hy, hx1, _ = h
            if vy0 - reach <= hy <= vy1 + reach:
                if abs(hx0 - vx) <= reach + t / 2:
                    h[0] = vx
                if abs(hx1 - vx) <= reach + t / 2:
                    h[2] = vx
            if hx0 - reach <= vx <= hx1 + reach:
                if abs(vy0 - hy) <= reach + t / 2:
                    v[1] = hy
                if abs(vy1 - hy) <= reach + t / 2:
                    v[3] = hy
    return h_out, v_out


def _merge_collinear(segs, horizontal, t):
    """Join pieces of the same wall line whose gap is small (leftovers of noisy pixels)."""
    key = 1 if horizontal else 0
    lo, hi = (0, 2) if horizontal else (1, 3)
    segs = sorted(segs, key=lambda s: (round(s[key] / max(1.0, t / 2)), s[lo]))
    out = []
    for s in segs:
        if out and abs(out[-1][key] - s[key]) <= t / 2 and s[lo] - out[-1][hi] <= t:
            prev = out[-1]
            prev[hi] = max(prev[hi], s[hi])
            prev[key] = prev[key] if (prev[hi] - prev[lo]) >= (s[hi] - s[lo]) else s[key]
        else:
            out.append(list(s))
    return out


def _openings(mask, cls, walls, t):
    """Door / window blobs placed on their nearest wall: (x0, y0, x1, y1, wall) in pixels."""
    blob = (mask == cls).astype(np.uint8)
    n, labels, stats, cent = cv2.connectedComponentsWithStats(blob, connectivity=8)
    out = []
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if area < max(4, t * t * 0.5):
            continue
        cx, cy = cent[i]
        best = None
        for wseg in walls:
            x0, y0, x1, y1 = wseg
            if y0 == y1:            # horizontal wall
                d = abs(cy - y0) + max(0, x0 - cx, cx - x1)
            else:
                d = abs(cx - x0) + max(0, y0 - cy, cy - y1)
            if best is None or d < best[0]:
                best = (d, wseg)
        if best is None or best[0] > 2 * t + 4:
            continue
        x0, y0, x1, y1 = best[1]
        if y0 == y1:
            a, b = max(x0, x), min(x1, x + w)
            if b - a > 1:
                out.append((a, y0, b, y0))
        else:
            a, b = max(y0, y), min(y1, y + h)
            if b - a > 1:
                out.append((x0, a, x0, b))
    return out


def _rooms(mask, wall_any, t=4.0):
    """Regions of open floor between walls.

    Returns ([(class name, x, y, w, h, pixel area, component id)], labels, ids of the regions that lie
    outside the building). An outside region is a balcony or a terrace if the drawing names it, and
    otherwise paper the model misread, so the caller decides once the room names have been read."""
    roomish = np.isin(mask, [C[k] for k in ROOM_CLASSES]).astype(np.uint8)
    roomish[wall_any > 0] = 0
    # Floor only counts inside the building: paper around the drawing is sometimes read as "room",
    # and an open side (a balcony, an archway) would otherwise let a room spill out to the page edge.
    # The building's outline is the hull of its own structure, and the structure is one connected
    # thing once the openings are counted in: a wall is only broken where a door or window cuts it.
    # Taking just the biggest piece leaves out the title block, the dimension lines and the border,
    # whose stray "wall" strokes would otherwise stretch the hull across the whole page.
    struct = np.isin(mask, [C["wall"], C["door"], C["window"]]).astype(np.uint8)
    link = max(3, int(round(t * 3))) | 1       # bridge the breaks the model leaves along a wall
    joined = cv2.dilate(struct, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (link, link)))
    nb, blabels, bstats, _ = cv2.connectedComponentsWithStats(joined, connectivity=8)
    hull = None
    if nb > 1:
        big = 1 + int(np.argmax(bstats[1:, cv2.CC_STAT_AREA]))
        pts = cv2.findNonZero(((blabels == big) & (struct > 0)).astype(np.uint8))
        if pts is not None and len(pts) >= 3:
            hull = np.zeros_like(roomish)
            cv2.fillPoly(hull, [cv2.convexHull(pts)], 1)
            r = max(3, int(round(t * 8)))       # ~2 m beyond the walls, for balconies and terraces
            inside = cv2.dilate(hull, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1)))
            roomish &= inside
    # The convex hull still takes in a courtyard, the notch of an L or U and the paper beside a
    # wing. A real room has structure close around it on all four sides: from inside, a look left,
    # right, up or down meets a wall (or a door or window) just past the region's own edge. Paper in
    # a courtyard or beside the building sees out on at least two sides. Only the building's own
    # structure counts, not the border or the dimension lines around the drawing.
    sb = ((blabels == big) & (struct > 0)) if hull is not None else struct > 0
    reach = max(4, int(round(t * 3)))

    def open_sides(sel, x, y, w, h):
        H_, W_ = sb.shape
        x0, y0 = max(0, x - reach), max(0, y - reach)
        x1, y1 = min(W_, x + w + reach), min(H_, y + h + reach)
        s_ = sb[y0:y1, x0:x1]
        seen = (np.maximum.accumulate(s_, axis=1).astype(np.uint8)
                + np.maximum.accumulate(s_[:, ::-1], axis=1)[:, ::-1]
                + np.maximum.accumulate(s_, axis=0)
                + np.maximum.accumulate(s_[::-1], axis=0)[::-1])
        return float((seen[sel[y0:y1, x0:x1]] <= 2).mean())


    n, labels, stats, _ = cv2.connectedComponentsWithStats(roomish, connectivity=4)
    H, W = mask.shape
    out, outside = [], set()
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if area < 30:
            continue
        sel = labels == i
        # Paper outside the building, clipped by the dilation above, leaves room-shaped scraps over
        # the title block and the dimension lines. A real room sits within the building's outline;
        # only a balcony or a terrace reaches past it, and a railing is not drawn as a wall.
        if hull is not None and float(hull[sel].mean()) < 0.5:
            outside.add(i)
        elif open_sides(sel, x, y, w, h) > 0.6:  # beside a wing or in a notch, open to the page
            outside.add(i)
        vals = mask[sel]
        counts = np.bincount(vals, minlength=len(CLASSES))
        kind = CLASSES[int(np.argmax([counts[C[k]] if k in ROOM_CLASSES else 0 for k in CLASSES]))]
        out.append((kind, int(x), int(y), int(w), int(h), int(area), i))
    return out, labels, outside


def _drop_stubs(walls, t, px_per_m, max_len_m=1.2):
    """Remove short walls that touch no other wall: furniture or text strokes read as wall."""
    def touches(a, b):
        ax0, ay0, ax1, ay1 = min(a[0], a[2]), min(a[1], a[3]), max(a[0], a[2]), max(a[1], a[3])
        bx0, by0, bx1, by1 = min(b[0], b[2]), min(b[1], b[3]), max(b[0], b[2]), max(b[1], b[3])
        gap = t * 1.5
        return ax0 - gap <= bx1 and bx0 - gap <= ax1 and ay0 - gap <= by1 and by0 - gap <= ay1
    def end_joined(w, x, y):
        gap = t * 1.5
        return any(o is not w and min(o[0], o[2]) - gap <= x <= max(o[0], o[2]) + gap
                   and min(o[1], o[3]) - gap <= y <= max(o[1], o[3]) + gap for o in walls)
    out = []
    for w in walls:
        length = max(abs(w[2] - w[0]), abs(w[3] - w[1]))
        if length < max_len_m * px_per_m and not any(o is not w and touches(w, o) for o in walls):
            continue
        # a short piece joined at one end only, or under 0.9 m, is a door jamb, furniture or text read as
        # wall (on test drawings every wall under 1.5 m that wasn't closed at both ends was false)
        joined = end_joined(w, w[0], w[1]) + end_joined(w, w[2], w[3])
        if length < 0.9 * px_per_m or (length < 1.5 * px_per_m and joined < 2):
            continue
        out.append(w)
    return out


def _text_in_rooms(texts, labels, m):
    """{component id: [text items]} for OCR lines whose centre falls inside a room."""
    out: dict = {}
    H, W = labels.shape
    for t in texts or []:
        x, y = t["x"], t["y"]
        if m is not None:
            x, y = m[0, 0] * x + m[0, 1] * y + m[0, 2], m[1, 0] * x + m[1, 1] * y + m[1, 2]
        xi, yi = int(round(x)), int(round(y))
        if 0 <= xi < W and 0 <= yi < H and labels[yi, xi] > 0:
            out.setdefault(int(labels[yi, xi]), []).append({**t, "sx": x, "sy": y})   # sx, sy: straightened
    return out


def _split_open(rooms, texts_by_room, px_per_m, min_m=1.5):
    """An open-plan area with no walls between its parts ("LIVING", "DINING", "KITCHEN" written in one
    space) is split into a room per name, cut across its long side halfway between the names. Each part
    gets its own name to type it by. Parts narrower than `min_m` are not split off."""
    out = []
    for r in rooms:
        kind, x, y, w, h, area, comp = r
        items, seen = [], set()
        for t in texts_by_room.get(comp, []):
            k = room_kind(t["text"])
            if k and k not in seen and k not in OUTDOOR_KINDS and "sx" in t:
                seen.add(k)
                items.append(t)
        if len(items) < 2:
            out.append(r)
            continue
        along_x = w >= h
        items.sort(key=lambda t: t["sx"] if along_x else t["sy"])
        pos = [t["sx"] if along_x else t["sy"] for t in items]
        lo, hi = (x, x + w) if along_x else (y, y + h)
        cuts = [lo] + [(a + b) / 2 for a, b in zip(pos, pos[1:])] + [hi]
        if any(b - a < min_m * px_per_m for a, b in zip(cuts, cuts[1:])):
            out.append(r)
            continue
        for i, (a, b) in enumerate(zip(cuts, cuts[1:])):
            key = f"{comp}:{i}"
            texts_by_room[key] = [items[i]]
            if along_x:
                out.append((kind, a, y, b - a, h, area * (b - a) / max(1, w), key))
            else:
                out.append((kind, x, a, w, b - a, area * (b - a) / max(1, h), key))
    return out


def _scale_from_text(rooms, texts_by_room, fallback=None):
    """Pixels per metre from room dimension labels, or None if there are none or they can't be trusted.

    A label only counts when its room holds a single dimension label and the room's shape and floor
    area both match the stated size (so a label sitting in two rooms merged by a gap in a wall is
    ignored). Several labels must agree; a single one must be near the wall-thickness estimate."""
    cands = []
    for kind, x, y, w, h, area, comp in rooms:
        dims = [d for d in (parse_dimensions(t["text"]) for t in texts_by_room.get(comp, [])) if d]
        if len(dims) != 1:
            continue
        a, b = sorted(dims[0])
        pw, ph = sorted((w, h))
        if pw < 8:
            continue
        c1, c2 = pw / a, ph / b
        c = (c1 + c2) / 2
        if abs(c1 / c2 - 1) > 0.2 or not 0.65 <= area / (a * b * c * c) <= 1.15:
            continue
        cands.append(c)
    if not cands:
        return None
    med = float(np.median(cands))
    good = [c for c in cands if abs(c / med - 1) < 0.15]
    if len(good) < max(1, (len(cands) + 1) // 2):
        return None
    est = float(np.mean(good))
    if len(good) == 1 and fallback and not 0.6 <= est / fallback <= 1.6:
        return None
    return est


def _largest_rect(sel):
    """Biggest axis-aligned rectangle of True cells in a 2-D bool array: (x, y, w, h), or None."""
    H, W = sel.shape
    heights = np.zeros(W, dtype=np.int32)
    best, out = 0, None
    for y in range(H):
        heights = np.where(sel[y], heights + 1, 0)
        stack = []                                   # increasing heights: (start x, height)
        for x in range(W + 1):
            h = int(heights[x]) if x < W else 0
            start = x
            while stack and stack[-1][1] >= h:
                sx, sh = stack.pop()
                if sh * (x - sx) > best:
                    best, out = sh * (x - sx), (sx, y - sh + 1, x - sx, sh)
                start = sx
            stack.append((start, h))
    return out


def _fit_rects(rooms, labels, texts_by_room, px_per_m, mask=None):
    """Each room as rectangles that lie inside its own floor, never past it: the biggest rectangle in
    the region, then (for an L- or T-shaped region) the biggest of what is left while it is a usable
    space, up to three. A second piece with a name written in it becomes that room; an unnamed long,
    thin piece is a hallway, otherwise more of the same room."""
    out = []
    for kind, x, y, w, h, area, comp in rooms:
        crop = labels[y:y + h, x:x + w] == comp
        f = max(1, -(-max(w, h) // 160))                # work on a copy no more than ~160 cells a side
        sel = crop[::f, ::f].copy()
        texts = [t for t in texts_by_room.get(comp, []) if "sx" in t]
        pieces = []
        for n in range(3):
            r = _largest_rect(sel)
            if r is None:
                break
            rx, ry, rw, rh = (v * f for v in r)
            if n and (rw * rh < 2.5 * px_per_m ** 2 or min(rw, rh) < 1.0 * px_per_m):
                break
            pieces.append((x + rx, y + ry, rw, rh))
            sel[r[1]:r[1] + r[3], r[0]:r[0] + r[2]] = False
            if sel.sum() * f * f < 0.15 * area:
                break
        if not pieces:
            continue
        for i, (px, py, pw, ph) in enumerate(pieces):
            key = comp if i == 0 else f"{comp}:p{i}"
            # each piece is typed by what the model saw inside it, not by the whole region's majority
            if mask is not None and len(pieces) > 1:
                sub = mask[py:py + ph, px:px + pw][labels[py:py + ph, px:px + pw] == comp]
                if sub.size:
                    counts = np.bincount(sub, minlength=len(CLASSES))
                    best = max(ROOM_CLASSES, key=lambda k_: counts[C[k_]])
                    if counts[C[best]] > 0:
                        kind = best
            inside = [t for t in texts if px <= t["sx"] <= px + pw and py <= t["sy"] <= py + ph]
            if i == 0:
                # the main piece takes the names written inside it; a name in a scrap too small to be a
                # room (a store's label beside the lounge) doesn't rename the lounge
                if not inside and len(pieces) == 1:
                    inside = texts
                texts_by_room[key] = inside
                out.append((kind, px, py, pw, ph, pw * ph, key))
            else:
                texts_by_room[key] = inside
                thin = max(pw, ph) / max(1, min(pw, ph)) > 2.2
                out.append(("other_room" if (thin and not inside) else kind, px, py, pw, ph, pw * ph, key))
    return out


def _untangle(rooms):
    """Rooms are drawn as boxes round their floor area, so an L-shaped room's box runs over its
    neighbours. The squarest rooms keep their boxes; each other room is cut back to the biggest part of
    its box the earlier ones leave free. Rooms left with almost nothing are dropped."""
    def fill(r):
        return r[5] / max(1.0, r[3] * r[4])

    def minus(b, h):
        x0, y0, x1, y1 = b
        hx0, hy0, hx1, hy1 = h
        ix0, iy0, ix1, iy1 = max(x0, hx0), max(y0, hy0), min(x1, hx1), min(y1, hy1)
        if ix0 >= ix1 or iy0 >= iy1:
            return [b]
        out = []
        if iy0 > y0: out.append((x0, y0, x1, iy0))
        if iy1 < y1: out.append((x0, iy1, x1, y1))
        if ix0 > x0: out.append((x0, y0, ix0, y1))
        if ix1 < x1: out.append((ix1, y0, x1, y1))
        return out

    kept, boxes = [], []
    for r in sorted(rooms, key=fill, reverse=True):
        kind, x, y, w, h, area, comp = r
        b = (x, y, x + w, y + h)
        pieces = [b]
        for o in boxes:
            pieces = [q for p in pieces for q in minus(p, o)]
        if not pieces:
            continue
        x0, y0, x1, y1 = max(pieces, key=lambda q: (q[2] - q[0]) * (q[3] - q[1]))
        if (x1 - x0) * (y1 - y0) < 0.35 * w * h or min(x1 - x0, y1 - y0) < 0.3 * min(w, h):
            continue
        boxes.append((x0, y0, x1, y1))
        kept.append((kind, x0, y0, x1 - x0, y1 - y0, min(area, (x1 - x0) * (y1 - y0)), comp))
    return kept


def vectorize(mask: np.ndarray, px_per_m: float | None = None, wall_m: float = WALL_M, deskew: bool = True,
              texts: list | None = None):
    """App elements for a label image.

    texts: OCR lines ({"text", "x", "y"} in the same pixels as `mask`) used for room names and scale.
    Returns (elements, info). info has the scale and where it came from, the rotation applied to
    straighten the drawing, counts, and "image_to_plan": the affine map {a, b, c, d, e, f} taking a
    pixel (x, y) of the input to plan units (x' = a x + c y + e, y' = b x + d y + f), so the original
    drawing can be shown under the plan."""
    mask = np.asarray(mask, dtype=np.uint8)
    angle = dominant_angle(np.isin(mask, [C["wall"], C["door"], C["window"]])) if deskew else 0.0
    m = None
    if abs(angle) >= 0.4:
        mask, m = straighten(mask, angle)
    else:
        angle = 0.0
    wall_any = np.isin(mask, [C["wall"], C["door"], C["window"]]).astype(np.uint8)
    t = wall_thickness(wall_any)
    if t <= 0:
        return [], {"error": "no walls found"}
    info = {"wall_px": round(t, 2), "rotation_deg": round(angle, 2)}

    rooms, room_labels, outside = _rooms(mask, wall_any, t)
    texts_by_room = _text_in_rooms(texts, room_labels, m)
    # Outside the building, keep only what the drawing names as an outdoor space. A real balcony is
    # labelled "BALCONY" or "SIT OUT"; the scraps left over the title block and the dimension lines
    # hold either nothing or words like "GROUND FLOOR PLAN", so they go.
    if outside:
        rooms = [r for r in rooms if r[6] not in outside
                 or any(room_kind(tx["text"]) in OUTDOOR_KINDS for tx in texts_by_room.get(r[6], []))]
    if px_per_m:
        info["scale"] = "given"
    else:
        px_per_m = _scale_from_text(rooms, texts_by_room, fallback=t / wall_m)
        if px_per_m:
            info["scale"] = "dimension text"
        else:
            px_per_m = t / wall_m
            info["scale"] = "wall thickness"
    info["px_per_m"] = round(px_per_m, 3)
    # with the scale known, drop what is too small to be a room: slivers left where a wall meets a
    # door swing, or a stray mark the model called floor. The smallest real room is a WC, about 1.2 m2.
    rooms = [r for r in rooms if r[5] / px_per_m ** 2 >= 1.0 and min(r[3], r[4]) / px_per_m >= 0.6]

    h = _merge_collinear(_bands(wall_any, t, True), True, t)
    v = _merge_collinear(_bands(wall_any, t, False), False, t)
    h, v = _snap_ends(h, v, t)
    walls = _drop_stubs([tuple(s) for s in h + v if max(abs(s[2] - s[0]), abs(s[3] - s[1])) >= t], t, px_per_m)
    if not walls:
        return [], {"error": "no walls found"}

    k = U / px_per_m                                            # pixels -> app units
    x_min = min(min(s[0], s[2]) for s in walls)
    y_min = min(min(s[1], s[3]) for s in walls)

    def ux(x):
        return int(round(ORIGIN + (x - x_min) * k))

    def uy(y):
        return int(round(ORIGIN + (y - y_min) * k))

    def line(kind, seg, thick, **extra):
        x0, y0, x1, y1 = seg
        x0, x1 = sorted((x0, x1))                               # left to right, top to bottom, so the
        y0, y1 = sorted((y0, y1))                               # length never comes out negative
        if y0 == y1:
            return {"id": _id(kind), "type": kind, "left": ux(x0), "top": uy(y0), "width": max(1, ux(x1) - ux(x0)),
                    "height": thick, "angle": 0, **extra}
        return {"id": _id(kind), "type": kind, "left": ux(x0), "top": uy(y0), "width": max(1, uy(y1) - uy(y0)),
                "height": thick, "angle": 90, **extra}

    rooms = _split_open(_fit_rects(rooms, room_labels, texts_by_room, px_per_m, mask), texts_by_room, px_per_m)
    # room types: a readable name inside the room wins; otherwise the model's majority class
    typed = []
    for r in rooms:
        kind, x, y, w, hgt, area, comp = r
        # an open-plan region can hold several names ("LIVING", "DINING", "KITCHEN"): the main room wins
        kinds = {room_kind(tx["text"]) for tx in texts_by_room.get(comp, [])} - {None}
        named = next((k for k in TEXT_PRIORITY if k in kinds), None)
        if named:
            app_kind = named
        elif kind == "other_room":
            long_, short = max(w, hgt), max(1, min(w, hgt))
            app_kind = "hallway" if long_ / short > 2.5 or area / px_per_m ** 2 < 4 else "dining"
        elif kind == "bedroom" and (min(w, hgt) / px_per_m < 2.0 or w * hgt / px_per_m ** 2 < 5.5):
            # too narrow or small to sleep in: a corridor if it is long, else a utility / store
            long_, short = max(w, hgt), max(1, min(w, hgt))
            app_kind = "hallway" if long_ / short > 2.2 else "utility"
        else:
            app_kind = kind
        typed.append([app_kind, r, bool(named)])
    # one master bedroom: the biggest of those labelled master, else the biggest bedroom
    beds = [tp for tp in typed if tp[0] in ("bedroom", "master_bedroom")]
    masters = [tp for tp in beds if tp[0] == "master_bedroom"]
    for tp in beds:
        tp[0] = "bedroom"
    pool = masters or (beds if len(beds) > 1 else [])
    if pool:
        max(pool, key=lambda tp: tp[1][5])[0] = "master_bedroom"
    n_beds = sum(tp[0] == "bedroom" for tp in typed)

    elements = []
    counters: dict = {}
    for app_kind, (kind, x, y, w, hgt, area, comp), named in typed:
        counters[app_kind] = counters.get(app_kind, 0) + 1
        if app_kind == "bedroom":
            first = 2 if any(tp[0] == "master_bedroom" for tp in typed) else 1
            name = f"Bedroom {counters['bedroom'] + first - 1}" if n_beds > 1 or first == 2 else "Bedroom"
        else:
            name = TEXT_NAMES.get(app_kind) or NAMES.get(app_kind, app_kind.replace("_", " ").title())
            if counters[app_kind] > 1:
                name += f" {counters[app_kind]}"
        elements.append({"id": _id("room"), "type": "room", "kind": app_kind, "name": name,
                         "area": round(area / px_per_m ** 2, 1), "left": ux(x),
                         "top": int(round((uy(y) + uy(y + hgt)) / 2)),
                         "width": max(1, ux(x + w) - ux(x)), "height": max(1, uy(y + hgt) - uy(y)), "angle": 0})
    # a scrap of wall shorter than 0.3 m once scaled is noise from a corner, not a wall
    elements += [w for w in (line("wall", s, 8) for s in walls) if w["width"] >= 0.3 * U]
    for seg in _openings(mask, C["door"], walls, t):
        elements.append(line("door", seg, 5, swing=1, hinge=1))
    for seg in _openings(mask, C["window"], walls, t):
        elements.append(line("window", seg, 5))

    # input pixel -> plan units: straighten (if any), then shift and scale
    mm = m if m is not None else np.array([[1.0, 0, 0], [0, 1.0, 0]])
    a_, c_, e_ = (k * mm[0, 0], k * mm[0, 1], k * (mm[0, 2] - x_min) + ORIGIN)
    b_, d_, f_ = (k * mm[1, 0], k * mm[1, 1], k * (mm[1, 2] - y_min) + ORIGIN)
    info.update({"origin_px": (x_min, y_min), "walls": len(walls), "rooms": len(rooms),
                 "rooms_named_from_text": sum(tp[2] for tp in typed),
                 "doors": sum(e["type"] == "door" for e in elements),
                 "windows": sum(e["type"] == "window" for e in elements),
                 "image_to_plan": {"a": a_, "b": b_, "c": c_, "d": d_, "e": e_, "f": f_}})
    return elements, info


def rasterize(elements, shape, px_per_m, origin_px=(0.0, 0.0), wall_px=None):
    """Draw elements back into a label image (for checking vectorize against the truth)."""
    out = np.zeros(shape, np.uint8)
    k = px_per_m / U
    ox, oy = origin_px

    def px(v, o):
        return (v - ORIGIN) * k + o

    for e in elements:
        if e["type"] == "room":
            kind = {"master_bedroom": "bedroom", "dining": "other_room", "hallway": "other_room"}.get(e["kind"], e["kind"])
            if kind in C:
                x0, x1 = px(e["left"], ox), px(e["left"] + e["width"], ox)
                y0, y1 = px(e["top"] - e["height"] / 2, oy), px(e["top"] + e["height"] / 2, oy)
                cv2.rectangle(out, (int(x0), int(y0)), (int(x1), int(y1)), int(C[kind]), -1)
    for typ, cls in (("wall", "wall"), ("window", "window"), ("door", "door")):
        for e in elements:
            if e["type"] != typ:
                continue
            a = math.radians(e["angle"])
            x0, y0 = px(e["left"], ox), px(e["top"], oy)
            x1, y1 = x0 + e["width"] * k * math.cos(a), y0 + e["width"] * k * math.sin(a)
            thick = max(1, int(round(wall_px if wall_px else 8 * k)))
            cv2.line(out, (int(x0), int(y0)), (int(x1), int(y1)), int(C[cls]), thick)
    return out
