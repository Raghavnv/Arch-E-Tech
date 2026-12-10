"""
The house as a Blender scene, worked out in plain Python (no bpy), so it can be tested and reused.

`build_scene(payload)` turns a plan (the app's element list, 20 units = 1 m, y down the page) plus the
finishes the client resolved (floor and wall colours, furniture part lists, scanned textures) into a
scene description in metres that `build_house.py` turns into objects inside Blender:

    walls       straight runs with their solid pieces (openings cut out), thickness, both faces' finishes,
                and which face looks outdoors
    openings    doors and windows on their wall, with frames, leaves, glass, curtains
    rooms       floor plates and ceilings, the floor finish, ceiling design and light
    slabs       the slab over every storey (stair openings cut out)
    furniture   every piece with its parts (boxes and cylinders) placed in the room
    stairs, railings, site (lawn, path, trees), roof parapets
    cameras     a photographer's corner view of every room, the front of the house, an aerial
    walkthrough timed keyframes (position and where the eye looks) from the street through the front
                door and round the rooms, and an orbit of the outside

Plan x stays Blender X; plan y (down the page) becomes -Y, so the plan reads the right way round seen
from above. Everything here stays in plan axes (x, y down); the Blender script flips y as it builds.
"""
from __future__ import annotations

import math
import random

M = 0.05                  # plan units to metres
WALL_H = 3.0
STOREY = 3.2              # 3.0 m walls + 0.2 m slab
SLAB = 0.2
DOOR_H = 2.2
SILL_H = 0.9
HEAD_H = 2.2
EYE = 1.6
WALK_SPEED = 0.85         # m/s, an unhurried estate-agent walk
OUTDOOR = {"patio", "terrace", "deck", "balcony", "ramp", "parking", "garden", "courtyard"}
PEEK = {"bathroom", "toilet", "wc", "closet", "utility", "store", "pooja", "laundry", "powder", "pump"}
WET = {"bathroom", "toilet", "wc", "powder", "utility", "laundry"}

# floor finishes the client has no colour for (older plans): a sensible default by room
DEFAULT_FLOOR = {"bathroom": "vitrified_grey", "kitchen": "vitrified", "utility": "vitrified_grey",
                 "balcony": "terracotta", "patio": "kota", "terrace": "terracotta", "deck": "teak",
                 "parking": "concrete", "ramp": "concrete"}


# --------------------------------------------------------------------------------------------
# small geometry helpers (plan axes, metres)
# --------------------------------------------------------------------------------------------
def _f(v, d=0.0):
    try:
        v = float(v)
        return v if math.isfinite(v) else d
    except (TypeError, ValueError):
        return d


def seg_of(el):
    """(x0, y0, ux, uy, L) of a line-like element: walls, doors, windows, railings, furniture, stairs."""
    a = math.radians(_f(el.get("angle")))
    return _f(el.get("left")) * M, _f(el.get("top")) * M, math.cos(a), math.sin(a), _f(el.get("width")) * M


def room_rect(r):
    """A room's rectangle (x0, y0, x1, y1). Rooms are stored axis-aligned: left..left+width, top±height/2."""
    x0 = _f(r.get("left")) * M
    yc = _f(r.get("top")) * M
    w = abs(_f(r.get("width"))) * M
    h = abs(_f(r.get("height"))) * M
    return (x0, yc - h / 2, x0 + w, yc + h / 2)


def inside(rect, x, y, pad=0.0):
    return rect[0] - pad < x < rect[2] + pad and rect[1] - pad < y < rect[3] + pad


def rect_minus(rect, hole):
    """rect with an axis-aligned hole cut out, as up to four rectangles (for slabs with stair openings)."""
    x0, y0, x1, y1 = rect
    hx0, hy0, hx1, hy1 = max(x0, hole[0]), max(y0, hole[1]), min(x1, hole[2]), min(y1, hole[3])
    if hx1 - hx0 <= 1e-6 or hy1 - hy0 <= 1e-6:
        return [rect]
    out = [(x0, y0, x1, hy0), (x0, hy1, x1, y1), (x0, hy0, hx0, hy1), (hx1, hy0, x1, hy1)]
    return [r for r in out if r[2] - r[0] > 0.02 and r[3] - r[1] > 0.02]


def floor_z(level: int, plinth: float) -> float:
    """Height of a storey's finished floor. Level 1 is ground, -1 the basement."""
    if level < 0:
        return -STOREY + plinth * 0
    return plinth + (level - 1) * STOREY


def _level(el):
    try:
        return int(el.get("floor") or 1)
    except (TypeError, ValueError):
        return 1


# --------------------------------------------------------------------------------------------
# materials
# --------------------------------------------------------------------------------------------
def classify_material(mat_id: str | None, color: str | None = None) -> dict:
    """What kind of surface a finish id is, so Blender can build a believable shader for it."""
    mid = (mat_id or "").lower()
    if not mid or mid.startswith("#"):
        return {"kind": "paint", "color": mat_id if mid.startswith("#") else (color or "#f1efea"), "rough": 0.85}
    if mid.startswith("scan_"):
        return {"kind": "image", "id": mat_id, "color": color or "#b8b0a4", "rough": 0.5}
    table = [
        (("herringbone", "chevron"), "parquet", 0.45),
        (("oak", "walnut", "teak", "wood", "pine", "ebony", "reclaimed", "fluted", "slats"), "wood", 0.5),
        (("marble",), "marble", 0.12),
        (("granite", "terrazzo"), "terrazzo", 0.2),
        (("concrete", "kota", "slate"), "concrete", 0.35),
        (("brick", "stacked", "clad"), "brick", 0.85),
        (("wp_",), "wallpaper", 0.7),
        (("vitrified", "mosaic", "hexagon", "checker", "moroccan", "athangudi", "subway", "terracotta"), "tile", 0.25),
        (("plaster", "sage", "mat_"), "paint", 0.85),
    ]
    for keys, kind, rough in table:
        if any(k in mid for k in keys):
            out = {"kind": kind, "id": mat_id, "color": color or "#c8b8a0", "rough": rough}
            if "herringbone" in mid or "chevron" in mid:
                out["pattern"] = "herringbone"
            if "checker" in mid:
                out["pattern"] = "checker"
            if "hexagon" in mid:
                out["pattern"] = "hex"
            if mid.endswith("_v") or "fluted" in mid or "slats" in mid:
                out["vertical"] = True
            return out
    return {"kind": "paint", "id": mat_id, "color": color or "#ece8e1", "rough": 0.8}


# --------------------------------------------------------------------------------------------
# the scene
# --------------------------------------------------------------------------------------------
def _openings_for(walls, ops):
    """Doors and windows onto the nearest wall they lie along (as Canvas3D does)."""
    claimed = set()
    for w in walls:
        w["openings"] = []
    for i, op in enumerate(ops):
        ox, oy, oux, ouy, oL = seg_of(op)
        cx, cy = ox + oux * oL / 2, oy + ouy * oL / 2
        best = None
        for w in walls:
            if w["level"] != _level(op):
                continue
            vx, vy = cx - w["x0"], cy - w["y0"]
            s = vx * w["ux"] + vy * w["uy"]
            perp = abs(vx * w["nx"] + vy * w["ny"])
            diff = abs((_f(op.get("angle")) - w["angle"]) % 180)
            diff = min(diff, 180 - diff)
            if perp < 0.8 and -0.05 <= s <= w["L"] + 0.05 and diff < 35:
                if best is None or perp < best[0]:
                    best = (perp, w, s)
        if not best:
            continue
        _, w, s = best
        claimed.add(i)
        s0, s1 = max(0.0, s - oL / 2), min(w["L"], s + oL / 2)
        if s1 - s0 < 0.1:
            continue
        kind = op.get("type")
        rec = {"type": kind, "id": op.get("id") or f"{kind}_{i}", "s0": round(s0, 4), "s1": round(s1, 4),
               "frame": op.get("frame") or ("teak" if kind == "door" else "black"),
               "treatment": op.get("treatment"), "fabric": op.get("fabric"),
               "swing": op.get("swing", 1), "hinge": op.get("hinge", -1),
               "garage": bool(op.get("garage")), "z0": 0.0 if kind == "door" else SILL_H,
               "z1": (2.5 if op.get("garage") else DOOR_H) if kind == "door" else HEAD_H}
        w["openings"].append(rec)
    for w in walls:
        w["openings"].sort(key=lambda o: o["s0"])
        # overlapping openings (bad data) would leave negative wall pieces: merge them
        merged = []
        for o in w["openings"]:
            if merged and o["s0"] < merged[-1]["s1"]:
                merged[-1]["s1"] = max(merged[-1]["s1"], o["s1"])
                continue
            merged.append(o)
        w["openings"] = merged
    return claimed


def door_leaf(w, o, open_deg=85.0):
    """Where a door's leaf stands, swung open: its hinge point, the direction it runs from the hinge,
    and its length (a wide outside door is a pair of glass leaves, each half the width)."""
    jw = 0.06
    L = o["s1"] - o["s0"]
    leaf_w = L - 2 * jw
    if leaf_w < 0.4 or o.get("garage"):
        return None
    outdoorish = bool(w.get("exterior")) and leaf_w > 1.3
    hinge_s = o["s0"] + jw if (o.get("hinge") or -1) < 0 else o["s1"] - jw
    dir_s = 1 if hinge_s < (o["s0"] + o["s1"]) / 2 else -1
    swing = 1 if (o.get("swing") or 1) > 0 else -1
    a = math.radians(open_deg)
    ax = w["ux"] * dir_s * math.cos(a) + w["nx"] * swing * math.sin(a)
    ay = w["uy"] * dir_s * math.cos(a) + w["ny"] * swing * math.sin(a)
    return {"hx": w["x0"] + w["ux"] * hinge_s + w["nx"] * swing * 0.03,
            "hy": w["y0"] + w["uy"] * hinge_s + w["ny"] * swing * 0.03,
            "ax": ax, "ay": ay, "len": leaf_w * (0.5 if outdoorish else 1.0), "glass": outdoorish}


def _seg_dist(px, py, ax, ay, bx, by):
    vx, vy = bx - ax, by - ay
    L2 = vx * vx + vy * vy or 1e-9
    t = max(0.0, min(1.0, ((px - ax) * vx + (py - ay) * vy) / L2))
    return math.hypot(px - (ax + vx * t), py - (ay + vy * t))


def _solid_pieces(w, top):
    """The wall's solid boxes as (s0, s1, z0, z1): full height between openings, sill and header at windows,
    header over doors."""
    pieces, at = [], 0.0
    for o in w["openings"]:
        if o["s0"] > at + 1e-3:
            pieces.append((at, o["s0"], 0.0, top))
        if o["type"] == "window":
            pieces.append((o["s0"], o["s1"], 0.0, o["z0"]))
        pieces.append((o["s0"], o["s1"], o["z1"], top))
        at = o["s1"]
    if w["L"] > at + 1e-3:
        pieces.append((at, w["L"], 0.0, top))
    return [tuple(round(v, 4) for v in p) for p in pieces if p[1] - p[0] > 1e-3 and p[3] - p[2] > 1e-3]


def _side_finishes(w_el, L):
    out = {"A": [], "B": []}
    sides = w_el.get("sides") or {}
    for side in ("A", "B"):
        lst = sides.get(side) or []
        if isinstance(lst, dict):
            lst = [lst]
        for f in lst:
            if not isinstance(f, dict) or not f.get("material"):
                continue
            out[side].append({"material": f["material"], "isColor": bool(f.get("isColor")),
                              "from": max(0.0, _f(f.get("from"), 0.0)), "to": min(L, _f(f.get("to"), L)),
                              "z0": _f(f.get("y0"), 0.0), "z1": _f(f.get("y1"), WALL_H),
                              "facade": bool(f.get("facade"))})
    return out


def _exterior_side(w, indoor):
    """+1 when outdoors is on the wall's +n side, -1 on the -n side, 0 for an inside wall. Sampled at a few
    points along it, so a wall that is half inside (an L's re-entrant corner) still finds its outside."""
    plus = minus = 0
    for k in (0.15, 0.5, 0.85):
        px, py = w["x0"] + w["ux"] * w["L"] * k, w["y0"] + w["uy"] * w["L"] * k
        a = any(inside(r, px + w["nx"] * 0.5, py + w["ny"] * 0.5) for r in indoor)
        b = any(inside(r, px - w["nx"] * 0.5, py - w["ny"] * 0.5) for r in indoor)
        if a and not b:
            minus += 1
        elif b and not a:
            plus += 1
    if plus > minus:
        return 1
    if minus > plus:
        return -1
    return 0


def _furniture(el, catalog, idx):
    item = catalog.get(el.get("type")) or {}
    x0, y0, ux, uy, L = seg_of(el)
    w = L if L > 0 else _f(item.get("w"), 1.0)
    d = abs(_f(el.get("height"))) * M or _f(item.get("d"), 0.6)
    h = _f(item.get("h"), 0.8)
    if el.get("type") == "furniture_rug":
        h = 0.02
    cx, cy = x0 + ux * w / 2, y0 + uy * w / 2
    return {"id": el.get("id") or f"f{idx}", "type": el.get("type"), "level": _level(el),
            "cx": round(cx, 4), "cy": round(cy, 4), "w": round(w, 4), "d": round(d, 4), "h": round(h, 4),
            "angle": round(math.radians(_f(el.get("angle"))), 5),
            "color": el.get("color"), "parts": item.get("parts") or [], "name": item.get("name") or "",
            "decor": bool(el.get("decor"))}


def _stairs(el, plinth):
    x0, y0, ux, uy, L = seg_of(el)
    W = max(abs(_f(el.get("height"))) * M, 0.9)
    L = max(L, 1.2)
    lvl = _level(el)
    return {"level": lvl, "x0": x0, "y0": y0, "ux": ux, "uy": uy, "L": L, "W": W,
            "z0": floor_z(lvl, plinth), "rise": STOREY, "arrival": bool(el.get("arrival"))}


def _stair_rect(st):
    """Axis-aligned bounds of a flight's footprint (its width lies on the +n side of the drawn line, centred)."""
    nx, ny = -st["uy"], st["ux"]
    pts = []
    for s in (0, st["L"]):
        for t in (-st["W"] / 2, st["W"] / 2):
            pts.append((st["x0"] + st["ux"] * s + nx * t, st["y0"] + st["uy"] * s + ny * t))
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return (min(xs), min(ys), max(xs), max(ys))


def build_scene(payload: dict) -> dict:
    els = [e for e in (payload.get("elements") or []) if isinstance(e, dict) and e.get("type")]
    catalog = payload.get("catalog") or {}
    floors_lib = payload.get("floors") or {}          # floor finish id -> {color, rough}
    walls_lib = payload.get("wall_finishes") or {}    # wall finish id -> {color}
    facade = payload.get("facade") or {}
    plinth = 0.45
    for e in els:
        if e.get("type") == "room" and e.get("plinth_m"):
            plinth = max(plinth, _f(e.get("plinth_m"), 0.45))

    rooms = []
    for i, r in enumerate(e for e in els if e["type"] == "room"):
        if r.get("kind") == "ramp":
            continue
        rect = room_rect(r)
        if rect[2] - rect[0] < 0.3 or rect[3] - rect[1] < 0.3:
            continue
        kind = (r.get("kind") or "room").lower()
        fid = r.get("flooring") or DEFAULT_FLOOR.get(kind, "oak" if kind in ("bedroom", "master_bedroom", "study") else "vitrified")
        lib = floors_lib.get(fid) or {}
        ceil = r.get("ceiling") if isinstance(r.get("ceiling"), dict) else {}
        rooms.append({"id": r.get("id") or f"room_{i}", "name": r.get("name") or kind.replace("_", " ").title(),
                      "kind": kind, "level": _level(r), "rect": tuple(round(v, 4) for v in rect),
                      "outdoor": kind in OUTDOOR,
                      "floor": {**classify_material(fid, lib.get("color")), **({"rough": lib["rough"]} if "rough" in lib else {})},
                      "ceiling": {"style": ceil.get("style") or "plain", "light": ceil.get("light") or "flush",
                                  "color": ceil.get("color") or "#f4f2ee"}})

    levels = sorted({r["level"] for r in rooms} | {_level(e) for e in els if e["type"] == "wall"}) or [1]
    top_level = max(levels)
    indoor_by_level = {lv: [r["rect"] for r in rooms if r["level"] == lv and not r["outdoor"]] for lv in levels}

    walls = []
    for i, w in enumerate(e for e in els if e["type"] == "wall"):
        x0, y0, ux, uy, L = seg_of(w)
        if L < 0.05:
            continue
        walls.append({"id": w.get("id") or f"wall_{i}", "level": _level(w), "x0": x0, "y0": y0, "ux": ux, "uy": uy,
                      "nx": -uy, "ny": ux, "L": L, "angle": _f(w.get("angle")),
                      "t": max(abs(_f(w.get("height"), 8)) * M, 0.15),
                      "material": w.get("material") or "#f1efea", "isColor": bool(w.get("isColor", True)),
                      "sides": _side_finishes(w, L)})
    ops = [e for e in els if e["type"] in ("door", "window")]
    _openings_for(walls, ops)
    for w in walls:
        w["exterior"] = _exterior_side(w, indoor_by_level.get(w["level"], []))
        for o in w["openings"]:
            if o["type"] == "door":
                o["leaf"] = door_leaf(w, o)
        top = WALL_H if w["level"] < top_level or not w["exterior"] else WALL_H
        w["pieces"] = _solid_pieces(w, top)
        w["z"] = floor_z(w["level"], plinth)
        # the roof's parapet: outside walls of the top storey (and of lower storeys where nothing is above)
        above = indoor_by_level.get(w["level"] + 1, [])
        mid = (w["x0"] + w["ux"] * w["L"] / 2, w["y0"] + w["uy"] * w["L"] / 2)
        w["parapet"] = bool(w["exterior"]) and not any(inside(r, *mid, pad=0.3) for r in above) and w["level"] >= 1
        for side in ("A", "B"):
            for f in w["sides"][side]:
                f["finish"] = classify_material(f["material"], (walls_lib.get(f["material"]) or {}).get("color"))
        w["finish"] = classify_material(w["material"], (walls_lib.get(w["material"]) or {}).get("color"))

    stairs = [_stairs(e, plinth) for e in els if e["type"] == "stairs"]
    holes_by_level = {}
    for st in stairs:
        if not st["arrival"]:
            holes_by_level.setdefault(st["level"] + 1, []).append(_stair_rect(st))

    # slabs: the floor plate of every storey above the ground (with stair openings) and the roof
    slabs = []
    for lv in levels:
        for r in rooms:
            if r["level"] != lv:
                continue
            if lv >= 2 or lv < 0:
                parts = [r["rect"]]
                for hole in holes_by_level.get(lv, []):
                    parts = [p for q in parts for p in rect_minus(q, hole)]
                for p in parts:
                    slabs.append({"rect": p, "z": floor_z(lv, plinth) - SLAB, "t": SLAB, "kind": "floor"})
            if not r["outdoor"]:
                over = [q for q in rooms if q["level"] == lv + 1]
                roofed = [r["rect"]]
                # where a room of the storey above sits on top, that storey's floor plate is the ceiling
                for q in over:
                    roofed = [p for z in roofed for p in rect_minus(z, q["rect"])]
                for p in roofed:
                    slabs.append({"rect": p, "z": floor_z(lv, plinth) + WALL_H, "t": SLAB, "kind": "roof"})

    furniture = [_furniture(e, catalog, i) for i, e in enumerate(els) if str(e.get("type", "")).startswith("furniture_")]
    railings = []
    for e in els:
        if e["type"] != "railing":
            continue
        x0, y0, ux, uy, L = seg_of(e)
        if L > 0.05:
            railings.append({"level": _level(e), "a": (x0, y0), "b": (x0 + ux * L, y0 + uy * L),
                             "style": facade.get("railing") or "glass"})

    bounds = _bounds(rooms, walls)
    front = _front_door(walls, rooms, bounds)
    scene = {
        "version": 1, "name": payload.get("name") or "House", "plinth": plinth, "storey": STOREY,
        "wall_h": WALL_H, "levels": levels, "top_level": top_level,
        "rooms": rooms, "walls": walls, "slabs": slabs, "stairs": stairs, "furniture": furniture,
        "railings": railings, "bounds": bounds, "front": front,
        "facade": {"paint": facade.get("paint") or "#ece7de", "parapet": facade.get("parapet") or "#d8d1c6",
                   "trim": facade.get("trim") or "#2f2b27", "accent": facade.get("accent")},
        "textures": payload.get("textures") or {},
        "render": payload.get("render") or {},
    }
    scene["site"] = _site(scene, payload.get("site") or {})
    scene["cameras"] = room_cameras(scene) + exterior_cameras(scene)
    scene["walkthrough"] = walkthrough(scene)
    scene["orbit"] = orbit(scene)
    return scene


def _bounds(rooms, walls):
    xs, ys = [], []
    for r in rooms:
        xs += [r["rect"][0], r["rect"][2]]
        ys += [r["rect"][1], r["rect"][3]]
    for w in walls:
        xs += [w["x0"], w["x0"] + w["ux"] * w["L"]]
        ys += [w["y0"], w["y0"] + w["uy"] * w["L"]]
    if not xs:
        return {"x0": 0, "y0": 0, "x1": 10, "y1": 10, "cx": 5, "cy": 5, "size": 10}
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    return {"x0": x0, "y0": y0, "x1": x1, "y1": y1, "cx": (x0 + x1) / 2, "cy": (y0 + y1) / 2,
            "size": max(x1 - x0, y1 - y0, 4.0)}


def _front_door(walls, rooms, bounds):
    """The main entrance: a ground-floor door with a room on one side and the outdoors on the other.
    Prefers a living room, hall or foyer; returns its centre, the outward normal and the room behind it."""
    best = None
    indoor = [r for r in rooms if r["level"] == 1 and not r["outdoor"]]
    for w in walls:
        if w["level"] != 1:
            continue
        for o in w["openings"]:
            if o["type"] != "door" or o.get("garage"):
                continue
            s = (o["s0"] + o["s1"]) / 2
            px, py = w["x0"] + w["ux"] * s, w["y0"] + w["uy"] * s
            pa = (px + w["nx"] * 0.6, py + w["ny"] * 0.6)
            pb = (px - w["nx"] * 0.6, py - w["ny"] * 0.6)
            ra = next((r for r in indoor if inside(r["rect"], *pa)), None)
            rb = next((r for r in indoor if inside(r["rect"], *pb)), None)
            if (ra is None) == (rb is None):
                continue
            room = ra or rb
            out = (-w["nx"], -w["ny"]) if ra else (w["nx"], w["ny"])
            score = {"living": 3, "foyer": 4, "hallway": 2, "lounge": 2, "dining": 1}.get(room["kind"], 0)
            if best is None or score > best[0]:
                best = (score, {"x": px, "y": py, "out": out, "room": room["id"], "width": o["s1"] - o["s0"]})
    if best:
        return best[1]
    # no door to the outside: the middle of the side nearest the bottom of the page
    return {"x": bounds["cx"], "y": bounds["y1"], "out": (0.0, 1.0), "room": None, "width": 1.0}


def _site(scene, site):
    b = scene["bounds"]
    plot = site.get("plot_m") if isinstance(site.get("plot_m"), (list, tuple)) else None
    margin = 4.0
    if plot and len(plot) == 2:
        pw, pd = _f(plot[0]), _f(plot[1])
        mx = max(1.0, (pw - (b["x1"] - b["x0"])) / 2)
        my = max(1.0, (pd - (b["y1"] - b["y0"])) / 2)
    else:
        mx = my = margin
    lot = (b["x0"] - mx, b["y0"] - my, b["x1"] + mx, b["y1"] + my)
    fr = scene["front"]
    path_end = (fr["x"] + fr["out"][0] * 12, fr["y"] + fr["out"][1] * 12)
    rnd = random.Random(int(abs(b["x1"] * 1000 + b["y1"] * 7)) or 1)
    trees = []
    for k in range(9):
        side = k % 4
        t = rnd.uniform(0.1, 0.9)
        off = rnd.uniform(2.5, 6.0)
        if side == 0:
            p = (lot[0] - off, lot[1] + (lot[3] - lot[1]) * t)
        elif side == 1:
            p = (lot[2] + off, lot[1] + (lot[3] - lot[1]) * t)
        elif side == 2:
            p = (lot[0] + (lot[2] - lot[0]) * t, lot[1] - off)
        else:
            p = (lot[0] + (lot[2] - lot[0]) * t, lot[3] + off)
        # keep the view of the front door clear
        if math.hypot(p[0] - path_end[0], p[1] - path_end[1]) < 6:
            continue
        trees.append({"x": p[0], "y": p[1], "h": rnd.uniform(5, 9), "r": rnd.uniform(1.6, 2.8), "seed": rnd.randint(1, 999)})
    return {"lot": lot, "path": [(fr["x"], fr["y"]), path_end], "trees": trees,
            "compound": site.get("compound") or None}


# --------------------------------------------------------------------------------------------
# cameras
# --------------------------------------------------------------------------------------------
def _blocked(scene, level, x, y, r=0.35):
    """Whether a camera standing at (x, y) would be inside or pressed against something: furniture (kitchen
    runs count to the ceiling, their wall units hang at eye height), a flight of stairs, or an open door leaf."""
    for f in scene["furniture"]:
        if f["level"] != level or f["type"] in ("furniture_rug", "furniture_wall_art"):
            continue
        if f["h"] < 0.45 and f["type"] != "furniture_kitchen":
            continue
        c, s_ = math.cos(f["angle"]), math.sin(f["angle"])
        dx, dy = x - f["cx"], y - f["cy"]
        u, v = dx * c + dy * s_, -dx * s_ + dy * c
        if abs(u) < f["w"] / 2 + r and abs(v) < f["d"] / 2 + r:
            return True
    for st in scene["stairs"]:
        if st["level"] in (level, level - 1):
            sr = _stair_rect(st)
            if inside(sr, x, y, pad=r):
                return True
    for w in scene["walls"]:
        if w["level"] != level:
            continue
        for o in w["openings"]:
            lf = o.get("leaf")
            if lf and _seg_dist(x, y, lf["hx"], lf["hy"], lf["hx"] + lf["ax"] * lf["len"],
                                lf["hy"] + lf["ay"] * lf["len"]) < r + 0.15:
                return True
    return False


def _segs_cross(a, b, c, d):
    def orient(p, q, r):
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    o1, o2, o3, o4 = orient(a, b, c), orient(a, b, d), orient(c, d, a), orient(c, d, b)
    return (o1 > 0) != (o2 > 0) and (o3 > 0) != (o4 > 0)


def _view_blocked(scene, level, x, y, tx, ty, reach=2.2, half_fov=0.55):
    """Whether something tall stands in the first couple of metres of the view: an open door leaf or a
    tall piece (a wardrobe, a fridge) right in front of the lens fills the picture."""
    base = math.atan2(ty - y, tx - x)
    rays = []
    for da in (-half_fov, -half_fov / 2, 0.0, half_fov / 2, half_fov):
        a = base + da
        rays.append(((x, y), (x + math.cos(a) * reach, y + math.sin(a) * reach)))
    obstacles = []
    for w in scene["walls"]:
        if w["level"] != level:
            continue
        for o in w["openings"]:
            lf = o.get("leaf")
            if lf and not lf["glass"]:
                obstacles.append(((lf["hx"], lf["hy"]), (lf["hx"] + lf["ax"] * lf["len"], lf["hy"] + lf["ay"] * lf["len"])))
    for f in scene["furniture"]:
        if f["level"] != level or f["h"] < 1.4:
            continue
        c, s_ = math.cos(f["angle"]), math.sin(f["angle"])
        hw, hd = f["w"] / 2, f["d"] / 2
        pts = [(f["cx"] + c * u - s_ * v, f["cy"] + s_ * u + c * v) for u, v in ((-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd))]
        obstacles += [(pts[i], pts[(i + 1) % 4]) for i in range(4)]
    hits = sum(1 for ray in rays if any(_segs_cross(ray[0], ray[1], a, b) for a, b in obstacles))
    return hits >= 2


def _windows_of(scene, room):
    """Window centres on the walls round a room (plan axes)."""
    out = []
    x0, y0, x1, y1 = room["rect"]
    for w in scene["walls"]:
        if w["level"] != room["level"]:
            continue
        for o in w["openings"]:
            if o["type"] != "window":
                continue
            s = (o["s0"] + o["s1"]) / 2
            px, py = w["x0"] + w["ux"] * s, w["y0"] + w["uy"] * s
            if x0 - 0.3 <= px <= x1 + 0.3 and y0 - 0.3 <= py <= y1 + 0.3:
                out.append((px, py))
    return out


def room_cameras(scene):
    """A photographer's view of every room: from the corner that sees the most of it, the window to one side
    rather than straight into the lens, at chest height, with a wide lens sized to the room."""
    cams = []
    for r in scene["rooms"]:
        if r["kind"] in ("ramp", "parking"):
            continue
        x0, y0, x1, y1 = r["rect"]
        w, d = x1 - x0, y1 - y0
        inset = min(0.45, w / 4, d / 4)
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        wins = _windows_of(scene, r)
        doors = [(w["x0"] + w["ux"] * (o["s0"] + o["s1"]) / 2, w["y0"] + w["uy"] * (o["s0"] + o["s1"]) / 2, o["s1"] - o["s0"])
                 for w in scene["walls"] if w["level"] == r["level"] for o in w["openings"] if o["type"] == "door"]
        best = None
        spots = [(sx * (w / 2 - inset), sy * (d / 2 - inset), -sx * w * 0.25, -sy * d * 0.25, 0)
                 for sx in (-1, 1) for sy in (-1, 1)]
        spots += [(0, sy * (d / 2 - inset), 0, -sy * d * 0.3, 1) for sy in (-1, 1)]
        spots += [(sx * (w / 2 - inset), 0, -sx * w * 0.3, 0, 1) for sx in (-1, 1)]
        for ox, oy, lx, ly, mid in spots:
            for pull in (0.0, 0.15, 0.3, 0.45):
                px, py = cx + ox * (1 - pull), cy + oy * (1 - pull)
                tx, ty = cx + lx, cy + ly
                if _blocked(scene, r["level"], px, py) or _view_blocked(scene, r["level"], px, py, tx, ty):
                    continue
                # corners show two walls (a better picture); the further back, the more of the room
                score = -0.6 * mid - 2.0 * pull
                for wx, wy in wins:
                    # a window in view but off to the side is best; straight into it washes the picture out
                    vx, vy = wx - px, wy - py
                    lx2, ly2 = tx - px, ty - py
                    cos = (vx * lx2 + vy * ly2) / (math.hypot(vx, vy) * math.hypot(lx2, ly2) + 1e-9)
                    score += 1.0 if 0.2 < cos < 0.85 else (0.3 if cos <= 0.2 else -0.4)
                if best is None or score > best[0]:
                    best = (score, px, py, tx, ty)
                break
        if best is None:                 # nowhere clear: the middle of the room, looking along it
            best = (0, cx - w * 0.1, cy - d * 0.1, cx + w * 0.4, cy + d * 0.4)
        _, px, py, tx, ty = best
        z = floor_z(r["level"], scene["plinth"])
        lens = 14 if max(w, d) < 3.2 else 16 if max(w, d) < 4.5 else 18
        if r["outdoor"]:
            lens = 20
        cams.append({"name": f"room_{r['id']}", "label": r["name"], "kind": "room", "room": r["id"],
                     "level": r["level"], "pos": (px, py, z + (1.35 if r["kind"] not in WET else 1.5)),
                     "target": (tx, ty, z + 1.05), "lens": lens})
    return cams


def exterior_cameras(scene):
    b, fr = scene["bounds"], scene["front"]
    ox, oy = fr["out"]
    span = b["size"]
    top = scene["plinth"] + scene["top_level"] * STOREY
    dist = span * 1.35 + 6
    # three-quarter view of the front: step back along the door's outward normal and to one side
    side = (-oy, ox)
    hero = (b["cx"] + ox * dist + side[0] * span * 0.55, b["cy"] + oy * dist + side[1] * span * 0.55, 1.65)
    aerial = (b["cx"] + ox * dist * 0.9 - side[0] * span * 0.7, b["cy"] + oy * dist * 0.9 - side[1] * span * 0.7,
              top + span * 0.9)
    return [
        {"name": "exterior_front", "label": "Front of the house", "kind": "exterior", "pos": hero,
         "target": (b["cx"], b["cy"], top * 0.42), "lens": 28},
        {"name": "exterior_aerial", "label": "Aerial view", "kind": "exterior", "pos": aerial,
         "target": (b["cx"], b["cy"], top * 0.3), "lens": 32},
        {"name": "exterior_dusk", "label": "Front at dusk", "kind": "exterior", "night": True, "pos": hero,
         "target": (b["cx"], b["cy"], top * 0.42), "lens": 28},
    ]


# --------------------------------------------------------------------------------------------
# walkthrough
# --------------------------------------------------------------------------------------------
def door_links(scene, level=1):
    """Every door on a storey with the rooms either side of it: (door point, normal, room a, room b).
    A room is None outdoors."""
    rooms = [r for r in scene["rooms"] if r["level"] == level]
    links = []
    for w in scene["walls"]:
        if w["level"] != level:
            continue
        for o in w["openings"]:
            if o["type"] != "door":
                continue
            s = (o["s0"] + o["s1"]) / 2
            px, py = w["x0"] + w["ux"] * s, w["y0"] + w["uy"] * s
            ra = next((r for r in rooms if inside(r["rect"], px + w["nx"] * 0.6, py + w["ny"] * 0.6)), None)
            rb = next((r for r in rooms if inside(r["rect"], px - w["nx"] * 0.6, py - w["ny"] * 0.6)), None)
            if ra is rb:
                continue
            links.append({"p": (px, py), "n": (w["nx"], w["ny"]), "a": ra and ra["id"], "b": rb and rb["id"]})
    # open-plan neighbours (no wall between them) link through their shared edge
    for i, r in enumerate(rooms):
        for q in rooms[i + 1:]:
            shared = _shared_open_edge(scene, r, q)
            if shared:
                links.append(shared)
    return links


def _shared_open_edge(scene, r, q):
    a, b = r["rect"], q["rect"]
    eps = 0.15
    for axis in ("x", "y"):
        if axis == "x":
            if abs(a[2] - b[0]) < eps or abs(b[2] - a[0]) < eps:
                x = a[2] if abs(a[2] - b[0]) < eps else a[0]
                lo, hi = max(a[1], b[1]), min(a[3], b[3])
                if hi - lo < 1.0:
                    continue
                mid = (x, (lo + hi) / 2)
                n = (1.0, 0.0) if abs(a[2] - b[0]) < eps else (-1.0, 0.0)
            else:
                continue
        else:
            if abs(a[3] - b[1]) < eps or abs(b[3] - a[1]) < eps:
                y = a[3] if abs(a[3] - b[1]) < eps else a[1]
                lo, hi = max(a[0], b[0]), min(a[2], b[2])
                if hi - lo < 1.0:
                    continue
                mid = ((lo + hi) / 2, y)
                n = (0.0, 1.0) if abs(a[3] - b[1]) < eps else (0.0, -1.0)
            else:
                continue
        if _wall_at(scene, r["level"], *mid):
            continue
        # n points from r into q
        return {"p": mid, "n": n, "a": q["id"], "b": r["id"], "open": True}
    return None


def _wall_at(scene, level, x, y):
    for w in scene["walls"]:
        if w["level"] != level:
            continue
        vx, vy = x - w["x0"], y - w["y0"]
        s = vx * w["ux"] + vy * w["uy"]
        if -0.05 <= s <= w["L"] + 0.05 and abs(vx * w["nx"] + vy * w["ny"]) < w["t"] / 2 + 0.05:
            if not any(o["s0"] - 0.05 <= s <= o["s1"] + 0.05 for o in w["openings"] if o["type"] == "door"):
                return True
    return False


def _into(link, room_id, depth, rect=None):
    """A point `depth` metres into room_id from a door, kept clear of the room's far walls."""
    sgn = 1 if link["a"] == room_id else -1
    x, y = link["p"][0] + link["n"][0] * depth * sgn, link["p"][1] + link["n"][1] * depth * sgn
    if rect:
        x, y = _clamp_in(rect, x, y)
    return (x, y)


def _clamp_in(rect, x, y, margin=0.38):
    x0, y0, x1, y1 = rect
    mx = min(margin, (x1 - x0) / 2 - 0.01)
    my = min(margin, (y1 - y0) / 2 - 0.01)
    return (min(max(x, x0 + mx), x1 - mx), min(max(y, y0 + my), y1 - my))


def clear_line(scene, level, a, b):
    """True when walking straight from a to b passes through no solid wall (doorways are open)."""
    dist = math.hypot(b[0] - a[0], b[1] - a[1])
    n = max(2, int(dist / 0.05))
    for w in scene["walls"]:
        if w["level"] != level:
            continue
        for i in range(n + 1):
            x, y = a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n
            vx, vy = x - w["x0"], y - w["y0"]
            s = vx * w["ux"] + vy * w["uy"]
            if 0 <= s <= w["L"] and abs(vx * w["nx"] + vy * w["ny"]) < w["t"] / 2:
                if not any(o["type"] == "door" and o["s0"] <= s <= o["s1"] for o in w["openings"]):
                    return False
    return True


def walkthrough(scene, level=1):
    """Timed keys for a walk from the street, in through the front door and round the rooms of a storey.

    Each key is {t, pos (x, y, z), look (x, y, z)} in plan axes. Main rooms are walked into and looked
    round; bathrooms, closets and utility rooms are looked into from their doorway. Rooms are visited
    depth-first along the doors, so the walk never jumps through a wall."""
    rooms = {r["id"]: r for r in scene["rooms"] if r["level"] == level}
    if not rooms:
        return []
    z = floor_z(level, scene["plinth"]) + EYE
    links = door_links(scene, level)
    fr = scene["front"]
    start_room = fr.get("room") if fr.get("room") in rooms else None
    if start_room is None:
        start_room = max(rooms.values(), key=lambda r: (r["kind"] == "living", (r["rect"][2] - r["rect"][0]) * (r["rect"][3] - r["rect"][1])))["id"]

    keys = []
    t = 0.0

    def center(rid):
        r = rooms[rid]["rect"]
        return ((r[0] + r[2]) / 2, (r[1] + r[3]) / 2)

    def go(p, look, hold=0.0, speed=WALK_SPEED):
        nonlocal t
        if keys:
            last = keys[-1]["pos"]
            dist = math.hypot(p[0] - last[0], p[1] - last[1])
            t += max(0.8, dist / speed)
        keys.append({"t": round(t, 3), "pos": (p[0], p[1], z), "look": (look[0], look[1], z - 0.12)})
        if hold:
            t += hold
            keys.append({"t": round(t, 3), "pos": (p[0], p[1], z), "look": (look[0], look[1], z - 0.12)})

    def look_round(rid, at):
        """Stand at `at` and turn slowly across the room: left, then right."""
        nonlocal t
        cx, cy = center(rid)
        x0, y0, x1, y1 = rooms[rid]["rect"]
        dx, dy = cx - at[0], cy - at[1]
        base = math.atan2(dy, dx)
        reach = max(x1 - x0, y1 - y0)
        for k, da in enumerate((-0.75, 0.75, 0.0)):
            a = base + da
            t += 1.8 if k else 1.4
            keys.append({"t": round(t, 3), "pos": (at[0], at[1], z),
                         "look": (at[0] + math.cos(a) * reach, at[1] + math.sin(a) * reach, z - 0.15)})

    # from the street to the door
    ox, oy = fr["out"]
    door = (fr["x"], fr["y"])
    step = (door[0] + ox * 1.2, door[1] + oy * 1.2)
    for far in (8.0, 6.0, 4.5, 3.0, 2.0):
        street = (door[0] + ox * far, door[1] + oy * far)
        if clear_line(scene, level, street, step):
            break
    go(street, door)
    go(step, (door[0] - ox * 4, door[1] - oy * 4))
    inside_pt = (door[0] - ox * 1.2, door[1] - oy * 1.2)
    if start_room in rooms:
        inside_pt = _clamp_in(rooms[start_room]["rect"], *inside_pt)
    go(inside_pt, center(start_room))

    seen = {start_room}

    def other(l, rid):
        return l["b"] if l["a"] == rid else l["a"]

    def visit(rid, entry, via=None):
        """Look at room rid from `entry` (a point just inside it, or the doorway for a room only peeked into),
        then each unseen neighbour through its door, coming back the same way each time. Every straight move
        stays inside one rectangular room, so the walk never passes through a wall."""
        r = rooms[rid]
        cx, cy = center(rid)
        order = sorted((l for l in links if rid in (l["a"], l["b"]) and other(l, rid) in rooms
                        and other(l, rid) not in seen),
                       key=lambda l: (rooms[other(l, rid)]["kind"] in PEEK, -_area(rooms[other(l, rid)])))
        if r["kind"] in PEEK and rid != start_room:
            go(entry, (cx, cy), hold=1.6)
            if not order:
                return
            # it leads on (a closet to its bathroom): step inside to reach the next door
            entry = _into(via, rid, 0.6, r["rect"]) if via else entry
            go(entry, (cx, cy))
        else:
            stand = _clamp_in(r["rect"], entry[0] + (cx - entry[0]) * 0.55, entry[1] + (cy - entry[1]) * 0.55)
            go(stand, (cx + (cx - entry[0]), cy + (cy - entry[1])))
            look_round(rid, stand)
        for l in order:
            nxt = other(l, rid)
            if nxt in seen:
                continue
            seen.add(nxt)
            exit_pt = _into(l, rid, 0.7, r["rect"])
            go(exit_pt, l["p"])
            if rooms[nxt]["kind"] in PEEK:
                visit(nxt, exit_pt, l)
                go(exit_pt, (cx, cy))
                continue
            nrect = rooms[nxt]["rect"]
            inner = _into(l, nxt, 0.9, nrect)
            go(inner, center(nxt))
            visit(nxt, inner, l)
            go(_into(l, nxt, 0.7, nrect), l["p"])
            go(exit_pt, (cx, cy))
        if r["kind"] in PEEK and rid != start_room:
            # back to where this room was stepped into, in line with its door, ready to leave the way we came
            go(entry, (cx, cy))

    visit(start_room, inside_pt)
    # finish looking back across the main room
    c = center(start_room)
    go(keys[-1]["pos"][:2], c, hold=1.5)
    return keys


def _area(r):
    x0, y0, x1, y1 = r["rect"]
    return (x1 - x0) * (y1 - y0)


def orbit(scene, seconds=12.0, steps=48):
    """A slow circle round the outside at the height of the first floor's windows."""
    b = scene["bounds"]
    top = scene["plinth"] + scene["top_level"] * STOREY
    rad = b["size"] * 0.95 + 6
    fr = scene["front"]
    start = math.atan2(fr["out"][1], fr["out"][0]) - 0.6
    keys = []
    for i in range(steps + 1):
        a = start + (i / steps) * math.pi * 1.25
        keys.append({"t": round(seconds * i / steps, 3),
                     "pos": (b["cx"] + math.cos(a) * rad, b["cy"] + math.sin(a) * rad, top * 0.55 + 2.5),
                     "look": (b["cx"], b["cy"], top * 0.35)})
    return keys
