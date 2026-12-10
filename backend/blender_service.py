"""
Blender Studio: the house as a photoreal Blender scene.

Two ways to use it:
  * Package: a zip with the scene (the plan in metres, every finish and piece of furniture), the build
    script and one-click render scripts. Open it on any computer with Blender (free, blender.org):
    double-click render.command (macOS / Linux) or render.bat (Windows), or open house in Blender with
    build_house.py to keep designing.
  * Render here: when this server has Blender (BLENDER_BIN, or a standard install), it renders the
    stills, a walkthrough storyboard, the walkthrough and orbit films, and a .blend, in the background,
    with progress. One job runs at a time; the rest wait their turn.

Routes:
  GET    /api/blender/status                         whether this server can render, and Blender's version
  POST   /api/projects/{id}/blender/package          the zip
  POST   /api/projects/{id}/blender/jobs             start a render job
  GET    /api/projects/{id}/blender/jobs             this project's jobs, newest first
  GET    /api/blender/jobs/{job}                     one job's progress and results
  DELETE /api/blender/jobs/{job}                     stop a job
  GET    /api/blender/files/{job}/{name}             a finished file (the job id is the key, so <img> and
                                                     <video> can load it without a login header)
"""
from __future__ import annotations

import base64
import io
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
import zipfile
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "blender"))
import scene_logic  # noqa: E402

BUILD_SCRIPT = os.path.join(HERE, "blender", "build_house.py")
JOBS_DIR = os.getenv("BLENDER_JOBS_DIR") or os.path.join(HERE, "blender_renders")
MAX_TEXTURE_BYTES = 6 * 1024 * 1024

_CANDIDATES = [
    "/Applications/Blender.app/Contents/MacOS/Blender",
    "/usr/bin/blender", "/usr/local/bin/blender", "/snap/bin/blender",
    r"C:\Program Files\Blender Foundation\Blender\blender.exe",
]


def blender_bin() -> str | None:
    """The Blender executable this server can use, if any."""
    env = os.getenv("BLENDER_BIN")
    if env and os.path.exists(env):
        return env
    found = shutil.which("blender")
    if found:
        return found
    for p in _CANDIDATES:
        if os.path.exists(p):
            return p
    # newest versioned Windows install
    root = r"C:\Program Files\Blender Foundation"
    if os.path.isdir(root):
        for d in sorted(os.listdir(root), reverse=True):
            exe = os.path.join(root, d, "blender.exe")
            if os.path.exists(exe):
                return exe
    return None


_VERSION: dict = {}


def blender_version() -> str | None:
    exe = blender_bin()
    if not exe:
        return None
    if exe not in _VERSION:
        try:
            out = subprocess.run([exe, "--version"], capture_output=True, text=True, timeout=30).stdout
            m = re.search(r"Blender\s+([\d.]+)", out)
            _VERSION[exe] = m.group(1) if m else "unknown"
        except Exception:
            _VERSION[exe] = None
    return _VERSION[exe]


# --------------------------------------------------------------------------------------------
# requests
# --------------------------------------------------------------------------------------------
class BlenderScene(BaseModel):
    """Everything the scene needs, resolved by the Studio: the plan as it is on screen (saved or not)."""
    elements: list
    name: str | None = None
    facade: dict | None = None
    site: dict | None = None
    catalog: dict = Field(default_factory=dict)          # furniture type -> {w, d, h, name, parts}
    floors: dict = Field(default_factory=dict)           # floor finish id -> {color, rough}
    wall_finishes: dict = Field(default_factory=dict)    # wall finish id -> {color}
    textures: dict = Field(default_factory=dict)         # scanned material id -> {image (data URL), tile_m}


class BlenderJob(BlenderScene):
    outputs: list[Literal["exterior", "dusk", "rooms", "storyboard", "walk", "orbit", "blend"]] = \
        ["exterior", "dusk", "rooms", "storyboard"]
    rooms: list[str] | None = None                       # room ids to photograph (default: every room)
    quality: Literal["preview", "final"] = "preview"
    time: Literal["golden", "day"] = "golden"
    film: Literal["short", "full"] = "short"             # short: the first 45 s of the walk


# --------------------------------------------------------------------------------------------
# the scene and its package
# --------------------------------------------------------------------------------------------
def _write_textures(textures: dict, folder: str) -> tuple[dict, dict]:
    """Scanned materials' pictures as files beside the scene; returns id -> relative path, id -> size."""
    paths, sizes = {}, {}
    os.makedirs(os.path.join(folder, "textures"), exist_ok=True)
    for tid, t in (textures or {}).items():
        if not re.fullmatch(r"[A-Za-z0-9_\-]{1,64}", str(tid)) or not isinstance(t, dict):
            continue
        img = str(t.get("image") or "")
        m = re.match(r"data:image/(png|jpe?g|webp);base64,(.+)", img, re.S)
        if not m:
            continue
        try:
            raw = base64.b64decode(m.group(2))
        except ValueError:
            continue
        if len(raw) > MAX_TEXTURE_BYTES:
            continue
        ext = "jpg" if m.group(1).startswith("jp") else m.group(1)
        rel = f"textures/{tid}.{ext}"
        with open(os.path.join(folder, rel), "wb") as fh:
            fh.write(raw)
        paths[tid] = rel
        try:
            sizes[tid] = max(0.2, min(5.0, float(t.get("tile_m") or 1.0)))
        except (TypeError, ValueError):
            sizes[tid] = 1.0
    return paths, sizes


def make_scene(req: BlenderScene, folder: str) -> dict:
    if not any(isinstance(e, dict) and e.get("type") == "room" for e in req.elements):
        raise HTTPException(status_code=400, detail="The plan has no rooms yet: draw or generate a house first.")
    paths, sizes = _write_textures(req.textures, folder)
    scene = scene_logic.build_scene({
        "elements": req.elements, "name": req.name, "facade": req.facade or {}, "site": req.site or {},
        "catalog": req.catalog, "floors": req.floors, "wall_finishes": req.wall_finishes, "textures": paths,
    })
    scene["texture_sizes"] = sizes
    with open(os.path.join(folder, "scene.json"), "w") as fh:
        json.dump(scene, fh)
    return scene


README = """Arch-E-Tech house for Blender
=============================

You need Blender 4.2 or newer (free from https://www.blender.org/download/).

Render everything (photos of the outside and every room, a walkthrough storyboard and film,
an orbit film and a .blend file) into the "renders" folder:

  macOS / Linux   double-click render.command   (or run:  sh render.command)
  Windows         double-click render.bat

To open the house in Blender and keep designing, open Blender, go to Scripting, open
build_house.py and press Run Script; or from a terminal:

  blender -P build_house.py -- --scene scene.json --do none

Options (add after the --):
  --quality final         1920 x 1080 stills at 384 samples (default: preview, 1280 x 720)
  --do stills,storyboard,walk,orbit,blend
  --time day              midday sun instead of golden hour
  --seconds 45            only the first 45 seconds of each film
  --engine cycles         films in Cycles too (much slower, a little better)

Plan units are metres; the house stands at the origin with the plan's x along X.
Cameras: one per room (a photographer's corner view), the front, an aerial and a dusk view,
plus the animated Walkthrough and Orbit cameras.
"""

RUN_SH = """#!/bin/sh
cd "$(dirname "$0")"
B="${BLENDER:-}"
[ -z "$B" ] && [ -x /Applications/Blender.app/Contents/MacOS/Blender ] && B=/Applications/Blender.app/Contents/MacOS/Blender
[ -z "$B" ] && B="$(command -v blender)"
if [ -z "$B" ]; then echo "Blender not found. Install it from https://www.blender.org/download/ or set BLENDER=/path/to/blender"; exit 1; fi
"$B" -b -P build_house.py -- --scene scene.json --out renders "$@"
echo "Done: see the renders folder."
"""

RUN_BAT = """@echo off
cd /d "%~dp0"
set B=%BLENDER%
if "%B%"=="" for /d %%D in ("C:\\Program Files\\Blender Foundation\\Blender*") do set B=%%D\\blender.exe
if not exist "%B%" (echo Blender not found. Install it from https://www.blender.org/download/ & pause & exit /b 1)
"%B%" -b -P build_house.py -- --scene scene.json --out renders %*
echo Done: see the renders folder.
pause
"""


def package_zip(req: BlenderScene) -> bytes:
    tmp = os.path.join(JOBS_DIR, "_pkg_" + uuid.uuid4().hex)
    os.makedirs(tmp, exist_ok=True)
    try:
        make_scene(req, tmp)
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            z.write(os.path.join(tmp, "scene.json"), "house/scene.json")
            z.write(BUILD_SCRIPT, "house/build_house.py")
            for f in os.listdir(os.path.join(tmp, "textures")):
                z.write(os.path.join(tmp, "textures", f), f"house/textures/{f}")
            z.writestr("house/README.txt", README)
            info = zipfile.ZipInfo("house/render.command")
            info.external_attr = 0o755 << 16
            z.writestr(info, RUN_SH)
            z.writestr("house/render.bat", RUN_BAT.replace("\n", "\r\n"))
        return buf.getvalue()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# --------------------------------------------------------------------------------------------
# render jobs
# --------------------------------------------------------------------------------------------
_JOBS: dict[str, dict] = {}
_LOCK = threading.Lock()
_QUEUE: list[str] = []
_WORKER: dict = {"thread": None}
FPS = 24


def _job_dir(job_id: str) -> str:
    return os.path.join(JOBS_DIR, job_id)


def _save(job: dict):
    path = os.path.join(_job_dir(job["id"]), "job.json")
    try:
        with open(path + ".tmp", "w") as fh:
            json.dump({k: v for k, v in job.items() if not k.startswith("_")}, fh)
        os.replace(path + ".tmp", path)
    except OSError:
        pass


def _load(job_id: str) -> dict | None:
    if not re.fullmatch(r"[0-9a-f]{32}", job_id or ""):
        return None
    with _LOCK:
        if job_id in _JOBS:
            return _JOBS[job_id]
    try:
        with open(os.path.join(_job_dir(job_id), "job.json")) as fh:
            job = json.load(fh)
    except (OSError, ValueError):
        return None
    if job.get("status") in ("queued", "running"):        # the server restarted under it
        job["status"] = "failed"
        job["error"] = "The server restarted while this was rendering. Start it again."
    with _LOCK:
        _JOBS[job_id] = job
    return job


def _plan(scene: dict, req: BlenderJob) -> dict:
    """What the job will render and how much work each part is (for an honest progress bar)."""
    want = set(req.outputs)
    only = []
    if "exterior" in want:
        only += ["exterior_front", "exterior_aerial"]
    if "dusk" in want:
        only.append("exterior_dusk")
    if "rooms" in want:
        pick = set(req.rooms or [])
        only += [c["name"] for c in scene["cameras"] if c["kind"] == "room" and (not pick or c.get("room") in pick)]
    do = []
    if only:
        do.append("stills")
    for k in ("storyboard", "walk", "orbit", "blend"):
        if k in want:
            do.append(k)
    walk_s = scene["walkthrough"][-1]["t"] if scene.get("walkthrough") else 0
    orbit_s = scene["orbit"][-1]["t"] if scene.get("orbit") else 0
    cap = 45 if req.film == "short" else None
    walk_frames = int(min(walk_s, cap or walk_s) * FPS) if "walk" in want else 0
    orbit_frames = int(min(orbit_s, cap or orbit_s) * FPS) if "orbit" in want else 0
    still_cost = 10 if req.quality == "preview" else 40
    units = {"build": 2, "stills": len(only) * still_cost, "storyboard": 8 * 1.5 if "storyboard" in want else 0,
             "film": (walk_frames + orbit_frames) * (1.0 if req.quality == "preview" else 2.5),
             "saved": 1 if "blend" in want else 0}
    return {"do": do, "only": only, "units": units, "seconds": cap, "walk_frames": walk_frames,
            "orbit_frames": orbit_frames}


def _percent(job: dict) -> int:
    u = job["plan"]["units"]
    total = sum(u.values()) or 1
    done = job["_done"]
    return max(0, min(99 if job["status"] == "running" else 100, round(100 * sum(done.values()) / total)))


def _run(job_id: str):
    job = _JOBS[job_id]
    exe = blender_bin()
    if not exe:
        job.update(status="failed", error="Blender isn't installed on this server.")
        _save(job)
        return
    folder = _job_dir(job_id)
    out = os.path.join(folder, "renders")
    p = job["plan"]
    cmd = [exe, "-b", "-P", BUILD_SCRIPT, "--", "--scene", os.path.join(folder, "scene.json"), "--out", out,
           "--do", ",".join(p["do"]) or "none", "--quality", job["quality"], "--time", job["time"]]
    if p["only"]:
        cmd += ["--only", ",".join(p["only"])]
    if p["seconds"]:
        cmd += ["--seconds", str(p["seconds"])]
    job.update(status="running", started=time.time())
    _save(job)
    film_base = 0
    film_cost = 1.0 if job["quality"] == "preview" else 2.5
    still_cost = 10 if job["quality"] == "preview" else 40
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1,
                                cwd=folder)
        job["_proc"] = proc
        tail = []
        last_film = None
        for line in proc.stdout:
            line = line.rstrip()
            if not line.startswith("@@PROGRESS "):
                tail = (tail + [line])[-40:]
                continue
            try:
                ev = json.loads(line[len("@@PROGRESS "):])
            except ValueError:
                continue
            st, done, total = ev.get("stage"), ev.get("done", 0), ev.get("total", 1) or 1
            d = job["_done"]
            if st == "build":
                d["build"] = 2 * done / total
            elif st == "stills":
                d["stills"] = still_cost * done
                if not ev.get("file"):                   # the next photo is starting
                    job["current"] = f"Photographing {ev.get('label') or 'the house'}"
            elif st == "storyboard":
                d["storyboard"] = 1.5 * done
                job["current"] = "Storyboarding the walkthrough"
            elif st == "film":
                f = ev.get("file")
                if f != last_film and last_film is not None:
                    film_base += job["_film_frames"].get(last_film, 0)
                last_film = f
                job["_film_frames"][f] = done
                d["film"] = (film_base + done) * film_cost
                job["current"] = f"Filming {'the walkthrough' if f == 'walkthrough.mp4' else 'round the outside'}: frame {done} of {total}"
            elif st == "saved":
                d["saved"] = 1
            elif st == "done":
                job["results"] = ev.get("results") or []
            if ev.get("file") and st in ("stills", "storyboard", "saved") and done > 0:
                _add_result(job, ev)
            job["percent"] = _percent(job)
            _save(job)
        code = proc.wait()
        if job.get("status") == "cancelled":
            pass
        elif code == 0:
            job.update(status="done", percent=100, current=None)
        else:
            job.update(status="failed", error="Blender stopped with an error.", log="\n".join(tail[-12:]))
    except Exception as e:                           # never leaves a job "running" for ever
        job.update(status="failed", error=f"Couldn't run Blender ({e.__class__.__name__}).")
    finally:
        job.pop("_proc", None)
        job["finished"] = time.time()
        _save(job)


def _add_result(job, ev):
    name = ev["file"]
    if any(r["file"] == name for r in job.get("results", [])):
        return
    kind = "blend" if name.endswith(".blend") else "storyboard" if name.startswith("walk_") else "still"
    job.setdefault("results", []).append({"file": name, "kind": kind, "label": ev.get("label") or name})


def _worker():
    while True:
        with _LOCK:
            if not _QUEUE:
                _WORKER["thread"] = None
                return
            job_id = _QUEUE.pop(0)
        if _JOBS.get(job_id, {}).get("status") == "queued":
            _run(job_id)


def start_job(req: BlenderJob, owner_id: int, project_id: int) -> dict:
    job_id = uuid.uuid4().hex
    folder = _job_dir(job_id)
    os.makedirs(os.path.join(folder, "renders"), exist_ok=True)
    scene = make_scene(req, folder)
    job = {"id": job_id, "owner": owner_id, "project": project_id, "status": "queued", "created": time.time(),
           "quality": req.quality, "time": req.time, "outputs": list(req.outputs), "plan": _plan(scene, req),
           "percent": 0, "current": "Waiting for Blender", "results": [], "_done": {}, "_film_frames": {}}
    with _LOCK:
        _JOBS[job_id] = job
        _QUEUE.append(job_id)
        if _WORKER["thread"] is None:
            t = threading.Thread(target=_worker, daemon=True)
            _WORKER["thread"] = t
            t.start()
    _save(job)
    return job


def public(job: dict) -> dict:
    out = {k: v for k, v in job.items() if not k.startswith("_") and k not in ("owner", "log")}
    renders = os.path.join(_job_dir(job["id"]), "renders")
    out["files"] = [{**r, "url": f"/api/blender/files/{job['id']}/{r['file']}"} for r in job.get("results", [])
                    if os.path.isfile(os.path.join(renders, r["file"]))]
    out["queue_position"] = _QUEUE.index(job["id"]) + 1 if job["id"] in _QUEUE else 0
    if job.get("status") == "failed" and job.get("log"):
        out["detail"] = job["log"].splitlines()[-1][:300]
    return out


# --------------------------------------------------------------------------------------------
# routes
# --------------------------------------------------------------------------------------------
def make_router(get_db, get_current_user, owned_project) -> APIRouter:
    router = APIRouter(tags=["blender"])

    @router.get("/api/blender/status")
    def status():
        exe = blender_bin()
        return {"server_render": bool(exe), "version": blender_version() if exe else None,
                "busy": sum(1 for j in _JOBS.values() if j.get("status") in ("queued", "running"))}

    @router.post("/api/projects/{project_id}/blender/package")
    def package(project_id: int, req: BlenderScene, db=Depends(get_db), user=Depends(get_current_user)):
        project = owned_project(project_id, db, user)
        data = package_zip(req)
        safe = re.sub(r"[^A-Za-z0-9_-]+", "-", req.name or project.name or "house").strip("-")[:40] or "house"
        return Response(data, media_type="application/zip",
                        headers={"Content-Disposition": f'attachment; filename="{safe}-blender.zip"'})

    @router.post("/api/projects/{project_id}/blender/jobs")
    def create_job(project_id: int, req: BlenderJob, db=Depends(get_db), user=Depends(get_current_user)):
        owned_project(project_id, db, user)
        if not blender_bin():
            raise HTTPException(status_code=503, detail="This server has no Blender. Download the Blender package "
                                                        "and render it on your own computer instead.")
        if not req.outputs:
            raise HTTPException(status_code=400, detail="Choose at least one thing to render.")
        mine = [j for j in _JOBS.values() if j.get("owner") == user.id and j.get("status") in ("queued", "running")]
        if len(mine) >= 2:
            raise HTTPException(status_code=429, detail="Two renders are already waiting for you. Let one finish first.")
        return public(start_job(req, user.id, project_id))

    @router.get("/api/projects/{project_id}/blender/jobs")
    def list_jobs(project_id: int, db=Depends(get_db), user=Depends(get_current_user)):
        owned_project(project_id, db, user)
        jobs = []
        if os.path.isdir(JOBS_DIR):
            for name in os.listdir(JOBS_DIR):
                j = _load(name)
                if j and j.get("owner") == user.id and j.get("project") == project_id:
                    jobs.append(public(j))
        return sorted(jobs, key=lambda j: -j.get("created", 0))[:12]

    @router.get("/api/blender/jobs/{job_id}")
    def get_job(job_id: str, user=Depends(get_current_user)):
        job = _load(job_id)
        if not job or job.get("owner") != user.id:
            raise HTTPException(status_code=404, detail="Render not found")
        return public(job)

    @router.delete("/api/blender/jobs/{job_id}")
    def cancel_job(job_id: str, user=Depends(get_current_user)):
        job = _load(job_id)
        if not job or job.get("owner") != user.id:
            raise HTTPException(status_code=404, detail="Render not found")
        if job.get("status") in ("queued", "running"):
            job["status"] = "cancelled"
            with _LOCK:
                if job_id in _QUEUE:
                    _QUEUE.remove(job_id)
            proc = job.get("_proc")
            if proc:
                proc.terminate()
            _save(job)
        else:                                     # a finished job: delete it and its files
            shutil.rmtree(_job_dir(job_id), ignore_errors=True)
            with _LOCK:
                _JOBS.pop(job_id, None)
        return {"ok": True}

    @router.get("/api/blender/files/{job_id}/{name}")
    def get_file(job_id: str, name: str):
        if not re.fullmatch(r"[0-9a-f]{32}", job_id) or not re.fullmatch(r"[A-Za-z0-9_.\-]{1,80}", name) or ".." in name:
            raise HTTPException(status_code=404, detail="Not found")
        path = os.path.join(_job_dir(job_id), "renders", name)
        if not os.path.isfile(path):
            raise HTTPException(status_code=404, detail="Not found")
        media = {"jpg": "image/jpeg", "png": "image/png", "mp4": "video/mp4", "blend": "application/octet-stream"}
        ext = name.rsplit(".", 1)[-1].lower()
        headers = {"Content-Disposition": f'attachment; filename="{name}"'} if ext == "blend" else {}
        return FileResponse(path, media_type=media.get(ext, "application/octet-stream"), headers=headers)

    return router
