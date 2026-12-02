"""
Corridors that lead nowhere much: a hallway whose only job is one or two room doors.

On a big plan the layout sometimes cuts a short hallway between the living area and one or two rooms.
It costs floor area and reads as a random passage. `tidy()` folds each such hallway into a room next to
it, wherever the two make a clean rectangle:

  * into the living / dining / lounge it opens off, so the room doors open straight off that room, or
  * into the one room it serves (a passage to a single room is just part of that room), or
  * into one of two rooms it serves when the other is that room's bathroom, closet or utility.

The wall and door between the two go, the room grows, and nothing else on the plan moves. A hallway
that serves three or more rooms, or that the plan can't fold cleanly, is left as it is.
"""
from __future__ import annotations

import math

U = 20.0                                       # canvas units per metre
PUBLIC = {"living", "dining", "lounge", "foyer", "family", "kitchen"}
SERVICE = {"bathroom", "closet", "utility"}
MIN_EDGE = 0.9 * U                             # a shared edge shorter than this isn't a connection


def _box(r):
    return (r["left"], r["top"] - r["height"] / 2, r["left"] + r["width"], r["top"] + r["height"] / 2)


def _seg(e):
    a = math.radians(e.get("angle") or 0)
    x1, y1 = e["left"] + e["width"] * math.cos(a), e["top"] + e["width"] * math.sin(a)
    return e["left"], e["top"], x1, y1


def _shared(a, b, tol=3):
    """The edge two boxes share: ('v', x, y0, y1) or ('h', y, x0, x1), or None."""
    for xa, xb in ((a[2], b[0]), (a[0], b[2])):
        if abs(xa - xb) <= tol:
            y0, y1 = max(a[1], b[1]), min(a[3], b[3])
            if y1 - y0 >= MIN_EDGE:
                return ("v", (xa + xb) / 2, y0, y1)
    for ya, yb in ((a[3], b[1]), (a[1], b[3])):
        if abs(ya - yb) <= tol:
            x0, x1 = max(a[0], b[0]), min(a[2], b[2])
            if x1 - x0 >= MIN_EDGE:
                return ("h", (ya + yb) / 2, x0, x1)
    return None


def _on_edge(e, edge, tol=4):
    """How much of segment element `e` (wall or door) lies along `edge`."""
    x0, y0, x1, y1 = _seg(e)
    axis, c, lo, hi = edge
    if axis == "v":
        if abs(x0 - c) > tol or abs(x1 - c) > tol:
            return 0.0
        a, b = sorted((y0, y1))
    else:
        if abs(y0 - c) > tol or abs(y1 - c) > tol:
            return 0.0
        a, b = sorted((x0, x1))
    return max(0.0, min(b, hi) - max(a, lo))


def _links(hall, els):
    """Each room beside the hallway on its floor: (room, edge, 'door' | 'open' | 'wall')."""
    f = hall.get("floor") or 1
    hb = _box(hall)
    out = []
    same = [e for e in els if (e.get("floor") or 1) == f]
    for r in same:
        if r is hall or r.get("type") != "room":
            continue
        edge = _shared(hb, _box(r))
        if not edge:
            continue
        if any(e.get("type") == "door" and _on_edge(e, edge) > 0.3 * U for e in same):
            how = "door"
        else:
            walled = sum(_on_edge(e, edge) for e in same if e.get("type") == "wall")
            how = "wall" if walled >= (edge[3] - edge[2]) * 0.6 else "open"
        out.append((r, edge, how))
    return out


def dead_corridors(els):
    """[(hallway, number of rooms it serves)] for hallways that serve two rooms or fewer."""
    out = []
    for h in [e for e in els if e.get("type") == "room" and e.get("kind") == "hallway"]:
        links = [l for l in _links(h, els) if l[2] != "wall"]
        if any(r.get("kind") == "hallway" for r, _, _ in links):
            continue                                     # part of a longer run of hallway
        served = [r for r, _, how in links if r.get("kind") not in PUBLIC and how == "door"]
        if len(served) <= 2:
            out.append((h, len(served)))
    return out


def _union(a, b):
    """The rectangle two rooms make together, or None when they don't make one."""
    ba, bb = _box(a), _box(b)
    edge = _shared(ba, bb)
    if not edge:
        return None
    axis = edge[0]
    if axis == "v" and abs(ba[1] - bb[1]) <= 3 and abs(ba[3] - bb[3]) <= 3:
        return (min(ba[0], bb[0]), ba[1], max(ba[2], bb[2]), ba[3])
    if axis == "h" and abs(ba[0] - bb[0]) <= 3 and abs(ba[2] - bb[2]) <= 3:
        return (ba[0], min(ba[1], bb[1]), ba[2], max(ba[3], bb[3]))
    return None


def _cut_wall(w, edge):
    """The wall with the part along `edge` taken out: zero, one or two walls."""
    x0, y0, x1, y1 = _seg(w)
    axis, c, lo, hi = edge
    a, b = (sorted((y0, y1)) if axis == "v" else sorted((x0, x1)))
    keep = [(a, min(b, lo)), (max(a, hi), b)]
    out = []
    for p, q in keep:
        if q - p < 0.2 * U:
            continue
        nw = dict(w)
        if axis == "v":
            nw.update(left=x0, top=p, width=q - p, angle=90)
        else:
            nw.update(left=p, top=y0, width=q - p, angle=0)
        if out:
            nw["id"] = f"{w.get('id', 'wall')}_b"
        out.append(nw)
    return out


def _fold(hall, into, els):
    """Merge `hall` into room `into`; returns the new element list."""
    box = _union(hall, into)
    edge = _shared(_box(hall), _box(into))
    f = hall.get("floor") or 1
    out = []
    for e in els:
        if e is hall:
            continue
        same = (e.get("floor") or 1) == f
        if same and e.get("type") == "door" and _on_edge(e, edge) > 0.3 * U:
            continue                                       # the doorway between them goes
        if same and e.get("type") == "wall" and _on_edge(e, edge) > 0.2 * U:
            out.extend(_cut_wall(e, edge))
            continue
        if e is into:
            x0, y0, x1, y1 = box
            e = {**e, "left": x0, "top": (y0 + y1) / 2, "width": x1 - x0, "height": y1 - y0,
                 "area": round((x1 - x0) * (y1 - y0) / (U * U), 2)}
        out.append(e)
    return out


def tidy(els):
    """The plan with every dead-end corridor folded into a room beside it; (elements, count folded)."""
    folded = 0
    for _ in range(12):                                    # each fold can expose another
        changed = False
        for hall, _n in dead_corridors(els):
            links = [l for l in _links(hall, els) if l[2] != "wall"]
            public = [r for r, _, how in links if r.get("kind") in PUBLIC]
            served = [r for r, _, how in links if r.get("kind") not in PUBLIC and how == "door"]
            choices = [r for r in public if _union(hall, r)]
            if not choices and len(served) == 1 and _union(hall, served[0]):
                choices = served
            if not choices and len(served) == 2:
                main_ = [r for r in served if r.get("kind") not in SERVICE]
                side = [r for r in served if r.get("kind") in SERVICE]
                if len(main_) == 1 and len(side) == 1 and _union(hall, main_[0]):
                    choices = main_
            if not choices:
                continue
            into = max(choices, key=lambda r: r["width"] * r["height"])
            els = _fold(hall, into, els)
            folded += 1
            changed = True
            break
        if not changed:
            break
    return els, folded
