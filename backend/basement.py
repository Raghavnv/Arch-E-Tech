"""
A basement under a house: parking reached by a ramp (or a car lift where the plot is too short for
one), a stair up into the house, and the rest as the rooms the owner wants (home theatre, gym,
store) plus a pump and electrical room.

Drawn with the road at the bottom, then turned back to the plan:

        +-----------------+------+
        | rooms   | bays  | aisle|      the ramp runs in a 3.5 m strip beside the house, from a level
        |         |  car  |      |      landing inside the gate down to a garage door; the aisle
        |---------|  car  |------|      carries on under the house so cars can turn into the bays
        | stairs  | lobby |garage|
        +-----------------+ door |
              house       | ramp |
                          |  v   |
        ------------------+------+--- road

The basement is floor -1 (floor 0 would read as "no floor" in much of the client). Its floor sits
3.2 m below the ground floor (the 3D storey height); with a 0.45 m plinth that is 2.75 m below the
road, which is what the ramp has to drop.
"""
from __future__ import annotations

import copy
import math
import random

import multi_floor
from apartments import U, _id, _rbox, _room, _wall, rotate

FLOOR = 3.2                  # floor to floor, metres
PLINTH = 0.45
DROP = FLOOR - PLINTH        # road to basement floor
STRIP = 3.5                  # ramp 3.0 m clear between 0.25 m retaining walls
RAMP_W = 3.0
LANDING = 1.0                # level stretch inside the gate before the ramp starts
RAMP_SLOPES = (5, 4)         # 1:5 (11°), else 1:4: short and steep, as private basement ramps are
HEADROOM = 2.2               # clear height a car needs under the house
SOFFIT = PLINTH - 0.2        # underside of the ground floor slab above the road
TUCK = 1.2                   # a front ramp ends this far in under the front of the house, at the garage door
# With a front ramp the ground floor stands on a raised plinth (steps up to the front door), so the
# ramp has less to drop and can run further in under the house while a car still has headroom.
RAISED = 1.05                # ground floor above the road
DROP_R = FLOOR - RAISED      # road to basement floor: 2.15 m
DEEP = HEADROOM - (RAISED - 0.2)   # how far down the ramp must be before it passes under the house: 1.35 m


def _front_ramp(s):
    """(metres of open ramp in the yard incl. the landing, metres under the house) for a 1:s front ramp."""
    return LANDING + DEEP * s, (DROP_R - DEEP) * s
LIFT_L = 6.0                 # a car lift platform with its clearances
BAY_W, BAY_D = 2.7, 5.0
UNDER = 3.0                  # the aisle carries on this far under the house, so it is 6 m wide
STAIR_LONG, STAIR_SHORT = 4.4, 1.6     # the stair hall round a straight flight: 3.2 m of steps, a metre's landing
LOBBY_W = 2.0                # the lobby down the parking side of the house
TURN = {"S": 0, "W": 1, "N": 2, "E": 3}
OPEN_AIR = {"balcony", "patio", "terrace", "deck"}
USES = {
    "theatre": ("lounge", "Home theatre"), "gym": ("lounge", "Gym"), "games": ("lounge", "Games room"),
    "store": ("closet", "Store"), "office": ("study", "Home office"), "laundry": ("utility", "Laundry"),
}
GOOD_ABOVE = {"living", "dining", "lounge", "hallway", "foyer", "lobby", "family", "study"}
BAD_ABOVE = {"bathroom", "kitchen", "master_bedroom", "bedroom", "closet"}
RATE_M2 = 33000              # ₹ a m² for a basement: dig, retaining walls, tanking
LIFT_COST = 1500000


def _park_w(n):
    """Metres of width for n cars parked side by side, straight in off a front ramp."""
    return max(STRIP, n * BAY_W + 0.8)


def _front_of(elements):
    """The side of the ground floor its front door is on ('N', 'E', 'S', 'W'), or None."""
    try:
        import plan_actions as pa
        return pa.front_side(pa.Plan([e for e in elements if (e.get("floor") or 1) == 1]))
    except Exception:
        return None


def strip_needed(cars):
    """Metres of plot width the ramp or car lift takes beside the house."""
    return STRIP if cars else 0.0


def add(elements, site=None, cars=1, uses=("store",), rng=None, ramp="short"):
    """The plan with a basement added. Returns (elements, report, notes); raises ValueError when the
    house has no ground floor to put one under."""
    rng = rng or random.Random()
    elements = [e for e in elements if (e.get("floor") or 1) != -1 and not e.get("basement")]   # redrawing
    cars = max(0, min(4, int(cars or 0)))
    uses = [u for u in (uses or []) if u in USES] or []
    # the road side: the plot's, else the side the front door is on (so the ramp is at the front)
    facing = (site or {}).get("facing") or _front_of(elements) or "S"
    k = TURN.get(facing, 0)
    back = (4 - k) % 4
    ground = [e for e in elements if (e.get("floor") or 1) == 1 and e.get("type") == "room"]
    if not ground:
        raise ValueError("Draw the ground floor first: the basement goes under it.")
    frame = rotate(copy.deepcopy(ground), back)
    hx0 = min(_rbox(e)[0] for e in frame); hy0 = min(_rbox(e)[1] for e in frame)
    hx1 = max(_rbox(e)[2] for e in frame); hy1 = max(_rbox(e)[3] for e in frame)
    hw, hd = (hx1 - hx0) / U, (hy1 - hy0) / U
    front = ((site or {}).get("setbacks_m") or {}).get("front") or 3.0
    y_road = hy1 + front * U
    # the parking may run on under the back garden, up to the rear setback
    plot = (site or {}).get("plot_m")
    rear = ((site or {}).get("setbacks_m") or {}).get("rear") or 1.0
    pb_max = min(hy0, y_road - (plot[1] - rear) * U) if plot else hy0
    notes, checks = [], []

    # which side the ramp goes: away from the front door, else either (so basements differ)
    # the front door: a door in the ground floor's front wall (the road side, y = hy1 here)
    door = next((d for d in rotate(copy.deepcopy([e for e in elements if e.get("type") == "door" and (e.get("floor") or 1) == 1]), back)
                 if abs((d.get("angle") or 0) % 180) < 1 and abs(d["top"] - hy1) < 4), None)
    if door:
        door = dict(door, left=door["left"] + door["width"] / 2)
    mid = (hx0 + hx1) / 2
    right = (door["left"] < mid) if door and abs(door["left"] - mid) > hw * U * 0.15 else rng.random() < 0.5
    m = (lambda x: x) if right else (lambda x: hx0 + hx1 - x)

    # ---- how the cars get down
    access, slope, y_b, bays = None, None, None, 0
    pz0 = hx1 - (UNDER + BAY_D) * U
    spare = plot[0] - hw if plot else None             # the plot's width the house leaves free
    # first choice: a short ramp straight down the front yard from the gate, ending a little way in under
    # the front of the house at the garage door; the cars park under the house behind it
    # cars drive straight in off the ramp and park side by side, nose first, so the house only has to be
    # as wide as the cars plus a lobby for the stair
    n_wide = max([n for n in range(1, max(1, cars) + 1) if hw >= _park_w(n) + LOBBY_W] or [0])
    # the gentlest slope whose under-house part still leaves room for the parked cars behind it
    deep_ok = [s_ for s_ in RAMP_SLOPES if hd >= BAY_D + 1.0 + _front_ramp(s_)[1] + 0.5]
    front_ok = n_wide >= 1 and bool(deep_ok)
    if ramp != "long" and cars and not front_ok:
        notes.append(f"A front ramp needs a house about {_park_w(1) + LOBBY_W:.1f} m wide and "
                     f"{BAY_D + 1.0 + _front_ramp(RAMP_SLOPES[-1])[1] + 0.5:.1f} m deep "
                     f"(this one is {hw:.1f} × {hd:.1f} m), so the ramp runs down beside the house.")
    if ramp != "long" and cars and front_ok:
        # the house sits far enough back from the road for the open part of the ramp, where the plot allows
        need = _front_ramp(deep_ok[-1])[0]
        if front < need:
            room_ = (plot[1] - rear - hd) if plot else need
            if room_ > front:
                moved = min(need, room_)
                notes.append(f"The house sits {moved:.1f} m back from the road (instead of {front:.1f} m) to make room for the ramp.")
                front = moved
                y_road = hy1 + front * U
                pb_max = min(hy0, y_road - (plot[1] - rear) * U) if plot else hy0
        s_front = next((s_ for s_ in deep_ok if _front_ramp(s_)[0] <= front + 0.05), None)
        n_front = min(cars, n_wide)
        if s_front and n_front >= 1:
            tuck = _front_ramp(s_front)[1]
            y_g = hy1 - tuck * U
            access, slope, y_b = "front", s_front, y_g
            notes.append(f"The ground floor stands {RAISED:.2f} m above the road on a raised plinth, with steps up to the "
                         f"front door, so the ramp is short: {_front_ramp(s_front)[0]:.1f} m in the front yard and "
                         f"{tuck:.1f} m on under the front of the house to the garage door.")
        elif s_front is None:
            notes.append(f"A ramp down the front yard needs about {_front_ramp(deep_ok[-1])[0]:.1f} m in front of the "
                         f"house (this one has {front:.1f} m), so it runs down beside the house instead.")
    if not access and cars and spare is not None and spare < STRIP + 0.2:
        notes.append(f"The house leaves {spare:.1f} m of the plot's {plot[0]:.1f} m width; a ramp or car lift needs a "
                     f"{STRIP:.1f} m strip beside it, so the basement has no parking. A narrower house would make room.")
        cars = 0
    if cars and not access:
        if hw < UNDER + BAY_D + 0.5:
            notes.append(f"The house is {hw:.1f} m across: too narrow to turn a car into a bay under it "
                         f"({UNDER + BAY_D + 0.5:.1f} m is needed), so the basement has no parking.")
        else:
            fits = lambda yb: min(cars, int(max(0, min(yb, hy1) - pb_max) / U // BAY_W))
            # a short, steep private ramp (1:5, else 1:4, eased top and bottom) that parks every car
            for s in RAMP_SLOPES:
                yb = y_road - (LANDING + DROP * s) * U
                if fits(yb) >= cars or (s == RAMP_SLOPES[-1] and fits(yb) >= 1):
                    access, slope, y_b = "ramp", s, yb
                    break
            lift_yb = y_road - (LANDING + LIFT_L) * U
            if fits(lift_yb) > (fits(y_b) if access else 0):
                if access:
                    notes.append(f"A 1:{slope} ramp would leave room for only {fits(y_b)} car{'s' if fits(y_b) != 1 else ''}, "
                                 f"so cars go down on a car lift instead.")
                else:
                    notes.append(f"A ramp needs {DROP * RAMP_SLOPES[-1] + LANDING:.0f}–{DROP * RAMP_SLOPES[0] + LANDING:.0f} m of plot from the gate, more than "
                                 f"this plot has, so cars go down on a car lift instead.")
                access, slope, y_b = "lift", None, lift_yb
            if not access:
                notes.append("The plot is too short for a ramp or a car lift beside the house, so the basement has no parking.")
    if access:
        bays = min(cars, int((min(y_b, hy1) - pb_max) / U // BAY_W))
    pb = max(pb_max, min(hy0, min(y_b, hy1) - bays * BAY_W * U)) if access else hy0
    if access == "front":
        bays = n_front
        pb = y_b - (BAY_D + 1.0) * U                              # a car's length and a walkway behind it
    if access and pb < hy0 - 1:
        notes.append(f"The parking runs {(hy0 - pb) / U:.1f} m on under the back garden, so the ramp has room.")
    if access and bays < cars:
        notes.append(f"Room for {bays} of the {cars} cars below.")
    sx1 = hx1 + STRIP * U

    # ---- the regions (local frame: the strip on the right): parking and driveway, a lobby down the
    # parking side of the house with the stair in it, and rooms in the rest
    out_b, out_g = [], []                                         # basement, ground-floor additions
    LW = LOBBY_W * U
    # the parking is as deep as its bays (the level drive beside the house runs from the garage door back
    # to it), so a short ramp still leaves the front of the basement for the lobby, stair and rooms
    park_top = max(hy0, min(y_b, hy1, pb + max(1, bays) * BAY_W * U)) if access else hy0
    if access == "front":
        park_top = y_b                                            # the parking runs up to the garage door
    pit = y_road - LANDING * U
    regs = []                                                     # [tag, kind, name, x0, y0, x1, y1]
    if access:
        px0 = hx0 if pz0 - hx0 < 2.2 * U else pz0                 # too thin for rooms: all parking
        if access == "front":
            px0 = hx1 - _park_w(bays) * U                          # as wide as the cars side by side
        regs.append(["parking", "parking", "Parking", px0, pb, hx1, park_top])
        if access != "front":
            regs.append(["drive", "parking", "Driveway", hx1, pb, sx1, y_b])
        if access == "lift":
            regs.append(["pit", "lift", "Car lift", hx1, y_b, sx1, pit])
        if access == "front" and px0 > hx0:
            # beside a front ramp: a lobby the whole depth of the house along the parking (the stair goes in
            # it, under whichever room upstairs suits), and rooms off the lobby beyond
            LWf = LOBBY_W * U if px0 - hx0 >= 2.2 * U + LOBBY_W * U else px0 - hx0   # no room for rooms: all lobby
            regs.append(["lobby", "lobby", "Lobby", px0 - LWf, hy0, px0, hy1])
            if px0 - LWf - hx0 >= 2.2 * U:
                regs.append(["r1", None, None, hx0, hy0, px0 - LWf, hy1])
        elif px0 > hx0 and park_top - hy0 >= 1.2 * U:
            regs.append(["r1", None, None, hx0, hy0, px0, park_top])          # rooms off the parking
    lobby = next((r for r in regs if r[0] == "lobby"), None)
    if hy1 - park_top >= 1.0 * U and access != "front":
        if (hx1 - LW - hx0) >= 2.2 * U:
            lobby = ["lobby", "lobby", "Lobby", hx1 - LW, park_top, hx1, hy1]
            regs.append(["r2", None, None, hx0, park_top, hx1 - LW, hy1])     # rooms off the lobby
        else:
            lobby = ["lobby", "lobby", "Lobby", hx0, park_top, hx1, hy1]
        regs.append(lobby)

    def R(kind, name, x0, y0, x1, y1, **kw):
        a, b = sorted((m(x0), m(x1)))
        return _room(kind, name, a, y0, b, y1, **kw)

    def W(x0, y0, x1, y1, t=8):
        return _wall(m(x0), y0, m(x1), y1, t)

    def door_h(x0, y, w, **kw):                                   # in a wall along x
        a, b = sorted((m(x0), m(x0 + w)))
        return {"id": _id("door"), "type": "door", "left": a, "top": y, "width": b - a, "height": 5, "angle": 0,
                "swing": kw.pop("swing", 1), "hinge": 1 if right else -1, **kw}

    def door_v(x, y0, w, **kw):                                   # in a wall along y
        return {"id": _id("door"), "type": "door", "left": m(x), "top": y0, "width": w, "height": 5, "angle": 90,
                "swing": (1 if right else -1) * kw.pop("swing", 1), "hinge": 1, **kw}

    # ---- the stair: in the lobby, or a hall cut from a rooms region; where it comes up in a hall or
    # living room upstairs, not a bedroom or bath
    def above(cx, cy):
        for e in frame:
            x0, y0, x1, y1 = _rbox(e)
            if x0 <= cx <= x1 and y0 <= cy <= y1:
                return e
        return None
    # where the flight comes up on the ground floor must not cut a wall, land in a door's swing, sit on
    # other stairs or straddle two rooms; furniture in the way counts against a spot (and is moved after)
    g_all = [e for e in elements if (e.get("floor") or 1) == 1 and not e.get("basement")]
    g_rooms = [e for e in g_all if e.get("type") == "room"]

    def plan_rect(st):
        """The stair's footprint on the real plan, [x0, y0, x1, y1], plus its run axis ('h' or 'v')."""
        q = copy.deepcopy(st)
        rotate([q], k)
        a = math.radians(q.get("angle") or 0)
        L, W = q["width"], q["height"]
        x1, y1 = q["left"] + L * math.cos(a), q["top"] + L * math.sin(a)
        ang = int(round(math.degrees(a))) % 360
        if abs(math.sin(a)) > 0.5:
            return [q["left"] - W / 2, min(q["top"], y1), q["left"] + W / 2, max(q["top"], y1)], "v", ang
        return [min(q["left"], x1), q["top"] - W / 2, max(q["left"], x1), q["top"] + W / 2], "h", ang

    def overlap(a, b, tol=1.0):
        return min(a[2], b[2]) - max(a[0], b[0]) > tol and min(a[3], b[3]) - max(a[1], b[1]) > tol

    def line_box(e):
        a = math.radians(e.get("angle") or 0)
        x1, y1 = e["left"] + e["width"] * math.cos(a), e["top"] + e["width"] * math.sin(a)
        t = 2                                              # a line has no thickness: give it a little
        return [min(e["left"], x1) - t, min(e["top"], y1) - t, max(e["left"], x1) + t, max(e["top"], y1) + t]

    def stair_clash(st):
        r, axis, ang = plan_rect(st)
        void = list(multi_floor._void(tuple(r), ang))           # the opening on the ground floor
        head = multi_floor._landings(tuple(r), ang)[1]          # where you step off, upstairs
        pen = 0.0
        land = ([r[0] - 0.9 * U, r[1], r[2] + 0.9 * U, r[3]] if axis == "h" else [r[0], r[1] - 0.9 * U, r[2], r[3] + 0.9 * U])
        inner = [r[0] + 3, r[1] + 3, r[2] - 3, r[3] - 3]
        for e in g_all:
            t = e.get("type")
            if t == "wall" and overlap(line_box(e), inner, 0):
                pen += 12                                  # a wall through the opening upstairs
            elif t == "wall" and overlap(line_box(e), land, 0) and not overlap(line_box(e), r, 0):
                pen += 3                                   # a wall across the top or foot of the flight
            elif t == "door":
                # its leaf sweeping over the opening or the landing, or its doorway right at the opening
                if multi_floor._door_hits(e, [tuple(void)], [head]):
                    pen += 8
            elif t == "stairs" and overlap(list(_stair_box(e)), [r[0] - 0.3 * U, r[1] - 0.3 * U, r[2] + 0.3 * U, r[3] + 0.3 * U], 2):
                pen += 40                                  # through the main stair: never, if anywhere else will do
            elif t and t.startswith("furniture_") and t != "furniture_rug":
                import plan_actions
                if overlap(list(plan_actions.fbox(e)), r, 2):
                    pen += 2.5
        cx, cy = (void[0] + void[2]) / 2, (void[1] + void[3]) / 2
        host = next((q for q in g_rooms if _rbox(q)[0] <= cx <= _rbox(q)[2] and _rbox(q)[1] <= cy <= _rbox(q)[3]), None)
        if host is None or host.get("kind") in OPEN_AIR:
            pen += 30                                      # it would come up outdoors, or outside the house
        elif not (_rbox(host)[0] - 2 <= void[0] and _rbox(host)[2] + 2 >= void[2] and _rbox(host)[1] - 2 <= void[1] and _rbox(host)[3] + 2 >= void[3]):
            pen += 15                                      # it should come up inside one room
        elif not (_rbox(host)[0] - 1 <= head[0] and _rbox(host)[2] + 1 >= head[2] and _rbox(host)[1] - 1 <= head[1] and _rbox(host)[3] + 1 >= head[3]):
            pen += 12                                      # with a metre to step off into at the top
        else:
            # against a wall, best in a corner, so the opening upstairs stays out of the way
            hb = _rbox(host)
            gaps = sorted(max(0.0, g) / U for g in (r[0] - hb[0], hb[2] - r[2], r[1] - hb[1], hb[3] - r[3]))
            pen += 2.0 * min(gaps[0], 3) + 1.8 * min(gaps[1], 3)
        return pen

    cands = []
    for reg in regs:
        tag, _, _, x0, y0, x1, y1 = reg
        if tag not in ("lobby", "r1", "r2"):
            continue
        w, d = (x1 - x0) / U, (y1 - y0) / U
        for along in (True, False):
            sw, sd = (STAIR_LONG, STAIR_SHORT) if along else (STAIR_SHORT, STAIR_LONG)
            if w < sw or d < sd:
                continue
            xs_ = [x0 + sw * U / 2 + i * 0.5 * U for i in range(int((w - sw) / 0.5) + 1)] or [(x0 + x1) / 2]
            for yy, cx in [(y_, x_) for y_ in [y0 + i * 0.5 * U for i in range(int((d - sd) / 0.5) + 1)] for x_ in xs_]:
                cy = yy + sd * U / 2
                over = above(m(cx), cy)
                kind = over.get("kind") if over else None
                score = (3 if kind in GOOD_ABOVE else -4 if kind in BAD_ABOVE else 0) + rng.random() * 0.8
                score += 1.5 if tag == "lobby" else 0                              # rooms stay whole
                score -= 0.3 * min(abs(yy - y0), abs(y1 - yy - sd * U)) / U
                # the foot of the flight is at the hall's door (x1 end, or the y0 end of a deep hall), so
                # coming down you step off straight through it instead of into the far wall
                # with a metre clear at the foot, inside the hall
                if along:
                    fx_ = cx + sw * U / 2 - 1.0 * U
                    tf = {"left": fx_, "top": cy, "angle": 180} if right else {"left": m(fx_), "top": cy, "angle": 0}
                else:
                    tf = {"left": m(cx), "top": cy - sd * U / 2 + 1.0 * U, "angle": 90}
                clash = stair_clash({"type": "stairs", "width": multi_floor.STAIR_L, "height": multi_floor.STAIR_W, **tf})
                cands.append((score - clash, reg, yy, yy + sd * U, along, over, tf, clash, (cx - sw * U / 2, cx + sw * U / 2)))
    if not cands:
        raise ValueError("The house is too small for a basement stair (a 1.6 × 3.8 m hall).")
    _, s_reg, s_y0, s_y1, s_along, s_over, fl, s_clash, (hall_x0, hall_x1) = max(cands, key=lambda c: c[0])
    s_x0, s_x1 = s_reg[3], s_reg[5]
    if s_clash >= 8:
        notes.append(f"The stair from the basement comes up in the {(s_over or {}).get('name', 'house').lower()}, close to a door "
                     "or other stairs; check it, or move it with the plan tools.")
    stair = {"id": _id("stairs"), "type": "stairs", "width": multi_floor.STAIR_L, "height": multi_floor.STAIR_W, **fl}
    out_b.append(stair)
    out_g.append({**stair, "id": _id("stairs"), "arrival": True})
    halls = []                                                    # [x0, y0, x1, y1] stair halls cut from rooms
    if s_reg[0] == "lobby":
        s_reg[2] = "Stairs & lobby"
        s_reg[1] = "staircase"
    else:
        halls.append([s_x0, s_y0, s_x1, s_y1])

    # ---- the rooms: each rooms region cut across its depth, round the stair hall
    spans = []                                                    # (region tag, x0, x1, y0, y1)
    for tag, _, _, x0, y0, x1, y1 in [r for r in regs if r[0] in ("r1", "r2")]:
        cuts = [(y0, y1)]
        if s_reg[0] == tag:
            cuts = [(y0, s_y0), (s_y1, y1)]
        spans += [[tag, x0, x1, a, b] for a, b in cuts if (b - a) / U >= 1.2]
    wanted = [("utility", "Pump & electrical")] + [USES[u] for u in uses]
    while len(spans) < len(wanted):
        big = max(spans, key=lambda p: (p[4] - p[3]) * (p[2] - p[1]), default=None)
        if not big or (big[4] - big[3]) / U < 4.8:
            break
        cut = big[3] + round((big[4] - big[3]) / U * (0.35 if len(spans) + 1 < len(wanted) else 0.5) * 2) / 2 * U
        spans.remove(big)
        spans += [[big[0], big[1], big[2], big[3], cut], [big[0], big[1], big[2], cut, big[4]]]
    spans.sort(key=lambda p: (p[4] - p[3]) * (p[2] - p[1]))
    names = list(wanted)
    while len(names) > len(spans) and len(names) > 1:
        a, b = names.pop(), names.pop()
        names.append((b[0], f"{b[1]} & {a[1].lower()}"))
    names += [("lounge", "Spare room")] * (len(spans) - len(names))
    made = []
    for (tag, x0, x1, a, b), (kind, name) in zip(spans, names):
        regs.append(["room", kind, name, x0, a, x1, b])
        made.append(name)
        # its door: onto the parking (rooms off the parking) or the lobby
        if lobby or access:
            out_b.append(door_v(x1, (a + b) / 2 - 0.45 * U, 0.9 * U, swing=-1))
    for x0, y0, x1, y1 in halls:
        regs.append(["hall", "staircase", "Stairs", x0, y0, x1, y1])
        # in line with the foot of the stair: the end wall of a long hall, or beside the foot of a deep one
        dy = (y0 + y1) / 2 - 0.5 * U if s_along else y0 + 0.1 * U
        out_b.append(door_v(x1, dy, 1.0 * U, swing=-1))
    if not access and not lobby and len(spans) > 1:                # rooms chained, no hall: doors between
        for p, q in zip(sorted(spans, key=lambda s_: s_[3]), sorted(spans, key=lambda s_: s_[3])[1:]):
            if abs(p[4] - q[3]) < 1:
                out_b.append(door_h((p[1] + p[2]) / 2 - 0.45 * U, p[4], 0.9 * U))
    left_out = [n for _, n in wanted[1:] if not any(n.lower() in x.lower() for x in made)]
    if left_out:
        notes.append(f"No room under the house for the {', '.join(x.lower() for x in left_out)}.")

    # ---- every region a room on the plan; walls wherever two regions (or a region and the earth) meet,
    # except where the parking opens to the driveway and the lobby
    rooms = [r for r in regs if r[0] not in ("r1", "r2")]
    for tag, kind, name, x0, y0, x1, y1 in rooms:
        out_b.append(R(kind, name, x0, y0, x1, y1))
    OPEN = {frozenset(("parking", "drive")), frozenset(("parking", "lobby"))}
    xs = sorted({r[3] for r in rooms} | {r[5] for r in rooms})
    ys = sorted({r[4] for r in rooms} | {r[6] for r in rooms})

    def at(cx, cy):
        for i, r in enumerate(rooms):
            if r[3] <= cx <= r[5] and r[4] <= cy <= r[6]:
                return i
        return -1

    def need(a, b):
        if a == b or (a < 0 and b < 0):
            return 0
        if a >= 0 and b >= 0 and frozenset((rooms[a][0], rooms[b][0])) in OPEN:
            return 0
        return 10 if a < 0 or b < 0 else 8

    def merged(edges):                                             # (fixed, lo, hi, t) runs joined up
        out = []
        for e in sorted(edges):
            if out and out[-1][0] == e[0] and out[-1][3] == e[3] and abs(out[-1][2] - e[1]) < 0.5:
                out[-1][2] = e[2]
            else:
                out.append(list(e))
        return out
    vert, horiz = [], []
    for i, x in enumerate(xs):
        for j in range(len(ys) - 1):
            cy = (ys[j] + ys[j + 1]) / 2
            t = need(at(x - 1, cy), at(x + 1, cy))
            if t:
                vert.append((x, ys[j], ys[j + 1], t))
    for j, y in enumerate(ys):
        for i in range(len(xs) - 1):
            cx = (xs[i] + xs[i + 1]) / 2
            t = need(at(cx, y - 1), at(cx, y + 1))
            if t:
                horiz.append((y, xs[i], xs[i + 1], t))
    for x, a, b, t in merged(vert):
        out_b.append(W(x, a, x, b, t))
    for y, a, b, t in merged(horiz):
        out_b.append(W(a, y, b, y, t))

    # ---- cars, the garage door and the ramp or lift
    if access == "front":
        Wp = _park_w(bays) * U
        for i in range(bays):
            cw, cd = round(BAY_W * U * 0.7), round(BAY_D * U * 0.88)
            cx = px0 + 0.4 * U + (i + 0.5) * BAY_W * U
            # nose first: the car runs from the garage door back into the basement
            out_b.append({"id": _id("furniture_car"), "type": "furniture_car", "left": m(cx), "top": y_b - cd - 0.3 * U,
                          "width": cd, "height": cw, "angle": 90})
        gw = min(Wp - 0.8 * U, max(2.7 * U, bays * BAY_W * U))
        out_b.append(door_h(px0 + (Wp - gw) / 2, y_b, gw, garage=True, swing=-1))
        rx0 = px0 + (Wp - STRIP * U) / 2
        out_g.append(R("ramp", f"Ramp down (1:{slope})", rx0, y_b, rx0 + STRIP * U, y_road, slope=[0, -1], drop_m=FLOOR,
                       landing_m=LANDING, cover_m=round(_front_ramp(slope)[1], 2), under_house=True, gate=True,
                       plinth_m=RAISED))
    elif access:
        for i in range(bays):
            by0 = pb + i * BAY_W * U
            cw, cd = round(BAY_W * U * 0.7), round(BAY_D * U * 0.88)
            # turned a quarter, a piece of furniture spans its height across x centred on `left`, and its
            # width down from `top`
            out_b.append({"id": _id("furniture_car"), "type": "furniture_car", "left": m(pz0 + BAY_D * U / 2),
                          "top": by0 + (BAY_W * U - cw) / 2, "width": cw, "height": cd, "angle": 90})
        gx0 = hx1 + (STRIP - 2.7) / 2 * U
        if access != "front":
            out_b.append(door_h(gx0, y_b, 2.7 * U, garage=True, swing=-1))     # the track runs back over the drive
        if access == "ramp":
            # the lower end, where it is deep enough for a car under a slab, is covered: the ground floor
            # carries on over it to the garage door, with lights in the soffit
            cover = max(0.0, (DROP - (HEADROOM - SOFFIT)) * slope)
            out_g.append(R("ramp", f"Ramp down (1:{slope})", hx1, y_b, sx1, y_road, slope=[0, -1], drop_m=FLOOR,
                           landing_m=LANDING, cover_m=round(cover, 2), gate=True))
        elif access == "lift":
            out_g.append(R("carlift", "Car lift to the basement", hx1, y_b, sx1, pit))

    # ---- back to the plan
    for e in out_b:
        e["floor"] = -1
    for e in out_g:
        e["floor"] = 1
        e["basement"] = True                  # so redrawing or removing the basement takes these too
    new = out_b + out_g
    rotate(new, k)
    for e in new:
        if e.get("slope"):
            x, y = e["slope"]
            for _ in range(k):
                x, y = -y, x
            e["slope"] = [x, y]
        for key in ("left", "top", "width", "height"):
            e[key] = round(e[key], 1)

    # ---- the numbers and the checks
    area = sum(e["width"] * e["height"] for e in out_b if e["type"] == "room") / U / U
    if access == "front":
        checks.append({"name": "Ramp", "status": "pass" if slope >= 5 else "warn",
                       "detail": f"1:{slope}: {_front_ramp(slope)[0]:.1f} m down the front yard from a {LANDING:.0f} m level landing at the gate, "
                                 f"then {_front_ramp(slope)[1]:.1f} m under the front of the house to the garage door (ground floor "
                                 f"raised {RAISED:.2f} m, so it drops {DROP_R:.2f} m)"
                                 + ("." if slope >= 5 else "; steep, so ease the first and last metre and use a ribbed finish.")})
    if access == "ramp":
        checks.append({"name": "Ramp", "status": "pass" if slope >= 5 else "warn",
                       "detail": f"1:{slope}, {DROP * slope:.1f} m long after a {LANDING:.0f} m level landing at the gate; the last part runs under a covered slab to the garage door"
                                 + ("." if slope >= 5 else "; steep, so ease the first and last metre and use a ribbed finish.")})
    elif access == "lift":
        checks.append({"name": "Car lift", "status": "pass", "detail": f"A {RAMP_W:.0f} × {LIFT_L - 0.5:.1f} m hydraulic car lift by the gate; the pit is part of the basement."})
    if access:
        checks.append({"name": "Parking", "status": "pass" if bays >= cars else "warn",
                       "detail": f"{bays} bay{'s' if bays != 1 else ''} of {BAY_W} × {BAY_D:.0f} m off a 6 m aisle."})
    checks.append({"name": "Headroom", "status": "pass", "detail": f"{FLOOR:.1f} m floor to floor: about 2.6 m under the beams (2.4 m is the minimum)."})
    checks.append({"name": "Ventilation", "status": "warn",
                   "detail": "Fans and ducts are needed (about 12 air changes an hour for parking), or light wells along a side margin. No bedrooms or kitchens below ground."})
    checks.append({"name": "Water", "status": "warn",
                   "detail": "Tank the walls and floor (membrane outside, crystalline inside), a sump and pump in the pump room, and a drain across the bottom of the ramp."})
    checks.append({"name": "The city's rules", "status": "warn",
                   "detail": "Most cities leave a basement used for parking and services out of the floor area ratio, and some don't allow a ramp in the front setback. Check before you build."})
    over = s_over.get("name") if s_over else None
    if over:
        notes.append(f"The basement stair comes up in the {over.lower()}.")
    cost = area * RATE_M2 + (LIFT_COST if access == "lift" else 0)
    report = {"access": access, "slope": slope, "bays": bays, "cars": cars, "area_m2": round(area, 1), "ramp": ramp,
              "front_yard_m": round(front, 2),
              "depth_m": DROP_R if access == "front" else DROP, "rooms": made, "stair_under": over, "checks": checks, "cost_inr": round(cost, -4),
              "ramp_m": round((DROP_R if access == "front" else DROP) * slope, 1) if slope else None,
              "plinth_m": RAISED if access == "front" else PLINTH}
    return _clear_stair_landing(elements, new), report, notes


def _stair_box(e):
    """A flight's footprint: it runs `width` along its angle from (left, top), `height` across, centred."""
    a = math.radians(e.get("angle") or 0)
    L, W = e["width"], e["height"]
    x1, y1 = e["left"] + L * math.cos(a), e["top"] + L * math.sin(a)
    if abs(math.sin(a)) > 0.5:
        return e["left"] - W / 2, min(e["top"], y1), e["left"] + W / 2, max(e["top"], y1)
    return min(e["left"], x1), e["top"] - W / 2, max(e["left"], x1), e["top"] + W / 2


def _clear_stair_landing(elements, new):
    """Furniture upstairs that the basement stair now comes up through is moved elsewhere in its room
    (or left out when the room has no space), so nothing stands in the opening."""
    import plan_actions as pa
    arrival = [e for e in new if e.get("type") == "stairs" and e.get("arrival")]
    if not arrival:
        return elements + new
    plan = pa.Plan(elements + new)
    for st in arrival:
        sb = _stair_box(st)
        sb = (sb[0] - 0.3 * U, sb[1] - 0.3 * U, sb[2] + 0.3 * U, sb[3] + 0.3 * U)
        hit = [e for e in plan.els if (e.get("floor") or 1) == 1 and pa.is_furniture(e) and e["type"] != "furniture_rug"
               and pa.boxes_clash(pa.fbox(e), sb, 1)]
        for e in hit:
            cx, cy = (pa.fbox(e)[0] + pa.fbox(e)[2]) / 2, (pa.fbox(e)[1] + pa.fbox(e)[3]) / 2
            room = next((r for r in plan.rooms(1) if pa.rbox(r)[0] <= cx <= pa.rbox(r)[2] and pa.rbox(r)[1] <= cy <= pa.rbox(r)[3]), None)
            plan.remove([e])
            if room:
                try:
                    plan.place(room, e["type"])
                except pa.ActionError:
                    pass
    return plan.els
