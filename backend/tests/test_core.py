"""Checks on the numbers people rely on: the estimate, the building rules, the quote checker, the future
floor, the plan editor, Vastu and options. Run from backend/:  .venv/bin/python -m unittest discover tests
The demo house (demo_house.json) is the fixture: a real two-floor plan with a plot, solar and options."""
import copy
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import apartments  # noqa: E402
import building_rules  # noqa: E402
import future_floor  # noqa: E402
import options  # noqa: E402
import quantities  # noqa: E402
import quote_check  # noqa: E402
import vastu  # noqa: E402

with open(os.path.join(os.path.dirname(HERE), "demo_house.json")) as fh:
    DEMO = json.load(fh)
U = 20


def demo():
    return copy.deepcopy(DEMO["elements"])


def room_area(els, kind=None, name=None):
    return sum(e["width"] / U * e["height"] / U for e in els if e.get("type") == "room"
               and (kind is None or e.get("kind") == kind) and (name is None or e.get("name") == name))


class Estimate(unittest.TestCase):
    def test_demo_house_estimate_is_sensible(self):
        q = quantities.estimate(demo(), None)
        s = q["summary"]
        self.assertEqual(s["floors"], 2)
        self.assertGreater(s["built_up_m2"], 100)
        self.assertLess(s["built_up_m2"], 300)
        # a typical Indian house costs Rs 12,000 to 30,000 a m² to build
        self.assertGreater(s["cost_per_m2"], 12000)
        self.assertLess(s["cost_per_m2"], 30000)
        self.assertAlmostEqual(q["total_cost"], s["material_cost"] + s["labour_cost"], delta=1)
        self.assertEqual(sum(1 for p in q["phases"] if p["key"].startswith("frame")), 2)
        self.assertGreater(q["total_days"], 120)

    def test_more_house_costs_more(self):
        small = quantities.estimate(demo(), None)["total_cost"]
        bigger = quantities.estimate(future_floor.with_extra_floor(demo()), None)["total_cost"]
        self.assertGreater(bigger, small * 1.2)

    def test_custom_rates_are_used(self):
        base = quantities.estimate(demo(), None)
        dear = quantities.estimate(demo(), {"cement": base["rates"]["cement"] * 2})
        self.assertGreater(dear["total_cost"], base["total_cost"])


class Rules(unittest.TestCase):
    def test_city_limits_by_plot_size(self):
        small = building_rules.city_limits("Bengaluru", 100)
        large = building_rules.city_limits("Bengaluru", 400)
        self.assertLess(small["setbacks_m"]["front"], large["setbacks_m"]["front"])
        self.assertEqual(building_rules.city_limits("Nowhere", 150)["city"], "Typical (NBC)")

    def test_check_has_a_verdict_and_counts(self):
        r = building_rules.check(demo(), DEMO["site"], None, "Bengaluru")
        self.assertIn(r["verdict"], ("Likely to meet the rules checked here", "Needs changes before it would be approved"))
        self.assertEqual(r["fails"], sum(c["status"] == "fail" for c in r["checks"]))

    def test_rainwater_rule(self):
        site = {"plot_m": [12, 18]}
        need = building_rules.check(demo(), site, None, "Chennai")
        rwh = [c for c in need["checks"] if c["rule"] == "Rainwater harvesting"]
        self.assertEqual(rwh[0]["status"], "warn")
        planned = building_rules.check(demo(), site, None, "Chennai", 3000)
        self.assertEqual([c for c in planned["checks"] if c["rule"] == "Rainwater harvesting"][0]["status"], "pass")


class Quotes(unittest.TestCase):
    def test_indian_amounts(self):
        cases = {"₹2,45,000": 245000, "Rs. 2.45 L": 245000, "18 lakhs": 1.8e6, "1.2 Cr": 1.2e7, "45k": 45000, "3,05,500": 305500}
        for text, value in cases.items():
            self.assertAlmostEqual(quote_check.money(text), value, msg=text)

    def test_line_with_quantity_rate_and_amount(self):
        line = quote_check.parse_lines("5. Cement 650 bags @ 470/bag = 3,05,500")[0]
        self.assertEqual((line["qty"], line["unit"], line["rate"], line["amount"]), (650, "bags", 470, 305500))

    def test_grades_are_not_prices(self):
        lines = quote_check.parse_lines("Steel: JSW Fe500, concrete M20")
        self.assertFalse([l for l in lines if l["amount"]])

    def test_package_rate(self):
        r = quote_check.check("Construction package: Rs 1,950 per sq ft, including RCC frame, brickwork and painting", quantities.estimate(demo(), None))
        self.assertEqual(r["package_rate"], 1950)
        self.assertEqual(r["basis"], "package rate × built-up area")
        self.assertEqual({t["key"]: t["status"] for t in r["trades"]}["waterproofing"], "unclear")

    def test_itemised_quote_flags_the_high_trade(self):
        text = """RCC columns, beams and slabs - 9.5 L
Steel TMT 8.2 tonnes @ Rs 78,000 per ton = 6,39,600
Brickwork - Rs 3,10,000
Grand Total: Rs 34,20,000"""
        r = quote_check.check(text, quantities.estimate(demo(), None))
        trades = {t["key"]: t for t in r["trades"]}
        self.assertEqual(trades["structure"]["status"], "high")
        self.assertEqual(trades["plumbing"]["status"], "missing")
        self.assertEqual(r["total"], 3420000)

    def test_gst_raises_the_comparison(self):
        q = quantities.estimate(demo(), None)
        plain = quote_check.check("Total: Rs 30,00,000", q)["estimate"]
        gst = quote_check.check("Total: Rs 30,00,000 including GST", q)["estimate"]
        self.assertAlmostEqual(gst / plain, 1.18, places=2)

    def test_no_prices_is_an_error(self):
        with self.assertRaises(ValueError):
            quote_check.check("hello there", quantities.estimate(demo(), None))


class FutureFloor(unittest.TestCase):
    def test_extra_floor_copies_the_top_floor(self):
        els = demo()
        more = future_floor.with_extra_floor(els)
        self.assertEqual(max(e.get("floor") or 1 for e in more), 3)
        self.assertNotIn("patio", [e.get("kind") for e in more if (e.get("floor") or 1) == 3])

    def test_plan(self):
        r = future_floor.plan(demo(), DEMO["site"], "Bengaluru")
        self.assertGreater(r["upgrade_now"], 0)
        self.assertGreater(r["new_floor_cost"], r["upgrade_now"])
        self.assertEqual(r["retrofit_later"], r["upgrade_now"] * 3)
        self.assertEqual(r["floors_later"], 3)

    def test_city_limits_decide(self):
        # Bengaluru allows 4 floors and 15 m: a third floor fits
        self.assertTrue(future_floor.plan(demo(), {"plot_m": [12, 18]}, "Bengaluru")["allowed"])
        # Hyderabad's 10 m limit doesn't fit three floors (about 10.6 m with plinth and parapet)
        r = future_floor.plan(demo(), {"plot_m": [12, 18]}, "Hyderabad")
        self.assertFalse(r["allowed"])
        self.assertTrue(any("10.0 m" in w or "limit is 10" in w for w in r["why"]), r["why"])


class Editing(unittest.TestCase):
    def run_edit(self, text):
        import plan_editor
        return plan_editor.ask(text, demo(), [], None, 1, None)

    def test_make_a_room_bigger(self):
        before = room_area(demo(), kind="kitchen")
        r = self.run_edit("make the kitchen 1 m wider")
        self.assertTrue(r["changed"], r.get("problems"))
        self.assertGreater(room_area(r["elements"], kind="kitchen"), before + 1)

    def test_add_a_patio(self):
        r = self.run_edit("add a patio off the dining room")
        self.assertTrue(r["changed"], r.get("problems"))
        self.assertEqual(sum(e.get("kind") == "patio" for e in r["elements"] if e.get("type") == "room"),
                         sum(e.get("kind") == "patio" for e in demo() if e.get("type") == "room") + 1)

    def test_finishes_come_back_for_the_client(self):
        r = self.run_edit("paint the living room sage")
        self.assertTrue(any(op.get("do") == "paint_walls" for op in r["client_ops"]))

    def test_a_room_type_the_plan_does_not_have_yet(self):
        r = self.run_edit("add a car parking")
        self.assertTrue(r["changed"], r.get("problems"))
        self.assertIn("Car Parking", [e.get("name") for e in r["elements"] if e.get("type") == "room"])

    def test_every_room_of_a_kind(self):
        beds = [e for e in demo() if e.get("type") == "room" and e.get("kind") in ("bedroom", "master_bedroom")]
        r = self.run_edit("make all bedrooms bigger")
        grown = [e for e in r["elements"] if e.get("type") == "room" and e["id"] in {b["id"] for b in beds}
                 and e["width"] * e["height"] > next(b for b in beds if b["id"] == e["id"])["width"]
                 * next(b for b in beds if b["id"] == e["id"])["height"]]
        self.assertGreaterEqual(len(grown), 2, r["summary"])

    def test_furniture_goes_where_it_is_asked(self):
        r = self.run_edit("add plants to the balcony")       # furniture for the balcony, not a new balcony
        self.assertEqual(sum(e.get("kind") == "balcony" for e in r["elements"] if e.get("type") == "room"),
                         sum(e.get("kind") == "balcony" for e in demo() if e.get("type") == "room"))
        r = self.run_edit("add a study table in bedroom 2")
        self.assertIn("desk", r["summary"])

    def test_a_missing_room_is_named(self):
        r = self.run_edit("add a bookshelf to the study")
        self.assertIn("no study", r["summary"])


class VastuAndOptions(unittest.TestCase):
    def test_vastu_score_range(self):
        rooms, entrance = vastu.rooms_from_elements(demo())
        r = vastu.evaluate(rooms, entrance, north="up")
        self.assertTrue(0 <= r["score"] <= 100)

    def test_new_paint_keeps_the_votes_a_new_layout_does_not(self):
        els = demo()
        painted = copy.deepcopy(els)
        for e in painted:
            if e.get("type") == "room":
                e["flooring"] = "oak"
        self.assertEqual(options._shape(els), options._shape(painted))
        moved = copy.deepcopy(els)
        next(e for e in moved if e.get("type") == "wall")["left"] += 40
        self.assertNotEqual(options._shape(els), options._shape(moved))



class Apartments(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import random
        cls.r = apartments.generate(20, 26, "E", ["2BHK", "2BHK"], floors=4, stilt=True, city="Bengaluru", rng=random.Random(3))

    def test_flats_on_every_floor_and_numbered(self):
        b = self.r["building"]
        self.assertEqual(b["flats_total"], 8)
        self.assertEqual(sorted(f["flat"] for f in b["flats"] if f["floor"] == 2), ["101", "102"])
        self.assertEqual(self.r["floors"], 5)
        self.assertTrue(b["lift"], "stilt + 4 needs a lift")

    def test_stairs_on_every_floor_and_parking_below(self):
        els = self.r["elements"]
        for f in range(1, 6):
            self.assertEqual(sum(e["type"] == "stairs" for e in els if e["floor"] == f), 1, f"floor {f}")
        ground = [e for e in els if e["floor"] == 1]
        self.assertTrue(any(e.get("kind") == "parking" for e in ground))
        self.assertGreater(sum(e["type"] == "furniture_car" for e in ground), 0)
        self.assertEqual(self.r["building"]["parking_bays"], sum(e["type"] == "furniture_car" for e in ground))

    def test_floors_can_have_different_flats(self):
        import random
        r = apartments.generate(20, 26, "S", ["2BHK", "2BHK"], floors=3, stilt=True, city="Bengaluru",
                                rng=random.Random(5), floor_types=[["2BHK", "2BHK"], ["2BHK", "2BHK"], ["1BHK", "2BHK"]])
        by = {f["flat"]: f["type"] for f in r["building"]["flats"]}
        self.assertEqual((by["101"], by["301"], by["302"]), ("2BHK", "1BHK", "2BHK"))
        with self.assertRaises(ValueError):
            apartments.generate(20, 26, "S", ["2BHK", "2BHK"], floors=2, floor_types=[["2BHK"]])

    def test_fit_rules_brings_the_building_within_limits(self):
        import random
        r = apartments.fit_rules(20, 26, "S", ["2BHK", "2BHK"], floors=8, stilt=False, city="Bengaluru", rng=random.Random(2))
        b = r["building"]
        self.assertTrue(b["stilt"])
        self.assertLess(b["floors"], 8)
        self.assertTrue(all(c["status"] == "pass" for c in b["checks"] if c["name"] in ("Floor area ratio", "Height", "Floors", "Parking")),
                        b["checks"])
        self.assertTrue(any("Cut from 8" in c for c in r["changes"]))

    def test_rooms_on_a_floor_do_not_overlap(self):
        rooms = [e for e in self.r["elements"] if e["type"] == "room" and e["floor"] == 2]
        box = lambda e: (e["left"], e["top"] - e["height"] / 2, e["left"] + e["width"], e["top"] + e["height"] / 2)
        for i, a in enumerate(rooms):
            for b in rooms[i + 1:]:
                A, B = box(a), box(b)
                w, h = min(A[2], B[2]) - max(A[0], B[0]), min(A[3], B[3]) - max(A[1], B[1])
                self.assertFalse(w > 2 and h > 2, f"{a['name']} overlaps {b['name']}")

    def test_inside_the_plot_after_setbacks(self):
        s = self.r["site"]
        rooms = [e for e in self.r["elements"] if e["type"] == "room"]
        w = (max(e["left"] + e["width"] for e in rooms) - min(e["left"] for e in rooms)) / 20
        d = (max(e["top"] + e["height"] / 2 for e in rooms) - min(e["top"] - e["height"] / 2 for e in rooms)) / 20
        bw, bd = s["buildable_m"]
        self.assertLessEqual(w, bw + 0.01)
        self.assertLessEqual(d, bd + 0.01)

    def test_what_fits_and_what_does_not(self):
        opts = apartments.options(12, 18, floors=3, stilt=False)
        self.assertEqual(opts[4], [])
        self.assertIn("2BHK", opts[1])
        with self.assertRaises(ValueError):
            apartments.generate(12, 18, "S", ["3BHK", "3BHK", "3BHK", "3BHK"], floors=3, stilt=False)

    def test_far_is_checked(self):
        far = next(c for c in self.r["building"]["checks"] if c["name"] == "Floor area ratio")
        self.assertEqual(far["status"], "pass" if self.r["building"]["far_used"] <= 1.75 else "fail")


if __name__ == "__main__":
    unittest.main()


class Basement(unittest.TestCase):
    """A basement under a generated house: ramp or lift by the road, no overlaps, stair both ends."""
    @staticmethod
    def make(pw, pd, facing, cars, seed=1):
        import asyncio, random
        import main
        random.seed(seed)
        return asyncio.run(main.generate_floor_plan(main.AIPrompt(prompt="3 bhk house", plot_width_m=pw, plot_depth_m=pd,
                                                                   facing=facing, basement={"cars": cars, "uses": ["theatre", "gym"]})))

    def box(self, e):
        return (e["left"], e["top"] - e["height"] / 2, e["left"] + e["width"], e["top"] + e["height"] / 2)

    def overlap(self, a, b):
        return min(a[2], b[2]) - max(a[0], b[0]) > 2 and min(a[3], b[3]) - max(a[1], b[1]) > 2

    def check(self, r, facing):
        els = r["elements"]
        base = [e for e in els if e.get("floor") == -1]
        rooms = [e for e in base if e["type"] == "room"]
        self.assertTrue(rooms)
        for i, a in enumerate(rooms):
            for b in rooms[i + 1:]:
                self.assertFalse(self.overlap(self.box(a), self.box(b)), f"{a['name']} overlaps {b['name']}")
        self.assertEqual(sum(e["type"] == "stairs" for e in base), 1)
        self.assertEqual(sum(bool(e["type"] == "stairs" and e.get("arrival")) for e in els if e.get("floor") == 1), 1)
        rep = r["basement"]
        if rep["access"]:
            self.assertEqual(sum(1 for e in base if e["type"] == "door" and e.get("garage")), 1)
            self.assertEqual(sum(e["type"] == "furniture_car" for e in base), rep["bays"])
            way = next(e for e in els if e.get("floor") == 1 and e.get("kind") in ("ramp", "carlift"))
            ground = [e for e in els if (e.get("floor") or 1) == 1 and e["type"] == "room" and not e.get("basement")]
            for g in ground:
                if way.get("under_house"):           # a front ramp tucks only its last metre or so under the house
                    wb_, gb = self.box(way), self.box(g)
                    ov = min(wb_[2], gb[2]) - max(wb_[0], gb[0]), min(wb_[3], gb[3]) - max(wb_[1], gb[1])
                    # only as far under as the ramp says it goes (its covered end, to the garage door)
                    self.assertLessEqual(min(ov) if min(ov) > 0 else 0, way.get("cover_m", 1.2) * 20 + 2, f"ramp far under {g['name']}")
                else:
                    self.assertFalse(self.overlap(self.box(way), self.box(g)), f"ramp over {g['name']}")
            # the ramp reaches out to the road: past the house on the road side
            gx0 = min(self.box(g)[0] for g in ground); gy0 = min(self.box(g)[1] for g in ground)
            gx1 = max(self.box(g)[2] for g in ground); gy1 = max(self.box(g)[3] for g in ground)
            wb = self.box(way)
            past = {"S": wb[3] > gy1, "N": wb[1] < gy0, "E": wb[2] > gx1, "W": wb[0] < gx0}[facing]
            self.assertTrue(past, f"the way down doesn't reach the {facing} road")
            if way["kind"] == "ramp":
                self.assertEqual(tuple(way["slope"]), {"S": (0, -1), "N": (0, 1), "E": (-1, 0), "W": (1, 0)}[facing])

    def test_ramp_on_every_side(self):
        for f in "SENW":
            r = self.make(18, 32, f, 2)
            self.assertIn(r["basement"]["access"], ("ramp", "front"), f)
            self.check(r, f)

    def test_short_plot_gets_a_car_lift(self):
        # too short even for a 1:4 ramp: whenever the house leaves room for a car, it goes down on a lift
        # (on a plot this small some random houses leave no room for a car at all, which is fine)
        seen = []
        for _ in range(6):
            r = self.make(14, 15, "S", 1)
            seen.append(r["basement"]["access"])
            if r["basement"]["access"]:
                self.assertEqual(r["basement"]["access"], "lift")
                self.check(r, "S")
        self.assertIn("lift", seen)

    def test_no_cars_just_rooms(self):
        r = self.make(10, 15, "E", 0)
        self.assertIsNone(r["basement"]["access"])
        self.assertIn("Pump & electrical", " ".join(r["basement"]["rooms"]))
        self.check(r, "E")

    def test_redrawing_replaces_the_old_basement(self):
        import basement
        r = self.make(18, 32, "S", 1)
        els, rep, _ = basement.add(r["elements"], {"facing": "S", "plot_m": [18, 32], "setbacks_m": {"front": 3.2, "rear": 1.5}}, 2, ["store"])
        self.assertEqual(sum(e["type"] == "stairs" and e.get("floor") == -1 for e in els), 1)
        self.assertEqual(sum(e.get("kind") in ("ramp", "carlift") for e in els), 1)


class PlanReaderAddress(unittest.TestCase):
    """A plan reader that cannot be reached: tell the owner, or wait for it to wake, as fits."""

    @staticmethod
    def _error(url, timeout=5):
        import requests
        try:
            requests.post(url, timeout=timeout)
        except requests.RequestException as e:
            return e
        return None

    def test_a_host_that_does_not_exist_is_reported_at_once(self):
        # an expired tunnel or a mistyped PLAN_READER_URL never comes back: no point retrying for 90 s
        import plan_import
        e = self._error("https://no-such-host.invalid/read")
        self.assertIsNotNone(e)
        self.assertTrue(plan_import._dns_failure(e))

    def test_a_service_that_is_down_is_waited_for(self):
        # the host resolves but nothing answers yet: a sleeping Space looks like this while it wakes
        import plan_import
        e = self._error("http://127.0.0.1:9/read")
        self.assertIsNotNone(e)
        self.assertFalse(plan_import._dns_failure(e))


class FurnishTest(unittest.TestCase):
    """An imported plan has rooms but no furniture: furnishing it puts the right pieces in each room."""

    def setUp(self):
        import plan_actions as pa
        self.pa = pa
        self.bare = [e for e in demo() if not e["type"].startswith("furniture_")]

    def test_every_room_gets_what_it_is_for(self):
        plan = self.pa.Plan(self.bare)
        done = plan.furnish_all()
        self.assertGreater(sum(done.values()), 25)
        for r in plan.rooms():
            have = {e["type"] for e in plan.furniture_in(r)}
            if r["kind"] in ("bedroom", "master_bedroom"):
                beds = set(self.pa.BED_SIZES) | {"furniture_bunk_bed"}     # a kids' room may get a bunk bed
                self.assertTrue(have & beds, f"no bed in {r['name']}")
            if r["kind"] == "bathroom":
                self.assertIn("furniture_wc", have, r["name"])
            if r["kind"] == "kitchen":
                self.assertIn("furniture_kitchen", have)
            if r["kind"] == "hallway":
                self.assertFalse(have, "a passage stays clear")

    def test_every_piece_is_inside_its_room_and_usable(self):
        plan = self.pa.Plan(self.bare)
        plan.furnish_all()
        for r in plan.rooms():
            x0, y0, x1, y1 = self.pa.rbox(r)
            for e in plan.furniture_in(r):
                b = self.pa.fbox(e)
                self.assertTrue(b[0] >= x0 - 0.5 and b[1] >= y0 - 0.5 and b[2] <= x1 + 0.5 and b[3] <= y1 + 0.5, e["type"])
                front, _ = self.pa.clear_strips(e)
                if front:   # room to stand in front of it, inside the room
                    self.assertTrue(front[0] >= x0 - 0.5 and front[1] >= y0 - 0.5 and front[2] <= x1 + 0.5 and front[3] <= y1 + 0.5,
                                    f"{e['type']} in {r['name']} faces a wall")

    def test_rooms_with_furniture_are_left_alone_unless_asked(self):
        plan = self.pa.Plan(demo())
        had = {r["id"]: sorted(e["id"] for e in plan.furniture_in(r)) for r in plan.rooms()}
        done = plan.furnish_all()
        for r in plan.rooms():
            if had[r["id"]]:
                self.assertEqual(sorted(e["id"] for e in plan.furniture_in(r)), had[r["id"]], r["name"])
                self.assertNotIn(r["name"], done)
        again = self.pa.Plan(demo())
        redone = again.furnish_all(refurnish=True)
        self.assertGreater(len(redone), 8)

    def test_room_kind_from_its_name(self):
        self.assertEqual(self.pa.guess_kind("Toilet 2"), "bathroom")
        self.assertEqual(self.pa.guess_kind("Master Bed Room"), "master_bedroom")
        self.assertEqual(self.pa.guess_kind("Kids Room"), "bedroom")
        self.assertIsNone(self.pa.guess_kind("Room 7"))


class BasementStairTest(unittest.TestCase):
    """The stair from the basement comes up indoors, inside one room, clear of walls, doors, other
    stairs and furniture."""

    def test_the_basement_stair_comes_up_out_of_the_way(self):
        import math
        import random
        import basement
        import plan_actions as pa
        site = {**(DEMO.get("site") or {}), "plot_m": [20, 30], "setbacks_m": {"front": 9, "rear": 1.5, "side": 1}}
        for seed in range(12):
            for cars in (0, 1):
                els, _, _ = basement.add(demo(), site, cars=cars, uses=("store", "gym"), rng=random.Random(seed))
                st = next(e for e in els if e["type"] == "stairs" and e.get("arrival") and e.get("floor") == 1)
                # the opening in the ground floor: all of the flight but its lowest 0.9 m (under the slab there)
                import multi_floor
                r = multi_floor._void(tuple(basement._stair_box(st)), int(st.get("angle") or 0) % 360)
                ground = [e for e in els if (e.get("floor") or 1) == 1 and not e.get("basement")]
                host = [q for q in ground if q["type"] == "room" and pa.rbox(q)[0] - 2 <= r[0] and pa.rbox(q)[2] + 2 >= r[2]
                        and pa.rbox(q)[1] - 2 <= r[1] and pa.rbox(q)[3] + 2 >= r[3]]
                self.assertTrue(host and host[0]["kind"] not in ("patio", "balcony", "terrace"), f"seed {seed}: not inside one room")
                for e in ground:
                    if e["type"] == "wall":
                        a = math.radians(e.get("angle") or 0)
                        x1, y1 = e["left"] + e["width"] * math.cos(a), e["top"] + e["width"] * math.sin(a)
                        through = (min(e["left"], x1) < r[2] - 3 and max(e["left"], x1) > r[0] + 3
                                   and min(e["top"], y1) < r[3] - 3 and max(e["top"], y1) > r[1] + 3)
                        self.assertFalse(through, f"seed {seed}: a wall through the stair opening")
                    if e["type"] == "stairs" and not e.get("arrival"):
                        self.assertFalse(pa.boxes_clash(basement._stair_box(e), r, 2), f"seed {seed}: on the main stair")
                    if pa.is_furniture(e) and e["type"] != "furniture_rug":
                        self.assertFalse(pa.boxes_clash(pa.fbox(e), r, 2), f"seed {seed}: {e['type']} in the opening")


class PromptTest(unittest.TestCase):
    """The plan gives what the brief asked for: rooms by name, the bedroom split, where outdoor spaces go."""

    def test_rooms_the_brief_names(self):
        import floorplan_builder as fb
        names = [r.name for r in fb.build_program([], None, "3 bhk 1600 sq ft with a kids bedroom, a guest bedroom and a pooja room")]
        self.assertIn("Kids Bedroom", names)
        self.assertIn("Guest Bedroom", names)
        self.assertIn("Pooja Room", names)

    def test_a_small_brief_stays_small(self):
        import floorplan_builder as fb
        rooms = fb.build_program([], None, "small 2 bedroom house 800 sq ft")
        self.assertLess(sum(r.area for r in rooms), 800 * 0.0929 * 1.02)
        self.assertTrue(all(r.area >= 3.5 for r in rooms))

    def test_bedroom_split_from_the_brief(self):
        import multi_floor
        self.assertEqual(multi_floor.asked_split("4 bhk two floors, 3 bedrooms upstairs and 1 downstairs", 4, 2), [1, 3])
        self.assertEqual(multi_floor.asked_split("3 bhk duplex, 2-1 split", 3, 2), [2, 1])
        self.assertIsNone(multi_floor.asked_split("3 bhk duplex", 3, 2))

    def test_outdoor_wishes(self):
        import plan_actions as pa
        w = pa.outdoor_wishes("two floors, two balconies, a balcony off the master bedroom and a front patio")
        self.assertEqual((w["balconies"], w["balcony_off"], w["patio_side"]), (2, "master_bedroom", "front"))
        self.assertTrue(pa.outdoor_wishes("single storey with a courtyard")["courtyard"])


class GeneratedPlansAudit(unittest.TestCase):
    """Whole houses from varied prompts, checked like a person would: nothing overlapping, every room
    reachable, doors and windows on walls, furniture in its room and out of the doorways, stairs where
    the floor above expects them, and the rooms that were asked for."""

    CASES = [
        ("4 small bedrooms with bunk beds for kids, 1 master, 1600 sq ft, single storey", {}, dict(bedrooms=5, floors=1)),
        ("8 bedroom guest house 4800 sq ft two floors each bedroom with an ensuite", {}, dict(bedrooms=8, bathrooms=8, floors=2)),
        ("3 bedroom bungalow 2200 sq ft with a patio off the living room and a study", {"outdoor": {"patio": True}}, dict(bedrooms=3, floors=1)),
        ("2 storey 4 bed home 2200 sq ft, 1-3 split, balcony, terrace", {"outdoor": {"balcony": True, "terrace": True}}, dict(bedrooms=4, floors=2)),
        ("5 bedroom 3 floor house 3600 sq ft, 1-2-2, family lounge", {}, dict(bedrooms=5, floors=3)),
        ("4 bedroom 2400 sq ft house with a basement for 2 cars, two floors", {"basement": {"cars": 2, "uses": ["store"]}}, dict(bedrooms=4, floors=2)),
    ]

    def test_plans_have_no_structural_problems(self):
        import asyncio
        import main
        from plan_audit import audit
        for prompt, extra, want in self.CASES:
            for _ in range(2):
                res = asyncio.run(main.generate_floor_plan(main.AIPrompt(prompt=prompt, **extra)))
                probs = audit(res["elements"], want)
                self.assertEqual(probs, [], f"{prompt}: {probs}")
