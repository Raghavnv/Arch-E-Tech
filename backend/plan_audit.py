"""
A plan checked the way a person would: does anything overlap, can every room be reached, is every door
and window on a wall, is the furniture inside its room and out of the doorways, are the stairs where the
floor above expects them, and does the house have what was asked for.

    problems = audit(elements, want={"bedrooms": 4, "bathrooms": 3, "area_m2": 280, "floors": 2})

Each problem is a short string naming the floor and what is wrong. An empty list is a clean plan.
Used by the tests and by scripts that generate many plans and look for trouble.
"""
from __future__ import annotations

import math
from collections import defaultdict

from plan_actions import U, boxes_clash, ends, fbox, is_furniture, rbox

OPEN_AIR = {"balcony", "patio", "terrace", "deck"}
NOT_A_ROOM = {"ramp", "carlift"}
T = 4                                   # canvas units of slack (0.2 m)
SOFT = {"furniture_rug", "furniture_plant", "furniture_lamp", "furniture_ceiling_fan"}


def _line(e):
    ax, ay, bx, by = ends(e)
    return ax, ay, bx, by


def _on_wall(e, walls):
    """True when the door/window lies along some wall, within its length."""
    ax, ay, bx, by = _line(e)
    for w in walls:
        wx0, wy0, wx1, wy1 = _line(w)
        if abs(ay - by) < 1 and abs(wy0 - wy1) < 1 and abs(ay - wy0) <= T:           # both horizontal
            lo, hi = sorted((wx0, wx1))
            if min(ax, bx) >= lo - T and max(ax, bx) <= hi + T:
                return True
        if abs(ax - bx) < 1 and abs(wx0 - wx1) < 1 and abs(ax - wx0) <= T:           # both vertical
            lo, hi = sorted((wy0, wy1))
            if min(ay, by) >= lo - T and max(ay, by) <= hi + T:
                return True
    return False


def _room_at(x, y, rooms):
    for r in rooms:
        x0, y0, x1, y1 = rbox(r)
        if x0 + 0.5 < x < x1 - 0.5 and y0 + 0.5 < y < y1 - 0.5:
            return r
    return None


def _sides(e, d=0.45 * U):
    """Points just either side of the middle of a door or window."""
    ax, ay, bx, by = _line(e)
    mx, my = (ax + bx) / 2, (ay + by) / 2
    L = math.hypot(bx - ax, by - ay) or 1
    nx, ny = -(by - ay) / L, (bx - ax) / L
    return (mx + nx * d, my + ny * d), (mx - nx * d, my - ny * d)


def _walled(a, b, walls):
    """How much of the edge two rooms share is walled, and the edge's length."""
    ax0, ay0, ax1, ay1 = rbox(a)
    bx0, by0, bx1, by1 = rbox(b)
    edge = None
    for xa, xb in ((ax1, bx0), (ax0, bx1)):
        if abs(xa - xb) <= T:
            lo, hi = max(ay0, by0), min(ay1, by1)
            if hi - lo > 0:
                edge = ("v", (xa + xb) / 2, lo, hi)
    for ya, yb in ((ay1, by0), (ay0, by1)):
        if abs(ya - yb) <= T:
            lo, hi = max(ax0, bx0), min(ax1, bx1)
            if hi - lo > 0:
                edge = ("h", (ya + yb) / 2, lo, hi)
    if not edge:
        return None, 0.0
    axis, c, lo, hi = edge
    cover = []
    for w in walls:
        x0, y0, x1, y1 = _line(w)
        if axis == "v" and abs(x0 - x1) < 1 and abs(x0 - c) <= T:
            cover.append(sorted((y0, y1)))
        if axis == "h" and abs(y0 - y1) < 1 and abs(y0 - c) <= T:
            cover.append(sorted((x0, x1)))
    covered = 0.0
    cur = lo
    for p, q in sorted(cover):
        p, q = max(p, cur), min(q, hi)
        if q > p:
            covered += q - p
            cur = q
    return covered, hi - lo


def audit(elements: list[dict], want: dict | None = None) -> list[str]:
    want = want or {}
    out: list[str] = []
    by_floor = defaultdict(list)
    for e in elements:
        if not isinstance(e, dict) or "type" not in e:
            out.append("an element with no type")
            continue
        by_floor[int(e.get("floor") or 1)].append(e)
    floors = sorted(by_floor)
    if not floors:
        return ["the plan is empty"]

    reach = {}                                    # floor -> rooms reached
    for f in floors:
        els = by_floor[f]
        name = "basement" if f < 1 else ("ground floor" if f == 1 else f"floor {f}")
        rooms = [e for e in els if e["type"] == "room" and e.get("kind") not in NOT_A_ROOM]
        walls = [e for e in els if e["type"] == "wall"]
        doors = [e for e in els if e["type"] == "door"]
        windows = [e for e in els if e["type"] == "window"]
        furn = [e for e in els if is_furniture(e)]

        for r in rooms:
            if not r.get("kind") or not r.get("name"):
                out.append(f"{name}: a room with no {'kind' if not r.get('kind') else 'name'} ({r.get('name') or r.get('kind')})")
            w, h = r["width"] / U, r["height"] / U
            if w * h < 1.2 or min(w, h) < 0.8:
                out.append(f"{name}: {r.get('name')} is only {w:.1f} × {h:.1f} m")
        for i, a in enumerate(rooms):
            for b in rooms[i + 1:]:
                A, B = rbox(a), rbox(b)
                ox = min(A[2], B[2]) - max(A[0], B[0])
                oy = min(A[3], B[3]) - max(A[1], B[1])
                if ox > T and oy > T and ox * oy > 0.3 * U * U:
                    out.append(f"{name}: {a.get('name')} and {b.get('name')} overlap ({ox / U:.1f} × {oy / U:.1f} m)")
        for w in walls:
            if w.get("width", 0) < 2:
                out.append(f"{name}: a zero-length wall")
        for i, a in enumerate(walls):
            ax0, ay0, ax1, ay1 = _line(a)
            for b in walls[i + 1:]:
                bx0, by0, bx1, by1 = _line(b)
                if abs(ay0 - ay1) < 1 and abs(by0 - by1) < 1 and abs(ay0 - by0) < 2:
                    if min(max(ax0, ax1), max(bx0, bx1)) - max(min(ax0, ax1), min(bx0, bx1)) > 0.3 * U:
                        out.append(f"{name}: two walls on top of each other at y={ay0:.0f}")
                if abs(ax0 - ax1) < 1 and abs(bx0 - bx1) < 1 and abs(ax0 - bx0) < 2:
                    if min(max(ay0, ay1), max(by0, by1)) - max(min(ay0, ay1), min(by0, by1)) > 0.3 * U:
                        out.append(f"{name}: two walls on top of each other at x={ax0:.0f}")

        # doors and windows: on a wall, and a door between two places
        for d in doors:
            if not d.get("garage") and not _on_wall(d, walls):
                out.append(f"{name}: a door that isn't on a wall")
            p, q = _sides(d)
            if not _room_at(*p, rooms) and not _room_at(*q, rooms):
                out.append(f"{name}: a door with no room on either side")
        for wdw in windows:
            if not _on_wall(wdw, walls):
                out.append(f"{name}: a window that isn't on a wall")
            p, q = _sides(wdw)
            if _room_at(*p, rooms) and _room_at(*q, rooms):
                a, b = _room_at(*p, rooms), _room_at(*q, rooms)
                if a.get("kind") not in OPEN_AIR and b.get("kind") not in OPEN_AIR:
                    out.append(f"{name}: a window between {a.get('name')} and {b.get('name')} (an inside wall)")

        # furniture: inside a room, not through walls, not on each other, not in a doorway
        for e in furn:
            x0, y0, x1, y1 = fbox(e)
            home = _room_at((x0 + x1) / 2, (y0 + y1) / 2, rooms)
            if not home:
                out.append(f"{name}: {e['type'][10:]} stands outside every room")
                continue
            R = rbox(home)
            if x0 < R[0] - T or y0 < R[1] - T or x1 > R[2] + T or y1 > R[3] + T:
                out.append(f"{name}: {e['type'][10:]} sticks out of {home.get('name')}")
        hard = [e for e in furn if e["type"] not in SOFT]
        for i, a in enumerate(hard):
            for b in hard[i + 1:]:
                if boxes_clash(fbox(a), fbox(b), 3):
                    A, B = fbox(a), fbox(b)
                    ov = (min(A[2], B[2]) - max(A[0], B[0])) * (min(A[3], B[3]) - max(A[1], B[1]))
                    if ov > 0.15 * U * U:
                        out.append(f"{name}: {a['type'][10:]} and {b['type'][10:]} overlap")
        for d in doors:
            if d.get("garage"):
                continue
            ax, ay, bx, by = _line(d)
            L = d["width"]
            sw = ((min(ax, bx), min(ay, by) - L, max(ax, bx), max(ay, by) + L) if abs(ay - by) < 1
                  else (min(ax, bx) - L, min(ay, by), max(ax, bx) + L, max(ay, by)))
            core = ((min(ax, bx) + 3, min(ay, by) - 0.5 * U, max(ax, bx) - 3, max(ay, by) + 0.5 * U) if abs(ay - by) < 1
                    else (min(ax, bx) - 0.5 * U, min(ay, by) + 3, max(ax, bx) + 0.5 * U, max(ay, by) - 3))
            for e in hard:
                if e["type"] in ("furniture_car",):
                    continue
                if boxes_clash(fbox(e), core, 2):
                    out.append(f"{name}: {e['type'][10:]} blocks a doorway")
            del sw

        # who can get where: rooms joined by doors, and by open edges between rooms
        graph = defaultdict(set)
        ids = {id(r): r for r in rooms}
        for d in doors:
            p, q = _sides(d)
            a, b = _room_at(*p, rooms), _room_at(*q, rooms)
            ka = id(a) if a else "out"
            kb = id(b) if b else "out"
            graph[ka].add(kb)
            graph[kb].add(ka)
        for i, a in enumerate(rooms):
            for b in rooms[i + 1:]:
                covered, length = _walled(a, b, walls)
                if covered is not None and length >= 0.8 * U and covered < length - 0.8 * U:
                    graph[id(a)].add(id(b))
                    graph[id(b)].add(id(a))
        reach[f] = (graph, ids, rooms)

    # stairs: on every floor that has one above it, and its arrival above in the same place
    for lo, hi in zip(floors, floors[1:]):
        up = [e for e in by_floor[lo] if e["type"] == "stairs" and not e.get("arrival")]
        arr = [e for e in by_floor[hi] if e["type"] == "stairs"]
        if not up:
            out.append(f"no stairs from floor {lo} up to floor {hi}")
        for s in up:
            if not any(abs(a["left"] - s["left"]) < 2 and abs(a["top"] - s["top"]) < 2 for a in arr):
                out.append(f"the stairs from floor {lo} don't arrive anywhere on floor {hi}")

    # reachability across floors: from outside on the ground floor, then up and down the stairs
    def stair_room(f, s):
        x0, y0 = s["left"], s["top"]
        return _room_at(x0 + 2, y0 + 2, reach[f][2]) or _room_at(*_stair_mid(s), reach[f][2])

    seen = set()
    start = [(1, "out")] if 1 in reach else [(floors[0], "out")]
    todo = list(start)
    while todo:
        f, node = todo.pop()
        if (f, node) in seen:
            continue
        seen.add((f, node))
        for n in reach[f][0].get(node, ()):
            todo.append((f, n))
        if node != "out":
            room = reach[f][1].get(node)
            for g in (floors[floors.index(f) - 1] if floors.index(f) > 0 else None, floors[floors.index(f) + 1] if floors.index(f) + 1 < len(floors) else None):
                if g is None:
                    continue
                for s in [e for e in by_floor[min(f, g)] if e["type"] == "stairs" and not e.get("arrival")]:
                    here = stair_room(f, s)
                    there = stair_room(g, s)
                    if here is room and there is not None:
                        todo.append((g, id(there)))
    for f in floors:
        graph, ids, rooms = reach[f]
        name = "basement" if f < 1 else ("ground floor" if f == 1 else f"floor {f}")
        for r in rooms:
            if (f, id(r)) not in seen:
                out.append(f"{name}: no way into {r.get('name')}")

    # what was asked for
    ground_up = [e for f in floors if f >= 1 for e in by_floor[f] if e["type"] == "room"]
    beds = sum(1 for r in ground_up if r.get("kind") in ("bedroom", "master_bedroom"))
    baths = sum(1 for r in ground_up if r.get("kind") == "bathroom")
    if want.get("bedrooms") is not None and beds != want["bedrooms"]:
        out.append(f"{beds} bedrooms, {want['bedrooms']} asked for")
    if want.get("bathrooms") is not None and baths < want["bathrooms"]:
        out.append(f"{baths} bathrooms, {want['bathrooms']} asked for")
    if want.get("floors") is not None and len([f for f in floors if f >= 1]) != want["floors"]:
        out.append(f"{len([f for f in floors if f >= 1])} floors, {want['floors']} asked for")
    if want.get("area_m2"):
        area = sum(r["width"] * r["height"] for r in ground_up if r.get("kind") not in OPEN_AIR) / (U * U)
        if not 0.75 * want["area_m2"] <= area <= 1.3 * want["area_m2"]:
            out.append(f"{area:.0f} m² built, about {want['area_m2']:.0f} m² asked for")
    for kind in want.get("kinds", ()):
        if not any(r.get("kind") == kind or kind in (r.get("name") or "").lower() for r in ground_up):
            out.append(f"no {kind} though one was asked for")
    return out


def _stair_mid(s):
    a = math.radians(s.get("angle") or 0)
    return s["left"] + s["width"] / 2 * math.cos(a), s["top"] + s["width"] / 2 * math.sin(a)


def clear_doorways(elements: list[dict]) -> tuple[list[dict], int]:
    """Furniture standing in a doorway (often after a patio or balcony door was added beside it) slides
    along its wall until the doorway is clear, staying in its room and off other pieces; a piece with
    nowhere to go is left out. Returns (elements, pieces moved or removed)."""
    els = [dict(e) for e in elements]
    fixed = 0
    by_floor = defaultdict(list)
    for e in els:
        by_floor[int(e.get("floor") or 1)].append(e)
    drop = set()
    for f, fl_els in by_floor.items():
        rooms = [e for e in fl_els if e["type"] == "room" and e.get("kind") not in NOT_A_ROOM]
        doors = [e for e in fl_els if e["type"] == "door" and not e.get("garage")]
        cores = []
        for d in doors:
            ax, ay, bx, by = _line(d)
            cores.append((min(ax, bx) + 3, min(ay, by) - 0.5 * U, max(ax, bx) - 3, max(ay, by) + 0.5 * U) if abs(ay - by) < 1
                         else (min(ax, bx) - 0.5 * U, min(ay, by) + 3, max(ax, bx) + 0.5 * U, max(ay, by) - 3))
        hard = [e for e in fl_els if is_furniture(e) and e["type"] not in SOFT and e["type"] != "furniture_car"]

        def ok(e, box):
            home = _room_at((box[0] + box[2]) / 2, (box[1] + box[3]) / 2, rooms)
            if not home:
                return False
            R = rbox(home)
            if box[0] < R[0] - 1 or box[1] < R[1] - 1 or box[2] > R[2] + 1 or box[3] > R[3] + 1:
                return False
            if any(boxes_clash(box, c, 2) for c in cores):
                return False
            return not any(o is not e and id(o) not in drop and boxes_clash(box, fbox(o), 2) for o in hard)

        for e in hard:
            box = fbox(e)
            if not any(boxes_clash(box, c, 2) for c in cores):
                continue
            moved = False
            for k in range(1, 15):
                for sgn in (1, -1):
                    for dx, dy in ((sgn * k * 0.25 * U, 0), (0, sgn * k * 0.25 * U)):
                        nb = (box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy)
                        if ok(e, nb):
                            e["left"] += dx
                            e["top"] += dy
                            moved = True
                            break
                    if moved:
                        break
                if moved:
                    break
            if not moved:
                drop.add(id(e))
            fixed += 1
    return [e for e in els if id(e) not in drop], fixed
