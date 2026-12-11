#!/usr/bin/env python3
"""
Render computer for Blender Studio: renders the live site's Blender jobs on this machine.

The server (with BLENDER_WORKER_TOKEN set and no Blender of its own) keeps each render in a queue.
This program asks for the next one every few seconds, builds the house in this computer's Blender,
sends progress as it goes and uploads every photo, film and .blend when it is made. Only Python's
standard library is used, so the Mac's own python3 runs it:

    export BLENDER_WORKER_TOKEN=...            # the same value as on the server
    caffeinate -i python3 backend/blender/render_worker.py --server https://your-backend.onrender.com

Options: --blender /path/to/blender (otherwise BLENDER_BIN, `blender` on the PATH or a standard
install), --name (shown in Blender Studio), --once (render one job, then stop).
"""
import argparse
import base64
import json
import os
import platform
import re
import shutil
import ssl
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

IDLE_WAIT = 5            # seconds between asks when there is nothing to render
SEND_EVERY = 1.5         # seconds between progress reports while rendering

CANDIDATES = ["/Applications/Blender.app/Contents/MacOS/Blender", "/usr/bin/blender", "/usr/local/bin/blender",
              "/snap/bin/blender", r"C:\Program Files\Blender Foundation\Blender\blender.exe"]


def find_blender(given):
    for p in [given, os.getenv("BLENDER_BIN"), shutil.which("blender"), *CANDIDATES]:
        if p and os.path.exists(p):
            return p
    return None


def blender_version(exe):
    try:
        out = subprocess.run([exe, "--version"], capture_output=True, text=True, timeout=60).stdout
        m = re.search(r"Blender\s+([\d.]+)", out)
        return m.group(1) if m else None
    except Exception:
        return None


def ssl_context():
    """HTTPS certificates: python.org's Python on a Mac ships with none, so use certifi or the system's list."""
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        pass
    for f in ("/etc/ssl/cert.pem", "/private/etc/ssl/cert.pem", "/etc/ssl/certs/ca-certificates.crt"):
        if os.path.exists(f):
            return ssl.create_default_context(cafile=f)
    return ssl.create_default_context()


CONTEXT = ssl_context()


def log(msg):
    print(time.strftime("%H:%M:%S"), msg, flush=True)


class Server:
    def __init__(self, url, token):
        self.url, self.token = url.rstrip("/"), token

    def call(self, method, path, body=None, raw=None, timeout=60):
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        req = urllib.request.Request(self.url + path, data=data, method=method, headers={
            "Authorization": f"Bearer {self.token}",
            "Content-Type": "application/octet-stream" if raw is not None else "application/json"})
        with urllib.request.urlopen(req, timeout=timeout, context=CONTEXT) as r:
            return json.loads(r.read() or b"{}")

    def retry(self, method, path, body=None, raw=None, tries=5, timeout=60):
        """The call, tried again after network trouble (a sleeping host takes a while to wake)."""
        for i in range(tries):
            try:
                return self.call(method, path, body, raw, timeout)
            except urllib.error.HTTPError as e:
                if e.code < 500:
                    raise
                err = e
            except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
                err = e
            time.sleep(min(30, 2 * (i + 1)))
        raise err


def render(server, exe, claim):
    job = claim["job"]
    jid = job["id"]
    log(f"Rendering {jid[:8]}: {', '.join(job['plan'].get('do') or [])}")
    stopped = False
    with tempfile.TemporaryDirectory(prefix="archetech-") as tmp:
        with open(os.path.join(tmp, "scene.json"), "w") as fh:
            fh.write(claim["scene"])
        with open(os.path.join(tmp, "build_house.py"), "w") as fh:
            fh.write(claim["script"])
        for rel, b64 in (claim.get("textures") or {}).items():
            if not re.fullmatch(r"textures/[A-Za-z0-9_\-]+\.(jpg|png|webp)", rel):
                continue
            os.makedirs(os.path.join(tmp, "textures"), exist_ok=True)
            with open(os.path.join(tmp, rel), "wb") as fh:
                fh.write(base64.b64decode(b64))
        out = os.path.join(tmp, "renders")
        os.makedirs(out, exist_ok=True)
        cmd = [exe, "-b", "-P", os.path.join(tmp, "build_house.py"), "--", "--scene", os.path.join(tmp, "scene.json"),
               "--out", out, *job["args"]]
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1, cwd=tmp)
        sent, pending, tail, last = set(), [], [], time.time()

        def upload(name):
            nonlocal stopped
            path = os.path.join(out, name)
            if name in sent or not re.fullmatch(r"[A-Za-z0-9_.\-]{1,80}", name) or not os.path.isfile(path):
                return
            with open(path, "rb") as fh:
                r = server.retry("PUT", f"/api/blender/worker/jobs/{jid}/files/{name}", raw=fh.read(), timeout=600)
            sent.add(name)
            stopped = stopped or r.get("stop")
            log(f"  sent {name}")

        def flush():
            nonlocal pending, last, stopped
            if pending:
                r = server.retry("POST", f"/api/blender/worker/jobs/{jid}/events", {"events": pending})
                stopped = stopped or r.get("stop")
                pending = []
            last = time.time()

        try:
            for line in proc.stdout:
                line = line.rstrip()
                if not line.startswith("@@PROGRESS "):
                    tail = (tail + [line])[-40:]
                    continue
                try:
                    ev = json.loads(line[len("@@PROGRESS "):])
                except ValueError:
                    continue
                # a file is sent before the event naming it, so the site never links to a missing file
                if ev.get("file") and ev.get("stage") in ("stills", "storyboard", "saved") and (ev.get("done") or 0) > 0:
                    upload(ev["file"])
                if ev.get("stage") == "done":
                    for r in ev.get("results") or []:
                        upload(r.get("file", ""))
                pending.append(ev)
                if ev.get("file") or ev.get("stage") == "done" or time.time() - last > SEND_EVERY:
                    flush()
                if stopped:
                    log("  stopped from Blender Studio")
                    proc.terminate()
                    break
            code = proc.wait()
            if not stopped:
                flush()
                ok = code == 0
                server.retry("POST", f"/api/blender/worker/jobs/{jid}/finish",
                             {"ok": ok, "error": None if ok else "Blender stopped with an error.",
                              "log": "\n".join(tail[-12:])})
                log("  done" if ok else f"  Blender failed (exit {code})")
        except KeyboardInterrupt:
            proc.terminate()
            server.retry("POST", f"/api/blender/worker/jobs/{jid}/finish",
                         {"ok": False, "error": "The render computer was stopped."}, tries=2)
            raise
        except Exception as e:
            proc.terminate()
            log(f"  failed: {e}")
            try:
                server.retry("POST", f"/api/blender/worker/jobs/{jid}/finish",
                             {"ok": False, "error": f"The render computer hit an error ({e.__class__.__name__})."}, tries=2)
            except Exception:
                pass


def main():
    ap = argparse.ArgumentParser(description="Render the live site's Blender Studio jobs on this computer.")
    ap.add_argument("--server", default=os.getenv("ARCHETECH_SERVER"), help="the backend's URL")
    ap.add_argument("--token", default=os.getenv("BLENDER_WORKER_TOKEN"), help="or set BLENDER_WORKER_TOKEN")
    ap.add_argument("--blender", help="path to Blender")
    ap.add_argument("--name", default=platform.node() or "render computer")
    ap.add_argument("--once", action="store_true", help="render one job, then stop")
    a = ap.parse_args()
    if not a.server or not a.token:
        sys.exit("Give the server (--server https://…) and the token (BLENDER_WORKER_TOKEN).")
    exe = find_blender(a.blender)
    if not exe:
        sys.exit("Blender not found. Install it from https://www.blender.org or pass --blender /path/to/blender.")
    version = blender_version(exe)
    server = Server(a.server, a.token)
    log(f"Blender {version or '?'} at {exe}. Waiting for renders from {server.url} (Ctrl+C to stop).")
    warned = False
    while True:
        try:
            claim = server.call("POST", "/api/blender/worker/claim", {"version": version, "name": a.name}, timeout=90)
            warned = False
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")[:200]
            if e.code in (401, 409):
                sys.exit(f"The server refused this render computer ({e.code}): {detail}")
            claim = None
        except Exception as e:
            if not warned:
                log(f"Can't reach the server ({e.__class__.__name__}); trying again.")
                warned = True
            claim = None
        if claim and claim.get("job"):
            render(server, exe, claim)
            if a.once:
                return
            continue
        time.sleep(IDLE_WAIT)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print()
