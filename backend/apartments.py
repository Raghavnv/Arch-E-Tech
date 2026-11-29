"""
Apartment buildings: builder floors and small blocks of flats (1 to 4 flats a floor, up to 8 floors).

The building is drawn with the road at the bottom, then turned to face it:

    +--------+-----+--------+
    | flat C | stair| flat D |     the stair (and lift) core sits at the back of a lobby strip down
    |        | lift |        |     the middle; every flat's front door opens onto the lobby
    +--------+ lobby+--------+
    | flat A |     | flat B |
    +--------+-----+--------+
              road

Every flat is drawn by the normal house generator inside its slot, with its front door on the
lobby side, so the flats differ from one building to the next. Upper floors repeat the typical
floor, as real buildings do. With stilt parking the ground floor is open parking around the core.
Coordinates follow the rest of the plan (20 px = 1 m, rooms span top - height/2 .. top + height/2).
"""
from __future__ import annotations

import copy
import math
import random
import uuid

import building_rules
import floorplan_builder as fb
import layout_generator as lg
import multi_floor

U = 20
FLOOR_H = 3.0                        # floor to floor, metres
TYPES = {"1BHK": "1 bhk flat", "2BHK": "2 bhk flat", "3BHK": "3 bhk flat"}


def slot_ok(kind, w, d):
    """Whether the house generator reliably draws this flat in a w x d m slot (door on a w side).
    Measured: narrower or shallower slots fail whatever the room sizes."""
    if kind == "1BHK":
        return w >= 7 and d >= 8
    if kind == "2BHK":
        return w >= 8 and d >= 10
    return (w >= 12 and d >= 10) or (w >= 9 and d >= 16)
CORE_D = 5.0                         # depth of the stair / lift core at the back of the lobby
STAIR_ROOM_W, LIFT_W, LIFT_D = 1.5, 1.9, 2.0
CAR_W, CAR_D = 2.5, 5.0              # one parking bay


def _id(t):
    return f"{t}_{uuid.uuid4().hex[:7]}"


# --------------------------------------------------------------------------
# Moving and turning plan elements
# --------------------------------------------------------------------------
def _rbox(e):
    return e["left"], e["top"] - e["height"] / 2, e["left"] + e["width"], e["top"] + e["height"] / 2


def rotate(els, k):
    """Turn elements k quarter turns clockwise (on screen, y down) about the origin."""
    k %= 4
    if not k:
        return els
    def pt(x, y):
        for _ in range(k):
            x, y = -y, x
        return x, y
    for e in els:
        if e["type"] == "room":
            x0, y0, x1, y1 = _rbox(e)
            ax, ay = pt(x0, y0)
            bx, by = pt(x1, y1)
            x0, x1, y0, y1 = min(ax, bx), max(ax, bx), min(ay, by), max(ay, by)
            e.update(left=x0, top=(y0 + y1) / 2, width=x1 - x0, height=y1 - y0)
            continue
        e["left"], e["top"] = pt(e["left"], e["top"])
        a = ((e.get("angle") or 0) + 90 * k) % 360
        e["angle"] = a
        # lines (walls, windows, doors, railings) keep to 0 / 90 degrees: start from the other end
        if e["type"] in ("wall", "window", "door", "railing") and a in (180, 270):
            if a == 180:
                e["left"] -= e["width"]
            else:
                e["top"] -= e["width"]
            e["angle"] = a - 180
            if e["type"] == "door":
                e["swing"] = -(e.get("swing") or 1)
                e["hinge"] = -(e.get("hinge") or 1)
    return els


def shift(els, dx, dy):
    for e in els:
        e["left"] += dx
        e["top"] += dy
    return els


def bbox(els):
    bs = [_rbox(e) for e in els if e["type"] == "room"]
    return min(b[0] for b in bs), min(b[1] for b in bs), max(b[2] for b in bs), max(b[3] for b in bs)


def _wall(x0, y0, x1, y1, t=8):
    horiz = abs(y1 - y0) < 1e-6
    return {"id": _id("wall"), "type": "wall", "left": min(x0, x1) if horiz else x0, "top": y0 if horiz else min(y0, y1),
            "width": abs(x1 - x0) if horiz else abs(y1 - y0), "height": t, "angle": 0 if horiz else 90}


def _room(kind, name, x0, y0, x1, y1, **extra):
    return {"id": _id("room"), "type": "room", "kind": kind, "name": name,
            "area": round((x1 - x0) / U * (y1 - y0) / U, 1),
            "left": x0, "top": (y0 + y1) / 2, "width": x1 - x0, "height": y1 - y0, "angle": 0, **extra}


# --------------------------------------------------------------------------
# One flat
# --------------------------------------------------------------------------
def _flat(kind, slot_along, slot_across, rng, budget_s):
    """Elements of one flat drawn with its front door at the bottom (y max), inside slot_along wide by
    slot_across deep (metres), or None. Shrinks the rooms step by step until something fits."""
    site = lg.Site(width_m=slot_along, depth_m=slot_across, road="S")
    # vary how much of the slot the flat may take and whether the kitchen is open, so no two
    # buildings get the same flats
    for frac in (rng.uniform(0.72, 0.92), 0.88, 0.75):
        program = fb.build_program([], 0, TYPES[kind], max_sqm=slot_along * slot_across * frac)
        lay = lg.generate(program, rng, open_kitchen=rng.random() < 0.4, site=site, budget_s=budget_s, want=rng.choice((15, 30, 60)))
        if lay:
            return lay.elements()
    return None


# --------------------------------------------------------------------------
# The building
# --------------------------------------------------------------------------
LAYOUTS = {                           # flats in front of the lobby (road side) and behind it
    1: ([], [0]), 2: ([], [0, 1]), 3: ([0], [1, 2]), 4: ([0, 1], [2, 3]),
}


def _geometry(plot_w, plot_d, n, total_floors, lift, limits):
    sb = limits["setbacks_m"]
    front, rear, side = sb["front"], sb["rear"], sb["sides"]
    if total_floors * FLOOR_H > 15:                       # taller buildings need wider margins all round
        extra = min(3.0, 0.5 * (total_floors * FLOOR_H - 15) / 3 + 1)
        front, rear, side = max(front, 3.0), max(rear, 3.0) + extra / 2, max(side, 3.0)
    bw, bd = plot_w - 2 * side, plot_d - front - rear     # buildable, road at the bottom
    zd = 3.4 if lift else 2.0                             # lobby depth (the lift takes 2 m of it)
    core_w = 3.6 + (1.9 if lift else 0)                   # stair room (+ lift) at the lobby's east end
    n_rows = 2 if LAYOUTS[n][0] else 1
    return {"front": front, "rear": rear, "side": side, "bw": bw, "bd": bd, "zd": zd, "core_w": core_w,
            "row_d": (bd - zd) / n_rows}


def options(plot_w, plot_d, floors=4, stilt=True, city=None):
    """Which flat types fit with 1 to 4 flats a floor on this plot: {n: [types]} (empty when none)."""
    limits = building_rules.city_limits(city, plot_w * plot_d)
    total = floors + (1 if stilt else 0)
    out = {}
    for n in (1, 2, 3, 4):
        g = _geometry(plot_w, plot_d, n, total, total >= 4, limits)
        widest = max(len(r) for r in LAYOUTS[n] if r)
        w = g["bw"] / widest
        out[n] = [t for t in TYPES if g["bw"] > g["core_w"] + 2 and slot_ok(t, w, g["row_d"])]
    return out


def _flat_no(floor, pos):
    return f"{'G' if floor == 0 else floor}{pos + 1:02d}"


def generate(plot_w, plot_d, facing="S", flat_types=("2BHK", "2BHK"), floors=4, stilt=True, city=None,
             lift=None, rng=None, floor_types=None):
    """A block of flats. plot_w along the road, plot_d away from it (metres); flat_types: one per flat on
    a floor (1 to 4); floors: storeys of flats; stilt: open parking on the ground floor under them.
    Returns {elements, site, building, notes} or raises ValueError with a reason the owner can act on.

    Drawn with the road at the bottom: a lobby runs across the building (along the front with one row
    of flats, through the middle with two), with the stairs and lift at its east end. Every flat's
    front door opens onto the lobby."""
    rng = rng or random.Random()
    flat_types = [t.upper().replace(" ", "") for t in flat_types]
    if not 1 <= len(flat_types) <= 4 or any(t not in TYPES for t in flat_types):
        raise ValueError("Choose 1 to 4 flats a floor, each 1, 2 or 3 BHK.")
    floors = max(1, min(8, int(floors)))
    n = len(flat_types)
    per_floor = [[t.upper().replace(" ", "") for t in ts] for ts in (floor_types or [])][:floors]
    if any(len(ts) != n or any(t not in TYPES for t in ts) for ts in per_floor):
        raise ValueError("Every floor needs the same number of flats, each 1, 2 or 3 BHK.")
    per_floor = per_floor or [flat_types]
    per_floor += [per_floor[-1]] * (floors - len(per_floor))
    area = plot_w * plot_d
    limits = building_rules.city_limits(city, area)
    sb = limits["setbacks_m"]
    total_floors = floors + (1 if stilt else 0)
    if lift is None:
        lift = total_floors >= 4                          # NBC: a lift from ground + 3, or 15 m
    g = _geometry(plot_w, plot_d, n, total_floors, lift, limits)
    front, rear, side, bw, bd, zd, core_w, row_d = (g[k] for k in ("front", "rear", "side", "bw", "bd", "zd", "core_w", "row_d"))
    front_row, back_row = LAYOUTS[n]
    rows = [r for r in (back_row, front_row) if r]
    for row in rows:
        for pos in row:
          for flat_types in per_floor:
            if not slot_ok(flat_types[pos], bw / len(row), row_d):
                raise ValueError(f"A {flat_types[pos]} doesn't fit its share of the floor ({bw / len(row):.1f} × {row_d:.1f} m). "
                                 f"Pick smaller flats, fewer a floor, or a bigger plot.")

    W, D = bw * U, bd * U
    zy0 = row_d * U if front_row else D - zd * U          # the lobby, across the whole width
    zy1 = zy0 + zd * U
    cx0 = W - core_w * U                                  # the core: x cx0..W inside the lobby
    stair_x0 = W - 3.6 * U
    lift_front = lift and not front_row
    notes = []

    # ---- the typical floor's flats
    def make_flats(flat_types):
        flats = []                                         # (pos, kind, elements)
        budget = 0.9 if n <= 2 else 0.6
        for row, behind in ((back_row, True), (front_row, False)):
            for i, pos in enumerate(row):
                sx0, sx1 = W * i / len(row), W * (i + 1) / len(row)
                sy0, sy1 = (0, zy0) if behind else (zy1, D)
                line = zy0 if behind else zy1                  # the lobby edge its front door is on
                best = None
                for _try in range(8):
                    els = _flat(flat_types[pos], (sx1 - sx0) / U, (sy1 - sy0) / U, rng, budget)
                    if els is None:
                        break
                    if not behind:
                        rotate(els, 2)                         # door at the top, onto the lobby
                    fx0, fy0, fx1, fy1 = bbox(els)
                    shift(els, 0, (line - fy1) if behind else (line - fy0))
                    door = next((d for d in els if d["type"] == "door" and d.get("angle") == 0 and abs(d["top"] - line) <= 8), None)
                    if door is None:
                        continue
                    lo, hi = sx0 - fx0, sx1 - fx1              # shifts keeping the flat in its slot
                    d0, d1 = door["left"], door["left"] + door["width"]
                    s_lo, s_hi = max(lo, 6 - d0), min(hi, (stair_x0 if (lift_front or not behind or not lift) else cx0) - 6 - d1)   # clear of the core
                    if s_lo > s_hi:
                        best = best or (els, (lo + hi) / 2, False)
                        continue
                    best = (els, max(s_lo, min(s_hi, round((lo + hi) / 2 / 5) * 5)), True)
                    break
                if best is None:
                    raise ValueError(f"No {flat_types[pos]} layout fitted its share of the floor. Try a smaller flat type.")
                els, dx, ok = best
                shift(els, dx, 0)
                if not ok:
                    notes.append(f"One {flat_types[pos]}'s front door lands by the stairs; move it in the Studio.")
                flats.append((pos, flat_types[pos], els))
        return flats

    # ---- lobby, stairs and lift; walls round the lobby where no flat wall runs
    def core(top, ground=False):
        out = []
        if not ground:
            out.append(_room("lobby", "Lobby", 0, zy0, cx0, zy1))
        out.append(_room("staircase", "Stairs", stair_x0, zy0, W, zy1))
        out.append({"id": _id("stairs"), "type": "stairs", "left": stair_x0 + 0.2 * U, "top": (zy0 + zy1) / 2,
                    "width": multi_floor.STAIR_L, "height": multi_floor.STAIR_W, "angle": 0,
                    **({"arrival": True} if top else {})})
        if lift:
            # against the front wall when every flat is behind the lobby, so their doors can open anywhere
            ly0, ly1 = (zy1 - 2.0 * U, zy1) if lift_front else (zy0, zy0 + 2.0 * U)
            edge = ly0 if lift_front else ly1                   # the lift's open side, with its door
            out.append(_room("lift", "Lift", cx0, ly0, stair_x0, ly1))
            out.append(_room("lobby", "Lift lobby", cx0, zy0 if lift_front else ly1, stair_x0, ly0 if lift_front else zy1))
            out.append(_wall(cx0, ly0, cx0, ly1))
            out.append(_wall(stair_x0, ly0, stair_x0, ly1))
            out.append(_wall(cx0, edge, cx0 + 8, edge))
            out.append(_wall(stair_x0 - 8, edge, stair_x0, edge))
            out.append({"id": _id("door"), "type": "door", "left": cx0 + 8, "top": edge, "width": stair_x0 - cx0 - 16,
                        "height": 5, "angle": 0, "swing": 1 if not lift_front else -1, "hinge": 1, "sliding": True})
        return out

    def lobby_walls(flat_els, ground=False):
        out = []
        lines = [zy0, zy1] if not ground else []
        for y in lines:
            cover = sorted((w["left"], w["left"] + w["width"]) for w in flat_els
                           if w["type"] == "wall" and w.get("angle") == 0 and abs(w["top"] - y) < 6)
            x = 0
            for a, b in cover + [(W, W)]:
                if a - x > 6:
                    out.append(_wall(x, y, a, y))
                x = max(x, b)
        out.append(_wall(W, zy0, W, zy1))
        if front_row or ground:
            out.append(_wall(0, zy0, 0, zy1 - (32 if front_row else 0)))
        else:
            out.append(_wall(0, zy0, 0, zy1))
        return out

    def entrance():
        if front_row:      # lobby through the middle: in at its west end, off the side margin
            return {"id": _id("door"), "type": "door", "left": 0, "top": zy1 - 32, "width": 30, "height": 5,
                    "angle": 90, "swing": 1, "hinge": 1, "main": True}
        return {"id": _id("door"), "type": "door", "left": cx0 / 2 - 15, "top": zy1, "width": 30, "height": 5,
                "angle": 0, "swing": -1, "hinge": 1, "main": True}

    designs = {}                                           # one design per distinct mix, reused by its floors
    for ts in per_floor:
        if tuple(ts) not in designs:
            designs[tuple(ts)] = make_flats(ts)
    all_els, flat_list, parking_bays = [], [], 0
    for f in range(total_floors):
        top = f == total_floors - 1
        if stilt and f == 0:
            g = core(top, ground=True)
            # an entrance lobby from the road to the core, the rest open parking
            ex0 = max(0, cx0 - 2.4 * U)
            g.append(_room("lobby", "Entrance lobby", ex0, zy0, cx0, D) if front_row or True else None)
            g.append(_room("lobby", "Entrance lobby", cx0, zy1, W, D)) if zy1 < D - 10 else None
            g = [e for e in g if e]
            g.append(_wall(ex0, zy0, ex0, D))
            g.append(_wall(ex0, zy0, W, zy0))
            g.append(_wall(W, zy0, W, D))
            g.append({"id": _id("door"), "type": "door", "left": (ex0 + W) / 2 - 15, "top": D, "width": 30, "height": 5,
                      "angle": 0, "swing": -1, "hinge": 1, "main": True})
            areas = [(0, 0, ex0, D)] + ([(ex0, 0, W, zy0)] if zy0 >= CAR_D * U else [])
            for x0, y0, x1, y1 in areas:
                if x1 - x0 < CAR_W * U:
                    continue
                g.append(_room("parking", "Parking", x0, y0, x1, y1))
                nb = int((x1 - x0) / (CAR_W * U))
                bay_rows = [y0] + ([y1 - CAR_D * U] if y1 - y0 >= (2 * CAR_D + 5.5) * U else [])
                for ry in bay_rows:
                    for i in range(nb):
                        cx = x0 + (x1 - x0 - nb * CAR_W * U) / 2 + (i + 0.5) * CAR_W * U
                        back = ry == y0
                        cw, cd = round(CAR_W * U * 0.72), round(CAR_D * U * 0.88)
                        g.append({"id": _id("furniture_car"), "type": "furniture_car",
                                  "left": cx - cw / 2 if back else cx + cw / 2, "top": ry + 4 if back else ry + CAR_D * U - 4,
                                  "width": cw, "height": cd, "angle": 0 if back else 180})
                        parking_bays += 1
            for e in g:
                e["floor"] = 1
            all_els += g
            continue
        flats = designs[tuple(per_floor[f - (1 if stilt else 0)])]
        typical = [e for _, _, els in flats for e in els]
        els = copy.deepcopy(typical)
        for e in els:
            e["id"] = _id(e["type"])
        k = 0
        for pos, kind, src in flats:
            num = _flat_no(f, pos)
            for e in els[k:k + len(src)]:
                e["flat"] = num
                if e["type"] == "room":
                    e["name"] = f"{num} {e['name']}"
            k += len(src)
            rooms = [e for e in src if e["type"] == "room"]
            flat_list.append({"flat": num, "type": kind, "floor": f + 1,
                              "carpet_m2": round(sum(r["width"] * r["height"] for r in rooms) / U / U, 1)})
        els += core(top)
        els += lobby_walls(typical)
        if f == 0:
            els.append(entrance())
        for e in els:
            e["floor"] = f + 1
        all_els += els

    # ---- turn the building to the road and sit it on the plot (100 px margin, like a house)
    turn = {"S": 0, "W": 1, "N": 2, "E": 3}[facing]
    rotate(all_els, turn)
    x0, y0, _, _ = bbox(all_els)
    shift(all_els, 100 - x0, 100 - y0)
    for e in all_els:
        for key in ("left", "top", "width", "height"):
            e[key] = round(e[key], 1)

    # ---- the numbers the owner and the authority look at
    flats_total = len(flat_list)
    foot = sum(e["width"] * e["height"] for e in all_els if e["type"] == "room" and e["floor"] == total_floors) / U / U
    built = foot * floors + (core_w * zd if stilt else 0)     # stilt parking doesn't count
    far = limits["far"]
    far_used = built / area
    height = total_floors * FLOOR_H
    carpet = sum(f["carpet_m2"] for f in flat_list)
    need_parking = max(flats_total, math.ceil(built / 100 * (limits["parking_per_100m2"] or 1)))
    checks = []
    def chk(name, ok, detail):
        checks.append({"name": name, "status": "pass" if ok else "fail", "detail": detail})
    if far and far_used > far:
        fit = int((far * area - (core_w * zd if stilt else 0)) // foot)
        notes.append(f"The city allows a floor area ratio of {far}: about {max(fit, 0)} floor{'s' if fit != 1 else ''} of flats on this plot, "
                     f"not {floors}. Some cities sell extra (TDR or premium FAR).")
    if far:
        chk("Floor area ratio", far_used <= far + 1e-6, f"{far_used:.2f} used, {far} allowed ({limits['authority']}).")
    chk("Height", height <= limits["max_height_m"], f"{height:.0f} m, up to {limits['max_height_m']:.0f} m allowed.")
    chk("Floors", total_floors <= limits["max_floors"] + (1 if stilt else 0),
        f"{'Stilt + ' if stilt else ''}{floors} floor{'s' if floors > 1 else ''} of flats; {limits['max_floors']} allowed{' plus the stilt' if stilt else ''}.")
    chk("Parking", parking_bays >= need_parking if stilt else False,
        f"{parking_bays} car bays for {need_parking} needed." if stilt else f"No parking on the plot; about {need_parking} car bays are usually needed. Add stilt parking.")
    chk("Lift", lift or total_floors < 4, "Lift included." if lift else ("Not needed below ground + 3." if total_floors < 4 else "Needed from ground + 3 upwards."))
    chk("Staircase", True, "One staircase, 1.1 m wide flights. Above 15 m a second, fire-escape staircase is needed." if height <= 15
        else "Above 15 m a second, fire-escape staircase is needed.")
    if height > 15:
        checks[-1]["status"] = "fail"
    efficiency = carpet / (foot * floors) if floors else 0

    site = {"plot_m": [round(plot_w, 2), round(plot_d, 2)], "facing": facing, "vastu": False,
            "setbacks_m": {"front": front, "rear": rear, "sides": side},
            "buildable_m": [round(bw, 2), round(bd, 2)] if facing in ("N", "S") else [round(bd, 2), round(bw, 2)],
            "north": "up", "city": limits["city"], "building": "apartments"}
    building = {"flats": flat_list, "flats_total": flats_total, "flats_per_floor": n, "floors": floors, "stilt": stilt,
                "lift": lift, "storeys": total_floors, "height_m": height, "footprint_m2": round(foot, 1),
                "built_up_m2": round(built, 1), "carpet_m2": round(carpet, 1), "efficiency": round(efficiency, 2),
                "far_used": round(far_used, 2), "far_allowed": far, "parking_bays": parking_bays,
                "parking_needed": need_parking, "checks": checks, "authority": limits["authority"]}
    return {"status": "success", "elements": all_els, "site": site, "building": building, "notes": notes,
            "floors": total_floors, "source": "apartments"}


def fit_rules(plot_w, plot_d, facing="S", flat_types=("2BHK", "2BHK"), floors=4, stilt=True, city=None,
              lift=None, rng=None, floor_types=None):
    """Like generate, but changes the building until it meets the city's limits: adds stilt parking
    when there is none, then drops floors until the floor area ratio, height, floor count and parking
    all pass. Returns generate's result with a 'changes' list saying what was changed."""
    rng = rng or random.Random()
    changes = []
    if not stilt:
        stilt = True
        changes.append("Added stilt parking on the ground floor.")
    keys = ("Floor area ratio", "Height", "Floors", "Parking")
    start, res, err = floors, None, None
    for fl in range(int(floors), 0, -1):
        try:
            res = generate(plot_w, plot_d, facing, flat_types, fl, stilt, city, lift, rng,
                           (floor_types or [])[:fl] or None)
        except ValueError as e:              # taller buildings need wider margins; lower ones may fit
            err = err or e
            continue
        if all(c["status"] == "pass" for c in res["building"]["checks"] if c["name"] in keys):
            break
    if res is None:
        raise err
    fl = res["building"]["floors"]
    if fl < start:
        changes.append(f"Cut from {start} to {fl} floor{'s' if fl > 1 else ''} of flats.")
    still = [c["name"].lower() for c in res["building"]["checks"] if c["name"] in keys and c["status"] == "fail"]
    if still:
        changes.append(f"Even one floor fails on {', '.join(still)}; try fewer or smaller flats a floor.")
    res["changes"] = changes or ["It already meets the rules."]
    return res
