"""The interior brief reader: every detail of a brief lands on the right rooms, and nothing is guessed."""
import json
import os
import sys
import unittest

BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BACKEND)

import interior_brief as ib  # noqa: E402
import plan_editor as pe  # noqa: E402


def demo():
    with open(os.path.join(BACKEND, "demo_house.json")) as fh:
        return json.load(fh)["elements"]


def room_id(els, name):
    return next(e["id"] for e in els if e.get("type") == "room" and e.get("name") == name)


class BriefTest(unittest.TestCase):
    def setUp(self):
        self.els = demo()

    def read(self, brief):
        acts, reqs, style = ib.read(brief, self.els, 1)
        return acts, [r.as_dict() for r in reqs], style

    def ops(self, acts, do):
        return [a for a in acts if a["do"] == do]

    def test_except_and_which(self):
        acts, reqs, _ = self.read("Light oak floors everywhere except the bathrooms, which get terrazzo.")
        floors = self.ops(acts, "set_floor")
        self.assertEqual([f["finish"] for f in floors], ["oak", "terrazzo"])
        baths = {room_id(self.els, "Attached Bath"), room_id(self.els, "Bathroom 1")}
        self.assertFalse(baths & set(floors[0]["rooms"]))
        self.assertEqual(set(floors[1]["rooms"]), baths)
        self.assertNotIn(room_id(self.els, "Patio"), floors[0]["rooms"])     # outdoor spaces aren't "everywhere" inside

    def test_feature_wall_material_and_place(self):
        acts, _, _ = self.read("The master bedroom in sage green with a walnut slatted wall behind the bed.")
        paints = self.ops(acts, "paint_walls")
        self.assertEqual(paints[0]["isColor"], True)
        self.assertEqual(paints[0]["rooms"], [room_id(self.els, "Master Bedroom")])
        self.assertEqual(paints[1]["material"], "wood_walnut_v")
        self.assertTrue(paints[1]["feature"])
        self.assertEqual(paints[1]["where"], "bed")

    def test_shades_differ(self):
        light = ib.colour_in("light blue")[1]
        deep = ib.colour_in("deep navy")[1]
        navy = ib.colour_in("navy")[1]
        self.assertNotEqual(deep, navy)
        self.assertLess(int(deep[1:3], 16), int(navy[1:3], 16))
        self.assertEqual(ib.colour_in("walls in #7a8f6e")[1], "#7a8f6e")
        self.assertGreater(sum(int(light[i:i + 2], 16) for i in (1, 3, 5)), 500)

    def test_missing_room_is_said_not_spread(self):
        acts, reqs, _ = self.read("A deep navy accent wall in the study.")
        self.assertEqual(acts, [])
        self.assertEqual(reqs[0]["status"], "skipped")
        self.assertIn("no study", reqs[0]["notes"][0])

    def test_sheer_is_not_curtains(self):
        acts, _, _ = self.read("Sheer white curtains in the living room, linen curtains in the master bedroom.")
        win = self.ops(acts, "set_windows")
        self.assertEqual([w["treatment"] for w in win], ["sheer", "curtains"])
        self.assertEqual(win[1]["fabric"], ib.COLOURS["linen"])

    def test_no_rugs_anywhere(self):
        acts, _, _ = self.read("No rugs anywhere.")
        self.assertEqual(self.ops(acts, "remove_items"), [{"do": "remove_items", "rooms": "all", "item": "furniture_rug", "req": 0}])

    def test_rooms_joined_by_and(self):
        acts, _, _ = self.read("The kitchen and dining room get grey terrazzo floors with a cove ceiling and spotlights.")
        want = {room_id(self.els, "Kitchen"), room_id(self.els, "Dining Room")}
        for a in acts:
            self.assertEqual(set(a["rooms"]), want, a)
        self.assertEqual({a.get("style") or a.get("light") or a.get("finish") for a in acts}, {"terrazzo", "cove", "spots"})

    def test_room_style_stays_in_its_room(self):
        acts, _, style = self.read("Make the dining feel luxurious with a chandelier.")
        self.assertIsNone(style)
        st = self.ops(acts, "apply_style")[0]
        self.assertEqual(st["rooms"], [room_id(self.els, "Dining Room")])
        self.assertEqual(acts[0]["do"], "apply_style")

    def test_house_style_first(self):
        acts, _, style = self.read("Oak floors in the bedrooms. A warm Japandi home.")
        self.assertEqual(style, "japandi")
        self.assertEqual(acts[0]["do"], "apply_style")

    def test_furniture_colour_count_and_kids_room(self):
        acts, _, _ = self.read("Lots of plants in the living room, two leather armchairs in the family lounge. The kids room gets a bunk bed.")
        adds = self.ops(acts, "add_furniture")
        self.assertEqual((adds[0]["item"], adds[0]["count"]), ("furniture_plant", 3))
        self.assertEqual((adds[1]["item"], adds[1]["count"], adds[1]["color"]), ("furniture_armchair", 2, ib.FABRICS["leather"]))
        self.assertEqual(adds[2]["item"], "furniture_bunk_bed")
        self.assertTrue(adds[2]["replace"])

    def test_subway_tiles_go_on_the_wall(self):
        acts, _, _ = self.read("The kitchen in white with subway tiles and a black marble floor.")
        self.assertIn("mat_subway", [a.get("material") for a in self.ops(acts, "paint_walls")])
        self.assertEqual(self.ops(acts, "set_floor")[0]["finish"], "marble_black")

    def test_exterior(self):
        acts, _, _ = self.read("Paint the exterior warm white with a pitched terracotta roof and glass railings.")
        ext = {k: v for a in self.ops(acts, "set_exterior") for k, v in a.items() if k not in ("do", "req")}
        self.assertEqual(ext, {"paint": ib.COLOURS["warm white"], "roofStyle": "pitched", "roof": ib.COLOURS["terracotta"], "railing": "glass"})


class DesignTest(unittest.TestCase):
    BRIEF = ("Warm Japandi throughout. Light oak floors everywhere except the bathrooms, which get terrazzo. "
             "The master bedroom in sage green with a walnut slatted wall behind the bed, sheer white curtains and a brass pendant. "
             "No rugs anywhere. Black window frames. Lots of plants in the living room, a green velvet sofa and two leather armchairs. "
             "The kids room gets a bunk bed. A navy accent wall in the study.")

    def test_every_requirement_reports(self):
        res = ib.design(self.BRIEF, demo(), 1)
        reqs = res["requirements"]
        self.assertEqual(len(reqs), 14)
        by = {r["text"]: r for r in reqs}
        self.assertEqual(by["a navy accent wall in the study"]["status"], "skipped")
        self.assertTrue(all(r["status"] in ("done", "partial") for r in reqs if "study" not in r["text"]))
        self.assertEqual(res["client_ops"][0]["do"], "apply_style")
        types = [e["type"] for e in res["elements"]]
        self.assertIn("furniture_bunk_bed", types)
        sofa = [e for e in res["elements"] if e["type"] in ("furniture_sofa", "furniture_sofa2", "furniture_sectional")]
        self.assertTrue(sofa and sofa[0]["color"] == ib.COLOURS["green"])

    def test_furnish_empty_rooms_first(self):
        bare = [e for e in demo() if not e["type"].startswith("furniture_")]
        res = ib.design("A green velvet sofa in the living room.", bare, 1, furnish_empty=True)
        self.assertTrue(res["furnished"])
        sofas = [e for e in res["elements"] if e["type"] in ("furniture_sofa", "furniture_sofa2", "furniture_sectional")]
        self.assertTrue(any(e.get("color") for e in sofas) or any(o["do"] == "recolor_furniture" for o in res["client_ops"]))

    def test_empty_plan_is_refused(self):
        with self.assertRaises(pe.EditError):
            ib.design("Japandi", [], 1)


class EditUsesBriefReaderTest(unittest.TestCase):
    def test_edit_finishes(self):
        els = demo()
        res = pe.ask("light oak floors everywhere except the bathrooms", els, [], None, 1, None)
        rooms = res["client_ops"][0]["rooms"]
        self.assertNotIn(room_id(els, "Attached Bath"), rooms)
        res = pe.ask("a deep navy accent wall in the study", els, [], None, 1, None)
        self.assertEqual(res["client_ops"], [])
        self.assertIn("no study", res["summary"])
        res = pe.ask("add a reading chair to bedroom 2", els, [], None, 1, None)
        self.assertIn("armchair", res["summary"])


if __name__ == "__main__":
    unittest.main()


class PhotoPromptTest(unittest.TestCase):
    """Room photos: the owner's words first, the plan's finishes for what they didn't describe."""

    def setUp(self):
        import render_ai
        self.ra = render_ai

    def test_owner_words_lead_and_defaults_give_way(self):
        p = self.ra.furnish_prompt("japandi", "living", "A green velvet sofa facing a fluted wood TV wall, no rug, no TV unit",
                                   "model", 5, 4)
        self.assertTrue(p.startswith("The owner asked for"))
        self.assertIn("(1) A green velvet sofa facing a fluted wood TV wall", p)
        self.assertNotIn("three-seat sofa", p)          # the owner's sofa replaces the usual one
        self.assertNotIn("on a rug", p)
        self.assertIn("a coffee table", p)               # the table stays, only its rug goes
        self.assertIn("there must be none in the picture: rug, TV unit", p)

    def test_plan_finishes_unless_owner_describes_them(self):
        fin = {"wall": "#a3b18a", "wallIsColor": True, "floor": "herringbone", "ceiling": "cove", "light": "pendant",
               "frame": "black", "treatment": "sheer", "fabric": "#f4f2ee"}
        p = self.ra.furnish_prompt("modern", "master_bedroom", "", "model", 4, 4, fin)
        for words in ("painted sage green", "herringbone", "cove", "pendant lights", "black window frames", "sheer"):
            self.assertIn(words, p)
        p = self.ra.furnish_prompt("modern", "master_bedroom", "walls in dusty pink and a terrazzo floor", "model", 4, 4, fin)
        self.assertNotIn("sage green", p)
        self.assertNotIn("herringbone", p)
        self.assertIn("cove", p)

    def test_empty_room_uses_plan_finishes_not_style_shell(self):
        p = self.ra.empty_prompt(1, "modern", "bedroom", 4, 3, 1, finishes={"wall": "#2e3e5c", "floor": "oak"})
        self.assertIn("painted navy", p)
        self.assertNotIn("warm-white plaster walls", p)

    def test_colour_names(self):
        self.assertEqual([self.ra.colour_name(h) for h in ("#a3b18a", "#2e3e5c", "#c46a45")], ["sage green", "navy", "terracotta"])
