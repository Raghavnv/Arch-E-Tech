"""
AI room photos with Cloudflare Workers AI (FLUX.2 Klein, free tier: 10,000 neurons a day).

Every room of a project is photographed twice:
  1. empty   - the bare room, described from one shared "house identity" (floors, walls, ceiling,
               window frames, light, the view outside) so every room looks like the same house;
               rooms already photographed are passed in as reference images for the same reason
  2. furnished - the empty photo is the reference image and the model only adds furniture,
               so the result is the same room, furnished the way the user asked

Needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (a token from the "Workers AI" template).
"""
from __future__ import annotations

import base64
import io
import os
import random

import requests
from PIL import Image

MODEL = os.getenv("CF_IMAGE_MODEL", "@cf/black-forest-labs/flux-2-klein-4b")
WIDTH, HEIGHT = 1024, 768
REF_MAX = 511                 # Klein only accepts reference images smaller than 512 x 512
MAX_REFS = 4


class RenderError(Exception):
    """A generation failed; the message is safe to show to the user."""
    status = 502


class RenderNotConfigured(RenderError):
    status = 503


class RenderLimit(RenderError):
    status = 429


def configured() -> bool:
    return bool(os.getenv("CLOUDFLARE_ACCOUNT_ID") and os.getenv("CLOUDFLARE_API_TOKEN"))


# --------------------------------------------------------------------------
# Prompts
# --------------------------------------------------------------------------
STYLES = {
    "modern": {
        "name": "Modern",
        "shell": "wide-plank pale oak floors, smooth warm-white plaster walls, flat white ceilings with slim recessed "
                 "downlights, slim black-framed floor-to-ceiling windows",
        "furnish": "clean-lined modern furniture in warm neutrals, low-profile pieces, matte black and brass accents, "
                   "textured wool rug, a few large plants",
    },
    "japandi": {
        "name": "Japandi",
        "shell": "light ash wood floors, soft limewashed off-white walls, a pale timber-slat ceiling detail, "
                 "light oak window frames with deep sills",
        "furnish": "low Japandi furniture in light oak and linen, paper lantern lighting, ceramic vases, "
                   "a bonsai, calm muted beige and sage palette",
    },
    "scandinavian": {
        "name": "Scandinavian",
        "shell": "whitewashed pine floorboards, crisp matte white walls, white ceilings, white wooden window frames",
        "furnish": "bright Scandinavian furniture in pale wood, boucle and linen, soft grey and blush textiles, "
                   "sheepskin throws, simple pendant lamps, green plants",
    },
    "industrial": {
        "name": "Industrial loft",
        "shell": "polished concrete floors, one exposed red-brick wall with the rest painted grey, exposed ceiling "
                 "with black steel beams, black steel-framed factory windows",
        "furnish": "industrial loft furniture: cognac leather, reclaimed wood, black metal, Edison-bulb pendants, "
                   "vintage rug",
    },
    "contemporary": {
        "name": "Warm contemporary",
        "shell": "honed travertine-look stone floors, warm greige walls, a cove-lit ceiling, bronze-framed windows",
        "furnish": "warm contemporary furniture: curved sofas, walnut and travertine tables, sheer linen curtains, "
                   "sculptural lamps, earthy terracotta and cream palette",
    },
    "indian": {
        "name": "Modern Indian",
        "shell": "polished white marble floors with a thin brass inlay border, warm white walls, teak ceiling "
                 "beams, teak-framed windows with carved jaali screens",
        "furnish": "modern Indian furniture: teak and cane pieces, handwoven dhurrie rug, brass lamps, block-printed "
                   "cushions in indigo and ochre, potted palms",
    },
}

VIEWS = ["a leafy green garden", "tall trees and a quiet street", "a sunny courtyard with plants",
         "distant hills under a clear sky"]
LIGHT = ["soft morning daylight", "bright midday daylight", "warm late-afternoon sunlight"]

# the bare room, before anything is moved in
SHELL = {
    "living": "an empty living room with a large window wall and an opening to the dining area",
    "lounge": "an empty family lounge, an open area",
    "dining": "an empty dining room with a ceiling light point in the middle",
    "kitchen": "an empty kitchen before fitting: bare walls with capped plumbing and electrical points, "
               "no cabinets and no appliances yet, a window where the sink will go",
    "master_bedroom": "an empty large master bedroom with a doorway to an ensuite bathroom",
    "bedroom": "an empty bedroom",
    "bathroom": "an empty bathroom shell: tiled floor, waterproofed walls, capped plumbing points, "
                "no fixtures fitted yet, a small high window",
    "study": "an empty small study room",
    "utility": "an empty utility room with plumbing points",
    "closet": "an empty walk-in closet, a narrow dressing room between the bedroom and its bathroom",
    "balcony": "an empty upper-floor balcony with a tiled floor, a glass-and-metal railing and an open view",
    "patio": "an empty ground-floor patio with a stone-tiled floor, opening onto the garden",
    "terrace": "an empty open roof terrace with a tiled floor, a parapet railing and a wide sky view",
    "deck": "an empty timber deck beside the house, opening onto the garden",
}

# what goes in when it is furnished (the user's own words come on top of this), by room size:
# "small" under ~9 m2, "large" over ~20 m2. Each list covers every zone of the room once, so nothing
# is left bare and nothing is doubled up.
FURNISH = {
    "living": {
        "small": "a compact two-seat sofa against the main wall, one armchair, a small coffee table on a rug, "
                 "a slim TV unit on the opposite wall, a floor lamp in one corner, a plant in another, curtains",
        "medium": "a three-seat sofa facing a TV or media wall, an armchair, a coffee table on a rug, a side table "
                  "with a lamp, a console or bookshelf on the remaining wall, a plant in a corner, curtains, wall art",
        "large": "a sectional sofa and two armchairs grouped around a coffee table on a large rug, a media wall "
                 "opposite, side tables with lamps, a reading chair by the window, a sideboard or bookshelf on the "
                 "free wall, plants in the corners, curtains, wall art",
    },
    "lounge": {
        "small": "a loveseat, a small coffee table on a rug, a wall shelf, a reading lamp, a plant",
        "medium": "a comfortable sofa, a coffee table on a rug, a bookshelf, a reading lamp, a plant",
        "large": "a sectional sofa, coffee table on a rug, a bookshelf wall, a reading corner with an armchair "
                 "and lamp, plants",
    },
    "dining": {
        "small": "a round four-seat dining table with chairs, a pendant light above it, a slim wall shelf",
        "medium": "a six-seat dining table with chairs, a pendant light centred above it, a sideboard on one "
                  "wall, wall art, a plant in a corner",
        "large": "an eight-seat dining table with chairs, a statement pendant above it, a sideboard and a crockery "
                 "cabinet on the free walls, wall art, plants in the corners",
    },
    "kitchen": {
        "small": "fitted base and wall cabinets along the walls with stone countertops, sink under the window, hob "
                 "with a chimney hood, built-in oven, a tall refrigerator unit, backsplash tiles",
        "medium": "fitted base and wall cabinets with stone countertops, sink under the window, hob with a hood, "
                  "oven, refrigerator in a tall unit, backsplash tiles, a breakfast counter with two stools",
        "large": "fitted base and wall cabinets with stone countertops, sink under the window, hob with a hood, "
                 "oven and microwave stack, refrigerator in a tall unit, backsplash tiles, a central island with "
                 "stools and pendant lights",
    },
    "master_bedroom": {
        "small": "a queen bed with headboard against the main wall, two slim bedside tables with lamps, a sliding "
                 "wardrobe on the side wall, curtains, one piece of wall art",
        "medium": "a king-size bed with headboard and layered bedding centred on the main wall, two bedside tables "
                  "with lamps, a wardrobe on the side wall, a dresser with mirror, a rug under the bed, curtains, wall art",
        "large": "a king-size bed with headboard and layered bedding, two bedside tables with lamps, a full "
                 "wardrobe wall, a dresser with mirror, an armchair and side table by the window, a rug, curtains, "
                 "wall art, a plant",
    },
    "bedroom": {
        "small": "a single or small double bed against the wall, one bedside table with lamp, a slim wardrobe, "
                 "a wall shelf, curtains",
        "medium": "a double bed with bedding, a bedside table with lamp, a wardrobe, a study desk and chair by the "
                  "window, a rug, curtains",
        "large": "a queen bed with bedding, two bedside tables with lamps, a wardrobe, a study desk and chair by "
                 "the window, an armchair in a corner, a rug, curtains, wall art",
    },
    "bathroom": {
        "small": "a wall-hung vanity with basin and mirror, a wall-hung toilet, a glass shower partition, towels",
        "medium": "a vanity with basin and mirror, toilet, a glass shower enclosure, towel rail with towels, "
                  "a small plant, bath accessories",
        "large": "a double vanity with mirrors, toilet, a walk-in glass shower, a freestanding bathtub, towel rail, "
                 "a plant, bath accessories",
    },
    "study": {
        "small": "a desk with an office chair under the window, wall shelves above it, a desk lamp",
        "medium": "a desk with an office chair, a bookshelf on the side wall, a desk lamp, an armchair in a corner, rug",
        "large": "a large desk with an office chair, a full bookshelf wall, a reading armchair with a floor lamp, "
                 "a rug, a plant",
    },
    "utility": {"any": "a washing machine and dryer, storage cabinets, a utility sink, shelves"},
    "closet": {"any": "wardrobes with open hanging rails and shelves along the walls, a full-length mirror, "
                      "a pouf, soft lighting"},
    "balcony": {"any": "two outdoor chairs and a small side table, potted plants along the railing, warm string lights"},
    "patio": {"any": "an outdoor dining table with chairs, a lounge sofa with cushions, potted plants, a parasol"},
    "terrace": {"any": "outdoor lounge seating, a swing, planters along the edge, string lights"},
    "deck": {"any": "deck chairs, a low outdoor table, planters and a parasol"},
}

# what keeps a furnished room believable: every part used, nothing crammed in
BALANCE = ("Furnish the whole room: consider every wall, every corner, the window area and the middle of the floor, "
           "and give each a fitting piece so no part looks forgotten or bare. Keep it balanced, not full: one piece "
           "of each kind unless stated, clear walkways from the door to the window and around the bed or table, "
           "roughly half the floor left open, no furniture blocking doors or windows, no clutter.")


def _kind_name(kind: str) -> str:
    return {"living": "living room", "dining": "dining room", "lounge": "family lounge",
            "utility": "utility room", "closet": "walk-in closet"}.get(kind, kind.replace("_", " "))


def _size_band(width_m: float | None, depth_m: float | None) -> str:
    if not (width_m and depth_m):
        return "medium"
    area = width_m * depth_m
    return "small" if area < 9 else "large" if area > 20 else "medium"


def furniture_for(kind: str, width_m: float | None = None, depth_m: float | None = None) -> str:
    sets = FURNISH.get(kind)
    if not sets:
        return "suitable furniture for its use"
    return sets.get("any") or sets[_size_band(width_m, depth_m)]


def _house_identity(project_id: int, style: str) -> str:
    rnd = random.Random(project_id * 7919)      # the same project always gets the same view and light
    st = STYLES.get(style, STYLES["modern"])
    return (f"a {st['name'].lower()} single-family home with {st['shell']}, {rnd.choice(LIGHT)} coming through the "
            f"windows, and a view of {rnd.choice(VIEWS)} outside")


def _size_phrase(width_m: float | None, depth_m: float | None) -> str:
    if width_m and depth_m:
        return f", about {width_m:.1f} m by {depth_m:.1f} m"
    return ""


def empty_prompt(project_id: int, style: str, kind: str, width_m=None, depth_m=None,
                 windows: int = 0, has_refs: bool = False) -> str:
    shell = SHELL.get(kind, f"an empty {kind.replace('_', ' ')}")
    win = f", with {windows} window{'s' if windows != 1 else ''}" if windows else ", with a window"
    if kind in ("living", "kitchen", "bathroom"):     # their shells already describe the windows
        win = ""
    same = (" It is another room of the same house as the reference photos: use exactly the same floor, wall "
            "finish, ceiling, window frames, light and outside view.") if has_refs else ""
    return (f"Real estate photograph of {shell}{_size_phrase(width_m, depth_m)}{win}, in "
            f"{_house_identity(project_id, style)}.{same} The room is completely unfurnished: no furniture, no rugs, "
            f"no curtains, no decor, no people. Wide-angle eye-level shot from the doorway corner showing the whole "
            f"room, photorealistic, sharp, natural colours.")


def furnish_prompt(style: str, kind: str, user_prompt: str | None, source: str | None = None,
                   width_m: float | None = None, depth_m: float | None = None) -> str:
    """How to furnish from the room's base picture.

    source "model": the base is a plain 3D render of the actual room, captured from the house model;
    the result must be a realistic photo of that same room (same walls, openings and camera), furnished.
    source "model_furnished": the 3D render already holds the owner's furniture as simple shapes;
    keep each piece where it is and make it real.
    Otherwise the base is a photo (generated or the owner's own) and only furniture is added."""
    st = STYLES.get(style, STYLES["modern"])
    extra = (f" The owner wants: {user_prompt.strip()}. Follow this first; where it names furniture, use it in place "
             f"of the matching usual piece.") if user_prompt and user_prompt.strip() else ""
    items = furniture_for(kind, width_m, depth_m)
    size = _size_phrase(width_m, depth_m).lstrip(", ")
    size = f" The room is {size}, so scale the furniture to fit it." if size else ""
    finish = ("Realistic scale, realistic materials, soft natural daylight from the windows, photorealistic interior "
              "design photograph.")
    if source == "model":
        return (f"The reference image is a plain 3D model render of an empty {_kind_name(kind)} in a real house. "
                f"Turn it into a photorealistic photograph of the same room, furnished. Keep the camera position and "
                f"angle, and keep every wall, door opening and window exactly where it is in the reference, with the "
                f"same proportions. Keep any wall colour, wood panelling, false ceiling design and light fittings that "
                f"the render shows (made real); otherwise give the walls, floor and ceiling real finishes in {st['shell']}. Add "
                f"{items}, styled as {st['furnish']}.{size} {BALANCE}{extra} {finish}")
    if source == "model_furnished":
        return (f"The reference image is a 3D model render of a {_kind_name(kind)} in a real house, with the "
                f"owner's furniture shown as simple shapes. Turn it into a photorealistic photograph of the same room: "
                f"keep the camera position and angle, every wall, door and window, and keep each piece of furniture in "
                f"exactly the same place, size and type, but make it real, detailed furniture styled as {st['furnish']}, "
                f"with {st['shell']}; keep the wall colours, panelling, ceiling design and light fittings shown. Then look at "
                f"the parts of the room the owner left bare (empty walls, corners, the window area) and fill only those "
                f"with pieces from this list that are not already there: {items}. Add small decor (cushions, lamps, "
                f"plants, art).{size} {BALANCE}{extra} {finish}")
    return (f"The reference photo shows an empty room; the result must show it furnished. Keep the room exactly the "
            f"same: the same walls, floor, ceiling, windows, doors, camera angle and lighting; add furniture and "
            f"decor. Add {items}, styled as {st['furnish']}.{size} {BALANCE}{extra} Realistic scale, "
            f"realistic materials, soft natural shadows, photorealistic interior design photograph.")


def concept_prompt(mode: str, style: str, rooms: list[str], user_prompt: str | None) -> str:
    """Concept Viz: the floor plan (reference image) as a 3D cutaway or as the finished house outside."""
    st = STYLES.get(style, STYLES["modern"])
    extra = f" Also: {user_prompt.strip()}." if user_prompt and user_prompt.strip() else ""
    names = ", ".join(rooms[:14]) if rooms else "the rooms shown"
    if mode == "exterior":
        return (f"Photorealistic exterior photograph of the house whose floor plan is the reference image: the same "
                f"footprint shape, the same number of wings and the same window and door positions, built as a "
                f"{st['name'].lower()} home with matching materials ({st['shell']}). Seen from the front garden at eye "
                f"level, landscaped lawn and plants, soft golden-hour light, sharp architectural photography.{extra}")
    return (f"Photorealistic 3D isometric cutaway (dollhouse view) of the house in the reference floor plan, roof "
            f"removed and walls cut at waist height, viewed from above at 45 degrees. Keep exactly the same room "
            f"layout, room positions, wall lines, doors and windows as the plan. Rooms: {names}. Furnish every room "
            f"to suit its use in {st['furnish']}, with {st['shell']}. Soft daylight, realistic materials and "
            f"shadows, high-end architectural visualisation, plain light background.{extra}")


# --------------------------------------------------------------------------
# Images
# --------------------------------------------------------------------------
def _decode_data_url(data_url: str) -> bytes:
    if "," in data_url:
        data_url = data_url.split(",", 1)[1]
    return base64.b64decode(data_url)


def _reference(data_url: str) -> bytes:
    """Shrink a stored photo so the model accepts it as a reference (under 512 x 512)."""
    img = Image.open(io.BytesIO(_decode_data_url(data_url))).convert("RGB")
    img.thumbnail((REF_MAX, REF_MAX))
    out = io.BytesIO()
    img.save(out, "JPEG", quality=90)
    return out.getvalue()


def _to_data_url(raw: bytes) -> str:
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    out = io.BytesIO()
    img.save(out, "JPEG", quality=86, optimize=True)
    return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode()


def thumbnail(data_url: str, size: int = 480) -> str:
    img = Image.open(io.BytesIO(_decode_data_url(data_url))).convert("RGB")
    img.thumbnail((size, size))
    out = io.BytesIO()
    img.save(out, "JPEG", quality=80, optimize=True)
    return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode()


def normalise_upload(data_url: str) -> str:
    """A user's own photo of the room: fit it to the render size and store it like a generated one."""
    img = Image.open(io.BytesIO(_decode_data_url(data_url))).convert("RGB")
    img.thumbnail((WIDTH * 2, HEIGHT * 2))
    out = io.BytesIO()
    img.save(out, "JPEG", quality=86, optimize=True)
    return "data:image/jpeg;base64," + base64.b64encode(out.getvalue()).decode()


def generate(prompt: str, references: list[str] | None = None, width: int = WIDTH, height: int = HEIGHT) -> str:
    """Run the model; references are data URLs. Returns the image as a JPEG data URL."""
    if not configured():
        raise RenderNotConfigured(
            "AI photos aren't set up yet: add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN to the backend on Render.")
    account, token = os.environ["CLOUDFLARE_ACCOUNT_ID"], os.environ["CLOUDFLARE_API_TOKEN"]
    form = {"prompt": (None, prompt), "width": (None, str(width)), "height": (None, str(height))}
    for i, ref in enumerate((references or [])[:MAX_REFS]):
        form[f"input_image_{i}"] = (f"ref{i}.jpg", _reference(ref), "image/jpeg")
    try:
        res = requests.post(f"https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{MODEL}",
                            headers={"Authorization": f"Bearer {token}"}, files=form, timeout=120)
    except requests.RequestException as e:
        raise RenderError(f"Couldn't reach the image service ({e.__class__.__name__}). Try again.") from e

    ctype = res.headers.get("content-type", "")
    if res.ok and ctype.startswith("image/"):
        return _to_data_url(res.content)
    try:
        body = res.json()
    except ValueError:
        body = {}
    errors = body.get("errors") or []
    text = " ".join(str(e.get("message", "")) for e in errors if isinstance(e, dict)).lower()
    if res.status_code == 429 or "neuron" in text or "allocation" in text or "rate limit" in text:
        raise RenderLimit("Today's free image allowance is used up. It resets every day; try again tomorrow.")
    if res.status_code in (401, 403):
        raise RenderNotConfigured("The Cloudflare token was rejected. Check CLOUDFLARE_API_TOKEN on Render "
                                  "(it needs the Workers AI permission).")
    image = (body.get("result") or {}).get("image") if isinstance(body.get("result"), dict) else None
    if res.ok and image:
        return _to_data_url(base64.b64decode(image))
    raise RenderError(f"The image service returned an error ({res.status_code}). Try again in a moment.")
