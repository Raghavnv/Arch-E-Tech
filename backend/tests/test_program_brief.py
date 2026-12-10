"""The room program reads the finer points of a house brief: named rooms, room sizes, attached baths."""
import os
import random
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.pop("GROQ_API_KEY", None)

import floorplan_builder as fb  # noqa: E402
import layout_generator  # noqa: E402
import multi_floor  # noqa: E402


def names(prompt):
    return [r.name for r in fb.build_program([], 0, prompt)]


class NamedRoomsTest(unittest.TestCase):
    def test_extra_rooms_keep_their_names(self):
        got = names("A 3 bedroom house with a study, a home gym, a library, a home theatre, a store room and a staff room")
        for n in ("Study", "Home Gym", "Library", "Home Theatre", "Store Room", "Staff Room"):
            self.assertIn(n, got)

    def test_library_or_office_alone_is_the_study(self):
        self.assertIn("Library", names("2 bedroom house with a library"))
        self.assertNotIn("Study", names("2 bedroom house with a library"))
        self.assertIn("Home Office", names("2 bedroom house with a home office"))

    def test_laundry_is_the_utility(self):
        got = names("3 bedroom house with a laundry room and a utility")
        self.assertIn("Utility & Laundry", got)
        self.assertEqual(sum(1 for n in got if "Laundry" in n or n == "Utility"), 1)

    def test_no_room_when_refused(self):
        self.assertNotIn("Home Gym", names("3 bedroom house, no gym"))

    def test_unsupported_items_reported(self):
        self.assertEqual(fb.parse_prompt("3 bed house with a double garage and a pool")["unsupported"], ["garage", "pool"])


class SizesTest(unittest.TestCase):
    def test_room_size_is_not_the_house_size(self):
        p = fb.parse_prompt("a 2 bedroom house with a big living room of about 30 square metres")
        self.assertEqual(p["room_area"], {"living": 30.0})
        self.assertIsNone(p["area_sqm"])

    def test_house_size_after_bedroom_count(self):
        p = fb.parse_prompt("A 3 bedroom 150 sqm house")
        self.assertEqual(p["room_area"], {})
        self.assertEqual(p["area_sqm"], 150.0)

    def test_both_sizes(self):
        p = fb.parse_prompt("3 bedrooms of 14 sqm each, 1800 sq ft house")
        self.assertEqual(p["room_area"], {"bedroom": 14.0})
        self.assertAlmostEqual(p["area_sqm"], 167.2, places=1)
        prog = fb.build_program([], 0, "3 bedrooms of 14 sqm each, 1800 sq ft house")
        self.assertTrue(all(abs(r.area - 14.0) < 0.01 for r in prog if r.kind == "bedroom"))


class AttachedBathTest(unittest.TestCase):
    def test_every_bedroom_gets_its_own(self):
        prog = fb.build_program([], 0, "A 3 bedroom house where every bedroom has an attached bathroom")
        beds = {r.id for r in prog if r.kind == "bedroom"}
        owned = [r for r in prog if r.kind == "bathroom" and r.attached]
        self.assertEqual({r.attached for r in owned}, beds)

    def test_attached_baths_open_from_their_bedroom(self):
        prog = fb.build_program([], 0, "A 3 bedroom house where both bedrooms have attached baths")
        for seed in range(3):
            lay = layout_generator.generate([r for r in prog], random.Random(seed), None, budget_s=2)
            self.assertIsNotNone(lay)
            rooms = {r.id: r for r in lay.rooms}
            for r in lay.rooms:
                if r.kind == "bathroom" and r.attached in rooms:
                    self.assertEqual(lay.graph[r.id], {r.attached}, f"{r.name} opens elsewhere")


class CrowdedServiceRoomsTest(unittest.TestCase):
    def test_utility_store_and_pooja_fit(self):
        prog = fb.build_program([], 0, "A 3 bedroom house with a study, a utility, a store room and a pooja room")
        ok = sum(1 for seed in range(3) if layout_generator.generate(prog, random.Random(seed), None, budget_s=2))
        self.assertEqual(ok, 3)

    def test_named_rooms_survive_the_floor_split(self):
        prog = fb.build_program([], 0, "4 bedroom house with a home theatre, a store room, a home gym and a pooja room")
        progs, _ = multi_floor.floor_programs(prog, [2, 2], 3, 0)
        ground = [r.name for r in progs[0]]
        upper = [r.name for r in progs[1]]
        for n in ("Home Theatre", "Store Room", "Pooja Room"):
            self.assertIn(n, ground)
        self.assertIn("Home Gym", upper)


if __name__ == "__main__":
    unittest.main()
