"""
Two- and three-storey homes from one brief.

The single-floor program (rooms and sizes) is shared out between the floors: the ground floor keeps
the day zone (living, dining, kitchen) and some bedrooms, upper floors get the rest of the bedrooms
around a family lounge. Each floor is drawn by the normal plan generator, then the floors are lined
up over each other and joined by a staircase that lands in an open room on every floor.

Element conventions (2D canvas, 20 px = 1 m): every element is a rectangle drawn from (left, top)
along `angle` with `top` on its centre line. Rooms span top - height/2 .. top + height/2.
"""
from __future__ import annotations

import math
import random
import re
import uuid

import floorplan_builder as fb

STAIR_L, STAIR_W = 64, 22          # a straight flight: 3.2 m run, 1.1 m wide
OPEN_GROUND = ("living", "dining", "lounge")
OPEN_UPPER = ("lounge", "living", "dining")

_FLOOR_WORDS = [
    (3, r"\b(?:3|three)[- ]?(?:floors?|stor(?:e)?ys?|levels?)\b|\bg\s*\+\s*2\b|\btriplex\b"),
    (2, r"\b(?:2|two|double)[- ]?(?:floors?|stor(?:e)?ys?|levels?)\b|\bg\s*\+\s*1\b|\bduplex\b|\bground (?:and|\+|&) first floor\b|\bupstairs\b"),
]


def parse_floors(prompt: str) -> int:
    t = (prompt or "").lower()
    for n, pat in _FLOOR_WORDS:
        if re.search(pat, t):
            return n
    return 1


def wants_balcony(prompt: str) -> bool:
    return bool(re.search(r"\b(balcon(?:y|ies)|terrace|sit[- ]?out|deck)\b", (prompt or "").lower()))


def wants_outdoor(prompt: str, asked: dict | None = None) -> dict:
    """Which outdoor spaces the owner wants: from the form's tick boxes, or the prompt's own words."""
    t = (prompt or "").lower()
    neg = lambda w: re.search(r"\b(no|without|skip|don'?t want)\s+(?:a\s+|any\s+)?" + w, t)
    out = {
        "patio": bool(re.search(r"\b(patio|sit[- ]?out|verandah?|porch|courtyard|deck|outdoor seating)\b", t)) and not neg("patio"),
        "balcony": bool(re.search(r"\bbalcon(?:y|ies)\b", t)) and not neg("balcon"),
        "terrace": bool(re.search(r"\b(terrace|roof garden|roof deck)\b", t)) and not neg("terrace"),
    }
    for k, v in (asked or {}).items():
        if k in out and v is not None:
            out[k] = bool(v)
    return out


_W = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "a": 1, "an": 1}
_N = r"(\d|one|two|three|four|five|a|an)"


def asked_split(prompt: str, beds: int, floors: int):
    """The bedrooms per floor the brief asked for, ground first, or None: "2-1 split", "1 bedroom
    downstairs", "3 bedrooms upstairs and 1 downstairs", "master on the ground floor"."""
    t = (prompt or "").lower()
    num = lambda x: int(x) if x.isdigit() else _W.get(x)
    m = re.search(r"\b(\d)\s*[-+/]\s*(\d)(?:\s*[-+/]\s*(\d))?\s*(?:split|bedroom split|configuration)", t)
    if m:
        parts = [int(g) for g in m.groups() if g]
        if len(parts) == floors and sum(parts) == beds and min(parts) >= 1:
            return parts
    if floors != 2:
        return None
    down = re.search(_N + r"\s+(?:bed\s*rooms?|beds?|rooms?)?\s*(?:on the\s+)?(?:downstairs|ground floor|below)", t)
    up = re.search(_N + r"\s+(?:bed\s*rooms?|beds?|rooms?)?\s*(?:on the\s+)?(?:upstairs|first floor|above|upper floor)", t)
    g = num(down.group(1)) if down else (beds - num(up.group(1)) if up and num(up.group(1)) is not None else None)
    if g is not None and 1 <= g <= beds - 1:
        return [g, beds - g]
    return None


def split_bedrooms(beds: int, floors: int, rng: random.Random) -> list[int]:
    """Bedrooms per floor, ground first. Several sensible splits are possible; one is picked at random
    (3 bedrooms on 2 floors -> 1+2 or 2+1; 4 -> 2+2 or 1+3; ...). Every floor gets at least one."""
    if floors == 2:
        options = [(g, beds - g) for g in range(1, beds) if beds - g >= 1 and abs(beds - 2 * g) <= 2]
        return list(rng.choice(options))
    # three floors: a bedroom or two downstairs, the rest shared between the two upper floors
    options = []
    for g in range(1, beds - 1):
        rest = beds - g
        a = rest // 2
        for up in {(a, rest - a), (rest - a, a)}:
            if min(up) >= 1:
                options.append((g, *up))
    return list(rng.choice(options))


def _room(kind: str, area: float, ensuite: bool = False, name: str | None = None) -> fb.Room:
    spec = fb.KIND_SPEC[kind]
    return fb.Room(id=f"r{uuid.uuid4().hex[:6]}", kind=kind, name=name or spec[0], area=float(area),
                   row=spec[5], ensuite=ensuite)


# rooms the brief named that belong downstairs: near the kitchen, the entrance, the guests
GROUND_NAMES = ("Study", "Home Office", "Utility", "Laundry", "Utility & Laundry", "Store Room", "Pooja Room", "Staff Room", "Home Theatre")


def floor_programs(program: list[fb.Room], split: list[int], baths_total: int, powders: int):
    """Share the whole-house program out between the floors. Returns (programs, master_floor)."""
    by_kind: dict[str, list[float]] = {}
    for r in program:
        by_kind.setdefault(r.kind, []).append(r.area)
    area = lambda k, d: (sum(by_kind[k]) / len(by_kind[k])) if by_kind.get(k) else d   # noqa: E731
    master_floor = max(range(len(split)), key=lambda i: (split[i], i))    # the floor with most bedrooms

    # bathrooms: one per floor with bedrooms, two where there are two or more bedrooms, extras downstairs
    baths = [2 if b >= 2 else 1 for b in split]
    while sum(baths) > baths_total and max(baths) > 1:
        baths[baths.index(max(baths))] -= 1
    baths[0] += max(0, baths_total - sum(baths))

    # the named rooms (gym, library, store, pooja ...) keep their names; the ones that suit a quiet
    # upper floor go up there, shared out between the floors with bedrooms
    named = [r for r in program if r.kind in ("utility", "study")]
    ground_named = [r for r in named if r.name in GROUND_NAMES or len(split) == 1]
    upper_named = [r for r in named if r not in ground_named]
    programs = []
    for f, beds in enumerate(split):
        rooms: list[fb.Room] = []
        if f == 0:
            rooms.append(_room("living", area("living", 24)))
            if by_kind.get("dining"):
                rooms.append(_room("dining", area("dining", 12)))
            rooms.append(_room("kitchen", area("kitchen", 10)))
            for r in ground_named:
                rooms.append(_room(r.kind, r.area, name=r.name))
        else:
            # a family lounge at the top of the stairs; the generator needs a kitchen-sized room too,
            # which becomes a balcony or a study afterwards
            # sized to the bedrooms it serves, so a floor with one bedroom gets a landing lounge, not a second living room
            rooms.append(_room("living", max(12.0, min(area("living", 24) * 0.65, 8.0 + 4.0 * beds))))
            rooms.append(_room("kitchen", 6.0))
            for i, r in enumerate(upper_named):
                if i % (len(split) - 1) == f - 1:
                    rooms.append(_room(r.kind, r.area, name=r.name))
        # the generator expects one master per floor; it is renamed to a plain bedroom off the master floor
        for i in range(beds):
            kind = "master_bedroom" if i == 0 else "bedroom"
            rooms.append(_room(kind, area("master_bedroom", 18) if i == 0 and f == master_floor else area("bedroom", 13)))
        for i in range(baths[f]):
            rooms.append(_room("bathroom", area("bathroom", 6), ensuite=(i == 0 and (baths[f] >= 2 or beds == 1))))
        if f == 0:
            for _ in range(powders):
                rooms.append(_room("bathroom", 3.6))
        programs.append(rooms)
    # the lounges and stand-in rooms upstairs come on top of the brief: take that area back off the other
    # rooms, so the house still adds up to what was asked for (never below the building-code minimums)
    asked = sum(r.area for r in program)
    now = sum(r.area for rs in programs for r in rs)
    if asked and now > asked * 1.04:
        flex = sum(r.area for rs in programs for r in rs if r.kind not in ("bathroom",))
        k = max(0.7, 1 - (now - asked) / max(1.0, flex))
        for rs in programs:
            for r in rs:
                if r.kind != "bathroom":
                    r.area = max(fb.NBC_MIN.get(r.kind, fb.KIND_SPEC[r.kind][1] * 0.8), r.area * k)
    return programs, master_floor


# --------------------------------------------------------------------------
# Geometry helpers on finished elements
# --------------------------------------------------------------------------
def _box(e):
    if e["type"] == "room":
        return e["left"], e["top"] - e["height"] / 2, e["left"] + e["width"], e["top"] + e["height"] / 2
    a = math.radians(e.get("angle") or 0)
    x1, y1 = e["left"] + e["width"] * math.cos(a), e["top"] + e["width"] * math.sin(a)
    h = e["height"] / 2
    if abs(math.sin(a)) < 0.5:     # horizontal-ish
        return min(e["left"], x1), e["top"] - h, max(e["left"], x1), e["top"] + h
    return e["left"] - h, min(e["top"], y1), e["left"] + h, max(e["top"], y1)


def _overlap(a, b) -> float:
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    return w * h if w > 0 and h > 0 else 0.0


def _bbox(els):
    boxes = [_box(e) for e in els if e["type"] == "room"]
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))


def _shift(els, dx, dy):
    for e in els:
        e["left"] += dx
        e["top"] += dy


# --------------------------------------------------------------------------
# Upper-floor touches: family lounge, balcony / study, railings
# --------------------------------------------------------------------------
def _furnish_swap(els, room, balcony: bool):
    """Replace kitchen fittings in the placeholder room with balcony seating or a study desk."""
    rb = _box(room)
    keep = [e for e in els if not (e["type"].startswith("furniture_") and _overlap(_box(e), rb) > 0)]
    cx, cy = (rb[0] + rb[2]) / 2, (rb[1] + rb[3]) / 2
    def add(t, w, h, x, y):
        keep.append({"id": f"{t}_{uuid.uuid4().hex[:7]}", "type": t, "left": x - w / 2, "top": y, "width": w, "height": h, "angle": 0})
    if balcony:
        add("furniture_armchair", 16, 16, cx - 12, cy)
        add("furniture_armchair", 16, 16, cx + 12, cy)
    else:
        add("furniture_table", 28, 14, cx, cy - 6)
        add("furniture_armchair", 14, 14, cx, cy + 12)
    els[:] = keep


def _railings_for(els, room):
    """Turn the balcony's outside walls into railings (splitting walls that run past it)."""
    rx0, ry0, rx1, ry1 = _box(room)
    rooms = [e for e in els if e["type"] == "room" and e is not room]

    def shared(edge):
        (x0, y0), (x1, y1) = edge
        for o in rooms:
            ox0, oy0, ox1, oy1 = _box(o)
            if y0 == y1 and (abs(oy0 - y0) < 2 or abs(oy1 - y0) < 2) and min(x1, ox1) - max(x0, ox0) > 4:
                return True
            if x0 == x1 and (abs(ox0 - x0) < 2 or abs(ox1 - x0) < 2) and min(y1, oy1) - max(y0, oy0) > 4:
                return True
        return False

    edges = [((rx0, ry0), (rx1, ry0)), ((rx0, ry1), (rx1, ry1)), ((rx0, ry0), (rx0, ry1)), ((rx1, ry0), (rx1, ry1))]
    outside = [e for e in edges if not shared(e)]
    out = []
    for w in els:
        if w["type"] != "wall":
            out.append(w)
            continue
        horiz = abs(math.sin(math.radians(w.get("angle") or 0))) < 0.5
        a0 = w["left"] if horiz else w["top"]
        a1 = a0 + w["width"]
        pieces = [(a0, a1, "wall")]
        for (x0, y0), (x1, y1) in outside:
            if horiz and y0 == y1 and abs(w["top"] - y0) < 2:
                lo, hi = x0, x1
            elif not horiz and x0 == x1 and abs(w["left"] - x0) < 2:
                lo, hi = y0, y1
            else:
                continue
            nxt = []
            for p0, p1, kind in pieces:
                if kind != "wall" or hi <= p0 or lo >= p1:
                    nxt.append((p0, p1, kind))
                    continue
                if lo > p0:
                    nxt.append((p0, lo, "wall"))
                nxt.append((max(p0, lo), min(p1, hi), "railing"))
                if hi < p1:
                    nxt.append((hi, p1, "wall"))
            pieces = nxt
        for p0, p1, kind in pieces:
            if p1 - p0 < 2:
                continue
            piece = dict(w, id=f"{kind}_{uuid.uuid4().hex[:7]}", type=kind, width=p1 - p0,
                         height=w["height"] if kind == "wall" else 4)
            if horiz:
                piece["left"] = p0
            else:
                piece["top"] = p0
            piece.pop("material", None) if kind == "railing" else None
            out.append(piece)
    # no windows in a railing
    rails = [_box(e) for e in out if e["type"] == "railing"]
    els[:] = [e for e in out if not (e["type"] == "window" and any(_overlap(_box(e), r) > 0 for r in rails))]


# --------------------------------------------------------------------------
# Stairs
# --------------------------------------------------------------------------
LAST_WITH_HEAD = None
LAND = 20                          # 1 m clear at the foot of a flight, and at its head upstairs
OPEN_FROM = 18                     # the opening upstairs starts 0.9 m along the flight: under the slab there
                                   # the steps are still low (2.1 m headroom with a 3.0 m ceiling)
WALL_GAP = 4                       # a flight runs this close along a wall (its skirting and plaster)


def _flight(box, angle):
    """(left, top) of a flight filling `box` and climbing towards `angle` (0 east, 90 south, 180 west, 270 north)."""
    x0, y0, x1, y1 = box
    if angle == 0:
        return x0, (y0 + y1) / 2
    if angle == 180:
        return x1, (y0 + y1) / 2
    if angle == 90:
        return (x0 + x1) / 2, y0
    return (x0 + x1) / 2, y1


def _landings(box, angle):
    """(foot, head): the clear 1 m in front of the bottom step and beyond the top one."""
    x0, y0, x1, y1 = box
    if angle == 0:
        return (x0 - LAND, y0, x0, y1), (x1, y0, x1 + LAND, y1)
    if angle == 180:
        return (x1, y0, x1 + LAND, y1), (x0 - LAND, y0, x0, y1)
    if angle == 90:
        return (x0, y0 - LAND, x1, y0), (x0, y1, x1, y1 + LAND)
    return (x0, y1, x1, y1 + LAND), (x0, y0 - LAND, x1, y0)


def _void(box, angle):
    """The opening in the floor above a flight: all but its lowest 0.9 m."""
    x0, y0, x1, y1 = box
    if angle == 0:
        return (x0 + OPEN_FROM, y0, x1, y1)
    if angle == 180:
        return (x0, y0, x1 - OPEN_FROM, y1)
    if angle == 90:
        return (x0, y0 + OPEN_FROM, x1, y1)
    return (x0, y0, x1, y1 - OPEN_FROM)


def _stair_spots(room):
    """Flights along the inside of a room's walls, climbing either way: [(box, left, top, angle)]. A spot
    with no room for the landing at its foot is still offered (scored down), for a small living room."""
    x0, y0, x1, y1 = _box(room)
    spots = []
    if x1 - x0 >= STAIR_L + 2 * WALL_GAP and y1 - y0 >= STAIR_W + 2 * WALL_GAP:
        for y in (y0 + WALL_GAP, y1 - WALL_GAP - STAIR_W):
            for x in range(int(x0 + WALL_GAP), int(x1 - WALL_GAP - STAIR_L) + 1, 10):
                b = (x, y, x + STAIR_L, y + STAIR_W)
                for a in (0, 180):
                    spots.append((b, *_flight(b, a), a))
    if y1 - y0 >= STAIR_L + 2 * WALL_GAP and x1 - x0 >= STAIR_W + 2 * WALL_GAP:
        for x in (x0 + WALL_GAP, x1 - WALL_GAP - STAIR_W):
            for y in range(int(y0 + WALL_GAP), int(y1 - WALL_GAP - STAIR_L) + 1, 10):
                b = (x, y, x + STAIR_W, y + STAIR_L)
                for a in (90, 270):
                    spots.append((b, *_flight(b, a), a))
    return spots


def _clutter(els, box) -> float:
    """How much furniture a box would sit on."""
    return sum(_overlap(_box(e), box) for e in els if e["type"].startswith("furniture_"))


def _swing_box(d, b=None):
    """Where a door's leaf sweeps, beside its opening (both sides when the plan doesn't say which)."""
    b = b or _box(d)
    leaf = min(d.get("width") or 18, 18) if (d.get("width") or 0) <= 24 else min((d.get("width") or 0) / 2, 18)
    horiz = (b[2] - b[0]) >= (b[3] - b[1])
    a = math.radians(d.get("angle") or 0)
    side = d.get("swing")
    # the leaf swings along the door's local y axis (-sin a, cos a) times swing
    ny = math.cos(a) * (side or 0)
    nx = -math.sin(a) * (side or 0)
    if horiz:
        y = (b[1] + b[3]) / 2
        if side and abs(ny) > 0.5:
            return (b[0], y, b[2], y + leaf) if ny > 0 else (b[0], y - leaf, b[2], y)
        return (b[0], y - leaf, b[2], y + leaf)
    x = (b[0] + b[2]) / 2
    if side and abs(nx) > 0.5:
        return (x, b[1], x + leaf, b[3]) if nx > 0 else (x - leaf, b[1], x, b[3])
    return (x - leaf, b[1], x + leaf, b[3])


APPROACH = 12                      # a door's opening stays 0.6 m clear of a flight or an opening in the floor


def _door_hits(d, solid, landings, b=None) -> bool:
    """A door in the way of the stairs: its leaf sweeps over the flight, the opening or a landing, or its
    opening is within 0.6 m of the flight or the opening (a door may open onto a landing)."""
    b = b or _box(d)
    sw = _swing_box(d, b)
    near = (b[0] - APPROACH, b[1] - APPROACH, b[2] + APPROACH, b[3] + APPROACH)
    return any(_overlap(sw, k) > 4 for k in solid + landings) or any(_overlap(near, k) > 4 for k in solid)


def _inside(b, r, tol=1.0):
    return b[0] >= r[0] - tol and b[1] >= r[1] - tol and b[2] <= r[2] + tol and b[3] <= r[3] + tol


def _room_around(els, b):
    rooms = [e for e in els if e["type"] == "room"]
    best = max(rooms, key=lambda r: _overlap(_box(r), b), default=None)
    return best if best is not None and _overlap(_box(best), b) > 0 else None


def _passable(els, room, block, keep) -> bool:
    """With `block` taken out of the room, can you still walk (0.8 m wide) between every door of the room,
    every opening into a neighbouring open room, and the points in `keep`?"""
    G = 5
    x0, y0, x1, y1 = _box(room)
    nx, ny = int((x1 - x0) // G), int((y1 - y0) // G)
    if nx < 2 or ny < 2:
        return False
    half = 8                                        # 0.4 m: half of a 0.8 m path

    def free(i, j):
        cx, cy = x0 + (i + 0.5) * G, y0 + (j + 0.5) * G
        return not (block[0] - half < cx < block[2] + half and block[1] - half < cy < block[3] + half)

    def cell(px, py):
        i = min(nx - 1, max(0, int((px - x0) // G)))
        j = min(ny - 1, max(0, int((py - y0) // G)))
        return i, j

    targets = []
    for e in els:
        if e["type"] != "door":
            continue
        b = _box(e)
        mx, my = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
        if not (x0 - 4 <= mx <= x1 + 4 and y0 - 4 <= my <= y1 + 4):
            continue
        on_h = abs(my - y0) < 4 or abs(my - y1) < 4
        on_v = abs(mx - x0) < 4 or abs(mx - x1) < 4
        if not (on_h or on_v):
            continue
        # a step inside the room through the doorway
        if on_h:
            targets.append(cell(mx, y0 + 10 if abs(my - y0) < 4 else y1 - 10))
        else:
            targets.append(cell(x0 + 10 if abs(mx - x0) < 4 else x1 - 10, my))
    # open sides onto a neighbouring living / dining / lounge (no wall between): the middle of each
    for o in els:
        if o["type"] != "room" or o is room or o["kind"] not in OPEN_GROUND + OPEN_UPPER:
            continue
        if room["kind"] not in OPEN_GROUND + OPEN_UPPER:
            continue
        ox0, oy0, ox1, oy1 = _box(o)
        if abs(ox1 - x0) < 2 or abs(ox0 - x1) < 2:
            lo, hi = max(y0, oy0), min(y1, oy1)
            if hi - lo > 20:
                targets.append(cell(x0 + 6 if abs(ox1 - x0) < 2 else x1 - 6, (lo + hi) / 2))
        if abs(oy1 - y0) < 2 or abs(oy0 - y1) < 2:
            lo, hi = max(x0, ox0), min(x1, ox1)
            if hi - lo > 20:
                targets.append(cell((lo + hi) / 2, y0 + 6 if abs(oy1 - y0) < 2 else y1 - 6))
    targets += [cell(*p) for p in keep]
    if any(not free(*t) for t in targets):
        return False
    if len(targets) < 2:
        return True
    seen = {targets[0]}
    todo = [targets[0]]
    while todo:
        i, j = todo.pop()
        for a, b in ((i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)):
            if 0 <= a < nx and 0 <= b < ny and (a, b) not in seen and free(a, b):
                seen.add((a, b))
                todo.append((a, b))
    return all(t in seen for t in targets)


def _centre(b):
    return (b[0] + b[2]) / 2, (b[1] + b[3]) / 2


def _ground_faults(els, spot) -> float:
    """What is wrong with a flight on the floor it starts from: weight of each fault (0 is a good flight)."""
    box, _, _, angle = spot
    foot, _ = _landings(box, angle)
    room = _room_around(els, box)
    if room is None:
        return 1e6
    fault = 0.0
    R = _box(room)
    if not _inside(box, R) or not _inside(foot, R):
        fault += 1000                              # the foot of the flight runs into a wall
    fault += 500 * sum(1 for d in els if d["type"] == "door" and _door_hits(d, [box], [foot]))
    if not _passable(els, room, box, [_centre(foot)]):
        fault += 800                               # the flight cuts the room in two
    return fault


def _upper_faults(els, flight, angle, middle=False) -> float:
    """The same upstairs, where the flight arrives: the opening and the landing at its head. On a middle
    floor the next flight up starts here too, so the whole flight and the landing at its foot count."""
    foot, head = _landings(flight, angle)
    void = flight if middle else _void(flight, angle)
    room = _room_around(els, void)
    if room is None or room["kind"] not in OPEN_UPPER:
        return 1e6
    R = _box(room)
    fault = 0.0
    ends = [head, foot] if middle else [head]
    if not _inside(void, R) or any(not _inside(e, R) for e in ends):
        fault += 1000
    fault += 500 * sum(1 for d in els if d["type"] == "door" and _door_hits(d, [void], ends))
    if not _passable(els, room, void, [_centre(e) for e in ends]):
        fault += 800
    return fault


def _slide_doors(els, solid, landings) -> int:
    """Doors whose swing reaches a flight, its landings or the opening upstairs slide along their own wall
    (within the length the two rooms share, clear of other doors and windows) to the nearest place that
    keeps those clear. Returns how many moved."""
    moved = 0
    rooms = [_box(e) for e in els if e["type"] == "room"]
    for d in [e for e in els if e["type"] == "door"]:
        b = _box(d)
        if not _door_hits(d, solid, landings, b):
            continue
        horiz = (b[2] - b[0]) >= (b[3] - b[1])
        line = (b[1] + b[3]) / 2 if horiz else (b[0] + b[2]) / 2
        a0, a1 = (b[0], b[2]) if horiz else (b[1], b[3])
        # the rooms on either side of the door, and the stretch of wall they share
        spans = []
        for r in rooms:
            on = (abs(r[1] - line) < 4 or abs(r[3] - line) < 4) if horiz else (abs(r[0] - line) < 4 or abs(r[2] - line) < 4)
            lo, hi = (r[0], r[2]) if horiz else (r[1], r[3])
            if on and lo - 2 <= (a0 + a1) / 2 <= hi + 2:
                spans.append((lo, hi))
        if not spans:
            continue
        lo, hi = max(s[0] for s in spans) + 3, min(s[1] for s in spans) - 3
        others = [_box(o) for o in els if o is not d and o["type"] in ("door", "window")]
        best = None
        for start in range(int(lo), int(hi - (a1 - a0)) + 1, 5):
            dlt = start - a0
            nb = (b[0] + dlt, b[1], b[2] + dlt, b[3]) if horiz else (b[0], b[1] + dlt, b[2], b[3] + dlt)
            if _door_hits(d, solid, landings, nb):
                continue
            if any(_overlap((nb[0] - 3, nb[1] - 3, nb[2] + 3, nb[3] + 3), o) > 0 for o in others):
                continue
            if best is None or abs(dlt) < abs(best):
                best = dlt
        if best is not None and best != 0:
            if horiz:
                d["left"] += best
            else:
                d["top"] += best
            moved += 1
    return moved


def _overhang(up_boxes, ground_boxes, dx, dy) -> float:
    """Upper-floor area (px²) that would have nothing under it after shifting by (dx, dy)."""
    total = 0.0
    for b in up_boxes:
        sb = (b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy)
        area = (sb[2] - sb[0]) * (sb[3] - sb[1])
        total += max(0.0, area - sum(_overlap(sb, g) for g in ground_boxes))
    return total


def place_stairs(floors_els: list[list[dict]]) -> float | None:
    """One straight flight from the ground floor up through every floor: along a wall of an open room,
    climbing whichever way leaves a clear landing at its foot and, upstairs, at its head, with no door
    swinging onto it and every door of those rooms still reachable round it. Each upper floor is lined
    up over the ground floor so the flight lands in its lounge, keeping as much of it as possible over
    the floor below. Returns the share of upper floor area left overhanging (0 is best), or None if no
    staircase fits."""
    ground = floors_els[0]
    g_open = [e for e in ground if e["type"] == "room" and e["kind"] in OPEN_GROUND]
    g_boxes = [_box(e) for e in ground if e["type"] == "room"]

    spots = []
    for room in g_open:
        for spot in _stair_spots(room):
            foot = _landings(spot[0], spot[3])[0]
            spots.append((_clutter(ground, spot[0]) + _clutter(ground, foot) * 0.5, spot))
    scored = []
    for clutter, spot in spots:
        scored.append((_ground_faults(ground, spot) + clutter / 400, spot))
    scored.sort(key=lambda s: s[0])
    scored = scored[:40]

    best = None
    # the opening and its landing inside a lounge upstairs; failing that (a small lounge), the opening alone
    for g_cost, spot, with_head in [(c, sp, True) for c, sp in scored] + [(c, sp, False) for c, sp in scored]:
        if best is not None and not with_head:
            break
        box, _, _, angle = spot
        _, head = _landings(box, angle)
        foot = _landings(box, angle)[0]
        union = lambda *bs: (min(b[0] for b in bs), min(b[1] for b in bs), max(b[2] for b in bs), max(b[3] for b in bs))  # noqa: E731
        shifts, cost, hang_total, area_total = [], g_cost, 0.0, 0.0
        for k, up in enumerate(floors_els[1:], start=1):
            middle = k < len(floors_els) - 1                 # a flight goes on up from this floor too
            vd = box if middle else _void(box, angle)
            need = (union(vd, head, foot) if middle else union(vd, head)) if with_head else vd
            sx0, sy0, sx1, sy1 = need
            u_boxes = [_box(e) for e in up if e["type"] == "room"]
            area_total += sum((b[2] - b[0]) * (b[3] - b[1]) for b in u_boxes)
            options = []
            for u in (e for e in up if e["type"] == "room" and e["kind"] in OPEN_UPPER):
                ux0, uy0, ux1, uy1 = _box(u)
                # shifts that keep the opening and the landing at its head inside the lounge
                # (the opening may run along a wall, and the landing may end at one: you step off and turn)
                lo_x, hi_x = sx1 - ux1, sx0 - ux0
                lo_y, hi_y = sy1 - uy1, sy0 - uy0
                if lo_x > hi_x or lo_y > hi_y:
                    continue
                xs = sorted({lo_x, hi_x, *range(int(lo_x), int(hi_x) + 1, 20)})
                ys = sorted({lo_y, hi_y, *range(int(lo_y), int(hi_y) + 1, 20)})
                for tx in xs:
                    for ty in ys:
                        options.append((_overhang(u_boxes, g_boxes, tx, ty), tx, ty))
            if not options:
                break
            options.sort()
            # the least overhang whose arrival upstairs is also sound (doors, a way round the opening)
            choice = None
            for h, tx, ty in options[:12]:
                rtx, rty = round(tx / 5) * 5, round(ty / 5) * 5
                f = _upper_faults(up, (box[0] - rtx, box[1] - rty, box[2] - rtx, box[3] - rty), angle, middle)
                if choice is None or h + f * 2000 < choice[0]:
                    choice = (h + f * 2000, h, tx, ty)
                if f == 0:
                    break
            hang_total += choice[1]
            cost += (choice[0] - choice[1]) / 2000
            shifts.append(choice[2:])
        else:
            total = cost * 2000 + hang_total
            if best is None or total < best[0]:
                best = (total, spot, shifts, hang_total / max(area_total, 1), with_head)
    if best is None:
        return None
    global LAST_WITH_HEAD
    LAST_WITH_HEAD = best[4]

    _, (box, left, top, angle), shifts, hang_share, _ = best
    for up, (tx, ty) in zip(floors_els[1:], shifts):
        _shift(up, round(tx / 5) * 5, round(ty / 5) * 5)
    # no door swings onto the stairs, their landings or the opening: such a door slides along its wall
    foot, head = _landings(box, angle)
    for f, els in enumerate(floors_els):
        top_floor = f == len(floors_els) - 1
        if f == 0:
            _slide_doors(els, [box], [foot])
        elif top_floor:
            _slide_doors(els, [_void(box, angle)], [head])
        else:
            _slide_doors(els, [box], [foot, head])
    # nothing may stand on the stairs or their landings, on any floor
    for f, els in enumerate(floors_els):
        keep_clear = [box, foot] if f < len(floors_els) - 1 else [_void(box, angle), head]
        if 0 < f < len(floors_els) - 1:
            keep_clear.append(head)
        els[:] = [e for e in els if not (e["type"].startswith("furniture_") and any(_overlap(_box(e), k) > 0 for k in keep_clear))]
    for f, els in enumerate(floors_els):
        top_floor = f == len(floors_els) - 1
        els.append({"id": f"stairs_{uuid.uuid4().hex[:7]}", "type": "stairs", "left": left, "top": top,
                    "width": STAIR_L, "height": STAIR_W, "angle": angle,
                    # the top floor only shows where the stairs arrive
                    **({"arrival": True} if top_floor else {})})
    return hang_share


def clear_doors_round_stairs(elements: list[dict]) -> int:
    """Last pass once everything is in (basement, patio and balcony doors): any door whose leaf sweeps over
    a flight, its landings or the opening above it slides along its wall to clear them."""
    by = {}
    for e in elements:
        by.setdefault(int(e.get("floor") or 1), []).append(e)
    floors = sorted(by)
    moved = 0
    clear = {}
    for i, f in enumerate(floors):
        for st in [e for e in by[f] if e["type"] == "stairs" and not e.get("arrival")]:
            box = _box(st)
            ang = int(st.get("angle") or 0) % 360
            foot, head = _landings(box, ang)
            moved += _slide_doors(by[f], [box], [foot])
            clear[f] = clear.get(f, []) + [box, foot]
            if i + 1 < len(floors):
                moved += _slide_doors(by[floors[i + 1]], [_void(box, ang)], [head])
                clear[floors[i + 1]] = clear.get(floors[i + 1], []) + [_void(box, ang), head]
    # loose furniture off the flights, their landings and the openings (pictures on the wall may stay)
    on_wall = ("furniture_wall_art", "furniture_mirror", "furniture_curtains", "furniture_wall_shelf")
    elements[:] = [e for e in elements if not (
        e["type"].startswith("furniture_") and e["type"] not in on_wall
        and any(_overlap(_box(e), k) > 4 for k in clear.get(int(e.get("floor") or 1), [])))]
    return moved


def stair_faults(elements: list[dict]) -> float:
    """How far the house's flights are from sound: 0 when every flight has its landings clear, no door
    swinging onto it, and a way round it on both floors (1 for a landing against a wall, 0.5 a door)."""
    by = {}
    for e in elements:
        by.setdefault(int(e.get("floor") or 1), []).append(e)
    floors = sorted(by)
    total = 0.0
    for i, f in enumerate(floors):
        for st in [e for e in by[f] if e["type"] == "stairs" and not e.get("arrival")]:
            box = _box(st)
            total += _ground_faults(by[f], (box, st["left"], st["top"], int(st.get("angle") or 0) % 360))
            if i + 1 < len(floors):
                total += _upper_faults(by[floors[i + 1]], box, int(st.get("angle") or 0) % 360, i + 2 < len(floors))
    return total / 1000


# --------------------------------------------------------------------------
# Putting it together
# --------------------------------------------------------------------------
def finish(floor_layouts: list, master_floor: int, balcony) -> tuple[list[dict], float | None]:
    """`balcony`: False, True / "balcony" (the spare upstairs room becomes an inset balcony) or "terrace"."""
    """Elements of every floor, named consistently across the house, aligned and joined by stairs."""
    floors_els = [lay.elements() for lay in floor_layouts]

    bed_n, bath_n = 1, 0
    for f, els in enumerate(floors_els):
        for e in els:
            if e["type"] != "room":
                continue
            if e["kind"] == "master_bedroom":
                if f == master_floor:
                    e["name"] = "Master Bedroom"
                else:
                    e["kind"] = "bedroom"
            if f > 0 and e["kind"] in ("living", "dining"):
                e["kind"], e["name"] = "lounge", "Family Lounge" if e["kind"] == "living" else "Lounge"
        for e in sorted((e for e in els if e["type"] == "room" and e["kind"] == "bedroom"), key=lambda r: (r["top"], r["left"])):
            bed_n += 1
            e["name"] = f"Bedroom {bed_n}"
        for e in els:
            if e["type"] == "room" and e["kind"] == "bathroom":
                if e.get("name") == "Ensuite Bath" and f != master_floor:
                    e["name"] = "Attached Bath"
                elif e.get("name") not in ("Ensuite Bath", "Powder Room"):
                    bath_n += 1
                    e["name"] = f"Bathroom {bath_n}"
        if f > 0:
            spare = next((e for e in els if e["type"] == "room" and e["kind"] == "kitchen"), None)
            if spare:
                spare["kind"], spare["name"] = (("terrace", "Terrace") if balcony == "terrace" else ("balcony", "Balcony")) if balcony else ("study", "Study")
                if balcony:
                    spare["inset"] = True              # the stand-in: it may go back to a room for one off the master
                _furnish_swap(els, spare, balcony)
                if balcony:
                    _railings_for(els, spare)

    overhang = place_stairs(floors_els)
    out = []
    for f, els in enumerate(floors_els, start=1):
        for e in els:
            e["floor"] = f
            out.append(e)
    return out, overhang
