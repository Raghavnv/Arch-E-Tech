"""Read an interior design brief, detail by detail, into plan actions.

A brief is written the way people talk to a designer:

    "Warm Japandi throughout. Light oak floors everywhere except the bathrooms, which get terrazzo.
     The master bedroom in sage green with a walnut slatted wall behind the bed, sheer white curtains
     and a brass pendant on each side. No rugs anywhere. Black window frames. Lots of plants in the living room."

read() splits it into requirements (one per phrase that asks for something), works out which rooms each
one is about ("everywhere except the bathrooms", "which", "upstairs", "the kids' room"), and reads every
detail in it: colours with their shade words ("deep navy", "dusty pink", "#7a8f6e"), what the colour is
for (walls, one feature wall and where it goes, ceiling, curtains, frames, a sofa), floor, wall and
ceiling materials, light fittings, window dressing, furniture to add, recolour or take out, exterior.

It answers (actions, requirements). The actions are plan_editor actions; finishes are client ops the
Studio applies. Every requirement says what was understood and, when part of it can't be modelled
or a room isn't in the plan, says so instead of guessing.
"""
from __future__ import annotations

import re

import edit_intents as ei
import plan_actions as pa

# ---------------------------------------------------------------------------------------------- colours
COLOURS = {
    "white": "#f4f2ee", "warm white": "#f3ede2", "pure white": "#f7f7f5", "bright white": "#f7f7f5", "off white": "#efe9df",
    "off-white": "#efe9df", "cream": "#f1e6d3", "ivory": "#f2ead8", "linen": "#e9e0cf", "oatmeal": "#ddd0b9", "beige": "#e2cfae",
    "sand": "#d9c4a0", "greige": "#cfc6b8", "taupe": "#a39383", "mushroom": "#b3a594", "putty": "#c9bda8", "stone": "#bdb4a5",
    "grey": "#a7a39c", "gray": "#a7a39c", "light grey": "#cfcac2", "light gray": "#cfcac2", "warm grey": "#b5aea4",
    "warm gray": "#b5aea4", "cool grey": "#a9adb1", "dove grey": "#c4c1bb", "charcoal": "#4a4a4c", "anthracite": "#3a3b3d",
    "graphite": "#45474a", "slate": "#5d6670", "slate grey": "#5d6670", "black": "#2b2a29", "matte black": "#262524",
    "ink": "#2a2f3a", "navy": "#2e3e5c", "navy blue": "#2e3e5c", "midnight blue": "#232c45", "indigo": "#3b4371",
    "cobalt": "#2f56a0", "blue": "#6f8fb0", "light blue": "#bcd4e6", "sky blue": "#bcd4e6", "powder blue": "#c6d6e3",
    "duck egg": "#cddbd3", "teal": "#3f7a7a", "petrol": "#2f5d63", "turquoise": "#4fa7a3", "aqua": "#8fcfc8",
    "green": "#7f9a72", "sage": "#a8b79c", "sage green": "#a3b18a", "olive": "#7d7a4a", "olive green": "#6f7146",
    "mint": "#cfe3d2", "pistachio": "#c5d3a0", "forest green": "#3d5a45", "bottle green": "#2f4a3a", "hunter green": "#35523f",
    "emerald": "#2f6b55", "emerald green": "#2f6b55", "jade": "#4f8a6e", "moss": "#6b7a4b", "moss green": "#6b7a4b",
    "eucalyptus": "#9fb3a1", "yellow": "#e8cf7a", "butter": "#f1e2a8", "mustard": "#c9a13b", "ochre": "#c08a3e",
    "gold": "#c6a15b", "orange": "#d98a4e", "burnt orange": "#c0612f", "rust": "#a4512d", "terracotta": "#c46a45",
    "clay": "#b9785a", "peach": "#f0c7a6", "apricot": "#f1b98c", "coral": "#e58d7a", "salmon": "#e89b86", "red": "#a84a3e",
    "brick red": "#9b4434", "oxblood": "#5e2226", "burgundy": "#6b2a33", "wine": "#6a2534", "maroon": "#6e2a2c",
    "pink": "#e8b8bd", "dusty pink": "#d4a5a5", "dusty rose": "#c99a9a", "blush": "#ecc9c6", "blush pink": "#ecc9c6",
    "rose": "#d9a3a8", "mauve": "#b08d99", "plum": "#6b3f5a", "aubergine": "#4b2c3f", "purple": "#7c6a9a",
    "lavender": "#cfc4e0", "lilac": "#c9b6d8", "brown": "#7a5a43", "chocolate": "#4e3426", "espresso": "#3b2a22",
    "mocha": "#6f5443", "caramel": "#b07a45", "camel": "#c19a6b", "tan": "#b48a63", "cognac": "#9a5a32",
    "champagne": "#e8dcc2", "brass": "#b5964f", "copper": "#b06d45", "bronze": "#8a6a45", "silver": "#b9bcbe",
}
SHADES = [(r"light|pale|soft|powdery|faded", "#ffffff", 0.35), (r"dusty|muted|smoky|greyed", "#9a948c", 0.25),
          (r"deep|dark|rich|bold|inky", "#141414", 0.32), (r"warm", "#f0c890", 0.12), (r"cool|icy", "#a9c0d6", 0.12),
          (r"bright|vivid|vibrant", None, 0)]
COLOUR_RE = re.compile(r"(?:\b(" + "|".join(p for p, _, _ in SHADES) + r")[\s-]+)?\b("
                       + "|".join(sorted((re.escape(k) for k in COLOURS), key=len, reverse=True)) + r")\b")


def _mix(a, b, t):
    ca = [int(a[i:i + 2], 16) for i in (1, 3, 5)]
    cb = [int(b[i:i + 2], 16) for i in (1, 3, 5)]
    return "#" + "".join(f"{round(x + (y - x) * t):02x}" for x, y in zip(ca, cb))


def colour_in(text, catalog=None):
    """The first colour in the text: (name, #hex, (start, end)), or None. Shade words count ("deep navy")."""
    best = None
    m = re.search(r"#[0-9a-f]{6}\b", text)
    if m:
        best = (m.group(0), m.group(0), m.span())
    for item in (catalog or {}).get("paints") or []:            # the Studio's own paint names ("Sage Whisper")
        if isinstance(item, (list, tuple)) and len(item) >= 2 and len(str(item[0])) > 3:
            n = str(item[0]).lower()
            mm = re.search(r"\b" + re.escape(n) + r"\b", text)
            if mm and str(item[1]).startswith("#") and (best is None or mm.start() < best[2][0]
                                                        or (mm.start() == best[2][0] and mm.end() > best[2][1])):
                best = (n, str(item[1]).lower(), mm.span())
    m = COLOUR_RE.search(text)
    if m and (best is None or m.start() < best[2][0] or (m.start() == best[2][0] and m.end() > best[2][1])):
        hexv = COLOURS.get(m.group(0)) or COLOURS[m.group(2)]
        if m.group(1) and m.group(0) not in COLOURS:
            for pat, target, t in SHADES:
                if re.fullmatch(pat, m.group(1)) and target:
                    hexv = _mix(hexv, target, t)
        best = (m.group(0), hexv, m.span())
    return best


# ---------------------------------------------------------------------------------------------- materials
FLOORS = [  # (pattern, floor id), first match wins
    (r"herring\s?bone", "herringbone"), (r"chevron", "chevron"), (r"wood[- ]?look\s+tiles?|wooden\s+tiles?|plank\s+tiles?", "woodtile"),
    (r"athangudi|chettinad\s+tiles?", "athangudi"), (r"moroccan|encaustic|patterned\s+tiles?|cement\s+tiles?|zellige", "moroccan"),
    (r"hex(?:agon(?:al)?)?\b", "hexagon"), (r"checker(?:board|ed)?|chequer(?:board|ed)?|black\s+and\s+white\s+tiles?", "checker"),
    (r"terrazzo", "terrazzo"), (r"mosaic|pebble", "mosaic"), (r"kota", "kota"), (r"granite", "granite"),
    (r"black\s+marble|nero\s+marquina|dark\s+marble", "marble_black"), (r"beige\s+marble|botticino|cream\s+marble|travertine", "marble_beige"),
    (r"marble|italian|carrara|statuario|calacatta", "marble_white"), (r"terracotta|cotto|clay\s+tiles?", "terracotta"),
    (r"concrete|micro-?cement|cement|polished\s+screed|epoxy", "concrete"),
    (r"grey(?:ed)?\s+oak|gray(?:ed)?\s+oak|weathered\s+(?:wood|oak)|ash", "greyoak"), (r"walnut|dark\s+wood|espresso", "walnut"),
    (r"teak|honey", "teak"), (r"grey\s+tiles?|gray\s+tiles?|grey\s+vitrified|grey\s+porcelain|anti-?skid|matte?\s+tiles?", "vitrified_grey"),
    (r"vitrified|porcelain|tiles?|tiled|ceramic", "vitrified"),
    (r"oak|wood(?:en)?|hard\s?wood|timber|parquet|laminate|engineered|planks?|floorboards", "oak"),
]
FLOOR_BY_COLOUR = [(r"white|ivory|cream", "marble_white"), (r"black|charcoal|dark", "walnut"), (r"grey|gray", "vitrified_grey"),
                   (r"beige|sand|warm", "marble_beige"), (r"light|pale|natural", "oak")]
WALLS = [  # what a wall is made of, first match wins
    (r"walnut[\w\s-]*(?:slat|panel|flut|batten|ribbed)|(?:slat|panel|flut|batten|ribbed)[\w\s-]*walnut", "wood_walnut_v"),
    (r"flut|ribbed|reeded", "mat_fluted_wood"), (r"slat|batten|louvre", "mat_oak_slats"),
    (r"ebony|wenge|dark\s+wood|charred|shou\s+sugi", "wood_ebony_v"), (r"walnut", "wood_walnut_v"), (r"teak", "wood_teak_h"),
    (r"reclaimed|rustic\s+wood|barn\s?wood|weathered\s+wood", "wood_reclaimed"),
    (r"white(?:washed)?\s+(?:wood|pine|panel)|pine|whitewash(?:ed)?\s+wood", "wood_pine_white"),
    (r"white(?:washed)?\s+brick|painted\s+brick", "clad_whitebrick"), (r"brick", "mat_brick"),
    (r"marble\s+slab|book-?match|marble\s+cladding|full\s+marble", "clad_marble_slab"), (r"marble", "mat_marble"),
    (r"stacked\s+stone|stone\s+cladd|ledge\s?stone|natural\s+stone|stone\s+wall|rough\s+stone", "clad_stacked"),
    (r"concrete|micro-?cement|cement|exposed\s+concrete", "mat_concrete"),
    (r"lime\s?wash|lime\s+plaster|venetian|tadelakt|plaster|textured\s+paint|stucco", "mat_plaster"),
    (r"slate", "mat_slate"), (r"subway|metro\s+tiles?|tiled\s+wall|wall\s+tiles?|backsplash", "mat_subway"),
    (r"terracotta\s+(?:tile|clad|jaali|brick)|jaali", "mat_terracotta"),
    (r"botanical|floral|leaf|leaves|foliage|jungle", "wp_botanical"), (r"palm|tropical\s+(?:print|wallpaper)|banana\s+leaf", "wp_palm"),
    (r"geometric|diamond|trellis|lattice", "wp_diamond"), (r"stripe", "wp_stripe"), (r"damask|baroque|ornate", "wp_damask"),
    (r"art\s+deco|deco|fan\s+pattern", "wp_deco"), (r"grass\s?cloth|textured\s+wallpaper|woven|linen\s+wallpaper|jute", "wp_grasscloth"),
    (r"wallpaper|wall\s?paper", "wp_grasscloth"),
    (r"wood(?:en)?|timber|oak|panell?(?:ing|ed)|veneer|cladding", "wood_oak_h"),
]
CEILINGS = [(r"coffer[\w]*[\s\w]*wood|wood[\w]*\s+coffer", "coffered_wood"), (r"coffer", "coffered"), (r"tray|recessed\s+ceiling|step(?:ped)?\s+ceiling", "tray"),
            (r"beams?|rafters|exposed\s+trusses", "beams"), (r"back-?lit|stretch|glowing|translucent", "backlit"),
            (r"wave|curved|undulating|organic", "wave"), (r"slat|wood(?:en)?|timber|panell?ed|batten", "wood"),
            (r"round|circular|dome|pop\b|p\.o\.p", "pop"), (r"peripheral|border|perimeter", "peripheral"),
            (r"cove|false|gypsum|drop(?:ped)?|suspended|profile\s+light|hidden\s+light|concealed\s+light|led\s+strip", "cove"),
            (r"plain|flat|simple|no\s+false", "plain")]
LIGHTS = [(r"crystal", "crystal"), (r"chandelier", "chandelier"), (r"track", "track"), (r"linear|bar\s+light|strip\s+pendant", "linear"),
          (r"globes?|bubble|orb", "globes"), (r"ring|halo|hoop|circle", "ring"), (r"lantern|moroccan\s+lamp", "lantern"),
          (r"pendants?|hanging", "pendant"), (r"fans?", "fan"),
          (r"spots?|spot\s?lights?|down\s?lights?|recessed\s+lights?|pot\s+lights?|can\s+lights?", "spots"),
          (r"flush|ceiling\s+light|batten", "flush")]
CEILING_NAMES = {"coffered_wood": "wooden coffered", "coffered": "coffered", "tray": "tray", "beams": "beamed", "backlit": "backlit",
                 "wave": "wave", "wood": "wooden slatted", "pop": "round POP", "peripheral": "peripheral cove", "cove": "cove-lit false",
                 "plain": "plain"}
LIGHT_NAMES = {"crystal": "crystal chandelier", "chandelier": "chandelier", "track": "track lights", "linear": "linear pendant",
               "globes": "globe pendants", "ring": "ring light", "lantern": "lanterns", "pendant": "pendant lights", "fan": "ceiling fan",
               "spots": "spotlights", "flush": "flush light"}
FRAMES = [(r"black|charcoal|dark|matte", "black"), (r"white|upvc|u\.p\.v\.c", "white"), (r"wood|timber|teak|oak|walnut", "wood"),
          (r"bronze|brass|champagne|gold|copper", "bronze"), (r"grey|gray|aluminium|aluminum|silver|steel", "grey")]
TREATMENTS = [(r"sheers?|voile|net\s+curtains?|gauze", "sheer"), (r"roman", "roman"), (r"roller", "roller"),
              (r"blinds?|venetian|shutters?|chik|bamboo\s+shades?", "blinds"), (r"shades?", "roller"),
              (r"curtains?|drapes?|drapery|draperies|pelmets?", "curtains")]
FABRICS = {"linen": "#e6dccb", "cotton": "#efe9df", "jute": "#c8b48e", "velvet": None, "silk": "#e9dfcc", "boucle": "#ece6da",
           "bouclé": "#ece6da", "leather": "#8a5a3b", "rattan": "#c8a06a", "cane": "#c8a06a", "wicker": "#c8a06a",
           "walnut": "#5a3d2b", "oak": "#b98a5b", "teak": "#8a5a33", "marble": "#e9e6e1", "travertine": "#d9cbb3"}
STYLES = [(r"japandi|wabi[\s-]?sabi|zen", "japandi"), (r"scandi(?:navian)?|nordic|hygge", "scandi"),
          (r"industrial|loft|warehouse", "industrial"), (r"tropical|boho|bohemian|coastal|balinese|bali|resort|beach", "tropical"),
          (r"luxur(?:y|ious)|opulent|glam(?:orous)?|art\s+deco|hollywood|regency|five[\s-]star", "luxury"),
          (r"indian|traditional|ethnic|heritage|chettinad|kerala|rajasthani|vintage\s+indian|colonial", "indian"),
          (r"modern|contemporary|minimal(?:ist|ism)?|clean[\s-]lined|sleek", "modern")]

# ---------------------------------------------------------------------------------------------- nouns
# What a phrase talks about. Each kind of noun reads the words around it in its own way.
ANCHORS = [
    ("feature", r"(?:wall\s?papers?|panell?(?:ing|ed)|cladding|slats?)\s+(?:on\s+one\s+wall|on\s+(?:the\s+)?wall\s+behind\s+(?:the\s+)?\w+|"
                r"behind\s+(?:the\s+)?\w+(?:\s+\w+)?)|(?:feature|accent|statement|highlight)\s+walls?|walls?\s+behind\s+(?:the\s+)?\w+(?:\s+\w+)?|"
                r"(?:bed\s?back|headboard|tv|media|television)\s+walls?|backdrop\s+(?:wall\s+)?behind\s+(?:the\s+)?\w+|one\s+wall"),
    ("ceiling", r"(?:false\s+)?ceilings?|cove\s+(?:lighting|lights?)|profile\s+lighting|hidden\s+lighting|exposed\s+beams|wooden\s+beams|beams"),
    ("light", r"(?:crystal\s+)?chandeliers?|pendants?(?:\s+lights?|\s+lamps?)?|hanging\s+lights?|spot\s?lights?|down\s?lights?|"
              r"recessed\s+lights?|pot\s+lights?|track\s+lights?|track\s+lighting|ceiling\s+fans?|fans?\b|ring\s+lights?|halo\s+lights?|"
              r"globe\s+lights?|bubble\s+lights?|linear\s+(?:pendants?|lights?)|lanterns?|flush\s+(?:mounts?|lights?)"),
    ("treatment", r"curtains?|drapes?|drapery|draperies|sheers?|voiles?|blinds?|roman\s+shades?|roller\s+shades?|shades\b|shutters"),
    ("frames", r"window\s+frames?|frames?\b|windows?\b|glazing|mullions?"),
    ("floor", r"floor(?:s|ing|ed)?\b|tiles?\b|tiling|parquet|planks?\b|floorboards"),
    ("exterior", r"exterior|fa[cç]ade|outside\s+walls?|outer\s+walls?|elevation|outside\s+of\s+the\s+house"),
    ("roof", r"roof(?:s|ing)?\b"), ("railing", r"railings?|balustrades?|banisters?"),
    ("walls", r"walls?\b|wall\s?papers?|panell?(?:ing|ed)\b|cladding|wainscot(?:ing)?|paint(?:ed|work)?\b|colou?r(?:ed)?\s+scheme|palette"),
]
EXTRA_FURNITURE = ei.EXTRA_FURNITURE
# words that hold a room name inside a piece of furniture: mask them before looking for rooms
MASK = r"dining\s+(?:tables?|chairs?|set)|study\s+(?:tables?|desks?|chairs?|lamps?)|kitchen\s+island|office\s+chairs?|" \
       r"(?:garden|patio|outdoor)\s+(?:chairs?|seating|tables?)|bath\s?room\s+vanity|tv\s+(?:unit|cabinet|wall)|" \
       r"living\s+room\s+(?:rug|sofa)|wall\s+behind\s+(?:the\s+)?bed"
FAMILY_OF = {"furniture_sofa": "sofa", "furniture_sofa2": "sofa", "furniture_sectional": "sofa", "furniture_bed": "bed",
             "furniture_bed_queen": "bed", "furniture_bed_single": "bed", "furniture_bunk_bed": "bed", "furniture_tv": "tv",
             "furniture_tv_unit": "tv", "furniture_table": "dining", "furniture_dining4": "dining", "furniture_dining8": "dining",
             "furniture_dining_round": "dining", "furniture_wardrobe2": "wardrobe", "furniture_wardrobe3": "wardrobe",
             "furniture_wardrobe_sliding": "wardrobe", "furniture_desk": "desk", "furniture_kids_desk": "desk"}
HOME_ROOM = [  # where a piece goes when the brief doesn't say
    (("bed", "bed_queen", "wardrobe2", "wardrobe3", "wardrobe_sliding", "dresser", "bedside", "bench", "drawers", "mirror"), ("master_bedroom", "bedroom")),
    (("bunk_bed", "crib", "toy_storage", "kids_desk", "bed_single"), ("bedroom", "master_bedroom")),
    (("desk", "office_chair", "filing", "bookshelf"), ("study", "lounge", "living")),
    (("table", "dining4", "dining8", "dining_round", "chair", "sideboard", "crockery_tall"), ("dining", "living")),
    (("kitchen", "fridge", "fridge_single", "island", "bar_stool", "dishwasher", "oven_tower", "tall_unit"), ("kitchen",)),
    (("wc", "vanity", "basin", "shower", "bathtub"), ("bathroom",)), (("washing_machine",), ("utility", "bathroom")),
    (("outdoor_chair", "outdoor_table", "swing", "planter"), ("patio", "balcony", "terrace", "deck", "living")),
    (("pooja",), ("utility", "living")), (("shoe_rack", "console"), ("hallway", "living")),
]
ALL_WORDS = r"everywhere|anywhere|any\s+room|in\s+(?:all|every|each)\s+(?:of\s+the\s+)?(?:rooms?|spaces?)|throughout(?:\s+the\s+(?:house|home))?|all\s+over|whole\s+(?:house|home|place|flat|apartment)|" \
            r"entire\s+(?:house|home|place)|every\s+room|all\s+(?:the\s+)?rooms|each\s+room|across\s+the\s+(?:house|home)|" \
            r"house[\s-]wide|the\s+house|the\s+home|all\s+(?:the\s+)?spaces|in\s+general|overall|all\s+floors"
GROUPS = [  # several rooms by one word
    (r"bed\s?rooms|sleeping\s+(?:areas|spaces|quarters)|private\s+(?:areas|spaces)", ("bedroom", "master_bedroom")),
    (r"kids?'?\s*(?:bed)?rooms|children'?s\s+(?:bed)?rooms", ("bedroom",)),
    (r"bath\s?rooms|baths\b|toilets|washrooms|wcs|en-?suites|powder\s+rooms", ("bathroom",)),
    (r"wet\s+(?:areas|rooms|spaces)", ("bathroom", "kitchen", "utility")),
    (r"common\s+(?:areas|spaces)|living\s+(?:areas|spaces)|public\s+(?:areas|spaces)|social\s+(?:areas|spaces)|day\s+(?:areas|spaces)",
     ("living", "dining", "lounge", "hallway")),
    (r"living\s+rooms|lounges", ("living", "lounge")), (r"kitchens", ("kitchen",)), (r"stud(?:ies|y\s+rooms)|offices", ("study",)),
    (r"hallways|corridors|passages", ("hallway",)), (r"balconies", ("balcony",)), (r"outdoor\s+(?:areas|spaces)|terraces|patios|decks", ("patio", "balcony", "terrace", "deck")),
]
EXCEPT = r"\b(?:except(?:\s+for)?|apart\s+from|other\s+than|excluding|save\s+for|but\s+not(?:\s+in)?|not\s+in|besides|minus)\b"
NEGATE = r"\b(?:no|without|remove|removing|get\s+rid\s+of|lose|ditch|drop|take\s+out|skip|avoid|don'?t\s+want|do\s+not\s+want|nor)\b"
ADD_VERBS = r"\b(?:add|another|extra|more|second|additional|new|include|put|place|bring\s+in|want|need|would\s+like|lots|plenty|few|several|some|pair)\b"
LOCATOR = r"\b(?:behind|above|over|beside|next\s+to|near|opposite|facing|around|under|below|across\s+from|in\s+front\s+of)\s+(?:the\s+|a\s+)?$"
MOOD = r"\b(?:feel|feels|feeling|vibe|mood|moody|cosy|cozy|calm|airy|bright|warm|serene|elegant|inviting|spacious|open|dramatic|" \
       r"fresh|light-filled|playful|relaxing|peaceful|tranquil|homely|welcoming|sophisticated|timeless|earthy|organic|rustic|" \
       r"luxurious|cheerful|intimate|grand|understated|refined|clean|uncluttered|clutter-free|family-friendly|kid-friendly)\b"
REFER = r"^(?:which|where|that|those|these|they|them|it|its|there)\b"
INDOOR_SKIP = pa.OUTDOOR


class Req:
    """One requirement of the brief."""

    def __init__(self, text):
        self.text = text.strip(" ,.;:")
        self.understood, self.notes, self.info, self.actions = [], [], [], []
        self.missing = []
        self.styled = False
        self.lent = False                     # only named rooms for the next phrase: not a requirement of its own

    def status(self):
        if self.styled and not self.notes:
            return "done"
        if self.actions and self.notes:
            return "partial"
        if self.actions or (self.understood and not self.notes and self.understood != ["noted"]):
            return "done"
        if self.understood == ["noted"]:
            return "noted"
        return "skipped"

    def as_dict(self, status=None):
        return {"text": self.text, "understood": self.understood, "notes": self.notes + self.info,
                "done": getattr(self, "results", []), "status": status or self.status()}


class Scope:
    def __init__(self, rooms=None, all_=False, explicit=False):
        self.rooms = list(rooms or [])
        self.all = all_
        self.explicit = explicit             # said "everywhere" / named rooms (not a default)
        self.inherited = False               # carried over from an earlier sentence

    def ids(self):
        return "all" if self.all else [r["id"] for r in self.rooms]

    def __bool__(self):
        return bool(self.rooms)


def _split_sentences(text):
    text = re.sub(r"\s+", " ", text.replace("\n\n", " ¶ ").replace("\n", " ¶ "))
    out = []
    for chunk in re.split(r"(?<!\d)[.!?]+(?=\s|$)|;|\s¶\s|•|(?:^|\s)[-*]\s+", text):
        chunk = (chunk or "").strip(" ,¶")
        if chunk:
            out.append(chunk)
    return out


def _split_parts(sentence):
    """A sentence in phrases: at commas, 'and', 'with', 'plus', 'while', 'but' — except inside a colour or
    material pair ('black and white', 'oak and brass')."""
    s = re.sub(r"\b(black|white|grey|gray|blue|green|oak|brass|gold|cream|navy|pink|red)\s+and\s+(black|white|grey|gray|gold|brass|"
               r"walnut|cream|blue|green|wood|leather|cane|rattan|marble|black)\b", r"\1 ＆ \2", sentence)
    parts = re.split(r",\s*(?:and\s+|with\s+|plus\s+)?|\s+(?:and|with|plus|along\s+with|together\s+with|while|whereas|but(?!\s+not)|as\s+well\s+as|"
                     r"featuring|complete\s+with|paired\s+with|alongside)\s+|\s*:\s+", s)
    return [p.replace("＆", "and").strip() for p in parts if p and p.strip()]


class Reader:
    def __init__(self, elements, floor=1, selected=None, catalog=None):
        self.plan = pa.Plan([e for e in elements if isinstance(e, dict) and e.get("type")], floor)
        self.floor = floor
        self.finder = ei.Rooms(self.plan, floor, selected or [])
        self.catalog = catalog or {}
        self.indoor = [r for r in self.plan.rooms() if r.get("kind") not in INDOOR_SKIP]

    # ------------------------------------------------------------------ rooms
    def rooms_in(self, text):
        """Rooms the phrase names, the ones it leaves out ('except ...'), rooms it names that the plan hasn't,
        and whether it says 'everywhere'. (scope or None, excluded rooms, missing names, last mention end)"""
        masked = re.sub(MASK + r"|\b\w+-(?:like|ish|style|inspired|esque)\b", lambda m: " " * len(m.group(0)), text)
        cut = re.search(EXCEPT, masked)
        main, rest = (masked[:cut.start()], masked[cut.end():]) if cut else (masked, "")
        inc, all_, missing, last = self._mentions(main)
        exc, _, _, last2 = self._mentions(rest)
        if cut and last2:
            last = cut.end() + last2
        fl_ = ei.floor_of(text)
        if fl_ and not inc and not all_:
            all_ = True
        scope = None
        if all_:
            rooms = [r for r in self.indoor if not fl_ or pa.fl(r) == fl_]
            scope = Scope(rooms, all_=not fl_ and not exc, explicit=True)
        if inc:
            seen = {id(r) for r in (scope.rooms if scope else [])}
            base = scope.rooms if scope else []
            scope = Scope(base + [r for r in inc if id(r) not in seen], explicit=True)
            if fl_:
                scope.rooms = [r for r in scope.rooms if pa.fl(r) == fl_] or scope.rooms
        if scope is not None and exc:
            ex = {r["id"] for r in exc}
            scope = Scope([r for r in scope.rooms if r["id"] not in ex], explicit=True)
        return scope, exc, missing, last

    def _mentions(self, text):
        rooms, missing, last = [], [], 0
        all_ = bool(re.search(r"\b(?:" + ALL_WORDS + r")\b", text))
        taken = list(text)
        for pat, kinds in GROUPS:
            for m in re.finditer(r"\b(?:all\s+(?:the\s+|of\s+the\s+)?|every\s+|both\s+(?:the\s+)?|the\s+)?(?:" + pat + r")\b", text):
                got = [r for r in self.plan.rooms() if r.get("kind") in kinds]
                if pat.startswith("kids"):
                    got = [r for r in got if re.search(r"kid|child|nursery", (r.get("name") or "").lower())] or got[-1:]
                if got:
                    rooms += got
                else:
                    missing.append(m.group(0).replace("the ", "").strip())
                last = max(last, m.end())
                taken[m.start():m.end()] = " " * (m.end() - m.start())
        text2 = "".join(taken)
        for s, e, r, kind in self.finder.find(text2):
            word = text2[s:e].strip()
            if word in ("it", "this", "the selected room") and r is None:
                continue
            if r is None:
                missing.append(word)
            else:
                rooms.append(self._better(word, r, kind, text2))
            last = max(last, e)
        uniq = []
        for r in rooms:
            if r and all(r["id"] != q["id"] for q in uniq):
                uniq.append(r)
        return uniq, all_, missing, last

    def _better(self, word, r, kind, text):
        """'the kids' room' / 'guest bedroom': the bedroom that is named so, else the likeliest one."""
        beds = [q for q in self.plan.rooms() if q.get("kind") == "bedroom"]
        if kind == "bedroom" and re.search(r"kid|child|nursery", word):
            named = [q for q in beds if re.search(r"kid|child|nursery", (q.get("name") or "").lower())]
            return named[0] if named else min(beds, key=lambda q: q["width"] * q["height"]) if beds else r
        if kind == "bedroom" and "guest" in word:
            named = [q for q in beds if "guest" in (q.get("name") or "").lower()]
            return named[0] if named else (beds[-1] if beds else r)
        return r

    def home_room(self, t):
        short = t.replace("furniture_", "")
        for types, kinds in HOME_ROOM:
            if short in types:
                for k in kinds:
                    r = self.finder.pick(k, self.floor)
                    if r:
                        return r
        return self.finder.pick("living", self.floor) or (self.indoor[0] if self.indoor else None)

    # ------------------------------------------------------------------ reading one phrase
    def anchors(self, part):
        """The nouns of a phrase in order: [(start, end, kind, value)]."""
        masked = re.sub(MASK, lambda m: m.group(0), part)
        taken = [False] * len(part)
        out = []

        def claim(s, e):
            if any(taken[s:e]):
                return False
            taken[s:e] = [True] * (e - s)
            return True
        for pat, t in EXTRA_FURNITURE:
            for m in re.finditer(r"\b(?:" + pat + r")", masked):
                if claim(*m.span()):
                    out.append((m.start(), m.end(), "furniture", t))
        for kind, pat in ANCHORS:
            for m in re.finditer(r"\b(?:" + pat + r")", masked):
                if claim(*m.span()):
                    out.append((m.start(), m.end(), kind, m.group(0)))
        for pat, t in ei.FURNITURE_WORDS:
            for m in re.finditer(r"\b(?:" + pat + r")(?:e?s)?\b", masked):
                if claim(*m.span()):
                    out.append((m.start(), m.end(), "furniture", t))
        out.sort()
        merged = []
        for a in out:
            if merged and a[2] == merged[-1][2] and a[2] in ("treatment", "light", "ceiling", "floor") \
                    and re.fullmatch(r"[\s\w-]{0,20}", part[merged[-1][1]:a[0]]) and not re.search(r"\b(?:and|or|with)\b", part[merged[-1][1]:a[0]]):
                q = merged[-1]
                merged[-1] = (q[0], a[1], q[2], part[q[0]:a[1]])
            else:
                merged.append(a)
        return merged

    def read_part(self, part, scope, req, style_seen):
        text = part.lower()
        anchors = self.anchors(text)
        # room words are nouns too: "a sage master bedroom"
        room_spans = [(s, e) for s, e, r, _ in self.finder.find(re.sub(MASK, lambda m: " " * len(m.group(0)), text))]
        nouns = sorted(anchors + [(s, e, "room", None) for s, e in room_spans
                                  if not any(a[0] <= s < a[1] for a in anchors)])
        got = 0
        for i, (s, e, kind, val) in enumerate(nouns):
            if kind == "room":
                continue
            prev_end = max([n[1] for n in nouns[:i]] + [0])
            nxt = nouns[i + 1][0] if i + 1 < len(nouns) else len(text)
            before = text[prev_end:s]
            after = text[e:nxt]
            # "walls in sage", "curtains in a soft linen", "sofa: green velvet"
            if not re.match(r"\s*(?:in|painted|done\s+in|finished\s+in|clad\s+in|of|that\s+(?:are|is)|which\s+(?:are|is)|are|is|:|-|should\s+be|to\s+be|made\s+of|"
                            r"upholstered\s+in|covered\s+in|lined\s+with|wrapped\s+in|in\s+a)\b", after):
                after = after if re.search(r"\b(?:paint|colou?r|make|turn|do|finish)\w*\b", before) or colour_in(after[:25], self.catalog) else ""
            if kind == "walls" and re.match(r"paint|colou?r", text[s:e]):
                nxt2 = next((n[0] for n in nouns[i + 1:] if n[2] != "room"), len(text))
                after = text[e:nxt2]
            window = (before + " " + text[s:e] + " " + after).strip()
            negated = bool(re.search(NEGATE + r"[\w\s,'-]{0,25}$", text[max(0, s - 40):s])) or bool(re.search(r"^\s*(?:free|less)\b", text[e:e + 6]))
            got += self.read_noun(kind, val, window, text, s, e, scope, req, negated, nouns)
        # a phrase with a colour and a room but no other noun: the room's walls ("the study in deep navy")
        if not anchors:
            c = colour_in(text, self.catalog)
            mat = _first(WALLS, text) if re.search(r"wallpaper|panel|slat|flut|brick|clad|plaster|limewash|stone\s+wall|jaali", text) else None
            fid = _first(FLOORS, text) if re.search(r"terrazzo|marble|oak|walnut|teak|herring|chevron|parquet|kota|granite|tiles?|concrete|"
                                                    r"cement|mosaic|athangudi|moroccan|hexagon|checker|wood|laminate|stone|travertine", text) else None
            if fid and not mat and scope:
                if c and fid in ("vitrified",):
                    fid = _first(FLOOR_BY_COLOUR, c[0]) or fid
                req.actions.append({"do": "set_floor", "rooms": scope.ids(), "finish": fid})
                req.understood.append(f"{_floor_name(fid)} floor in {self._who(scope)}")
                return got + 1
            if (c or mat) and scope:
                self._walls(req, scope, mat or c[1], not mat, False, None, (c[0] if c and not mat else mat))
                got += 1
        return got

    def read_noun(self, kind, val, window, text, s, e, scope, req, negated, nouns):
        c = colour_in(window, self.catalog)
        if kind in ("exterior", "roof", "railing"):
            op = {"do": "set_exterior"}
            if kind == "exterior" and c:
                op["paint"] = c[1]
            if kind == "roof":
                if re.search(r"pitch|slop|gable|hip|tiled\s+roof|mangalore|clay", window):
                    op["roofStyle"] = "pitched"
                elif re.search(r"flat|terrace", window):
                    op["roofStyle"] = "flat"
                if c:
                    op["roof"] = c[1]
            if kind == "railing":
                m = re.search(r"glass|metal|steel|iron|wood|timber", window)
                if m:
                    op["railing"] = {"steel": "metal", "iron": "metal", "timber": "wood"}.get(m.group(0), m.group(0))
            if len(op) > 1:
                req.actions.append(op)
                req.understood.append(_say_ext(op, c[0] if c else None))
                return 1
            req.notes.append(f"Couldn't tell what to do with the {kind} — name a colour or type")
            return 0
        if not scope:
            return 0
        if scope.inherited and (kind == "frames" or (kind == "furniture" and negated)):
            scope = Scope(self.indoor, all_=True, explicit=True)
        if kind == "walls" and re.match(r"\s*(?:behind\s|on\s+one\s+wall|on\s+(?:the\s+)?(?:wall\s+)?behind|as\s+an?\s+(?:feature|accent))", text[e:]):
            kind = "feature"                # "wallpaper behind the dining table"
        if kind == "walls":
            if negated:
                return 0
            mat = _first(WALLS, window) if re.search(r"paper|panel|slat|flut|brick|clad|plaster|lime|concrete|cement|marble|stone|wood|timber|tile|subway|batten|slate|terracotta\s+(?:tile|clad)|jaali", window) else None
            if mat:
                self._walls(req, scope, mat, False, False, None, mat)
                return 1
            if c:
                self._walls(req, scope, c[1], True, False, None, c[0])
                return 1
            return 0
        if kind == "feature":
            where = None
            m = re.search(r"behind\s+(?:the\s+|a\s+)?(\w+(?:\s+\w+)?)|(bed\s?back|headboard|tv|media|television)", text[s:e] + " " + text[e:e + 40])
            hint = (m.group(1) or m.group(2) or "") if m else ""
            if re.search(r"bed|headboard", hint):
                where = "bed"
            elif re.search(r"tv|media|television", hint):
                where = "tv"
            elif re.search(r"sofa|couch", hint):
                where = "sofa"
            elif re.search(r"desk", hint):
                where = "desk"
            elif re.search(r"dining|table", hint):
                where = "dining"
            # the feature wall's own words: before it, and after it up to the next noun
            nxt = next((n[0] for n in nouns if n[0] >= e and not (n[2] == "furniture" and re.search(LOCATOR, text[max(0, n[0] - 20):n[0]]))), len(text))
            win = window + " " + text[e:nxt]
            c = colour_in(win, self.catalog)
            mat = _first(WALLS, win) if re.search(r"paper|panel|slat|flut|brick|clad|plaster|lime|concrete|cement|marble|stone|wood|timber|tile|subway|batten|slate|terracotta|jaali|rib|reed", win) else None
            if mat == "wp_grasscloth" and c and re.search(r"gold|brass|champagne|bronze", c[0]):
                mat = "wp_deco"
            if not (mat or c):
                mat = "wood_oak_h"
                req.info.append("No finish named for the feature wall, so it is oak panelling")
            self._walls(req, scope, mat or c[1], not mat, True, where, mat or c[0])
            return 1
        if kind == "floor" and re.search(r"subway|metro|backsplash|splash\s?back|wall\s+tiles?|dado", window):
            self._walls(req, scope, "mat_subway", False, False, None, "mat_subway")
            return 1
        if kind == "floor":
            if negated:
                return 0
            fid = _first(FLOORS, window)
            if fid in ("vitrified", "oak") and c and not re.search(r"oak|wood|timber|parquet|plank", window):
                fid = _first(FLOOR_BY_COLOUR, c[0]) or fid
            if not fid and c:
                fid = _first(FLOOR_BY_COLOUR, c[0])
            if not fid:
                return 0
            req.actions.append({"do": "set_floor", "rooms": scope.ids(), "finish": fid})
            req.understood.append(f"{_floor_name(fid)} floor in {self._who(scope)}")
            return 1
        if kind == "ceiling":
            if negated or re.search(r"no\s+false", window):
                req.actions.append({"do": "set_ceiling", "rooms": scope.ids(), "style": "plain"})
                req.understood.append(f"plain ceiling in {self._who(scope)}")
                return 1
            style = _first(CEILINGS, window)
            op = {"do": "set_ceiling", "rooms": scope.ids()}
            if style:
                op["style"] = style
            if c and not re.search(r"cove|light", c[0]):
                op["color"] = c[1]
            if len(op) == 2:
                return 0
            req.actions.append(op)
            req.understood.append(" ".join(x for x in (c[0] if "color" in op else "", CEILING_NAMES.get(style, "")) if x) + f" ceiling in {self._who(scope)}")
            return 1
        if kind == "light":
            if negated:
                req.actions.append({"do": "set_ceiling", "rooms": scope.ids(), "light": "none"})
                req.understood.append(f"no ceiling light in {self._who(scope)}")
                return 1
            lid = _first(LIGHTS, window)
            if not lid:
                return 0
            req.actions.append({"do": "set_ceiling", "rooms": scope.ids(), "light": lid})
            req.understood.append(f"{LIGHT_NAMES.get(lid, lid)} in {self._who(scope)}")
            if c and c[0] in ("brass", "gold", "copper", "black", "bronze", "matte black", "chrome", "white"):
                req.info.append(f"Light fittings keep their own finish; the {c[0]} isn't modelled")
            return 1
        if kind == "treatment":
            if negated or re.search(r"bare\s+windows?", text):
                req.actions.append({"do": "set_windows", "rooms": scope.ids(), "treatment": "none"})
                req.understood.append(f"no curtains in {self._who(scope)}")
                return 1
            tid = _first(TREATMENTS, window) or "curtains"
            op = {"do": "set_windows", "rooms": scope.ids(), "treatment": tid}
            fab = next((v for k, v in FABRICS.items() if re.search(r"\b" + k + r"\b", window) and v), None)
            if c:
                op["fabric"] = c[1]
            elif fab:
                op["fabric"] = fab
            elif tid == "sheer":
                op["fabric"] = "#f4f2ee"
            req.actions.append(op)
            fab_name = next((k for k in FABRICS if re.search(r"\b" + k + r"\b", window)), "")
            req.understood.append(" ".join(x for x in ((c[0] if c and c[0] != fab_name else ""), fab_name,
                                                        {"sheer": "sheers", "blinds": "blinds", "roman": "roman blinds", "roller": "roller blinds"}.get(tid, "curtains")) if x)
                                   + f" in {self._who(scope)}")
            return 1
        if kind == "frames":
            if re.search(r"\b(?:more|bigger|larger|wider|add|new)\b", window) and not re.search(r"frame", window):
                return 0                    # "bigger windows" is a plan change, not a finish
            fid = _first(FRAMES, window)
            if not fid:
                return 0
            req.actions.append({"do": "set_windows", "rooms": scope.ids(), "frame": fid})
            req.understood.append(f"{fid} window frames in {self._who(scope)}")
            return 1
        if kind == "furniture":
            if re.search(LOCATOR, text[max(0, s - 20):s]):
                return 0                    # "behind the bed": a place, not a piece
            return self._furniture(val, window, text, s, scope, req, negated, c, text[s:e])
        return 0

    def _furniture(self, t, window, text, s, scope, req, negated, c, word=""):
        label = pa.FURNITURE.get(t, (t.replace("furniture_", ""),))[0].lower()
        rooms = scope.rooms if scope.explicit else [self.home_room(t)]
        rooms = [r for r in rooms if r]
        if scope.all and t not in ("furniture_plant", "furniture_rug", "furniture_wall_art", "furniture_floor_lamp"):
            rooms = [self.home_room(t)] if not negated else rooms
        if not rooms:
            return 0
        if negated:
            req.actions.append({"do": "remove_items", "rooms": [r["id"] for r in rooms] if not scope.all else "all", "item": t})
            req.understood.append(f"no {label}s in {self._who(Scope(rooms, scope.all))}")
            return 1
        tint = c[1] if c else next((v for k, v in FABRICS.items() if v and re.search(r"\b" + k + r"\b", window)), None)
        tint_name = c[0] if c else next((k for k, v in FABRICS.items() if v and re.search(r"\b" + k + r"\b", window)), None)
        add = bool(re.search(ADD_VERBS, text[max(0, s - 40):s + 5]))
        n = _count(text[max(0, s - 30):s])
        for r in rooms:
            generic = bool(re.fullmatch(r"(?:beds?|sofas?|couch(?:es)?|tables?|wardrobes?|desks?|tvs?|television|dining\s+tables?)", word))
            same = [q for q in self.plan.furniture_in(r) if q["type"] == t]
            kin = [q for q in self.plan.furniture_in(r) if FAMILY_OF.get(t) and FAMILY_OF.get(q["type"]) == FAMILY_OF.get(t)]
            have = same or (kin if generic else [])
            replace = bool(kin and not have and not add)
            if have and not add:
                if tint:
                    req.actions.append({"do": "recolor_furniture", "rooms": [r["id"]], "item": FAMILY_OF.get(t) or t, "color": tint})
                    req.understood.append(f"{tint_name} {label} in {self.plan.name(r)}")
                else:
                    req.understood.append(f"{label} in {self.plan.name(r)} (already there)")
                    req.actions.append({"do": "noop"})
                continue
            act = {"do": "add_furniture", "room": r["id"], "item": t, "count": n}
            if replace:
                act["replace"] = True
            if tint:
                act["color"] = tint
            req.actions.append(act)
            one = f"{tint_name} {label}" if tint_name else label
            req.understood.append(f"{n} × {label}" + (f" in {tint_name}" if tint_name else "") if n > 1 else ("an " if one[0] in "aeiou" else "a ") + one)
            req.understood[-1] += f" in {self.plan.name(r)}"
        return 1

    def _walls(self, req, scope, material, is_colour, feature, where, name):
        op = {"do": "paint_walls", "rooms": scope.ids(), "material": material, "isColor": bool(is_colour)}
        if feature:
            op["feature"] = True
            rooms = scope.rooms
            if where is None and len(rooms) == 1:
                where = {"master_bedroom": "bed", "bedroom": "bed", "living": "tv", "lounge": "tv"}.get(rooms[0].get("kind"))
            if where:
                op["where"] = where
        req.actions.append(op)
        nice = name if is_colour else _finish_name(material)
        spot = {"tv": "TV", "dining": "dining table"}.get(where, where)
        req.understood.append((f"{nice} feature wall" + (f" behind the {spot}" if where else "") if feature else f"{nice} walls")
                              + f" in {self._who(scope)}")

    def _who(self, scope):
        if scope.all:
            return "every room"
        names = [self.plan.name(r) for r in scope.rooms]
        return ", ".join(names[:-1]) + " and " + names[-1] if len(names) > 1 else (names[0] if names else "the house")

    # ------------------------------------------------------------------ the whole brief
    def read(self, brief):
        brief = (brief or "").strip()
        reqs = []
        self.styles = []                   # (style id, rooms or "all", requirement)
        house = Scope(self.indoor, all_=True, explicit=False)
        context = house                    # what a phrase with no room in it is about
        last_named = None
        for sentence in _split_sentences(brief):
            if sentence == "¶":
                context = house
                continue
            low = sentence.lower()
            parts = _split_parts(low)
            sc = []
            for p in parts:
                scope, exc, missing, last = self.rooms_in(p)
                sc.append((p, scope, exc, missing, last))
            # a phrase that only names rooms joins its neighbour ("oak floors in the kitchen and dining room")
            merged = []
            for p, scope, exc, missing, last in sc:
                bare = re.sub(r"\b(?:the|a|an|in|and|also|both|for|of|my|our|all)\b", " ", p)
                bare = re.sub(r"\s+", " ", bare).strip()
                only_rooms = scope is not None and not self.anchors(p) and not colour_in(p, self.catalog) and not _first(WALLS, p) \
                    and len(bare.split()) <= 4
                if only_rooms and merged and merged[-1][1] is not None and merged[-1][4] >= len(merged[-1][0]) - 2:
                    q = merged[-1]
                    merged[-1] = (q[0] + " and " + p, Scope(q[1].rooms + scope.rooms, explicit=True), q[2] + exc, q[3] + missing, len(q[0]) + 5 + last)
                    continue
                merged.append((p, scope, exc, missing, last))
            # rooms-only phrases at the start lend their rooms to the next phrase ("the kitchen and dining get terrazzo")
            lent = set()
            for i in range(len(merged) - 1):
                p, scope, exc, missing, last = merged[i]
                bare = re.sub(r"\b(?:the|a|an|in|and|also|both|for|of|my|our|all|on|at)\b", " ", p)
                if scope is not None and not self.anchors(p) and not colour_in(p, self.catalog) and len(bare.split()) <= 4 \
                        and not _first(FLOORS, p) and not _first(WALLS, p) and not style_of(p) and not re.search(MOOD, p):
                    q = merged[i + 1]
                    both = Scope(scope.rooms + [r for r in (q[1].rooms if q[1] else []) if all(r["id"] != x["id"] for x in scope.rooms)],
                                 all_=scope.all and (q[1] is None or q[1].all), explicit=True)
                    merged[i + 1] = (p + ", " + q[0] if len(p.split()) <= 2 else q[0], both, q[2], q[3] + missing, q[4])
                    lent.add(i)
            prev_scope, prev_exc = None, []
            for idx, (p, scope, exc, missing, last) in enumerate(merged):
                if idx in lent:
                    continue
                req = Req(p)
                if re.match(REFER, p) and scope is None and (prev_exc or last_named):
                    scope = Scope(prev_exc, explicit=True) if prev_exc else last_named
                prev_exc = exc
                if scope is None:
                    later = next((m[1] for m in merged[idx + 1:] if m[1] is not None), None)
                    scope = prev_scope or later or context
                    if scope is context and context is not house:
                        scope = Scope(context.rooms, explicit=True)
                        scope.inherited = True
                if missing and (not scope or scope is context or scope.inherited or (scope.all and not scope.explicit)):
                    req.notes.append("There's no " + " or ".join(dict.fromkeys(missing)) + " in this plan")
                    req.missing = missing
                    scope = Scope([])
                elif missing:
                    req.notes.append("There's no " + " or ".join(dict.fromkeys(missing)) + " in this plan, so that part is left out")
                got = self.read_part(p, scope, req, None)
                sid = style_of(p)
                if sid and req.missing:
                    pass
                elif sid:
                    here = scope if scope and scope.explicit and not scope.all and not scope.inherited else None
                    if here is None and any(x[1] == "all" for x in self.styles):
                        req.info.append("One style for the whole house: the first one named is used")
                    else:
                        self.styles.append((sid, here.ids() if here else "all", req))
                        req.understood.insert(0, f"{STYLE_NAMES[sid]} style for " + (self._who(here) if here else "the whole house"))
                        req.styled = True
                    got += 1
                if not got and not req.notes and len(p.split()) > 1:
                    if re.search(MOOD, p):
                        req.info.append("A mood rather than a change — the style and finishes carry it")
                        req.understood.append("noted")
                    else:
                        req.notes.append("Nothing here the Studio can model yet")
                if scope and scope.explicit and scope is not context:
                    prev_scope = scope
                    if not scope.all:
                        last_named = scope
                if p.strip() and (len(p.split()) > 1 or req.understood or req.notes):
                    reqs.append(req)
            if prev_scope is not None and not prev_scope.all:
                context = prev_scope        # the next sentences go on about the same room
            elif prev_scope is not None:
                context = house
        return reqs


STYLE_NAMES = {"japandi": "Japandi", "scandi": "Scandinavian", "industrial": "Industrial", "tropical": "Tropical",
               "luxury": "Luxury", "indian": "Indian contemporary", "modern": "Modern minimal"}


def style_of(text):
    for pat, sid in STYLES:
        if re.search(r"\b(?:" + pat + r")\b", text) and not re.search(r"(?:" + pat + r")\s+(?:rugs?|lamps?|chairs?|lights?|pendants?|prints?|tiles?|wallpaper)", text):
            return sid
    return None


def _first(table, text):
    for pat, v in table:
        if re.search(r"\b(?:" + pat + r")", text):
            return v
    return None


def _count(text):
    if re.search(r"\b(?:lots|plenty|loads|many|several|abundant|abundance)\b", text):
        return 3
    if re.search(r"\b(?:a\s+few|some|couple|pair)\b", text):
        return 2
    m = re.search(r"\b(\d+|two|three|four|five|six)\b(?!\s*[-\s]*seat)", text)
    if m:
        return {"two": 2, "three": 3, "four": 4, "five": 5, "six": 6}.get(m.group(1)) or max(1, min(8, int(m.group(1))))
    return 1


def _finish_name(fid):
    names = {"wood_walnut_v": "walnut slatted", "mat_fluted_wood": "fluted wood", "mat_oak_slats": "oak slatted", "wood_ebony_v": "ebony panelled",
             "wood_teak_h": "teak panelled", "wood_reclaimed": "reclaimed wood", "wood_pine_white": "white-washed wood",
             "clad_whitebrick": "white brick", "mat_brick": "exposed brick", "clad_marble_slab": "book-matched marble",
             "mat_marble": "marble", "clad_stacked": "stacked stone", "mat_concrete": "concrete", "mat_plaster": "lime plaster",
             "mat_slate": "slate", "mat_subway": "subway tile", "mat_terracotta": "terracotta", "wp_botanical": "botanical wallpaper",
             "wp_palm": "palm wallpaper", "wp_diamond": "geometric wallpaper", "wp_stripe": "striped wallpaper",
             "wp_damask": "damask wallpaper", "wp_deco": "art deco wallpaper", "wp_grasscloth": "grasscloth wallpaper",
             "wood_oak_h": "oak panelled"}
    return names.get(fid, fid)


def _floor_name(fid):
    return {"marble_white": "white marble", "marble_black": "black marble", "marble_beige": "beige marble", "greyoak": "grey oak",
            "vitrified_grey": "grey vitrified tile", "vitrified": "vitrified tile", "woodtile": "wood-look tile", "oak": "oak",
            "kota": "kota stone"}.get(fid, fid)


def _say_ext(op, colour=None):
    bits = []
    if op.get("paint"):
        bits.append(f"{colour or op['paint']} exterior")
    if op.get("roofStyle") or op.get("roof"):
        bits.append(" ".join(x for x in ((colour if op.get("roof") else None), op.get("roofStyle"), "roof") if x))
    if op.get("railing"):
        bits.append(f"{op['railing']} railings")
    return ", ".join(bits)


def read(brief, elements, floor=1, selected=None, catalog=None):
    """(actions, requirements) for a brief. Each action carries "req": the index of its requirement."""
    rd = Reader(elements, floor, selected, catalog)
    reqs = rd.read(brief)
    # styles first (house-wide, then rooms), so every detail after them lands on top
    actions = []
    for sid, rooms, req in sorted(rd.styles, key=lambda x: x[1] != "all"):
        a = {"do": "apply_style", "style": sid, "req": reqs.index(req)}
        if rooms != "all":
            a["rooms"] = rooms
        actions.append(a)
    style = next((sid for sid, rooms, _ in rd.styles if rooms == "all"), None)
    for i, r in enumerate(reqs):
        for a in r.actions:
            if a.get("do") != "noop":
                actions.append(dict(a, req=i))
    return actions, reqs, style


# ---------------------------------------------------------------------------------------------- designing
DESIGN_HELP = """You are the interior designer of a house drawn in an architecture studio. The owner wrote a design brief.
Read EVERY detail of it, including the small ones people expect a designer to notice (a colour's shade, which wall
the accent goes on, curtain fabric, frame colour, "no rugs", "except the bathrooms", a piece's upholstery).

First list the brief's requirements, one per thing asked for, in the owner's words. Then, under each, the actions
that carry it out. A requirement that names a room the house doesn't have, or that the studio can't model, gets no
actions and a short "note" saying so. Never invent requirements the brief doesn't make, and never drop one.

Answer JSON only:
{"requirements":[{"text":"...","actions":[...],"note":"..."?}], "summary":"one or two sentences"}

Prefer finishes from the catalogue ids. Colours as #hex: pick the exact shade described (sage green #a3b18a,
deep navy #26324c, warm white #f3ede2 ...). A style word ("japandi", "luxurious") for the whole house is one
apply_style without rooms; for one room, apply_style with those rooms. Put apply_style before other actions.
"""


def _ai_requirements(brief, elements, floor, selected, catalog, api_key):
    import json
    import os
    import plan_editor as pe
    from groq import Groq
    plan = pa.Plan(elements, floor)
    client = Groq(api_key=api_key, timeout=90)
    model = os.getenv("LAYOUT_MODEL", "openai/gpt-oss-120b")
    user = f"{pe.house_summary(plan, floor, selected)}\n\n{pe.catalog_text(catalog)}\n\nBRIEF: {brief.strip()}"
    resp = client.chat.completions.create(
        model=model, messages=[{"role": "system", "content": DESIGN_HELP + "\n\n" + pe.ACTIONS_HELP}, {"role": "user", "content": user}],
        response_format={"type": "json_object"}, temperature=0.1, max_completion_tokens=6000, reasoning_effort="medium")
    data = json.loads(resp.choices[0].message.content or "{}")
    reqs = []
    for item in data.get("requirements") or []:
        if not isinstance(item, dict):
            continue
        r = Req(str(item.get("text") or "")[:300])
        r.actions = [a for a in item.get("actions") or [] if isinstance(a, dict) and a.get("do")]
        if item.get("note"):
            r.notes.append(str(item["note"])[:200])
        r.understood = [_describe(a) for a in r.actions]
        reqs.append(r)
    return reqs, str(data.get("summary") or "")[:400]


def _describe(a):
    do = a.get("do")
    if do == "paint_walls":
        return ("feature wall" if a.get("feature") else "walls") + f": {a.get('material')}"
    if do == "set_floor":
        return f"floor: {_floor_name(a.get('finish'))}"
    if do == "set_ceiling":
        return "ceiling: " + ", ".join(str(x) for x in (CEILING_NAMES.get(a.get("style"), a.get("style")), LIGHT_NAMES.get(a.get("light"), a.get("light"))) if x)
    if do == "set_windows":
        return "windows: " + ", ".join(str(a[k]) for k in ("frame", "treatment") if a.get(k))
    if do == "apply_style":
        return f"{STYLE_NAMES.get(a.get('style'), a.get('style'))} style"
    if do in ("add_furniture", "remove_furniture", "remove_items", "recolor_furniture"):
        return f"{do.replace('_', ' ')}: {pa.FURNITURE.get(a.get('item'), (str(a.get('item')).replace('furniture_', ''),))[0].lower()}"
    return do.replace("_", " ")


def design(brief, elements, floor=1, selected=None, catalog=None, api_key=None, furnish_empty=False):
    """Design the interior from a brief. Returns the new elements, the finish ops for the Studio, and every
    requirement of the brief with what was done about it."""
    import copy
    import plan_editor as pe
    elements = [e for e in elements if isinstance(e, dict) and e.get("type")]
    if not any(e["type"] == "room" for e in elements):
        raise pe.EditError("Draw or generate a plan first: there are no rooms to design.")
    if not (brief or "").strip():
        raise pe.EditError("Describe the interior you want.")
    els = copy.deepcopy(elements)
    furnished = []
    if furnish_empty:
        plan = pa.Plan(els, floor)
        for r in plan.rooms():
            if r.get("kind") not in pa.OUTDOOR and not any(not e.get("decor") for e in plan.furniture_in(r)):
                try:
                    if plan.furnish(r):
                        furnished.append(plan.name(r))
                except pa.ActionError:
                    pass
        els = plan.els
    source, summary, reqs = "rules", "", None
    if api_key:
        try:
            reqs, summary = _ai_requirements(brief, els, floor, selected, catalog, api_key)
            source = "ai"
            reqs = reqs if any(r.actions for r in reqs) else None
        except Exception as e:                       # the reader below understands briefs on its own
            print(f"Interior design fell back to the brief reader: {e}")
            reqs = None
    if reqs is None:
        source = "rules"
        actions, reqs, _style = read(brief, els, floor, selected, catalog)
        for r in reqs:
            r.actions = []
        for a in actions:
            i = a.pop("req")
            reqs[max(i, 0)].actions.append(a)
    # carry out every action, each reporting to its requirement: styles first, then what's taken out, then the
    # big pieces (so a sofa isn't crowded out by the plants asked for before it), then everything else in order
    client_ops, changed = [], 0

    def rank(item):
        k, (i, a) = item
        do = a.get("do")
        if do == "apply_style":
            return (0, k)
        if do in ("remove_items", "remove_furniture"):
            return (1, k)
        if do == "add_furniture":
            w, d = pa.FURNITURE.get(a.get("item"), ("", 0.5, 0.5))[1:]
            return (2, -w * d, k)
        return (3, k)
    queue = sorted(enumerate((i, a) for i, r in enumerate(reqs) for a in r.actions), key=rank)
    for _, (i, a) in queue:
        r = reqs[i]
        if True:
            n_before = sum(1 for e in els if pa.is_furniture(e))
            new, done, problems, ops = pe.run([copy.deepcopy(a)], els, floor, selected)
            if done:
                els = new
                changed += len(done)
                r.results = getattr(r, "results", []) + [d[0].upper() + d[1:] for d in done]
                if a.get("do") == "add_furniture" and not a.get("replace"):
                    got_n = sum(1 for e in els if pa.is_furniture(e)) - n_before
                    want_n = int(a.get("count") or 1)
                    if 0 < got_n < want_n:
                        r.notes.append(f"Only room for {got_n} of the {want_n}")
            client_ops += ops
            for p in problems:
                if p and p not in r.notes:
                    r.notes.append(p[0].upper() + p[1:])
            if (done or ops) and source == "ai":
                r.done_any = True
    out = [r.as_dict() for r in reqs]
    if source == "ai":
        for r, d in zip(reqs, out):
            if r.actions and not getattr(r, "done_any", False):
                d["status"] = "skipped"
    n_done = sum(1 for d in out if d["status"] == "done")
    n_part = sum(1 for d in out if d["status"] == "partial")
    n_skip = sum(1 for d in out if d["status"] == "skipped")
    text = f"Designed from your brief: {n_done} of {len([d for d in out if d['status'] != 'noted'])} requirements done"
    if n_part:
        text += f", {n_part} in part"
    if n_skip:
        text += f", {n_skip} couldn't be done (see why below)"
    text += "."
    if furnished:
        text += f" Furnished {', '.join(furnished)} first."
    return {"elements": els, "client_ops": client_ops, "requirements": out, "summary": summary or text, "source": source,
            "changed": changed + len(client_ops), "furnished": furnished}
