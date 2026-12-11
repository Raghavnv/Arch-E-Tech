"""Blender Studio renders handed to a render computer: the queue, the worker routes and the files."""
import json
import os
import sys
import unittest
from types import SimpleNamespace

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
sys.path.insert(0, BACKEND)

from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

import models  # noqa: E402
import blender_service as B  # noqa: E402

TOKEN = "test-render-token"


def demo():
    with open(os.path.join(BACKEND, "demo_house.json")) as fh:
        return json.load(fh)


class RenderComputer(unittest.TestCase):
    def setUp(self):
        self.env = {k: os.environ.get(k) for k in ("BLENDER_WORKER_TOKEN", "BLENDER_MODE")}
        os.environ["BLENDER_WORKER_TOKEN"] = TOKEN
        os.environ["BLENDER_MODE"] = "remote"
        B._SEEN.update(at=0.0, version=None, name=None)
        engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        models.Base.metadata.create_all(bind=engine)
        Session = sessionmaker(bind=engine)

        def get_db():
            db = Session()
            try:
                yield db
            finally:
                db.close()

        self.user = SimpleNamespace(id=7)

        def owned(pid, db, user):
            if pid != 1:
                raise HTTPException(status_code=404, detail="Project not found")
            return SimpleNamespace(id=1, name="Demo")

        app = FastAPI()
        app.include_router(B.make_router(get_db, lambda: self.user, owned))
        self.c = TestClient(app)
        self.w = {"Authorization": f"Bearer {TOKEN}"}

    def tearDown(self):
        for k, v in self.env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def start(self):
        d = demo()
        r = self.c.post("/api/projects/1/blender/jobs", json={
            "elements": d["elements"], "facade": d["facade"], "site": d["site"], "outputs": ["exterior"]})
        self.assertEqual(r.status_code, 200, r.text)
        return r.json()

    def test_status_says_renders_go_to_the_render_computer(self):
        s = self.c.get("/api/blender/status").json()
        self.assertTrue(s["remote"])
        self.assertFalse(s["server_render"])
        self.assertFalse(s["worker"]["online"])
        self.c.post("/api/blender/worker/claim", json={"version": "5.3.1", "name": "Mac"}, headers=self.w)
        s = self.c.get("/api/blender/status").json()
        self.assertTrue(s["worker"]["online"])
        self.assertEqual(s["worker"]["version"], "5.3.1")

    def test_a_job_waits_until_claimed(self):
        job = self.start()
        self.assertEqual(job["status"], "queued")
        self.assertEqual(job["current"], "Waiting for the render computer")
        listed = self.c.get("/api/projects/1/blender/jobs").json()
        self.assertEqual([j["id"] for j in listed], [job["id"]])

    def test_wrong_token_is_refused(self):
        r = self.c.post("/api/blender/worker/claim", json={}, headers={"Authorization": "Bearer nope"})
        self.assertEqual(r.status_code, 401)
        r = self.c.post("/api/blender/worker/claim", json={})
        self.assertEqual(r.status_code, 401)

    def test_claim_render_upload_finish(self):
        job = self.start()
        claim = self.c.post("/api/blender/worker/claim", json={}, headers=self.w).json()
        self.assertEqual(claim["job"]["id"], job["id"])
        self.assertIn("--only", claim["job"]["args"])
        self.assertIn("rooms", json.loads(claim["scene"]))
        self.assertIn("import bpy", claim["script"])
        # nothing else is waiting
        self.assertIsNone(self.c.post("/api/blender/worker/claim", json={}, headers=self.w).json()["job"])

        jid = job["id"]
        r = self.c.put(f"/api/blender/worker/jobs/{jid}/files/exterior_front.jpg", content=b"JPEGDATA" * 10, headers=self.w)
        self.assertEqual(r.json(), {"stop": False})
        r = self.c.post(f"/api/blender/worker/jobs/{jid}/events", headers=self.w, json={"events": [
            {"stage": "build", "done": 1, "total": 1},
            {"stage": "stills", "done": 1, "total": 2, "file": "exterior_front.jpg", "label": "Front of the house"}]})
        self.assertEqual(r.json(), {"stop": False})
        mid = self.c.get(f"/api/blender/jobs/{jid}").json()
        self.assertEqual(mid["status"], "running")
        self.assertGreater(mid["percent"], 0)
        self.assertEqual([f["file"] for f in mid["files"]], ["exterior_front.jpg"])

        self.c.post(f"/api/blender/worker/jobs/{jid}/finish", json={"ok": True}, headers=self.w)
        done = self.c.get(f"/api/blender/jobs/{jid}").json()
        self.assertEqual((done["status"], done["percent"]), ("done", 100))

        f = self.c.get(f"/api/blender/files/{jid}/exterior_front.jpg")
        self.assertEqual(f.content, b"JPEGDATA" * 10)
        self.assertEqual(f.headers["content-type"], "image/jpeg")
        part = self.c.get(f"/api/blender/files/{jid}/exterior_front.jpg", headers={"Range": "bytes=0-3"})
        self.assertEqual((part.status_code, part.content), (206, b"JPEG"))

        # deleting a finished render removes it and its files
        self.c.delete(f"/api/blender/jobs/{jid}")
        self.assertEqual(self.c.get(f"/api/blender/files/{jid}/exterior_front.jpg").status_code, 404)

    def test_stop_reaches_the_render_computer(self):
        job = self.start()
        self.c.post("/api/blender/worker/claim", json={}, headers=self.w)
        self.c.delete(f"/api/blender/jobs/{job['id']}")
        r = self.c.post(f"/api/blender/worker/jobs/{job['id']}/events", json={"events": []}, headers=self.w)
        self.assertEqual(r.json(), {"stop": True})
        self.assertEqual(self.c.get(f"/api/blender/jobs/{job['id']}").json()["status"], "cancelled")

    def test_failure_is_reported(self):
        job = self.start()
        self.c.post("/api/blender/worker/claim", json={}, headers=self.w)
        self.c.post(f"/api/blender/worker/jobs/{job['id']}/finish", headers=self.w,
                    json={"ok": False, "error": "Blender stopped with an error.", "log": "a\nOut of memory"})
        j = self.c.get(f"/api/blender/jobs/{job['id']}").json()
        self.assertEqual(j["status"], "failed")
        self.assertEqual(j["detail"], "Out of memory")

    def test_bad_file_names_are_refused(self):
        job = self.start()
        self.c.post("/api/blender/worker/claim", json={}, headers=self.w)
        r = self.c.put(f"/api/blender/worker/jobs/{job['id']}/files/..%2Fx", content=b"x", headers=self.w)
        self.assertIn(r.status_code, (400, 404))


if __name__ == "__main__":
    unittest.main()
