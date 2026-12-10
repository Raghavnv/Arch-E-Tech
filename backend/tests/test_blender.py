"""Blender Studio: the scene built from a plan, the walkthrough route and the room cameras."""
import asyncio
import io
import json
import math
import os
import sys
import unittest
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
sys.path.insert(0, BACKEND)
sys.path.insert(0, os.path.join(BACKEND, "blender"))

import scene_logic as S  # noqa: E402


def demo():
    with open(os.path.join(BACKEND, "demo_house.json")) as fh:
        return json.load(fh)


def through_wall(scene, a, b, level=1):
    """The first wall (outside its doorways) that a straight walk from a to b passes through, if any."""
    n = max(2, int(math.hypot(b[0] - a[0], b[1] - a[1]) / 0.05))
    for w in scene["walls"]:
        if w["level"] != level:
            continue
        for i in range(n + 1):
            x, y = a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n
            vx, vy = x - w["x0"], y - w["y0"]
            s = vx * w["ux"] + vy * w["uy"]
            if 0 <= s <= w["L"] and abs(vx * w["nx"] + vy * w["ny"]) < w["t"] / 2:
                if not any(o["type"] == "door" and o["s0"] <= s <= o["s1"] for o in w["openings"]):
                    return w["id"]
    return None


class SceneFromPlan(unittest.TestCase):
    def setUp(self):
        d = demo()
        self.scene = S.build_scene({"elements": d["elements"], "facade": d["facade"], "site": d["site"]})

    def test_every_opening_is_on_a_wall(self):
        ops = [e for e in demo()["elements"] if e["type"] in ("door", "window")]
        placed = sum(len(w["openings"]) for w in self.scene["walls"])
        self.assertEqual(placed, len(ops))

    def test_wall_pieces_leave_the_openings_open(self):
        for w in self.scene["walls"]:
            for o in w["openings"]:
                mid = (o["s0"] + o["s1"]) / 2
                for s0, s1, z0, z1 in w["pieces"]:
                    if s0 < mid < s1:
                        # only the sill below a window and the header above any opening
                        self.assertTrue(z1 <= o["z0"] + 1e-6 or z0 >= o["z1"] - 1e-6, (w["id"], o["id"]))

    def test_outside_walls_and_parapets(self):
        self.assertGreater(sum(1 for w in self.scene["walls"] if w["exterior"]), 8)
        self.assertTrue(any(w["parapet"] for w in self.scene["walls"]))

    def test_front_door_faces_outdoors(self):
        fr = self.scene["front"]
        self.assertIsNotNone(fr["room"])
        x, y = fr["x"] + fr["out"][0] * 0.6, fr["y"] + fr["out"][1] * 0.6
        self.assertFalse(any(S.inside(r["rect"], x, y) for r in self.scene["rooms"] if r["level"] == 1 and not r["outdoor"]))

    def test_slab_openings_for_the_stairs(self):
        st = next(s for s in self.scene["stairs"] if not s["arrival"])
        hole = S._stair_rect(st)
        cx, cy = (hole[0] + hole[2]) / 2, (hole[1] + hole[3]) / 2
        floor_slabs = [s for s in self.scene["slabs"] if s["kind"] == "floor"]
        self.assertTrue(floor_slabs)
        self.assertFalse(any(S.inside(s["rect"], cx, cy) for s in floor_slabs))

    def test_room_cameras_are_clear(self):
        rooms = [c for c in self.scene["cameras"] if c["kind"] == "room"]
        self.assertEqual(len(rooms), len([r for r in self.scene["rooms"] if r["kind"] not in ("ramp", "parking")]))
        for c in rooms:
            room = next(r for r in self.scene["rooms"] if r["id"] == c["room"])
            self.assertTrue(S.inside(room["rect"], c["pos"][0], c["pos"][1]), c["label"])

    def test_walkthrough_starts_outside_and_never_crosses_a_wall(self):
        keys = self.scene["walkthrough"]
        self.assertGreater(len(keys), 10)
        first = keys[0]["pos"]
        self.assertFalse(any(S.inside(r["rect"], first[0], first[1]) for r in self.scene["rooms"] if r["level"] == 1))
        for a, b in zip(keys, keys[1:]):
            self.assertGreaterEqual(b["t"], a["t"])
            self.assertIsNone(through_wall(self.scene, a["pos"], b["pos"]), (a["t"], b["t"]))

    def test_material_kinds(self):
        self.assertEqual(S.classify_material("#aabbcc")["kind"], "paint")
        self.assertEqual(S.classify_material("herringbone")["pattern"], "herringbone")
        self.assertEqual(S.classify_material("marble_white")["kind"], "marble")
        self.assertEqual(S.classify_material("scan_abc")["kind"], "image")
        self.assertEqual(S.classify_material("vitrified_grey")["kind"], "tile")

    def test_rect_minus(self):
        parts = S.rect_minus((0, 0, 10, 10), (4, 4, 6, 6))
        self.assertAlmostEqual(sum((p[2] - p[0]) * (p[3] - p[1]) for p in parts), 96)
        self.assertEqual(S.rect_minus((0, 0, 1, 1), (5, 5, 6, 6)), [(0, 0, 1, 1)])


class GeneratedHousesWalk(unittest.TestCase):
    """Freshly generated houses: the walkthrough goes through doors, never through walls."""

    def test_generated_plans(self):
        os.environ.pop("GROQ_API_KEY", None)
        import main
        for prompt in ("3 bedroom bungalow 2200 sq ft with a patio and a study",
                       "4 bed home 2400 sq ft two floors balcony terrace",
                       "2 bedroom compact house 900 sq ft"):
            for _ in range(2):
                res = asyncio.run(main.generate_floor_plan(main.AIPrompt(prompt=prompt)))
                scene = S.build_scene({"elements": res["elements"]})
                keys = scene["walkthrough"]
                self.assertTrue(keys, prompt)
                for a, b in zip(keys, keys[1:]):
                    self.assertIsNone(through_wall(scene, a["pos"], b["pos"]), f"{prompt}: {a['t']}–{b['t']}")


class Package(unittest.TestCase):
    def test_zip_has_everything_to_render(self):
        import blender_service as B
        d = demo()
        data = B.package_zip(B.BlenderScene(elements=d["elements"], facade=d["facade"], site=d["site"], textures={
            "scan_x": {"image": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "tile_m": 0.5},
            "../evil": {"image": "data:image/png;base64,AAAA"}}))
        names = zipfile.ZipFile(io.BytesIO(data)).namelist()
        for need in ("house/scene.json", "house/build_house.py", "house/render.command", "house/render.bat", "house/README.txt",
                     "house/textures/scan_x.png"):
            self.assertIn(need, names)
        self.assertFalse(any("evil" in n for n in names))


if __name__ == "__main__":
    unittest.main()
