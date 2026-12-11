from fastapi import FastAPI, File, UploadFile, Depends, HTTPException, Response, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func, text
from sqlalchemy.orm import Session
from passlib.context import CryptContext
from datetime import datetime, timezone, timedelta
from pydantic import BaseModel, Field
from typing import Literal, Optional
import jwt
import json
import os
import shutil
from tempfile import NamedTemporaryFile
from fastapi.security import OAuth2PasswordBearer
from groq import Groq

import models
import multi_floor
from database import engine, Base, get_db, add_missing_columns, DB_KIND

# Create database tables
Base.metadata.create_all(bind=engine)
add_missing_columns()

app = FastAPI(title="Arch-E-Tech API")

# Configure CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],     # so downloads keep their file names
)

# Auth Configuration
SECRET_KEY = os.getenv("JWT_SECRET_KEY", "arch-e-tech-super-secret-key-for-jwt")
ALGORITHM = "HS256"
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/auth/login")

# -----------------------------------------------------------------
# Pydantic Schemas (API Requests)
# -----------------------------------------------------------------
class UserCreate(BaseModel):
    full_name: str
    email: str
    password: str

class UserLogin(BaseModel):
    email: str
    password: str

class ProjectCreate(BaseModel):
    name: str
    elements_data: list = []
    site: dict | None = None

class ProjectUpdate(BaseModel):
    elements_data: list

class AIPrompt(BaseModel):
    prompt: str
    # the plot, when known: frontage (along the road) x depth in metres, the side the road is on,
    # and whether to follow Vastu. Any of these can also come from the prompt ("30x40 plot, east facing, vastu").
    plot_width_m: float | None = None
    plot_depth_m: float | None = None
    facing: Literal["N", "E", "S", "W"] | None = None
    vastu: bool | None = None
    # outdoor spaces ticked on the form: {"patio": bool, "balcony": bool, "terrace": bool}
    outdoor: dict | None = None
    # a basement: {"cars": 0-4, "uses": ["theatre", "gym", "store", ...]}
    basement: dict | None = None

class AIChatRequest(BaseModel):
    message: str
    elements: list

class ComplianceRequest(BaseModel):
    elements: list

class ReportRequest(BaseModel):
    elements: list

# -----------------------------------------------------------------
# Pydantic Schemas (Structured Outputs)
# -----------------------------------------------------------------
ROOM_KIND_LITERAL = Literal["living", "dining", "kitchen", "master_bedroom", "bedroom",
                            "bathroom", "study", "utility"]

class RoomItem(BaseModel):
    kind: ROOM_KIND_LITERAL
    area_sqm: float
    model_config = {"extra": "forbid"}

class RoomProgramSchema(BaseModel):
    layout_style: Literal["auto", "compact", "wing", "split"]
    total_area_sqm: float
    rooms: list[RoomItem]
    model_config = {"extra": "forbid"}


class RoomRect(BaseModel):
    kind: Literal["living", "dining", "kitchen", "master_bedroom", "bedroom",
                  "bathroom", "study", "utility", "lounge"]
    x: int
    y: int
    w: int
    h: int
    model_config = {"extra": "forbid"}


class LayoutSchema(BaseModel):
    rooms: list[RoomRect]
    model_config = {"extra": "forbid"}


class ComplianceSchema(BaseModel):
    status: str
    messages: list[str]
    model_config = {"extra": "forbid"}


# -----------------------------------------------------------------
# Auth Helpers & Endpoints
# -----------------------------------------------------------------
def create_access_token(email: str):
    expire = datetime.now(timezone.utc) + timedelta(days=7)
    return jwt.encode({"sub": email, "exp": expire}, SECRET_KEY, algorithm=ALGORITHM)

def get_current_user(token: str = Depends(oauth2_scheme), db: Session = Depends(get_db)):
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        email: str = payload.get("sub")
        if email is None:
            raise HTTPException(status_code=401, detail="Invalid token")
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid token")
    
    user = db.query(models.User).filter(models.User.email == email).first()
    if user is None:
        raise HTTPException(status_code=401, detail="User not found")
    return user

@app.post("/api/auth/register")
def register_user(user: UserCreate, db: Session = Depends(get_db)):
    user.email = user.email.strip().lower()
    if not user.email or not user.password:
        raise HTTPException(status_code=400, detail="Email and password are required")
    db_user = db.query(models.User).filter(func.lower(models.User.email) == user.email).first()
    if db_user:
        raise HTTPException(status_code=400, detail="Email already registered")
    
    hashed_password = pwd_context.hash(user.password)
    new_user = models.User(full_name=user.full_name, email=user.email, hashed_password=hashed_password)
    
    db.add(new_user)
    db.commit()
    db.refresh(new_user)
    
    token = create_access_token(new_user.email)
    return {"token": token, "user": {"id": new_user.id, "email": new_user.email, "name": new_user.full_name}}

@app.post("/api/auth/login")
def login_user(user: UserLogin, db: Session = Depends(get_db)):
    # accounts made before emails were lower-cased may be stored with capitals
    db_user = db.query(models.User).filter(func.lower(models.User.email) == user.email.strip().lower()).first()
    if not db_user or not pwd_context.verify(user.password, db_user.hashed_password):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    
    token = create_access_token(db_user.email)
    return {"token": token, "user": {"id": db_user.id, "email": db_user.email, "name": db_user.full_name}}

# -----------------------------------------------------------------
# Projects CRUD
# -----------------------------------------------------------------
@app.get("/api/projects")
def get_projects(db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    return db.query(models.Project).filter(models.Project.owner_id == current_user.id).all()

@app.post("/api/projects")
def create_project(project: ProjectCreate, db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    new_project = models.Project(
        name=project.name,
        elements_data=project.elements_data,
        site=project.site,
        owner_id=current_user.id
    )
    db.add(new_project)
    db.commit()
    db.refresh(new_project)
    return new_project

@app.post("/api/projects/demo")
def create_demo(db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    """A finished sample house for the account to explore: plan, plot, solar and rainwater, a scanned
    material and two layout options (demo_house.json)."""
    with open(os.path.join(os.path.dirname(__file__), "demo_house.json")) as fh:
        demo = json.load(fh)
    p = models.Project(name=demo["name"], elements_data=demo["elements"], site=demo["site"], facade=demo["facade"],
                       materials=demo["materials"], options=demo["options"], owner_id=current_user.id)
    db.add(p)
    db.commit()
    db.refresh(p)
    return p


@app.get("/api/projects/{project_id}")
def get_project(project_id: int, db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    project = db.query(models.Project).filter(models.Project.id == project_id, models.Project.owner_id == current_user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project

@app.put("/api/projects/{project_id}")
def update_project(project_id: int, project_update: ProjectUpdate, db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    project = db.query(models.Project).filter(models.Project.id == project_id, models.Project.owner_id == current_user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    
    project.elements_data = project_update.elements_data
    db.commit()
    return {"status": "success"}

@app.delete("/api/projects/{project_id}")
def delete_project(project_id: int, db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    project = db.query(models.Project).filter(models.Project.id == project_id, models.Project.owner_id == current_user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    
    db.query(models.RoomRender).filter(models.RoomRender.project_id == project.id).delete()
    db.query(models.SavedPhoto).filter(models.SavedPhoto.project_id == project.id).update({models.SavedPhoto.project_id: None})
    db.delete(project)
    db.commit()
    return {"status": "success"}

@app.post("/api/projects/{project_id}/duplicate")
def duplicate_project(project_id: int, db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    project = db.query(models.Project).filter(models.Project.id == project_id, models.Project.owner_id == current_user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    
    new_project = models.Project(
        name=f"{project.name} (Copy)",
        owner_id=current_user.id,
        elements_data=project.elements_data
    )
    db.add(new_project)
    db.commit()
    db.refresh(new_project)
    return new_project

# -----------------------------------------------------------------
# AI room photos (empty room -> same room furnished)
# -----------------------------------------------------------------
class RoomShot(BaseModel):
    room_key: str
    room_name: str = ""
    kind: str = "living"
    style: str = "modern"
    width_m: float | None = None
    depth_m: float | None = None
    windows: int = 0
    finishes: dict | None = None    # the room's walls, accent wall, floor, ceiling, lights and windows, from the plan

class RoomUpload(RoomShot):
    image: str          # data URL: the owner's own photo, or the room captured from the 3D house
    source: Literal["upload", "model", "model_furnished"] = "upload"

class RoomFurnish(BaseModel):
    room_key: str
    style: str = "modern"
    prompt: str = ""
    width_m: float | None = None     # the room's size, so the furniture is scaled and counted to fit
    depth_m: float | None = None
    finishes: dict | None = None     # as in RoomShot, so the photo shows the room as designed


def _owned_project(project_id: int, db: Session, user: models.User) -> models.Project:
    project = db.query(models.Project).filter(models.Project.id == project_id,
                                              models.Project.owner_id == user.id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


import plan_import  # noqa: E402  (needs the helpers above)
import sharing  # noqa: E402
import extras  # noqa: E402
import options  # noqa: E402
import blender_service  # noqa: E402
app.include_router(blender_service.make_router(get_db, get_current_user, _owned_project))
app.include_router(plan_import.make_router(get_db, get_current_user, _owned_project))
app.include_router(sharing.make_router(get_db, get_current_user, _owned_project))
app.include_router(extras.make_router(get_db, get_current_user, _owned_project))
app.include_router(options.make_router(get_db, get_current_user, _owned_project))


def _render_out(r: models.RoomRender) -> dict:
    return {"room_key": r.room_key, "room_name": r.room_name, "kind": r.kind, "style": r.style,
            "empty_image": r.empty_image, "furnished_image": r.furnished_image, "prompt": r.prompt,
            "empty_source": r.empty_source}


def _render_row(db: Session, project_id: int, shot: RoomShot) -> models.RoomRender:
    row = db.query(models.RoomRender).filter(models.RoomRender.project_id == project_id,
                                             models.RoomRender.room_key == shot.room_key).first()
    if not row:
        row = models.RoomRender(project_id=project_id, room_key=shot.room_key)
        db.add(row)
    row.room_name, row.kind, row.style = shot.room_name, shot.kind, shot.style
    return row


def _render_call(fn, *args):
    import render_ai
    try:
        return fn(*args)
    except render_ai.RenderError as e:
        raise HTTPException(status_code=e.status, detail=str(e))


@app.get("/api/render/status")
def render_status():
    import render_ai
    return {"enabled": render_ai.configured(), "styles": {k: v["name"] for k, v in render_ai.STYLES.items()}}


@app.get("/api/projects/{project_id}/renders")
def list_renders(project_id: int, db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    _owned_project(project_id, db, current_user)
    rows = db.query(models.RoomRender).filter(models.RoomRender.project_id == project_id).all()
    return [_render_out(r) for r in rows]


@app.post("/api/projects/{project_id}/renders/empty")
def render_empty_room(project_id: int, shot: RoomShot, db: Session = Depends(get_db),
                      current_user: models.User = Depends(get_current_user)):
    """Photograph the bare room. Rooms of this house already photographed are references, so it matches them."""
    import render_ai
    _owned_project(project_id, db, current_user)
    others = db.query(models.RoomRender).filter(
        models.RoomRender.project_id == project_id, models.RoomRender.room_key != shot.room_key,
        models.RoomRender.style == shot.style, models.RoomRender.empty_image.isnot(None)).all()
    # the living room sets the look of the house, so it goes first
    others.sort(key=lambda r: (r.kind not in ("living", "lounge", "dining"), r.updated_at or datetime.min))
    refs = [r.empty_image for r in others[:2]]
    prompt = render_ai.empty_prompt(project_id, shot.style, shot.kind, shot.width_m, shot.depth_m,
                                    shot.windows, has_refs=bool(refs), finishes=shot.finishes)
    image = _render_call(render_ai.generate, prompt, refs)
    row = _render_row(db, project_id, shot)
    row.empty_image, row.furnished_image = image, None    # a new empty room makes the old furnished one stale
    row.empty_source = "ai"
    db.commit()
    return _render_out(row)


@app.post("/api/projects/{project_id}/renders/upload")
def upload_empty_room(project_id: int, shot: RoomUpload, db: Session = Depends(get_db),
                      current_user: models.User = Depends(get_current_user)):
    """Use the owner's own photo, or the room captured from the 3D house, as the room's base picture."""
    import render_ai
    _owned_project(project_id, db, current_user)
    try:
        image = render_ai.normalise_upload(shot.image)
    except Exception:
        raise HTTPException(status_code=400, detail="That file isn't an image we can read. Use a JPG or PNG.")
    row = _render_row(db, project_id, shot)
    row.empty_image, row.furnished_image, row.empty_source = image, None, shot.source
    db.commit()
    return _render_out(row)


# -----------------------------------------------------------------
# Saved photos (the owner's gallery of renders they liked)
# -----------------------------------------------------------------
class PhotoSave(BaseModel):
    project_id: int | None = None
    room_key: str | None = None
    room_name: str | None = None
    title: str = ""
    kind: Literal["furnished", "empty", "cutaway", "exterior"] = "furnished"
    style: str | None = None
    prompt: str | None = None
    image: str

class PhotoRename(BaseModel):
    title: str


def _photo_out(p: models.SavedPhoto, full: bool = False) -> dict:
    out = {"id": p.id, "project_id": p.project_id, "room_key": p.room_key, "room_name": p.room_name,
           "title": p.title, "kind": p.kind, "style": p.style, "prompt": p.prompt, "thumb": p.thumb,
           "created_at": p.created_at.isoformat() if p.created_at else None}
    if full:
        out["image"] = p.image
    return out


def _own_photo(photo_id: int, db: Session, user: models.User) -> models.SavedPhoto:
    p = db.query(models.SavedPhoto).filter(models.SavedPhoto.id == photo_id, models.SavedPhoto.owner_id == user.id).first()
    if not p:
        raise HTTPException(status_code=404, detail="Photo not found")
    return p


@app.get("/api/photos")
def list_photos(project_id: int | None = None, db: Session = Depends(get_db),
                current_user: models.User = Depends(get_current_user)):
    """The gallery: thumbnails only, newest first (GET /api/photos/{id} has the full image)."""
    q = db.query(models.SavedPhoto).filter(models.SavedPhoto.owner_id == current_user.id)
    if project_id is not None:
        q = q.filter(models.SavedPhoto.project_id == project_id)
    projects = {p.id: p.name for p in db.query(models.Project).filter(models.Project.owner_id == current_user.id)}
    rows = q.order_by(models.SavedPhoto.created_at.desc()).all()
    return [{**_photo_out(p), "project_name": projects.get(p.project_id)} for p in rows]


@app.get("/api/photos/{photo_id}")
def get_photo(photo_id: int, db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    return _photo_out(_own_photo(photo_id, db, current_user), full=True)


@app.post("/api/photos")
def save_photo(req: PhotoSave, db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    import render_ai
    if req.project_id is not None:
        _owned_project(req.project_id, db, current_user)
    try:
        thumb = render_ai.thumbnail(req.image)
    except Exception:
        raise HTTPException(status_code=400, detail="That image couldn't be read.")
    title = req.title.strip()[:80] or req.room_name or "Untitled photo"
    p = models.SavedPhoto(owner_id=current_user.id, project_id=req.project_id, room_key=req.room_key,
                          room_name=req.room_name, title=title, kind=req.kind, style=req.style,
                          prompt=req.prompt, image=req.image, thumb=thumb)
    db.add(p)
    db.commit()
    db.refresh(p)
    return _photo_out(p)


@app.put("/api/photos/{photo_id}")
def rename_photo(photo_id: int, req: PhotoRename, db: Session = Depends(get_db),
                 current_user: models.User = Depends(get_current_user)):
    p = _own_photo(photo_id, db, current_user)
    if not req.title.strip():
        raise HTTPException(status_code=400, detail="The name can't be empty.")
    p.title = req.title.strip()[:80]
    db.commit()
    return _photo_out(p)


@app.delete("/api/photos/{photo_id}")
def delete_photo(photo_id: int, db: Session = Depends(get_db), current_user: models.User = Depends(get_current_user)):
    db.delete(_own_photo(photo_id, db, current_user))
    db.commit()
    return {"status": "success"}


class ConceptRequest(BaseModel):
    plan_image: str             # data URL of the 2D plan, framed tightly
    aspect: float = 1.33        # plan width / height, so the picture is oriented like the plan
    mode: Literal["cutaway", "exterior"] = "cutaway"
    style: str = "modern"
    prompt: str = ""
    rooms: list[str] = []


@app.post("/api/projects/{project_id}/concept")
def render_concept(project_id: int, req: ConceptRequest, db: Session = Depends(get_db),
                   current_user: models.User = Depends(get_current_user)):
    """Concept Viz: turn the floor plan into a 3D cutaway or an exterior view of the finished house."""
    import render_ai
    _owned_project(project_id, db, current_user)
    w, h = (1024, 768) if req.aspect >= 1 else (768, 1024)
    if req.mode == "exterior":
        w, h = 1024, 768
    prompt = render_ai.concept_prompt(req.mode, req.style, req.rooms, req.prompt)
    image = _render_call(render_ai.generate, prompt, [req.plan_image], w, h)
    key = f"__concept_{req.mode}__"
    row = _render_row(db, project_id, RoomShot(room_key=key, room_name=f"Concept ({req.mode})", kind="concept", style=req.style))
    row.furnished_image, row.prompt = image, req.prompt     # the plan picture is cheap to remake, so not stored
    db.commit()
    return {"mode": req.mode, "image": image}


@app.post("/api/projects/{project_id}/renders/furnish")
def render_furnished_room(project_id: int, req: RoomFurnish, db: Session = Depends(get_db),
                          current_user: models.User = Depends(get_current_user)):
    """Furnish the room in its own empty photo, the way the user described."""
    import render_ai
    _owned_project(project_id, db, current_user)
    row = db.query(models.RoomRender).filter(models.RoomRender.project_id == project_id,
                                             models.RoomRender.room_key == req.room_key).first()
    if not row or not row.empty_image:
        raise HTTPException(status_code=400, detail="Make the empty room photo first.")
    prompt = render_ai.furnish_prompt(req.style, row.kind, req.prompt, row.empty_source,
                                       req.width_m, req.depth_m, req.finishes)
    row.furnished_image = _render_call(render_ai.generate, prompt, [row.empty_image])
    row.prompt = req.prompt      # row.style stays the house style the empty rooms were made in
    db.commit()
    return _render_out(row)


# -----------------------------------------------------------------
# Generative Blueprint Synthesis (Groq GPT-OSS-20B)
# -----------------------------------------------------------------
ROOM_PROGRAM_PROMPT = """You are an architect's assistant. Convert the user's request into a ROOM PROGRAM only.
Do not output coordinates or geometry; software draws the plan.
Output JSON: {"layout_style": string, "total_area_sqm": number, "rooms": [{"kind": string, "area_sqm": number}]}.
layout_style is the house concept, chosen like an architect would for this kind of home:
"compact" = bedrooms open straight off the living area (small flats, studios, 1-2 bed homes, cottages);
"wing" = one day zone with a single bedroom wing (typical 2-4 bed houses, bungalows, duplex-style homes);
"split" = day zone in the middle with separate bedroom wings either side (villas, large or luxury homes, 4+ beds);
"auto" if unsure. Vary your choice between requests when more than one suits the brief.
Allowed kinds: living, dining, kitchen, master_bedroom, bedroom, bathroom, study, utility.
Rules: always include one living and one kitchen; exactly one master_bedroom if any bedroom is wanted,
extra bedrooms use "bedroom"; at least one bathroom; typical areas: living 20-35, dining 10-16,
kitchen 9-15, master_bedroom 18-26, bedroom 12-16 (the master is always the biggest bedroom), bathroom 4-7, study 8-12, utility 3-5.
A request for N bedrooms means N bedrooms in total with the master counted among them
("3 bedroom house" = 1 master_bedroom + 2 bedroom, never 3 extra bedrooms).
Only add a study or utility when the user asks for one.
Respect counts and total area stated by the user."""


def _ask_room_program(prompt: str):
    api_key = os.getenv("GROQ_API_KEY")
    if not api_key:
        return None
    client = Groq(api_key=api_key)
    schema = RoomProgramSchema.model_json_schema()
    for attempt in range(1, 4):
        try:
            if attempt < 3:
                rf = {"type": "json_schema",
                      "json_schema": {"name": "room_program", "strict": True, "schema": schema}}
            else:
                rf = {"type": "json_object"}
            resp = client.chat.completions.create(
                model="openai/gpt-oss-20b",
                messages=[{"role": "system", "content": ROOM_PROGRAM_PROMPT},
                          {"role": "user", "content": f"User Request: {prompt}"}],
                response_format=rf,
                temperature=0.3,
                max_completion_tokens=3000,
                reasoning_effort="low",
            )
            raw = resp.choices[0].message.content
            if not raw:
                raise ValueError("empty response")
            data = json.loads(raw)
            rooms = [r for r in data.get("rooms", []) if isinstance(r, dict) and "kind" in r]
            if not rooms:
                raise ValueError("no rooms")
            style = data.get("layout_style") if data.get("layout_style") in ("compact", "wing", "split") else "auto"
            return rooms, float(data.get("total_area_sqm") or 0), style
        except Exception as e:
            print(f"Room program error (attempt {attempt}/3): {e}")
    return None


# the layout step needs real spatial reasoning, so it can use a bigger model than the room-list step
LAYOUT_MODEL = os.getenv("LAYOUT_MODEL", "openai/gpt-oss-120b")

LAYOUT_PROMPT = """You are an experienced residential architect. Design a NEW house floor plan as axis-aligned room rectangles.
Grid: 1 unit = 0.5 m, x grows right, y grows down, (x, y) is a room's top-left corner, w and h are its size in units.
Output JSON: {"rooms": [{"kind": string, "x": int, "y": int, "w": int, "h": int}]}.
Kinds: living, dining, kitchen, master_bedroom, bedroom, bathroom, study, utility, lounge.

You are given REFERENCE PLANS of real-style houses. Study how they are organised, then design something different
in the same spirit: change the footprint (rectangle, L, T, Z or staggered wings; leave unused corners empty), the wing
arrangement, room order and proportions, and mirror or rotate the idea. Never copy a reference.

Rules:
- Rooms are solid rectangles and never overlap. Rooms that are neighbours touch exactly along a shared wall (no gaps inside the house).
- ONLY enclose the rooms in the brief. Do not invent extra rooms, corridors, lobbies, halls, closets or filler boxes. Circulation is open space:
  living, dining and (optionally) a "lounge" form one open area with no walls between them.
- Day zone: living, dining and kitchen are neighbours; dining touches living; kitchen touches dining or living; utility touches the kitchen.
- Spread the bedrooms around the house like a real home, never a hotel row: the master suite gets its own side of the
  house and must not share a wall with any other bedroom; the other bedrooms sit on a different side of the living area
  (front, back or the far end), and no straight row or column of the plan passes through more than 2 bedrooms.
  Vary where they go between designs.
- Every bedroom and study opens straight off the living room, dining room or lounge, so each must share at least 5 units of wall with one of them.
  Never line bedrooms along a corridor. Use a lounge (7+ units wide, open to the living/dining area, at most 2) only when 4+ bedrooms cannot all touch the living area.
- The master_bedroom touches its own ensuite bathroom. Other bathrooms touch a bedroom or the living area (at least 5 units of shared wall).
- Bedrooms are generous: each at least 11 m2 and at least 6 units on its short side. The master_bedroom is clearly the biggest bedroom (at least 15 m2 and at least 10% larger than any other bedroom).
- The living room has at least 6 units of outside wall for the entrance. Living, kitchen, bedrooms and study each touch an outside wall (for windows).
- No tiny leftover rooms: habitable rooms are at least 6 units on their short side, bathrooms at least 4.
- Sizes in m2 (units x units / 4): living 20-45, dining 10-20, kitchen 9-18, master bedroom 18-30, bedroom 12-20, study 8-14, bathroom 4-10, utility 3-7.
Use exactly the rooms listed in the brief."""


def _ask_layout(prompt: str, program, style: str, rng, wishes: dict | None = None):
    """LLM designs the plan from reference houses; returns a validated Layout or None."""
    from collections import Counter
    import plan_designer as pd
    from floorplan_builder import LayoutError

    api_key = os.getenv("GROQ_API_KEY")
    if not api_key:
        return None
    want = Counter(r.kind for r in program)
    beds = want["master_bedroom"] + want["bedroom"]
    refs = pd.pick_references(beds, want["bathroom"], bool(want["study"]), rng, k=3)
    rooms_txt = ", ".join(f"{n} x {k}" for k, n in want.items())
    wishes = wishes or {}
    extra = ""
    if wishes.get("open_kitchen") is True:
        extra += "The kitchen is OPEN: it must share a long wall with the dining room or living room.\n"
    elif wishes.get("open_kitchen") is False:
        extra += "The kitchen is CLOSED: it is its own room with a door, still next to the dining room.\n"
    if wishes.get("powder"):
        extra += "One bathroom is a small powder room (3-4 m2) that opens off the living or dining area, not off a bedroom.\n"
    brief = (f"BRIEF: {prompt}\nRooms to include (exactly): {rooms_txt}. A lounge is the only optional extra.\n{extra}"
             f"Target total area about {round(pd.program_target_area(program))} m2.\n"
             f"Suggested concept: {style}.\n\nREFERENCE PLANS:\n"
             + "\n".join(json.dumps(pd.describe(m), separators=(",", ":")) for m in refs))
    client = Groq(api_key=api_key, timeout=45)
    schema = LayoutSchema.model_json_schema()
    messages = [{"role": "system", "content": LAYOUT_PROMPT}, {"role": "user", "content": brief}]
    for attempt in range(1, 4):
        try:
            resp = client.chat.completions.create(
                model=LAYOUT_MODEL,
                messages=messages,
                response_format={"type": "json_schema",
                                 "json_schema": {"name": "floor_plan", "strict": True, "schema": schema}},
                temperature=0.9,
                max_completion_tokens=6000,
                reasoning_effort="medium",
            )
            raw = resp.choices[0].message.content
            if not raw:
                raise ValueError("empty response")
            return pd.design_from_llm_rects(json.loads(raw).get("rooms", []), program,
                                            wishes.get("open_kitchen"), wishes.get("strict_baths", False))
        except LayoutError as e:
            print(f"LLM layout rejected (attempt {attempt}/3): {e}")
            messages += [{"role": "assistant", "content": raw},
                         {"role": "user", "content": f"That plan was rejected: {e}. Fix it and return the complete corrected plan."}]
        except Exception as e:
            print(f"LLM layout error (attempt {attempt}/3): {e}")
    return None


class PlanEditRequest(BaseModel):
    instruction: str
    elements: list
    selected: list[str] = []
    floor: int = 1                  # the floor on screen; edits go there unless the request names another
    catalog: dict | None = None     # the Studio's paints, finishes, ceilings and styles, so they can be asked for by name


class FurnishRequest(BaseModel):
    elements: list
    floor: int | None = None        # None: every floor
    refurnish: bool = False         # also replace furniture in rooms that already have some


@app.post("/api/ai/furnish-plan")
def furnish_plan(req: FurnishRequest):
    """Furniture for every empty room (an imported or hand-drawn plan has none): each piece against the
    right wall, clear of doors and windows, with room left to walk round it and use it."""
    import plan_actions as pa
    plan = pa.Plan(req.elements)
    done = plan.furnish_all(req.floor, req.refurnish)
    return {"elements": plan.els, "furnished": done, "pieces": sum(done.values())}


@app.post("/api/ai/edit-plan")
def edit_plan(req: PlanEditRequest):
    """Change the plan as described ("make this door narrower"); returns the edited elements."""
    import plan_editor
    if not req.instruction.strip():
        raise HTTPException(status_code=400, detail="Describe the change you want.")
    try:
        return plan_editor.ask(req.instruction, req.elements, req.selected, os.getenv("GROQ_API_KEY"), req.floor, req.catalog)
    except plan_editor.EditError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        print(f"Plan edit failed: {e}")
        raise HTTPException(status_code=502, detail="The AI service didn't answer. Try again in a moment.")


class InteriorDesignRequest(BaseModel):
    brief: str
    elements: list
    selected: list[str] = []
    floor: int = 1
    catalog: dict | None = None
    furnish_empty: bool = True     # furnish rooms that have nothing in them before reading the brief


@app.post("/api/ai/interior-design")
def interior_design(req: InteriorDesignRequest):
    """Design the whole interior from a written brief; every requirement comes back with what was done about it."""
    import interior_brief
    import plan_editor
    if len(req.brief) > 6000:
        raise HTTPException(status_code=400, detail="That brief is very long: keep it under 6,000 characters.")
    try:
        return interior_brief.design(req.brief, req.elements, req.floor, req.selected, req.catalog,
                                     os.getenv("GROQ_API_KEY"), req.furnish_empty)
    except plan_editor.EditError as e:
        raise HTTPException(status_code=400, detail=str(e))


def _design_layout(prompt, program, style, rng, wishes, use_llm=True, budget_s=2.0, gen_program=None, site=None):
    """One floor. The procedural generator comes first: it gives a different house almost every time.
    If it finds nothing sound, the LLM designs one from reference houses; then a reshaped reference;
    then the zoned generator. With a site, only the generator can respect the plot, so (None, "")
    means nothing fitted."""
    import layout_generator
    import plan_designer as pd
    from floorplan_builder import generate_layout
    layout = layout_generator.generate(gen_program or program, rng, wishes.get("open_kitchen"), budget_s=budget_s,
                                       site=site)
    if layout:
        return layout, "+generated"
    if site is not None:
        return None, ""
    layout = _ask_layout(prompt, program, style, rng, wishes) if use_llm else None
    if layout:
        return layout, "+designed"
    layout = pd.adapt_reference(program, rng, pd.program_target_area(program),
                                open_kitchen=wishes.get("open_kitchen"), strict_baths=wishes.get("strict_baths", False))
    if layout:
        return layout, "+reference"
    try:
        return generate_layout(program, style=style, open_kitchen=wishes.get("open_kitchen")), ""
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Layout generation failed: {e}")


def _multi_floor_plan(prompt, program, floors, wishes, style, rng, source, site=None, outdoor=None):
    """Share the rooms out over the floors, draw each floor, then stack them and add the stairs."""
    beds = sum(1 for r in program if r.kind in ("master_bedroom", "bedroom"))
    baths = sum(1 for r in program if r.kind == "bathroom" and r.name != "Powder Room")
    powders = sum(1 for r in program if r.name == "Powder Room")
    split = multi_floor.asked_split(prompt, beds, floors) or multi_floor.split_bedrooms(beds, floors, rng)
    programs, master_floor = multi_floor.floor_programs(program, split, baths, powders)
    if site is not None:
        programs = [_fit_floor(prog, site) for prog in programs]
    wants = multi_floor.wants_outdoor(prompt, outdoor)
    # the spare upstairs room (kitchen-sized, so the floors line up) becomes an inset terrace or balcony
    balcony = "terrace" if wants["terrace"] else "balcony" if wants["balcony"] else False
    # draw the floors a few times and keep the version where the stairs fit and the upper floors
    # sit best over the ground floor (little or nothing overhanging)
    best = None
    gen_failed = set()      # floors the procedural generator could not draw: don't keep paying for it
    for _attempt in range(4 if site is not None else 12):    # with a plot the floors already share limits
        layouts = []
        for f, prog in enumerate(programs):
            label = "Ground floor" if f == 0 else f"Floor {f + 1}"
            floor_prompt = (f"{label} of a {floors}-storey home. {prompt}" if f == 0 else
                            f"{label} of a {floors}-storey home: a family lounge at the top of the stairs and "
                            f"{split[f]} bedroom(s). The kitchen-sized room is really a {balcony or 'study'}.")
            floor_wishes = dict(wishes, strict_baths=True, powder=wishes.get("powder") if f == 0 else 0,
                                open_kitchen=wishes.get("open_kitchen") if f == 0 else False)
            # only the first try asks the LLM (seconds per floor); the redraws use the fast generators
            # upstairs without a balcony needs no stand-in kitchen (it used to become a study nobody asked for)
            gen_prog = [r for r in prog if r.kind != "kitchen"] if f > 0 and not balcony else None
            layout, how = _design_layout(floor_prompt, prog, style, rng, floor_wishes, use_llm=_attempt == 0,
                                         budget_s=0 if f in gen_failed and site is None else (1.0 if site else 0.5),
                                         gen_program=gen_prog, site=site)
            if layout is None:
                return None                     # this floor doesn't fit the plot
            if how != "+generated":
                gen_failed.add(f)
            layouts.append(layout)
        elements, overhang = multi_floor.finish(layouts, master_floor, balcony)
        # sound stairs count most: a clear landing at each end, no door swinging onto them, a way round
        faults = multi_floor.stair_faults(elements) if overhang is not None else 0.0
        score = 1e9 if overhang is None else overhang + faults       # a house with no stairs never wins
        if best is None or score < best[0]:
            best = (score, elements)
        if overhang is not None and overhang < 0.06 and faults == 0:
            break
    elements = best[1]
    return {"status": "success", "elements": elements, "floors": floors, "split": split,
            "source": f"{source}+floors"}


class BudgetRequest(BaseModel):
    budget: float
    currency_symbol: str = "₹"
    total: float
    breakdown: list = []
    rooms: list = []
    floors: int = 1
    area_sqft: float = 0


@app.post("/api/ai/budget-advice")
def budget_advice(req: BudgetRequest):
    """Where to cut back to meet the budget, ranked by saving against loss of comfort."""
    import budget_advisor
    if req.budget <= 0:
        raise HTTPException(status_code=400, detail="Enter your budget first.")
    return budget_advisor.advise(req.budget, req.currency_symbol, req.total, req.breakdown, req.rooms,
                                 req.floors, req.area_sqft, os.getenv("GROQ_API_KEY"))


class ExportRequest(BaseModel):
    elements: list
    floor: int = 1
    name: str = "Plan"
    imperial: bool = False


@app.post("/api/export/dxf")
def export_dxf(req: ExportRequest):
    """One floor of the plan as a DXF drawing (AutoCAD R12, metres) to download."""
    import re
    import export_cad
    try:
        dxf = export_cad.to_dxf(req.elements, req.floor, req.name[:80] or "Plan", req.imperial)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    base = re.sub(r"[^A-Za-z0-9_-]+", "-", req.name).strip("-")[:60] or "plan"
    fname = f"{base}-{'ground' if req.floor == 1 else f'floor-{req.floor}'}.dxf"
    return Response(content=dxf, media_type="application/dxf",
                    headers={"Content-Disposition": f'attachment; filename="{fname}"'})


class BuildingCheck(BaseModel):
    elements: list
    site: dict | None = None        # the project's plot, or one entered in the panel
    limits: dict | None = None      # overrides: coverage_pct, far, max_floors, max_height_m
    city: str | None = None         # the city whose typical bye-laws to use
    rwh_tank_l: float | None = None # a rainwater tank planned in Solar & rainwater, if any


@app.post("/api/ai/building-check")
def building_check(req: BuildingCheck):
    """Room sizes (National Building Code of India 2016), light and air, and the plot's limits."""
    import building_rules
    if not any(isinstance(e, dict) and e.get("type") == "room" for e in req.elements):
        raise HTTPException(status_code=400, detail="The plan has no rooms to check. Label rooms first (Rooms panel).")
    return building_rules.check(req.elements, req.site, req.limits, req.city, req.rwh_tank_l)


class ServicesRequest(BaseModel):
    elements: list


@app.post("/api/ai/services-layout")
def services_layout_api(req: ServicesRequest):
    """A first electrical and plumbing layout (points, counts) worked out from the plan's rooms."""
    import services_layout
    if not any(isinstance(e, dict) and e.get("type") == "room" for e in req.elements):
        raise HTTPException(status_code=400, detail="The plan has no rooms yet. Label rooms first (Rooms panel).")
    return services_layout.layout(req.elements)


class QuantitiesRequest(BaseModel):
    elements: list
    rates: Optional[dict] = None


@app.post("/api/ai/quantities")
def quantities_api(req: QuantitiesRequest):
    """Material quantities (cement, steel, sand, bricks, tiles, paint …), their cost and a build schedule."""
    import quantities
    try:
        return quantities.estimate(req.elements, req.rates)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


class VastuCheck(BaseModel):
    elements: list
    north: Literal["up", "right", "down", "left"] = "up"


class QuoteCheck(BaseModel):
    text: str = Field(min_length=3, max_length=20000)
    elements: list
    rates: dict | None = None


@app.post("/api/ai/check-quote")
def check_quote(req: QuoteCheck):
    """A contractor's quote (pasted text) checked against this house's estimate, trade by trade."""
    import quantities
    import quote_check
    try:
        q = quantities.estimate(req.elements, req.rates)
        return quote_check.check(req.text, q, os.getenv("GROQ_API_KEY"))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


class FutureFloor(BaseModel):
    elements: list
    site: dict | None = None
    city: str | None = None


@app.post("/api/ai/future-floor")
def future_floor_api(req: FutureFloor):
    """What it costs to make the house ready for one more floor now, against adding it later unprepared."""
    import future_floor
    if not any(isinstance(e, dict) and e.get("type") == "room" for e in req.elements):
        raise HTTPException(status_code=400, detail="The plan has no rooms yet.")
    return future_floor.plan(req.elements, req.site, req.city)


@app.post("/api/ai/vastu-check")
def vastu_check(req: VastuCheck):
    """Vastu checklist for the ground floor of any plan; north says which way north points on the drawing."""
    import vastu
    rooms, entrance = vastu.rooms_from_elements(req.elements)
    if not rooms:
        raise HTTPException(status_code=400, detail="The plan has no rooms to check. Label rooms first (Rooms panel).")
    report = vastu.evaluate(rooms, entrance, north=req.north)
    return {"score": report["score"], "checks": report["checks"]}


class BuildingRequest(BaseModel):
    plot_width_m: float
    plot_depth_m: float
    facing: Literal["N", "E", "S", "W"] = "S"
    flat_types: list[str] = ["2BHK", "2BHK"]
    floors: int = 4
    stilt: bool = True
    lift: bool | None = None
    city: str | None = None
    floor_types: list[list[str]] | None = None     # one list per floor of flats, when floors differ
    fit_rules: bool = False                        # change floors and parking until the rules pass


@app.post("/api/ai/building-options")
def building_options(req: BuildingRequest):
    """Which flats fit, 1 to 4 a floor, so the form only offers ones that work."""
    import apartments
    if not (6 <= req.plot_width_m <= 120 and 6 <= req.plot_depth_m <= 120):
        raise HTTPException(status_code=400, detail="The plot should be 6 to 120 m each way.")
    return {"options": apartments.options(req.plot_width_m, req.plot_depth_m, req.floors, req.stilt, req.city)}


@app.post("/api/ai/generate-building")
def generate_building(req: BuildingRequest):
    """A block of flats: stilt parking, a lobby with stairs and lift, and 1 to 4 flats a floor."""
    import apartments
    if not (6 <= req.plot_width_m <= 120 and 6 <= req.plot_depth_m <= 120):
        raise HTTPException(status_code=400, detail="The plot should be 6 to 120 m each way.")
    try:
        make = apartments.fit_rules if req.fit_rules else apartments.generate
        return make(req.plot_width_m, req.plot_depth_m, req.facing, req.flat_types, req.floors,
                    req.stilt, req.city, req.lift, floor_types=req.floor_types)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.post("/api/ai/generate-plan")
async def generate_floor_plan(payload: AIPrompt):
    """A house from a prompt, then the patio, balconies and terrace the owner asked for."""
    import random
    import plan_actions
    wants = multi_floor.wants_outdoor(payload.prompt, payload.outdoor)
    # a spread-out house can wrap its wings right round the living room; if the patio, balcony or
    # terrace asked for then has no outside wall to go on, the house is drawn again (a few times)
    for attempt in range(3):
        res = await _generate_floor_plan(payload)
        # a hallway that only leads to one or two rooms is folded into a room beside it
        if isinstance(res, dict) and res.get("elements"):
            import corridor_check
            try:
                res["elements"], _ = corridor_check.tidy(res["elements"])
            except Exception as e:                       # the plan as generated is still usable
                print(f"Corridor tidy failed: {e}")
        # a plan with a room nobody can get into is drawn again
        if attempt < 2 and isinstance(res, dict) and res.get("elements"):
            import plan_audit
            if any("no way into" in p for p in plan_audit.audit(res["elements"])):
                continue
        if not (isinstance(res, dict) and res.get("elements") and any(wants.values())):
            break
        try:
            els, notes = plan_actions.add_outdoor_spaces(res["elements"], wants, random.Random(), payload.prompt)
        except Exception as e:                           # the house itself is still good
            print(f"Outdoor spaces failed: {e}")
            break
        if attempt < 2 and any("no free outside wall" in n for n in notes):
            continue
        res["elements"] = els
        if notes:
            res["notes"] = (res.get("notes") or []) + notes
        break
    if isinstance(res, dict) and res.get("elements") and payload.basement:
        import basement
        try:
            els, report, notes = basement.add(res["elements"], res.get("site"), payload.basement.get("cars", 1),
                                              payload.basement.get("uses") or ["store"], random.Random(),
                                              ramp=payload.basement.get("ramp") or "short")
            res["elements"] = els
            res["basement"] = report
            res["notes"] = (res.get("notes") or []) + notes
        except ValueError as e:
            res["notes"] = (res.get("notes") or []) + [f"No basement: {e}"]
    # no door left swinging onto a flight, its landings or the opening above it (basement and patio doors
    # come in after the stairs were placed)
    if isinstance(res, dict) and res.get("elements"):
        try:
            multi_floor.clear_doors_round_stairs(res["elements"])
        except Exception as e:                           # the plan as drawn is still usable
            print(f"Clearing doors round the stairs failed: {e}")
    # what the brief asked for that a house plan doesn't draw, said rather than silently dropped
    if isinstance(res, dict) and res.get("elements"):
        from floorplan_builder import parse_prompt as _read_prompt
        asked = _read_prompt(payload.prompt).get("unsupported") or []
        said = {
            "garage": "The garage you asked for isn't drawn inside the house: add a basement with parking (cars) or keep a car porch on the site.",
            "pool": "The pool you asked for isn't drawn: the plan keeps the garden side open for it.",
            "lift": "The home lift you asked for isn't drawn: keep a 1.5 x 1.5 m space beside the stairs for one.",
        }
        if asked:
            res["notes"] = (res.get("notes") or []) + [said[w] for w in asked if w in said and not (w == "garage" and payload.basement)]
    # furnished afresh from the varied sets (each room a different arrangement), then nothing left
    # standing in a doorway
    if isinstance(res, dict) and res.get("elements"):
        import plan_audit
        try:
            plan = plan_actions.Plan(res["elements"])
            # living rooms, bedrooms, dining, study and outdoors afresh; the fitted kitchen, bathrooms,
            # utility and closets the generator laid out stay as they are
            plan.furnish_all(refurnish=True, keep=("kitchen", "bathroom", "utility", "closet"))
            # every bathroom has a WC and a basin, whatever else the generator gave it
            for r in [r for r in plan.rooms() if r.get("kind") == "bathroom"]:
                have = {e["type"] for e in plan.furniture_in(r)}
                for need, options in (("furniture_wc", ("furniture_wc",)),
                                      ("furniture_basin", ("furniture_vanity", "furniture_basin"))):
                    if not have & set(options):
                        for t, w in ((need, None), (need, 0.4 if need == "furniture_basin" else None)):
                            try:
                                plan.place(r, t, w_m=w)
                                break
                            except plan_actions.ActionError:
                                continue
            res["elements"] = plan.els
        except Exception as e:                       # the generator's own furniture stays
            print(f"Refurnishing failed: {e}")
        res["elements"], _ = plan_audit.clear_doorways(res["elements"])
        try:
            multi_floor.clear_doors_round_stairs(res["elements"])     # and nothing left on the stairs
        except Exception as e:
            print(f"Clearing round the stairs failed: {e}")
    return res


class BasementRequest(BaseModel):
    elements: list
    site: dict | None = None
    cars: int = 1
    uses: list[str] = ["store"]
    ramp: Literal["short", "long"] = "short"     # down the front yard, or the long ramp beside the house


@app.post("/api/ai/add-basement")
def add_basement(req: BasementRequest):
    """A basement under a plan that already exists: ramp or car lift, parking, stair and rooms."""
    import basement
    try:
        els, report, notes = basement.add(req.elements, req.site, req.cars, req.uses, ramp=req.ramp)
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {"elements": els, "basement": report, "notes": notes}


async def _generate_floor_plan(payload: AIPrompt):
    import random
    import plan_designer as pd
    from floorplan_builder import build_program, generate_layout, parse_prompt

    # what the owner spelled out, which every way of drawing the plan has to respect
    asked = parse_prompt(payload.prompt)
    wishes = {
        "open_kitchen": asked["open_kitchen"],
        "powder": asked["powder"],
        "strict_baths": bool(asked["bathrooms"] or asked["powder"] or asked["extra_bath"] or asked["common_bath"]),
    }

    source = "ai"
    ai = _ask_room_program(payload.prompt)
    llm_rooms, llm_total, style = ai if ai else ([], 0, "auto")
    if not ai:
        source = "fallback"
    rng = random.Random()

    def program_for(max_sqm=None):
        nonlocal source
        try:
            return build_program(llm_rooms, llm_total, payload.prompt, max_sqm=max_sqm)
        except Exception as e:
            print(f"Program from AI failed ({e}); using prompt-only program")
            source = "fallback"
            return build_program([], 0, payload.prompt, max_sqm=max_sqm)

    floors = multi_floor.parse_floors(payload.prompt)
    site, site_info = _site_for(payload, asked)
    notes = []
    if site is not None:
        # fit the plot: shrink the rooms step by step, and on one floor too small, go up a floor
        for n_floors in ([floors] if floors > 2 else range(floors, 4)):
            for frac in (0.85, 0.75, 0.65):
                program = program_for(site.width_m * site.depth_m * frac * n_floors)
                beds = sum(1 for r in program if r.kind in ("master_bedroom", "bedroom"))
                if n_floors > 1 and beds >= n_floors:
                    res = _multi_floor_plan(payload.prompt, program, n_floors, wishes, style, rng, source, site=site, outdoor=payload.outdoor)
                    if res:
                        if n_floors > floors:
                            notes.append(f"The rooms didn't fit on {'one floor' if floors == 1 else f'{floors} floors'} "
                                         f"of this plot, so the house has {n_floors} floors.")
                        res["source"] += "+site"
                        return _with_site(res, site, site_info, notes)
                elif n_floors == 1:
                    layout, how = _design_layout(payload.prompt, program, style, rng, wishes, site=site, budget_s=1.5)
                    if layout:
                        _name_powder_rooms(layout, wishes)
                        return _with_site({"status": "success", "elements": layout.elements(),
                                           "source": source + how + "+site"}, site, site_info, notes)
        notes.append("Nothing sensible fitted inside the plot with these rooms, so this plan ignores the plot. "
                     "Try fewer rooms, more floors or a bigger plot.")

    program = program_for()
    beds = sum(1 for r in program if r.kind in ("master_bedroom", "bedroom"))
    if floors > 1 and beds >= floors:
        res = _multi_floor_plan(payload.prompt, program, floors, wishes, style, rng, source, outdoor=payload.outdoor)
        return _with_site(res, None, site_info, notes) if site_info else res

    layout, how = _design_layout(payload.prompt, program, style, rng, wishes)
    source += how
    _name_powder_rooms(layout, wishes)
    res = {"status": "success", "elements": layout.elements(), "source": source}
    return _with_site(res, None, site_info, notes) if (site_info or asked["vastu"] or payload.vastu) else res


def _fit_floor(program, site, share=0.8):
    """Shrink one floor's rooms (never below their minimum size) so they fit the buildable area."""
    import dataclasses
    from floorplan_builder import KIND_SPEC
    cap = site.width_m * site.depth_m * share
    total = sum(r.area for r in program)
    if total <= cap:
        return program
    k = cap / total
    return [dataclasses.replace(r, area=max(KIND_SPEC[r.kind][1], r.area * k)) for r in program]


def _name_powder_rooms(layout, wishes):
    """The smallest common bathrooms become the powder room(s) the owner asked for."""
    if not wishes["powder"]:
        return
    common = sorted((r for r in layout.rooms if r.kind == "bathroom" and not r.ensuite),
                    key=lambda r: (r.x1 - r.x0) * (r.y1 - r.y0))
    for r in common[:wishes["powder"]]:
        r.name = "Powder Room"
    left = [r for r in common[wishes["powder"]:]]
    for i, r in enumerate(left, 1):
        r.name = "Bathroom" if len(left) == 1 else f"Bathroom {i}"


def _site_for(payload, asked):
    """(layout_generator.Site, a summary for the owner) from the request and the prompt, or (None, None).

    Setbacks are typical Indian residential ones: front max(1 m, 10% of the depth), rear 0.75 m and
    0.5 m a side on plots under 15 m wide; front max(1.5 m, 10%), rear 1.5 m, 1 m a side on bigger ones."""
    import layout_generator
    plot = (payload.plot_width_m, payload.plot_depth_m) if payload.plot_width_m and payload.plot_depth_m \
        else asked.get("plot_m")
    vastu_on = payload.vastu if payload.vastu is not None else asked.get("vastu", False)
    if not plot:
        return None, ({"vastu": True} if vastu_on else None)
    w, d = float(plot[0]), float(plot[1])
    if not (4 <= w <= 200 and 4 <= d <= 200):
        return None, None
    road = payload.facing or asked.get("facing") or "S"
    small = w < 15
    front, rear, side = max(1.0 if small else 1.5, 0.1 * d), (0.75 if small else 1.5), (0.5 if small else 1.0)
    along, deep = w - 2 * side, d - front - rear            # parallel to the road, away from it
    if (payload.basement or {}).get("cars"):                # leave a strip beside the house for the ramp
        import basement
        strip = basement.strip_needed(1) - side
        if along - strip >= basement.UNDER + basement.BAY_D + 1:     # else no car could turn in below anyway
            along -= strip
    if along < 3 or deep < 3:
        return None, None
    # plan coordinates have north up: a north / south road runs east-west along the frontage
    ew, ns = (along, deep) if road in ("N", "S") else (deep, along)
    site = layout_generator.Site(width_m=ew, depth_m=ns, road=road, vastu=bool(vastu_on))
    info = {"plot_m": [round(w, 2), round(d, 2)], "facing": road, "vastu": bool(vastu_on),
            "setbacks_m": {"front": round(front, 2), "rear": rear, "sides": side},
            "buildable_m": [round(ew, 2), round(ns, 2)], "north": "up"}
    return site, info


def _with_site(res, site, site_info, notes):
    """Add the plot summary, Vastu report and notes to a generate-plan response."""
    import vastu
    if site_info:
        res["site"] = site_info
    if site_info and site_info.get("vastu") or site is not None:
        rooms, entrance = vastu.rooms_from_elements(res["elements"])
        report = vastu.evaluate(rooms, entrance)
        res["vastu"] = {"score": report["score"], "checks": report["checks"]}
    if notes:
        res["notes"] = notes
    return res


@app.get("/")
def read_root():
    return {"status": "ok", "message": "Arch-E-Tech Backend Running"}

@app.get("/api/health")
def health(db: Session = Depends(get_db)):
    """Which database this deploy is using, and that it answers."""
    db.execute(text("SELECT 1"))
    return {"status": "ok", "database": DB_KIND}

# -----------------------------------------------------------------
# AI Copilot & Compliance (Groq)
# -----------------------------------------------------------------
@app.post("/api/ai/chat")
async def ai_copilot_chat(payload: AIChatRequest):
    api_key = os.getenv("GROQ_API_KEY")
    if not api_key:
        return {"status": "error", "reply": "Warning: GROQ_API_KEY is missing on Render."}
        
    client = Groq(api_key=api_key)
        
    system_prompt = """You are an expert Architectural AI Copilot assisting a user currently designing a floor plan.
    Keep your answers concise, helpful, and professional. 
    Analyze their layout if they ask for feedback. Point out missing doors, weirdly placed walls, etc.
    """
    try:
        response = client.chat.completions.create(
            model="openai/gpt-oss-20b",
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": f"My layout data: {json.dumps(payload.elements)}\n\nMy question: {payload.message}"}
            ],
            temperature=0.5
        )
        return {"status": "success", "reply": response.choices[0].message.content}
    except Exception as e:
        return {"status": "error", "reply": f"AI Copilot Error: {str(e)}"}

@app.post("/api/ai/compliance")
async def check_compliance(payload: ComplianceRequest):
    api_key = os.getenv("GROQ_API_KEY")
    if not api_key:
        return {"status": "error", "messages": ["GROQ_API_KEY missing on Render."]}
        
    client = Groq(api_key=api_key)
        
    system_prompt = """You are an AI Building Inspector evaluating a 2D floor plan JSON.
    1 unit = 0.05 meters. Analyze the layout for IBC / ADA code compliance.
    You MUST output valid JSON format with exactly two keys: "status" (string) and "messages" (array of strings).
    """
    
    try:
        # CONVERT PYDANTIC SCHEMA FOR GROQ
        schema_dict = ComplianceSchema.model_json_schema()

        response = client.chat.completions.create(
            model="openai/gpt-oss-20b",
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": f"Layout data: {json.dumps(payload.elements)}"}
            ],
            # APPLY STRICT JSON SCHEMA
            response_format={
                "type": "json_schema",
                "json_schema": {
                    "name": "compliance_schema",
                    "strict": True,
                    "schema": schema_dict
                }
            },
            temperature=0.1,
            max_completion_tokens=4000,
            reasoning_effort="low",
        )
        data = json.loads(response.choices[0].message.content)
        return {
            "status": data.get("status", "success"),
            "messages": data.get("messages", ["All designs meet local compliance codes."])
        }
    except Exception as e:
        return {"status": "warning", "messages": [f"AI compliance check error: {str(e)}"]}

@app.post("/api/ai/report-narrative")
async def generate_report_narrative(payload: ReportRequest):
    api_key = os.getenv("GROQ_API_KEY")
    if not api_key:
        return {"status": "error", "narrative": "Warning: GROQ_API_KEY is missing on Render."}
        
    client = Groq(api_key=api_key)
        
    system_prompt = """You are an AI Architectural Analyst. 
    Write a 3-paragraph executive summary based on the JSON layout. 
    1: Project Overview. 2: Structural Review. 3: Cost Analysis.
    Do NOT use markdown, just plain text with double newlines between paragraphs."""
    
    try:
        response = client.chat.completions.create(
            model="openai/gpt-oss-20b",
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": f"Layout data: {json.dumps(payload.elements)}"}
            ],
            temperature=0.3
        )
        return {"status": "success", "narrative": response.choices[0].message.content.strip()}
    except Exception as e:
        return {"status": "error", "narrative": f"Failed to generate report narrative: {str(e)}"}