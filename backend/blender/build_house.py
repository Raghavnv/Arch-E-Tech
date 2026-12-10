"""
Builds an Arch-E-Tech house inside Blender and renders it: photoreal stills of every room and of the outside,
a walkthrough film from the street through the front door and round the rooms, an orbit of the outside,
and a .blend file to keep working in.

    blender -b -P build_house.py -- --scene scene.json --out renders [--do stills,walk,orbit,blend]
                                     [--quality preview|final] [--engine cycles|eevee] [--only room_x,...]

Open it in Blender instead (no -b) to get the house set up and ready, without rendering.
The scene comes from scene_logic.build_scene (the plan in metres). Plan y runs down the page; Blender's
Y runs up, so every plan point (x, y) is placed at (x, -y).

Progress is printed as lines starting @@PROGRESS followed by JSON, which the Arch-E-Tech server reads.
"""
import json
import math
import os
import random
import sys
import time

import bmesh
import bpy
from mathutils import Matrix, Vector

# --------------------------------------------------------------------------------------------
# arguments and progress
# --------------------------------------------------------------------------------------------
def _args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = {"scene": None, "out": None, "do": "stills,walk,orbit,blend", "quality": "preview",
           "engine": "auto", "only": "", "film_res": "", "time": "golden", "seconds": ""}
    i = 0
    while i < len(argv):
        k = argv[i].lstrip("-").replace("-", "_")
        if k in out and i + 1 < len(argv):
            out[k] = argv[i + 1]
            i += 2
        else:
            i += 1
    here = os.path.dirname(os.path.abspath(__file__))
    out["scene"] = out["scene"] or os.path.join(here, "scene.json")
    out["out"] = out["out"] or os.path.join(os.path.dirname(os.path.abspath(out["scene"])), "renders")
    return out


ARGS = _args()
T0 = time.time()


def progress(stage, done=0, total=1, **extra):
    print("@@PROGRESS " + json.dumps({"stage": stage, "done": done, "total": total,
                                      "elapsed": round(time.time() - T0, 1), **extra}), flush=True)


# --------------------------------------------------------------------------------------------
# colour helpers
# --------------------------------------------------------------------------------------------
def hex_rgb(h, default=(0.8, 0.8, 0.8)):
    """'#rrggbb' to linear RGB (Blender's colour inputs are linear)."""
    try:
        h = str(h).lstrip("#")
        if len(h) == 3:
            h = "".join(c * 2 for c in h)
        srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    except (ValueError, TypeError):
        return default
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
    return tuple(lin)


def rgba(h, default=(0.8, 0.8, 0.8)):
    return (*hex_rgb(h, default), 1.0)


def shade(c, k):
    return tuple(min(1.0, max(0.0, v * k)) for v in c[:3]) + (1.0,)


def lum(h):
    r, g, b = hex_rgb(h)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def sat(h):
    r, g, b = hex_rgb(h)
    mx, mn = max(r, g, b), min(r, g, b)
    return 0 if mx <= 1e-6 else (mx - mn) / mx


# --------------------------------------------------------------------------------------------
# materials: physically based, procedural (nothing to download), cached by key
# --------------------------------------------------------------------------------------------
_MATS = {}


def _new_mat(name):
    m = bpy.data.materials.new(name)
    try:
        m.use_nodes = True
    except Exception:
        pass
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (600, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (300, 0)
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    return m, nt, bsdf, out


def _set(bsdf, name, value):
    if name in bsdf.inputs:
        try:
            bsdf.inputs[name].default_value = value
        except Exception:
            pass


def _uv(nt, scale=1.0, rot=0.0):
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (scale, scale, scale)
    mp.inputs["Rotation"].default_value = (0, 0, rot)
    nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])
    return mp.outputs["Vector"]


def _bump(nt, bsdf, height_socket, strength=0.15, distance=0.02):
    b = nt.nodes.new("ShaderNodeBump")
    b.inputs["Strength"].default_value = strength
    b.inputs["Distance"].default_value = distance
    nt.links.new(height_socket, b.inputs["Height"])
    nt.links.new(b.outputs["Normal"], bsdf.inputs["Normal"])


def _ramp(nt, fac, stops):
    r = nt.nodes.new("ShaderNodeValToRGB")
    els = r.color_ramp.elements
    els[0].position, els[0].color = stops[0]
    els[1].position, els[1].color = stops[-1]
    for pos, col in stops[1:-1]:
        e = els.new(pos)
        e.color = col
    nt.links.new(fac, r.inputs["Fac"])
    return r.outputs["Color"]


def mat_paint(color, rough=0.85, name="Paint"):
    key = ("paint", color, round(rough, 2))
    if key in _MATS:
        return _MATS[key]
    m, nt, bsdf, _ = _new_mat(f"{name} {color}")
    base = rgba(color, (0.85, 0.83, 0.8))
    # a faint plaster texture: real walls are never perfectly flat
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 60
    noise.inputs["Detail"].default_value = 8
    nt.links.new(_uv(nt), noise.inputs["Vector"])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.inputs["Factor"].default_value = 0.06
    mix.inputs[6].default_value = base
    mix.inputs[7].default_value = shade(base, 0.9)
    nt.links.new(noise.outputs["Fac"], mix.inputs["Factor"])
    nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    _set(bsdf, "Roughness", rough)
    _bump(nt, bsdf, noise.outputs["Fac"], 0.04, 0.002)
    _MATS[key] = m
    return m


def mat_wood(color, rough=0.5, vertical=False, pattern=None, plank=0.19, length=1.4, name="Wood"):
    key = ("wood", color, round(rough, 2), vertical, pattern, plank)
    if key in _MATS:
        return _MATS[key]
    m, nt, bsdf, _ = _new_mat(f"{name} {color}")
    base = rgba(color, (0.45, 0.3, 0.18))
    vec = _uv(nt, 1.0, math.pi / 2 if vertical else 0.0)
    if pattern == "herringbone":
        plank, length = 0.09, 0.45
    # planks: a brick pattern with hairline joints, each plank its own tone
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.offset = 0.37
    brick.squash_frequency = 1
    brick.inputs["Scale"].default_value = 1.0
    brick.inputs["Mortar Size"].default_value = 0.0015
    brick.inputs["Brick Width"].default_value = length
    brick.inputs["Row Height"].default_value = plank
    brick.inputs["Color1"].default_value = base
    brick.inputs["Color2"].default_value = shade(base, 0.82)
    brick.inputs["Mortar"].default_value = shade(base, 0.45)
    brick.inputs["Bias"].default_value = 0.0
    nt.links.new(vec, brick.inputs["Vector"])
    # grain running along the planks
    wave = nt.nodes.new("ShaderNodeTexWave")
    wave.wave_type = "BANDS"
    wave.bands_direction = "Y"
    wave.inputs["Scale"].default_value = 9
    wave.inputs["Distortion"].default_value = 9
    wave.inputs["Detail"].default_value = 3
    sep = nt.nodes.new("ShaderNodeMapping")
    sep.inputs["Scale"].default_value = (0.35, 9.0, 1.0)
    nt.links.new(vec, sep.inputs["Vector"])
    nt.links.new(sep.outputs["Vector"], wave.inputs["Vector"])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 0.35
    nt.links.new(brick.outputs["Color"], mix.inputs[6])
    grain = _ramp(nt, wave.outputs["Fac"], [(0.0, (0.78, 0.78, 0.78, 1)), (1.0, (1, 1, 1, 1))])
    nt.links.new(grain, mix.inputs[7])
    nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    _set(bsdf, "Roughness", rough)
    _set(bsdf, "Coat Weight", 0.15)
    _set(bsdf, "Coat Roughness", 0.25)
    _bump(nt, bsdf, brick.outputs["Fac"], 0.25, 0.003)
    _MATS[key] = m
    return m


def mat_marble(color, rough=0.12, name="Marble"):
    key = ("marble", color, round(rough, 2))
    if key in _MATS:
        return _MATS[key]
    m, nt, bsdf, _ = _new_mat(f"{name} {color}")
    base = rgba(color, (0.85, 0.85, 0.83))
    dark = lum(color) < 0.12
    vein = (0.85, 0.85, 0.86, 1) if dark else shade(base, 0.55)
    vec = _uv(nt, 0.6)
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 2.5
    noise.inputs["Detail"].default_value = 12
    noise.inputs["Distortion"].default_value = 1.2
    nt.links.new(vec, noise.inputs["Vector"])
    wave = nt.nodes.new("ShaderNodeTexWave")
    wave.inputs["Scale"].default_value = 1.2
    wave.inputs["Distortion"].default_value = 14
    wave.inputs["Detail"].default_value = 6
    nt.links.new(noise.outputs["Color"], wave.inputs["Vector"])
    col = _ramp(nt, wave.outputs["Fac"], [(0.0, base), (0.86, base), (0.93, vein), (1.0, base)])
    nt.links.new(col, bsdf.inputs["Base Color"])
    _set(bsdf, "Roughness", rough)
    _set(bsdf, "Coat Weight", 0.4)
    _set(bsdf, "Coat Roughness", 0.05)
    # large slabs with a faint joint
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.inputs["Scale"].default_value = 1.0
    brick.offset = 0.0
    brick.inputs["Mortar Size"].default_value = 0.002
    brick.inputs["Brick Width"].default_value = 1.2
    brick.inputs["Row Height"].default_value = 0.6
    nt.links.new(_uv(nt), brick.inputs["Vector"])
    _bump(nt, bsdf, brick.outputs["Fac"], 0.2, 0.002)
    _MATS[key] = m
    return m


def mat_tile(color, rough=0.25, size=0.6, grout=None, pattern=None, name="Tile"):
    key = ("tile", color, round(rough, 2), size, grout, pattern)
    if key in _MATS:
        return _MATS[key]
    m, nt, bsdf, _ = _new_mat(f"{name} {color}")
    base = rgba(color, (0.8, 0.78, 0.74))
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.inputs["Scale"].default_value = 1.0
    brick.offset = 0.0 if pattern != "running" else 0.5
    brick.inputs["Mortar Size"].default_value = 0.003
    brick.inputs["Brick Width"].default_value = size * (2 if pattern == "running" else 1)
    brick.inputs["Row Height"].default_value = size
    if pattern == "checker":
        brick.inputs["Color1"].default_value = (0.02, 0.02, 0.022, 1)
        brick.inputs["Color2"].default_value = (0.85, 0.84, 0.81, 1)
        brick.inputs["Bias"].default_value = 0.0
        brick.offset = 1.0
    else:
        brick.inputs["Color1"].default_value = base
        brick.inputs["Color2"].default_value = shade(base, 0.94)
    brick.inputs["Mortar"].default_value = rgba(grout) if grout else shade(base, 0.7)
    nt.links.new(_uv(nt), brick.inputs["Vector"])
    nt.links.new(brick.outputs["Color"], bsdf.inputs["Base Color"])
    rough_mix = nt.nodes.new("ShaderNodeMath")
    rough_mix.operation = "MULTIPLY_ADD"
    rough_mix.inputs[1].default_value = -0.6
    rough_mix.inputs[2].default_value = min(1, rough + 0.6)
    nt.links.new(brick.outputs["Fac"], rough_mix.inputs[0])
    nt.links.new(rough_mix.outputs[0], bsdf.inputs["Roughness"])
    _bump(nt, bsdf, brick.outputs["Fac"], 0.35, 0.002)
    _MATS[key] = m
    return m


def mat_speckle(color, rough=0.25, name="Terrazzo"):
    key = ("speckle", color, round(rough, 2))
    if key in _MATS:
        return _MATS[key]
    m, nt, bsdf, _ = _new_mat(f"{name} {color}")
    base = rgba(color, (0.75, 0.73, 0.7))
    vor = nt.nodes.new("ShaderNodeTexVoronoi")
    vor.inputs["Scale"].default_value = 70
    nt.links.new(_uv(nt), vor.inputs["Vector"])
    chips = _ramp(nt, vor.outputs["Color"], [(0.0, shade(base, 0.55)), (0.5, base), (1.0, shade(base, 1.15))])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    dist = nt.nodes.new("ShaderNodeMath")
    dist.operation = "GREATER_THAN"
    dist.inputs[1].default_value = 0.32
    nt.links.new(vor.outputs["Distance"], dist.inputs[0])
    nt.links.new(dist.outputs[0], mix.inputs["Factor"])
    nt.links.new(chips, mix.inputs[6])
    mix.inputs[7].default_value = base
    nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    _set(bsdf, "Roughness", rough)
    _set(bsdf, "Coat Weight", 0.2)
    _MATS[key] = m
    return m


def mat_concrete(color, rough=0.4, name="Concrete"):
    key = ("concrete", color, round(rough, 2))
    if key in _MATS:
        return _MATS[key]
    m, nt, bsdf, _ = _new_mat(f"{name} {color}")
    base = rgba(color, (0.5, 0.5, 0.48))
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 3
    noise.inputs["Detail"].default_value = 14
    nt.links.new(_uv(nt), noise.inputs["Vector"])
    col = _ramp(nt, noise.outputs["Fac"], [(0.3, shade(base, 0.88)), (0.7, shade(base, 1.08))])
    nt.links.new(col, bsdf.inputs["Base Color"])
    rr = _ramp(nt, noise.outputs["Fac"], [(0.3, (rough * 0.7,) * 3 + (1,)), (0.7, (min(1, rough * 1.3),) * 3 + (1,))])
    nt.links.new(rr, bsdf.inputs["Roughness"])
    _bump(nt, bsdf, noise.outputs["Fac"], 0.05, 0.01)
    _MATS[key] = m
    return m


def mat_brick(color, name="Brick"):
    key = ("brick", color)
    if key in _MATS:
        return _MATS[key]
    m, nt, bsdf, _ = _new_mat(f"{name} {color}")
    base = rgba(color, (0.5, 0.22, 0.14))
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.inputs["Scale"].default_value = 1.0
    brick.offset = 0.5
    brick.inputs["Mortar Size"].default_value = 0.01
    brick.inputs["Brick Width"].default_value = 0.23
    brick.inputs["Row Height"].default_value = 0.075
    brick.inputs["Color1"].default_value = base
    brick.inputs["Color2"].default_value = shade(base, 0.78)
    brick.inputs["Mortar"].default_value = shade(base, 1.35) if lum(color) < 0.4 else shade(base, 0.6)
    nt.links.new(_uv(nt), brick.inputs["Vector"])
    nt.links.new(brick.outputs["Color"], bsdf.inputs["Base Color"])
    _set(bsdf, "Roughness", 0.9)
    _bump(nt, bsdf, brick.outputs["Fac"], 0.6, 0.01)
    _MATS[key] = m
    return m


def mat_image(path, color, rough=0.5, size=1.0):
    key = ("image", path, size)
    if key in _MATS:
        return _MATS[key]
    if not path or not os.path.exists(path):
        return mat_paint(color or "#bbbbbb", rough)
    m, nt, bsdf, _ = _new_mat(f"Scan {os.path.basename(path)}")
    img = bpy.data.images.load(path, check_existing=True)
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(_uv(nt, 1.0 / max(0.2, size)), tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    _set(bsdf, "Roughness", rough)
    bw = nt.nodes.new("ShaderNodeRGBToBW")
    nt.links.new(tex.outputs["Color"], bw.inputs[0])
    _bump(nt, bsdf, bw.outputs[0], 0.15, 0.003)
    _MATS[key] = m
    return m


def mat_glass():
    if "glass" in _MATS:
        return _MATS["glass"]
    m, nt, bsdf, out = _new_mat("Window glass")
    _set(bsdf, "Base Color", (0.92, 0.95, 0.95, 1))
    _set(bsdf, "Roughness", 0.0)
    _set(bsdf, "Transmission Weight", 1.0)
    _set(bsdf, "IOR", 1.45)
    _set(bsdf, "Thin Wall", True)
    # light reaching a room passes straight through the pane (no caustic noise, rooms aren't left dark)
    lp = nt.nodes.new("ShaderNodeLightPath")
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    mx = nt.nodes.new("ShaderNodeMixShader")
    mx_f = nt.nodes.new("ShaderNodeMath")
    mx_f.operation = "MAXIMUM"
    nt.links.new(lp.outputs["Is Shadow Ray"], mx_f.inputs[0])
    nt.links.new(lp.outputs["Is Diffuse Ray"], mx_f.inputs[1])
    nt.links.new(mx_f.outputs[0], mx.inputs[0])
    nt.links.new(bsdf.outputs[0], mx.inputs[1])
    nt.links.new(tr.outputs[0], mx.inputs[2])
    nt.links.new(mx.outputs[0], out.inputs["Surface"])
    try:
        m.surface_render_method = "BLENDED"
    except Exception:
        pass
    _MATS["glass"] = m
    return m


def mat_metal(color="#2b2b2d", rough=0.35):
    key = ("metal", color, rough)
    if key in _MATS:
        return _MATS[key]
    m, nt, bsdf, _ = _new_mat(f"Metal {color}")
    _set(bsdf, "Base Color", rgba(color))
    _set(bsdf, "Metallic", 1.0)
    _set(bsdf, "Roughness", rough)
    _MATS[key] = m
    return m


def mat_fabric(color, name="Fabric"):
    key = ("fabric", color)
    if key in _MATS:
        return _MATS[key]
    m, nt, bsdf, _ = _new_mat(f"{name} {color}")
    base = rgba(color, (0.5, 0.5, 0.5))
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 400
    nt.links.new(_uv(nt), noise.inputs["Vector"])
    col = _ramp(nt, noise.outputs["Fac"], [(0.35, shade(base, 0.92)), (0.65, base)])
    nt.links.new(col, bsdf.inputs["Base Color"])
    _set(bsdf, "Roughness", 0.92)
    _set(bsdf, "Sheen Weight", 0.6)
    _set(bsdf, "Sheen Roughness", 0.4)
    _bump(nt, bsdf, noise.outputs["Fac"], 0.2, 0.002)
    _MATS[key] = m
    return m


def mat_plastic(color, rough=0.3):
    key = ("plastic", color, rough)
    if key in _MATS:
        return _MATS[key]
    m, nt, bsdf, _ = _new_mat(f"Finish {color}")
    _set(bsdf, "Base Color", rgba(color))
    _set(bsdf, "Roughness", rough)
    _MATS[key] = m
    return m


def mat_ceramic():
    return mat_plastic("#f7f7f5", 0.08)


def mat_emit(color="#ffd9a8", strength=8.0):
    key = ("emit", color, strength)
    if key in _MATS:
        return _MATS[key]
    m, nt, bsdf, _ = _new_mat("Light")
    _set(bsdf, "Base Color", rgba(color))
    _set(bsdf, "Emission Color", rgba(color))
    _set(bsdf, "Emission Strength", strength)
    _MATS[key] = m
    return m


def mat_leaf(color="#3f6b36"):
    key = ("leaf", color)
    if key in _MATS:
        return _MATS[key]
    m, nt, bsdf, _ = _new_mat("Leaves")
    base = rgba(color)
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 18
    nt.links.new(nt.nodes.new("ShaderNodeTexCoord").outputs["Object"], noise.inputs["Vector"])
    col = _ramp(nt, noise.outputs["Fac"], [(0.3, shade(base, 0.6)), (0.7, shade(base, 1.25))])
    nt.links.new(col, bsdf.inputs["Base Color"])
    _set(bsdf, "Roughness", 0.55)
    _set(bsdf, "Transmission Weight", 0.12)
    _set(bsdf, "Thin Wall", True)
    _MATS[key] = m
    return m


def mat_grass():
    if "grass" in _MATS:
        return _MATS["grass"]
    m, nt, bsdf, _ = _new_mat("Lawn")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    n1 = nt.nodes.new("ShaderNodeTexNoise")
    n1.inputs["Scale"].default_value = 0.4
    n1.inputs["Detail"].default_value = 6
    nt.links.new(tc.outputs["Object"], n1.inputs["Vector"])
    n2 = nt.nodes.new("ShaderNodeTexNoise")
    n2.inputs["Scale"].default_value = 90
    nt.links.new(tc.outputs["Object"], n2.inputs["Vector"])
    col = _ramp(nt, n1.outputs["Fac"], [(0.35, (0.045, 0.085, 0.012, 1)), (0.6, (0.085, 0.15, 0.02, 1)), (0.8, (0.15, 0.17, 0.04, 1))])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 0.5
    nt.links.new(col, mix.inputs[6])
    blades = _ramp(nt, n2.outputs["Fac"], [(0.3, (0.6, 0.6, 0.6, 1)), (0.7, (1, 1, 1, 1))])
    nt.links.new(blades, mix.inputs[7])
    nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    _set(bsdf, "Roughness", 0.95)
    _bump(nt, bsdf, n2.outputs["Fac"], 0.5, 0.02)
    _MATS["grass"] = m
    return m


TEXTURE_SIZES = {}


def finish_material(fin, surface="wall", textures=None):
    """The material for a finish from scene_logic.classify_material."""
    fin = fin or {}
    kind, color, rough = fin.get("kind", "paint"), fin.get("color") or "#ece8e1", fin.get("rough", 0.8)
    if kind == "paint":
        return mat_paint(color, rough)
    if kind in ("wood", "parquet"):
        return mat_wood(color, rough, vertical=bool(fin.get("vertical")), pattern=fin.get("pattern"),
                        plank=0.12 if surface == "wall" else 0.19)
    if kind == "marble":
        return mat_marble(color, rough)
    if kind == "terrazzo":
        return mat_speckle(color, rough)
    if kind == "concrete":
        return mat_concrete(color, rough)
    if kind == "brick":
        return mat_brick(color)
    if kind == "tile":
        size = 0.6 if surface == "floor" else 0.3
        pat = fin.get("pattern")
        if fin.get("id") in ("mosaic",):
            size = 0.08
        if fin.get("id") in ("terracotta",):
            size = 0.3
        if fin.get("id") in ("vitrified_grey",):
            pat = "running"
        return mat_tile(color, rough, size, pattern=pat)
    if kind == "image":
        path = (textures or {}).get(fin.get("id"))
        return mat_image(path, color, rough, TEXTURE_SIZES.get(fin.get("id"), 1.0))
    if kind == "wallpaper":
        return mat_fabric(color, "Wallpaper")
    return mat_paint(color, rough)


# --------------------------------------------------------------------------------------------
# geometry
# --------------------------------------------------------------------------------------------
COLL = {}


def coll(name):
    if name not in COLL:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
        COLL[name] = c
    return COLL[name]


def P(x, y, z=0.0):
    """A plan point to Blender's axes."""
    return Vector((x, -y, z))


def _uv_metres(bm):
    """UVs in metres, projected along each face's main axis, so patterns keep their real size everywhere."""
    uv = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        for loop in f.loops:
            co = loop.vert.co
            if ax == 2:
                loop[uv].uv = (co.x, co.y)
            elif ax == 0:
                loop[uv].uv = (co.y, co.z)
            else:
                loop[uv].uv = (co.x, co.z)


def mesh_object(name, bm, mats, collection="House", smooth=False, bevel=0.0, shadow=True):
    me = bpy.data.meshes.new(name)
    _uv_metres(bm)
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    coll(collection).objects.link(ob)
    if bevel > 0:
        mod = ob.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 2
        mod.limit_method = "ANGLE"
        try:
            mod.harden_normals = True
        except Exception:
            pass
    if not shadow:
        ob.visible_shadow = False
    return ob


def bm_box(bm, cx, cy, cz, sx, sy, sz, mat_index=0, rot=0.0):
    """An axis box (centre, size) in the bmesh, optionally turned about its own centre."""
    res = bmesh.ops.create_cube(bm, size=1.0)
    verts = res["verts"]
    m = Matrix.Translation((cx, cy, cz)) @ Matrix.Rotation(rot, 4, "Z") @ Matrix.Diagonal((sx, sy, sz, 1))
    bmesh.ops.transform(bm, matrix=m, verts=verts)
    for f in {f for v in verts for f in v.link_faces}:
        f.material_index = mat_index
    return verts


def bm_cyl(bm, cx, cy, z0, rx, ry, h, mat_index=0, seg=24, r_top=None):
    """A vertical cylinder (elliptical when rx != ry) standing on z0; r_top tapers it (a fraction of the radius)."""
    res = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=1.0,
                                radius2=r_top if r_top is not None else 1.0, depth=1.0)
    verts = res["verts"]
    m = Matrix.Translation((cx, cy, z0 + h / 2)) @ Matrix.Diagonal((rx, ry, h, 1))
    bmesh.ops.transform(bm, matrix=m, verts=verts)
    faces = {f for v in verts for f in v.link_faces}
    for f in faces:
        f.material_index = mat_index
        f.smooth = abs(f.normal.z) < 0.5
    for e in {e for v in verts for e in v.link_edges}:
        if len(e.link_faces) == 2 and (abs(e.link_faces[0].normal.z) > 0.5) != (abs(e.link_faces[1].normal.z) > 0.5):
            e.smooth = False
    return verts


def bm_sphere(bm, cx, cy, cz, rx, ry, rz, mat_index=0, sub=2):
    res = bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1.0)
    m = Matrix.Translation((cx, cy, cz)) @ Matrix.Diagonal((rx, ry, rz, 1))
    bmesh.ops.transform(bm, matrix=m, verts=res["verts"])
    for f in {f for v in res["verts"] for f in v.link_faces}:
        f.material_index = mat_index
        f.smooth = True
    return res["verts"]


def box_object(name, cx, cy, cz, sx, sy, sz, mat, rot=0.0, collection="House", bevel=0.0, shadow=True):
    bm = bmesh.new()
    bm_box(bm, 0, 0, 0, sx, sy, sz, 0)
    ob = mesh_object(name, bm, [mat], collection, bevel=bevel, shadow=shadow)
    ob.location = (cx, cy, cz)
    ob.rotation_euler = (0, 0, rot)
    return ob


def wall_box(name, w, s0, s1, z0, z1, mat, off=0.0, thick=None, collection="Walls"):
    """A piece of wall w between s0 and s1 along it, z0..z1 above the ground (absolute), off along its normal."""
    t = thick if thick is not None else w["t"]
    sm = (s0 + s1) / 2
    px = w["x0"] + w["ux"] * sm + w["nx"] * off
    py = w["y0"] + w["uy"] * sm + w["ny"] * off
    rot = math.atan2(-w["uy"], w["ux"])
    c = P(px, py, (z0 + z1) / 2)
    return box_object(name, c.x, c.y, c.z, s1 - s0, t, z1 - z0, mat, rot, collection)


def face_panel(name, w, side, s0, s1, z0, z1, mat, extra=0.004):
    """A finish laid on one face of a wall (side 'A' faces the wall's +n)."""
    sgn = 1 if side == "A" else -1
    off = sgn * (w["t"] / 2 + extra / 2)
    return wall_box(name, w, s0, s1, z0, z1, mat, off=off, thick=extra, collection="Finishes")


# --------------------------------------------------------------------------------------------
# the house
# --------------------------------------------------------------------------------------------
S_FACADE = {"trim": "#d8d1c6"}


def build_walls(S, textures):
    fac = S["facade"]
    S_FACADE["trim"] = fac.get("parapet") or "#d8d1c6"
    facade_mat = mat_paint(fac["paint"], 0.88, "Facade")
    parapet_mat = mat_paint(fac.get("parapet") or fac["paint"], 0.88, "Parapet")
    coping = mat_concrete("#cfcac2", 0.5)
    wall_h, slab = S["wall_h"], S["storey"] - S["wall_h"]
    for i, w in enumerate(S["walls"]):
        base = finish_material(w.get("finish"), "wall", textures)
        z = w["z"]
        ext = w["exterior"]
        top = wall_h + (slab if ext else 0.0)
        for k, (s0, s1, z0, z1) in enumerate(w["pieces"]):
            z1a = top if abs(z1 - wall_h) < 1e-3 else z1
            wall_box(f"Wall {i}.{k}", w, s0, s1, z + z0, z + z1a, facade_mat if ext else base)
            # the room side of an outside wall gets the wall's own finish
            if ext:
                side = "B" if ext > 0 else "A"
                face_panel(f"Wall {i}.{k} inside", w, side, s0, s1, z + z0 + 0.001, z + min(z1, wall_h), base, 0.003)
        # finishes on each face, over their stretch (and band height, e.g. a backsplash)
        for side in ("A", "B"):
            for j, f in enumerate(w["sides"][side]):
                if f.get("facade"):
                    continue
                if ext and ((ext > 0 and side == "A") or (ext < 0 and side == "B")):
                    continue        # outdoors: the facade colour wins
                m = finish_material(f.get("finish"), "wall", textures)
                for k, (s0, s1, z0, z1) in enumerate(w["pieces"]):
                    a, b = max(s0, f["from"]), min(s1, f["to"])
                    lo, hi = max(z0, f["z0"]), min(min(z1, wall_h), f["z1"])
                    if b - a > 0.02 and hi - lo > 0.02:
                        band = f["z0"] > 0.01 or f["z1"] < wall_h - 0.01
                        face_panel(f"Finish {i}{side}{j}.{k}", w, side, a, b, z + lo, z + hi, m, 0.009 if band else 0.006)
        if w.get("parapet"):
            wall_box(f"Parapet {i}", w, 0, w["L"], z + top, z + top + 0.9, parapet_mat, collection="Roof")
            wall_box(f"Coping {i}", w, -0.02, w["L"] + 0.02, z + top + 0.9, z + top + 0.95, coping,
                     thick=w["t"] + 0.06, collection="Roof")
        build_openings(w, i)
        # the slab edge under an outside wall's foot reads as a plinth band
        if ext and w["level"] == 1:
            wall_box(f"Plinth {i}", w, 0, w["L"], 0, z, mat_concrete("#8d877e", 0.7), thick=w["t"] + 0.04,
                     collection="Site")


def frame_mat(name):
    return {"black": mat_metal("#1d1d1f", 0.4), "grey": mat_metal("#5c5f63", 0.4),
            "white": mat_plastic("#f2f2ef", 0.35), "teak": mat_wood("#8a5a30", 0.45),
            "bronze": mat_metal("#5a4330", 0.35)}.get(name or "black", mat_metal("#1d1d1f", 0.4))


def build_openings(w, i):
    z = w["z"]
    rot = math.atan2(-w["uy"], w["ux"])
    for k, o in enumerate(w["openings"]):
        s0, s1 = o["s0"], o["s1"]
        L = s1 - s0
        fm = frame_mat(o.get("frame"))
        if o["type"] == "window":
            z0, z1 = z + o["z0"], z + o["z1"]
            fw = 0.05
            depth = min(0.08, w["t"] * 0.6)
            # frame: head, sill, jambs, and a mullion on wide windows
            wall_box(f"Win {i}.{k} head", w, s0, s1, z1 - fw, z1, fm, thick=depth, collection="Openings")
            wall_box(f"Win {i}.{k} sill", w, s0, s1, z0, z0 + fw, fm, thick=depth, collection="Openings")
            wall_box(f"Win {i}.{k} jambA", w, s0, s0 + fw, z0, z1, fm, thick=depth, collection="Openings")
            wall_box(f"Win {i}.{k} jambB", w, s1 - fw, s1, z0, z1, fm, thick=depth, collection="Openings")
            panes = max(1, round(L / 0.9))
            for p in range(1, panes):
                sp = s0 + L * p / panes
                wall_box(f"Win {i}.{k} mull{p}", w, sp - 0.02, sp + 0.02, z0, z1, fm, thick=depth, collection="Openings")
            g = wall_box(f"Glass {i}.{k}", w, s0 + fw, s1 - fw, z0 + fw, z1 - fw, mat_glass(), thick=0.012,
                         collection="Openings")
            g.visible_shadow = False
            # a concrete sunshade over it, and a stone sill below, outside
            if w["exterior"]:
                off_s = w["exterior"] * (w["t"] / 2 + 0.22)
                wall_box(f"Sunshade {i}.{k}", w, s0 - 0.15, s1 + 0.15, z1 + 0.12, z1 + 0.2,
                         mat_paint(S_FACADE["trim"], 0.8, "Trim"), off=off_s, thick=0.45, collection="Openings")
                off = w["exterior"] * (w["t"] / 2 + 0.03)
                wall_box(f"Sill {i}.{k}", w, s0 - 0.05, s1 + 0.05, z0 - 0.04, z0, mat_marble("#d9d4cc", 0.3),
                         off=off, thick=0.08, collection="Openings")
            # curtains or blinds on the room side
            tr = o.get("treatment")
            if tr and w["exterior"]:
                build_curtain(w, o, i, k, tr)
        else:
            h = o["z1"]
            jw, depth = 0.06, w["t"] + 0.02
            wood = mat_wood("#5a4030", 0.45) if not o.get("garage") else mat_metal("#3a3a3c", 0.5)
            wall_box(f"Door {i}.{k} head", w, s0, s1, z + h, z + h + jw, wood, thick=depth, collection="Openings")
            wall_box(f"Door {i}.{k} jambA", w, s0, s0 + jw, z, z + h, wood, thick=depth, collection="Openings")
            wall_box(f"Door {i}.{k} jambB", w, s1 - jw, s1, z, z + h, wood, thick=depth, collection="Openings")
            if o.get("garage"):
                continue
            # the leaf, swung open (scene_logic worked out where), so rooms read and the walkthrough passes
            lf = o.get("leaf")
            if not lf:
                continue
            lw = lf["len"]
            cx, cy = lf["hx"] + lf["ax"] * lw / 2, lf["hy"] + lf["ay"] * lw / 2
            c = P(cx, cy, z + (h - 0.01) / 2)
            leaf_mat = mat_glass() if lf["glass"] else mat_wood("#5e4331", 0.4) if w["exterior"] else mat_plastic("#efede8", 0.4)
            leaf = box_object(f"Door leaf {i}.{k}", c.x, c.y, c.z, lw, 0.04, h - 0.01, leaf_mat,
                              math.atan2(-lf["ay"], lf["ax"]), "Openings", bevel=0.004)
            if lf["glass"]:
                leaf.visible_shadow = False
            else:
                hc = P(lf["hx"] + lf["ax"] * (lw - 0.08), lf["hy"] + lf["ay"] * (lw - 0.08), z + 1.0)
                box_object(f"Handle {i}.{k}", hc.x, hc.y, hc.z, 0.14, 0.07, 0.02, mat_metal("#b9b4ad", 0.2),
                           math.atan2(-lf["ay"], lf["ax"]), "Openings")


def build_curtain(w, o, i, k, tr):
    """Soft, gathered curtains drawn back either side of the window, or a blind; on the room side."""
    z = w["z"]
    side = -w["exterior"]
    fabric = o.get("fabric") or "#e9e2d4"
    s0, s1 = o["s0"] - 0.15, o["s1"] + 0.15
    off = side * (w["t"] / 2 + 0.12)
    top = min(z + w.get("z_top", 3.0) - 0.08, z + o["z1"] + 0.35)
    rod = mat_metal("#2a2a2a", 0.3)
    if tr in ("venetian", "roman", "roller", "blind", "blinds"):
        drop = (o["z1"] - o["z0"]) * 0.45
        wall_box(f"Blind {i}.{k}", w, o["s0"], o["s1"], z + o["z1"] - drop, z + o["z1"] + 0.05,
                 mat_fabric(fabric, "Blind"), off=side * (w["t"] / 2 + 0.05), thick=0.03, collection="Soft")
        return
    wall_box(f"Rod {i}.{k}", w, s0 - 0.05, s1 + 0.05, top, top + 0.025, rod, off=off, thick=0.025, collection="Soft")
    sheer = tr == "sheer"
    mat = mat_fabric(fabric, "Sheer" if sheer else "Curtain")
    panel = 0.32 if not sheer else (s1 - s0) / 2
    for j, (a, b) in enumerate(((s0, s0 + panel), (s1 - panel, s1))):
        bm = bmesh.new()
        n_u, n_v = 24, 2
        verts = []
        for v in range(n_v + 1):
            row = []
            for u in range(n_u + 1):
                s = a + (b - a) * u / n_u
                fold = math.sin(u / n_u * math.pi * 6) * 0.04
                px = w["x0"] + w["ux"] * s + w["nx"] * (off + fold)
                py = w["y0"] + w["uy"] * s + w["ny"] * (off + fold)
                row.append(bm.verts.new(P(px, py, z + 0.02 + (top - z - 0.03) * v / n_v)))
            verts.append(row)
        for v in range(n_v):
            for u in range(n_u):
                bm.faces.new((verts[v][u], verts[v][u + 1], verts[v + 1][u + 1], verts[v + 1][u]))
        bm.normal_update()
        ob = mesh_object(f"Curtain {i}.{k}.{j}", bm, [mat], "Soft", smooth=True)
        sol = ob.modifiers.new("Thickness", "SOLIDIFY")
        sol.thickness = 0.006
        if sheer:
            ob.visible_shadow = False


def build_floors(S, textures):
    plinth = S["plinth"]
    stone = mat_concrete("#8f8a82", 0.75)
    for r in S["rooms"]:
        x0, y0, x1, y1 = r["rect"]
        z = floor_z(r["level"], plinth)
        m = finish_material(r["floor"], "floor", textures)
        c = P((x0 + x1) / 2, (y0 + y1) / 2, z - 0.01)
        box_object(f"Floor {r['name']}", c.x, c.y, c.z, x1 - x0, y1 - y0, 0.02, m, collection="Floors")
        if r["level"] == 1:
            # the plinth the ground floor stands on
            pc = P((x0 + x1) / 2, (y0 + y1) / 2, (z - 0.02) / 2)
            box_object(f"Plinth {r['name']}", pc.x, pc.y, pc.z, x1 - x0, y1 - y0, max(0.02, z - 0.02), stone,
                       collection="Site")
    slab_mat = mat_paint("#efede8", 0.9, "Slab")
    for j, s in enumerate(S["slabs"]):
        x0, y0, x1, y1 = s["rect"]
        c = P((x0 + x1) / 2, (y0 + y1) / 2, s["z"] + s["t"] / 2)
        box_object(f"Slab {j}", c.x, c.y, c.z, x1 - x0, y1 - y0, s["t"] - 0.002,
                   slab_mat if s["kind"] == "floor" else mat_concrete("#bdb8b0", 0.8), collection="Roof")


def floor_z(level, plinth):
    if level < 0:
        return -3.2
    return plinth + (level - 1) * 3.2


LIGHT_ROOMS = {"living", "dining", "kitchen", "master_bedroom", "bedroom", "study", "lounge", "bathroom",
               "hallway", "foyer", "closet", "utility", "pooja", "family", "kids_bedroom", "guest_bedroom"}


def build_ceilings_and_lights(S, night=False):
    plinth = S["plinth"]
    for r in S["rooms"]:
        if r["outdoor"]:
            continue
        x0, y0, x1, y1 = r["rect"]
        w, d = x1 - x0, y1 - y0
        z = floor_z(r["level"], plinth) + S["wall_h"]
        ce = r.get("ceiling") or {}
        cm = mat_paint(ce.get("color") or "#f4f2ee", 0.9, "Ceiling")
        c = P((x0 + x1) / 2, (y0 + y1) / 2, z - 0.005)
        box_object(f"Ceiling {r['name']}", c.x, c.y, c.z, w, d, 0.01, cm, collection="Ceilings")
        style = ce.get("style") or "plain"
        warm = "#ffd3a1"
        # a false-ceiling band with a hidden LED cove round the room
        if style in ("cove", "tray", "peripheral", "backlit", "pop", "pop_round", "round") and min(w, d) > 2.2:
            band, drop = min(0.6, min(w, d) * 0.18), 0.18
            for name, (bx0, by0, bx1, by1) in {
                "N": (x0, y0, x1, y0 + band), "S": (x0, y1 - band, x1, y1),
                "W": (x0, y0 + band, x0 + band, y1 - band), "E": (x1 - band, y0 + band, x1, y1 - band)}.items():
                bc = P((bx0 + bx1) / 2, (by0 + by1) / 2, z - drop / 2 - 0.01)
                box_object(f"Cove {r['name']} {name}", bc.x, bc.y, bc.z, bx1 - bx0, by1 - by0, drop, cm, collection="Ceilings")
            # the glowing strip just inside the band
            for name, (bx0, by0, bx1, by1) in {
                "N": (x0 + band, y0 + band, x1 - band, y0 + band + 0.03), "S": (x0 + band, y1 - band - 0.03, x1 - band, y1 - band),
                "W": (x0 + band, y0 + band, x0 + band + 0.03, y1 - band), "E": (x1 - band - 0.03, y0 + band, x1 - band, y1 - band)}.items():
                bc = P((bx0 + bx1) / 2, (by0 + by1) / 2, z - drop + 0.02)
                box_object(f"LED {r['name']} {name}", bc.x, bc.y, bc.z, bx1 - bx0, by1 - by0, 0.01,
                           mat_emit(warm, 6 if not night else 14), collection="Lights", shadow=False)
        elif style in ("wood", "slats", "wood_slats", "wave", "wood_wave", "wooden"):
            n = int(w / 0.12)
            for k in range(n):
                sx = x0 + 0.06 + k * 0.12
                bc = P(sx, (y0 + y1) / 2, z - 0.04)
                box_object(f"Slat {r['name']} {k}", bc.x, bc.y, bc.z, 0.05, d - 0.1, 0.06, mat_wood("#9a6a3e", 0.5),
                           collection="Ceilings")
        elif style in ("beams", "coffered", "coffered_wood", "wood_coffers"):
            for k in range(1, max(2, int(w / 1.2))):
                sx = x0 + w * k / max(2, int(w / 1.2))
                bc = P(sx, (y0 + y1) / 2, z - 0.1)
                box_object(f"Beam {r['name']} {k}", bc.x, bc.y, bc.z, 0.14, d, 0.2,
                           mat_wood("#7a5232", 0.55) if style != "coffered" else cm, collection="Ceilings")
        build_room_light(r, z, ce.get("light") or "flush", night)


def build_room_light(r, z, kind, night):
    x0, y0, x1, y1 = r["rect"]
    w, d = x1 - x0, y1 - y0
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    area = w * d
    warm = (1.0, 0.78, 0.55)
    power = (45 if not night else 160) * max(0.6, min(2.5, area / 12))
    c = P(cx, cy, z - 0.05)
    # the room's main light: a soft area light just under the ceiling
    ld = bpy.data.lights.new(f"Light {r['name']}", "AREA")
    ld.shape = "RECTANGLE"
    ld.size, ld.size_y = max(0.4, w * 0.45), max(0.4, d * 0.45)
    ld.energy = power
    ld.color = warm
    ob = bpy.data.objects.new(f"Light {r['name']}", ld)
    ob.location = c
    coll("Lights").objects.link(ob)
    # a visible fitting
    emit = mat_emit("#fff1dc", 10)
    if kind in ("chandelier", "crystal", "crystal_chandelier", "globe", "pendants", "pendant", "lantern", "linear"):
        drop = 0.75
        bm = bmesh.new()
        if kind == "linear":
            bm_box(bm, 0, 0, -drop, min(1.4, w * 0.5), 0.08, 0.06, 1)
        else:
            n = 3 if kind in ("pendants", "globe") else 1
            for k in range(n):
                off = (k - (n - 1) / 2) * 0.35
                bm_sphere(bm, off, 0, -drop, 0.16 if n > 1 else 0.28, 0.16 if n > 1 else 0.28, 0.14 if n > 1 else 0.22, 1)
                bm_cyl(bm, off, 0, -drop, 0.006, 0.006, drop, 0, seg=8)
        fob = mesh_object(f"Fitting {r['name']}", bm, [mat_metal("#2c2a28", 0.4), emit], "Lights", shadow=False)
        fob.location = c
    elif kind in ("spots", "recessed", "track", "peripheral"):
        for ix in (-1, 1):
            for iy in (-1, 1):
                sp = P(cx + ix * w * 0.28, cy + iy * d * 0.28, z - 0.012)
                box_object(f"Spot {r['name']}", sp.x, sp.y, sp.z, 0.08, 0.08, 0.01, emit, collection="Lights", shadow=False)
    elif kind in ("fan", "fan_light"):
        bm = bmesh.new()
        bm_cyl(bm, 0, 0, -0.35, 0.09, 0.09, 0.12, 0)
        for a in range(3):
            ang = a * 2 * math.pi / 3
            bm_box(bm, math.cos(ang) * 0.42, math.sin(ang) * 0.42, -0.27, 0.65, 0.12, 0.01, 0, rot=ang)
        bm_cyl(bm, 0, 0, -0.25, 0.012, 0.012, 0.25, 0, seg=8)
        fob = mesh_object(f"Fan {r['name']}", bm, [mat_plastic("#f2f0ec", 0.4)], "Lights")
        fob.location = c
    else:
        bm = bmesh.new()
        bm_cyl(bm, 0, 0, -0.06, 0.22 if kind != "ring" else 0.45, 0.22 if kind != "ring" else 0.45, 0.06, 0, seg=32)
        fob = mesh_object(f"Fitting {r['name']}", bm, [emit], "Lights", shadow=False)
        fob.location = c


def build_stairs(S):
    concrete = mat_concrete("#c9c4bb", 0.6)
    tread = mat_wood("#7d5e45", 0.45)
    for j, st in enumerate(S["stairs"]):
        if st["arrival"]:
            continue
        n = max(8, round(st["rise"] / 0.17))
        rise = st["rise"] / n
        run = st["L"] / n
        rot = math.atan2(-st["uy"], st["ux"])
        nx, ny = -st["uy"], st["ux"]
        for k in range(n):
            s = run * (k + 0.5)
            px, py = st["x0"] + st["ux"] * s, st["y0"] + st["uy"] * s
            c = P(px, py, st["z0"] + rise * (k + 0.5))
            box_object(f"Step {j}.{k}", c.x, c.y, c.z, run + 0.01, st["W"] - 0.02, rise, concrete, rot, "Stairs")
            t = P(px, py, st["z0"] + rise * (k + 1) + 0.01)
            box_object(f"Tread {j}.{k}", t.x, t.y, t.z, run + 0.02, st["W"] - 0.04, 0.025, tread, rot, "Stairs", bevel=0.004)
        # glass balustrade along the open side, with a steel handrail
        glass = mat_glass()
        L = st["L"]
        for side in (-1,):
            ox, oy = nx * side * (st["W"] / 2 - 0.03), ny * side * (st["W"] / 2 - 0.03)
            mid = P(st["x0"] + st["ux"] * L / 2 + ox, st["y0"] + st["uy"] * L / 2 + oy, st["z0"] + st["rise"] / 2 + 0.5)
            pane = box_object(f"Stair glass {j}", mid.x, mid.y, mid.z, math.hypot(L, st["rise"]), 0.012, 0.9, glass,
                              rot, "Stairs", shadow=False)
            pane.rotation_euler = (0, -math.atan2(st["rise"], L), rot) if False else pane.rotation_euler
            pane.rotation_mode = "ZYX"
            pane.rotation_euler = (0, -math.atan2(st["rise"], L), rot)


def build_railings(S):
    steel = mat_metal("#2a2a2c", 0.35)
    glass = mat_glass()
    for j, r in enumerate(S["railings"]):
        z = floor_z(r["level"], S["plinth"])
        (ax, ay), (bx, by) = r["a"], r["b"]
        L = math.hypot(bx - ax, by - ay)
        rot = math.atan2(-(by - ay), bx - ax)
        mid = P((ax + bx) / 2, (ay + by) / 2, 0)
        if r.get("style") in ("metal", "bars", "wood"):
            mat = steel if r.get("style") != "wood" else mat_wood("#7a5232", 0.5)
            n = max(2, int(L / 0.12))
            for k in range(n + 1):
                t = k / n
                p = P(ax + (bx - ax) * t, ay + (by - ay) * t, z + 0.5)
                box_object(f"Baluster {j}.{k}", p.x, p.y, p.z, 0.02, 0.02, 1.0, mat, rot, "Railings")
        else:
            box_object(f"Rail glass {j}", mid.x, mid.y, z + 0.52, L, 0.012, 0.95, glass, rot, "Railings", shadow=False)
        box_object(f"Handrail {j}", mid.x, mid.y, z + 1.04, L, 0.05, 0.04, steel, rot, "Railings", bevel=0.01)


# --------------------------------------------------------------------------------------------
# furniture: detailed models for the common pieces, the catalogue's parts for the rest
# --------------------------------------------------------------------------------------------
SOFT = ("sofa", "armchair", "sectional", "recliner", "bed", "diwan", "pouf", "ottoman", "bench", "curtain", "rug", "bean")
WOODY = {"#c8a27a", "#5b3a29", "#c69c6d", "#5c3f2b", "#9a6232", "#8b6a4c", "#b98a5b"}

PALETTES = [
    {"fabric": "#b7ada0", "accent": "#7c8a6e", "wood": "#b98a5b", "metal": "#1f1f1f", "bed": "#f3f1ec", "throw": "#a3866a"},
    {"fabric": "#5f6b72", "accent": "#c98a57", "wood": "#6a4934", "metal": "#2b2b2b", "bed": "#efece6", "throw": "#3b4a52"},
    {"fabric": "#d8cfc0", "accent": "#a24f3a", "wood": "#9a6232", "metal": "#a07a47", "bed": "#faf8f3", "throw": "#c27d5a"},
    {"fabric": "#4e5d4f", "accent": "#d0b48c", "wood": "#c69c6d", "metal": "#1f1f1f", "bed": "#f1efe9", "throw": "#7d8f74"},
    {"fabric": "#e3ddd3", "accent": "#2f4a5a", "wood": "#5c3f2b", "metal": "#8a8a8a", "bed": "#f7f5f0", "throw": "#2f4a5a"},
]


def palette_for(room_id):
    rnd = random.Random(str(room_id))
    return PALETTES[rnd.randrange(len(PALETTES))]


def part_material(ftype, color, glass=False):
    if glass:
        return mat_glass()
    c = (color or "#999999").lower()
    if c in WOODY or (0.25 < sat(c) < 0.75 and lum(c) < 0.45 and any(k in ftype for k in ("table", "wardrobe", "shelf", "desk", "cabinet", "dresser", "sideboard", "unit"))):
        return mat_wood(c, 0.45, plank=0.25, length=2.0)
    if c in ("#cbd5e1", "#9ca3af") or "fridge" in ftype or "washing" in ftype:
        return mat_metal(c, 0.3) if c in ("#cbd5e1",) else mat_plastic(c, 0.3)
    if any(k in ftype for k in SOFT):
        return mat_fabric(c)
    if "plant" in ftype or "planter" in ftype:
        return mat_leaf(c) if c in ("#4d7c4a",) else mat_plastic(c, 0.8)
    return mat_plastic(c, 0.45)


class Piece:
    """A furniture piece being built in its own frame: x along its width, y from front (-) to back (+), z up."""

    def __init__(self, f):
        self.f = f
        self.bm = bmesh.new()
        self.mats = []

    def mi(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def box(self, x, y, z0, sx, sy, sz, mat):
        bm_box(self.bm, x, y, z0 + sz / 2, sx, sy, sz, self.mi(mat))

    def cyl(self, x, y, z0, r, h, mat, ry=None, seg=20, top=None):
        bm_cyl(self.bm, x, y, z0, r, ry if ry is not None else r, h, self.mi(mat), seg, top)

    def ball(self, x, y, z, rx, ry, rz, mat):
        bm_sphere(self.bm, x, y, z, rx, ry, rz, self.mi(mat))

    def done(self, level_z, bevel=0.006, collection="Furniture"):
        f = self.f
        ob = mesh_object(f"{f['name'] or f['type']} {f['id']}", self.bm, self.mats, collection, bevel=bevel)
        for m in self.mats:
            if m.name.startswith("Leaves"):
                foliage_modifier(ob, m, 900.0, 0.075)
        c = P(f["cx"], f["cy"], level_z)
        ob.location = c
        ob.rotation_euler = (0, 0, -f["angle"])
        return ob


def legs(p, w, d, h, mat, inset=0.05, r=0.022, taper=0.7):
    for sx in (-1, 1):
        for sy in (-1, 1):
            p.cyl(sx * (w / 2 - inset), sy * (d / 2 - inset), 0, r, h, mat, top=taper)


def model_bed(p, f, pal):
    w, d = f["w"], f["d"]
    wood = mat_wood(pal["wood"], 0.5, plank=0.3, length=2.4)
    fab = mat_fabric(pal["fabric"], "Upholstery")
    linen = mat_fabric(pal["bed"], "Linen")
    throw = mat_fabric(pal["throw"], "Throw")
    # back of the bed is +y (the headboard wall)
    p.box(0, 0.0, 0.08, w, d, 0.24, fab)                       # upholstered base
    p.box(0, 0.02, 0.32, w - 0.06, d - 0.08, 0.22, linen)       # mattress and duvet
    p.box(0, -d * 0.22, 0.5, w - 0.02, d * 0.36, 0.05, throw)   # throw across the foot
    p.box(0, d / 2 - 0.04, 0.0, w + 0.08, 0.08, 1.15, fab)      # headboard
    for sx in ((-0.24, 0.24) if w > 1.3 else (0.0,)):
        p.ball(sx * w, d / 2 - 0.28, 0.6, min(0.3, w * 0.22), 0.16, 0.08, linen)
        p.ball(sx * w * 0.9, d / 2 - 0.42, 0.6, min(0.22, w * 0.16), 0.08, 0.14, throw)
    legs(p, w, d, 0.08, wood, 0.08, 0.03)


def model_sofa(p, f, pal, seats=None):
    w, d = f["w"], f["d"]
    fab = mat_fabric(pal["fabric"], "Sofa")
    acc = mat_fabric(pal["accent"], "Cushion")
    wood = mat_wood(pal["wood"], 0.5)
    arm = 0.16
    p.box(0, 0.05, 0.12, w, d - 0.1, 0.22, fab)                          # base
    p.box(0, d / 2 - 0.1, 0.12, w, 0.2, 0.62, fab)                        # back
    for sx in (-1, 1):
        p.box(sx * (w / 2 - arm / 2), 0.0, 0.12, arm, d, 0.48, fab)       # arms
    n = seats or max(1, round((w - 2 * arm) / 0.7))
    sw = (w - 2 * arm) / n
    for k in range(n):
        x = -w / 2 + arm + sw * (k + 0.5)
        p.box(x, -0.04, 0.34, sw - 0.02, d - 0.3, 0.14, fab)              # seat cushions
        p.box(x, d / 2 - 0.24, 0.44, sw - 0.04, 0.16, 0.38, fab)          # back cushions
    p.box(-w / 2 + arm + 0.25, d / 2 - 0.36, 0.48, 0.38, 0.12, 0.36, acc)  # scatter cushions
    if n > 1:
        p.box(w / 2 - arm - 0.25, d / 2 - 0.36, 0.48, 0.38, 0.12, 0.36, acc)
    legs(p, w, d, 0.12, wood, 0.06, 0.02)


def model_armchair(p, f, pal):
    model_sofa(p, f, pal, seats=1)


def model_table(p, f, pal, round_top=False):
    w, d, h = f["w"], f["d"], 0.75
    wood = mat_wood(pal["wood"], 0.4, plank=0.25, length=2.5)
    if round_top:
        p.cyl(0, 0, h - 0.04, min(w, d) / 2, 0.04, wood, seg=48)
        p.cyl(0, 0, 0.03, 0.07, h - 0.07, wood)
        p.cyl(0, 0, 0, 0.3, 0.03, wood, seg=32)
    else:
        p.box(0, 0, h - 0.04, w, d, 0.04, wood)
        p.box(0, 0, h - 0.1, w - 0.12, d - 0.12, 0.06, wood)
        legs(p, w, d, h - 0.04, wood, 0.06, 0.03, 0.6)
    # a vase with a few stems, and a bowl
    p.cyl(0.0, 0.0, h, 0.06, 0.22, mat_ceramic(), top=0.6)
    p.ball(0.0, 0.0, h + 0.32, 0.12, 0.12, 0.12, mat_leaf("#55703f"))


def model_coffee(p, f, pal):
    w, d = f["w"], f["d"]
    wood = mat_wood(pal["wood"], 0.4)
    p.box(0, 0, 0.36, w, d, 0.05, wood)
    p.box(0, 0, 0.1, w - 0.08, d - 0.08, 0.02, wood)
    legs(p, w, d, 0.36, mat_metal(pal["metal"], 0.35), 0.04, 0.015, 1.0)
    p.box(-w * 0.15, 0, 0.41, 0.26, 0.2, 0.05, mat_plastic(pal["accent"], 0.5))
    p.cyl(w * 0.2, 0, 0.41, 0.07, 0.12, mat_ceramic(), top=0.8)


def model_wardrobe(p, f, pal, sliding=False):
    w, d, h = f["w"], f["d"], max(2.1, f["h"] or 2.1)
    body = mat_plastic("#ece8e1", 0.45) if random.Random(f["id"]).random() < 0.5 else mat_wood(pal["wood"], 0.45, vertical=True)
    p.box(0, 0, 0.0, w, d, h, body)
    n = max(2, round(w / 0.5))
    for k in range(n):
        x = -w / 2 + w * (k + 0.5) / n
        p.box(x, -d / 2 - 0.005, 0.04, w / n - 0.006, 0.012, h - 0.06, body)          # doors, a hairline apart
        hx = x + (w / n / 2 - 0.06) * (1 if k % 2 == 0 else -1)
        p.box(hx, -d / 2 - 0.02, h * 0.42, 0.015, 0.02, 0.35, mat_metal(pal["metal"], 0.3))


def model_kitchen(p, f, pal):
    w, d = f["w"], f["d"]
    cab = mat_plastic(random.Random(f["id"]).choice(["#e9e6df", "#3b4a52", "#6b7a64", "#d8cbb8", "#2b2b2d"]), 0.4)
    top = mat_marble(random.Random(f["id"] + "t").choice(["#efede9", "#2a2a2c", "#d8cfc0"]), 0.15)
    p.box(0, 0.02, 0.1, w, d - 0.04, 0.76, cab)                      # base units
    p.box(0, 0.0, 0.0, w - 0.02, d - 0.1, 0.1, mat_plastic("#1f1f1f", 0.6))   # kick
    n = max(2, round(w / 0.6))
    for k in range(n):
        x = -w / 2 + w * (k + 0.5) / n
        p.box(x, -d / 2 + 0.01, 0.12, w / n - 0.006, 0.01, 0.72, cab)
        p.box(x, -d / 2 - 0.005, 0.78, w / n * 0.5, 0.015, 0.015, mat_metal("#b8b3aa", 0.25))
    p.box(0, 0.0, 0.86, w + 0.02, d + 0.02, 0.04, top)               # countertop
    p.box(-w * 0.22, -0.02, 0.86, 0.6, 0.42, 0.045, mat_metal("#b9b9b9", 0.2))   # sink
    p.box(w * 0.22, 0.0, 0.9, 0.6, 0.5, 0.01, mat_plastic("#111111", 0.1))        # hob
    # wall units above
    p.box(0, d / 2 - 0.18, 1.45, w, 0.35, 0.7, cab)
    for k in range(n):
        x = -w / 2 + w * (k + 0.5) / n
        p.box(x, d / 2 - 0.36, 1.46, w / n - 0.006, 0.01, 0.68, cab)
    p.box(w * 0.22, d / 2 - 0.25, 1.45 - 0.35, 0.6, 0.45, 0.35, mat_metal("#8f8f8f", 0.3))  # chimney hood


def model_vanity(p, f, pal):
    w, d = f["w"], f["d"]
    wood = mat_wood(pal["wood"], 0.45)
    p.box(0, 0, 0.35, w, d, 0.5, wood)
    p.box(0, 0, 0.85, w + 0.02, d + 0.02, 0.03, mat_marble("#efede9", 0.12))
    p.cyl(0, -0.02, 0.88, min(0.22, w * 0.2), 0.12, mat_ceramic(), ry=min(0.17, d * 0.3), seg=32)
    p.cyl(0, d / 2 - 0.08, 0.88, 0.015, 0.25, mat_metal("#c9c5bd", 0.15))
    p.box(0, d / 2 - 0.01, 1.1, w * 0.85, 0.02, 0.8, mat_metal("#dfe6ea", 0.02))   # mirror


def model_bathtub(p, f, pal):
    w, d = f["w"], f["d"]
    white = mat_ceramic()
    p.box(0, 0, 0.0, w, d, 0.56, white)
    p.box(0, 0, 0.36, w - 0.14, d - 0.14, 0.2, mat_plastic("#cfe0e3", 0.05))    # water
    p.cyl(w / 2 - 0.12, 0, 0.56, 0.02, 0.2, mat_metal("#c9c5bd", 0.15))


def model_wc(p, f, pal):
    w, d = f["w"], f["d"]
    white = mat_ceramic()
    p.box(0, d / 2 - 0.08, 0.35, w * 0.9, 0.16, 0.45, white)
    p.cyl(0, -0.05, 0.0, w * 0.4, 0.4, white, ry=d * 0.38, seg=32, top=1.0)
    p.cyl(0, -0.05, 0.4, w * 0.44, 0.03, mat_plastic("#ffffff", 0.2), ry=d * 0.4, seg=32)


def model_basin(p, f, pal):
    model_vanity(p, f, pal)


def model_shower(p, f, pal):
    w, d = f["w"], f["d"]
    p.box(0, 0, 0.0, w, d, 0.03, mat_tile("#d6d3cd", 0.2, 0.1))
    glass = mat_glass()
    p.box(0, -d / 2 + 0.01, 0.03, w, 0.01, 2.0, glass)
    p.cyl(0, d / 2 - 0.05, 1.6, 0.01, 0.5, mat_metal("#c9c5bd", 0.15))
    p.cyl(0, d / 2 - 0.25, 2.05, 0.12, 0.01, mat_metal("#c9c5bd", 0.15), seg=32)


def model_plant(p, f, pal, planter=False):
    w, d, h = f["w"], f["d"], max(0.6, f["h"] or 1.2)
    rnd = random.Random(f["id"])
    pot = mat_plastic(rnd.choice(["#d9d4cc", "#b0603f", "#2f2f2f", "#e8e2d6"]), 0.7)
    leaf = mat_leaf(rnd.choice(["#3f6b36", "#4f7a3a", "#35603a"]))
    if planter:
        p.box(0, 0, 0, w, d, 0.42, pot)
        for k in range(max(2, int(w / 0.3))):
            x = -w / 2 + (k + 0.5) * w / max(2, int(w / 0.3))
            p.ball(x, rnd.uniform(-0.05, 0.05), 0.55, 0.2, min(0.18, d / 2), rnd.uniform(0.15, 0.28), leaf)
        return
    r = min(w, d) * 0.32
    p.cyl(0, 0, 0, r, h * 0.28, pot, top=0.85)
    p.cyl(0, 0, h * 0.28, 0.015, h * 0.4, mat_wood("#5b3a29", 0.6))
    for k in range(7):
        a = k * 2.4
        rr = rnd.uniform(0.05, r * 1.4)
        p.ball(math.cos(a) * rr, math.sin(a) * rr, h * rnd.uniform(0.55, 0.95), rnd.uniform(0.12, 0.2),
               rnd.uniform(0.12, 0.2), rnd.uniform(0.1, 0.18), leaf)


def model_rug(p, f, pal):
    color = f.get("color") or pal["accent"]
    p.box(0, 0, 0.0, f["w"], f["d"], 0.012, mat_fabric(color, "Rug"))


def model_wall_art(p, f, pal):
    w = f["w"]
    rnd = random.Random(f["id"])
    p.box(0, 0, 1.25, w, 0.03, w * 0.7, mat_wood("#2a2a2a", 0.4))
    # a soft abstract: two colour fields
    a = mat_plastic(f.get("color") or rnd.choice(["#c98a57", "#7c8a6e", "#2f4a5a", "#b7ada0"]), 0.8)
    b = mat_plastic(rnd.choice(["#efe9df", "#d8cfc0", "#e3ddd3"]), 0.8)
    p.box(0, -0.016, 1.29, w - 0.08, 0.005, w * 0.7 - 0.08, b)
    p.box(-w * 0.1, -0.02, 1.33, w * 0.45, 0.005, w * 0.35, a)


def model_tv_unit(p, f, pal):
    w, d = f["w"], f["d"]
    wood = mat_wood(pal["wood"], 0.45)
    p.box(0, 0, 0.12, w, d, 0.38, wood)
    legs(p, w, d, 0.12, mat_metal(pal["metal"], 0.35), 0.06, 0.015, 1.0)
    # a television on the wall above it
    p.box(0, d / 2 - 0.03, 0.95, min(1.45, w * 0.8), 0.04, min(1.45, w * 0.8) * 0.57, mat_plastic("#0b0b0c", 0.08))


def model_tv(p, f, pal):
    w = f["w"]
    p.box(0, 0, 1.0, w, 0.04, w * 0.57, mat_plastic("#0b0b0c", 0.08))


def model_cabinet(p, f, pal, h=None, glass_front=False):
    w, d, hh = f["w"], f["d"], h or f["h"] or 0.8
    wood = mat_wood(pal["wood"], 0.45)
    p.box(0, 0, 0.1, w, d, hh - 0.1, wood)
    legs(p, w, d, 0.1, mat_metal(pal["metal"], 0.35), 0.04, 0.015, 1.0)
    n = max(1, round(w / 0.45))
    for k in range(n):
        x = -w / 2 + w * (k + 0.5) / n
        p.box(x, -d / 2 - 0.005, 0.13, w / n - 0.008, 0.01, hh - 0.16, wood)


def model_bookshelf(p, f, pal):
    w, d, h = f["w"], f["d"], max(1.6, f["h"] or 1.8)
    wood = mat_wood(pal["wood"], 0.5)
    p.box(0, 0, 0, w, d, 0.03, wood)
    p.box(0, 0, h - 0.03, w, d, 0.03, wood)
    for sx in (-1, 1):
        p.box(sx * (w / 2 - 0.015), 0, 0, 0.03, d, h, wood)
    rnd = random.Random(f["id"])
    shelves = 5
    for k in range(1, shelves):
        z = h * k / shelves
        p.box(0, 0, z, w - 0.06, d, 0.025, wood)
        x = -w / 2 + 0.05
        while x < w / 2 - 0.12:
            bw = rnd.uniform(0.025, 0.05)
            bh = rnd.uniform(0.18, 0.28)
            if rnd.random() < 0.85:
                p.box(x + bw / 2, 0.02, z + 0.025, bw, d * 0.75, bh,
                      mat_plastic(rnd.choice(["#7a2e2a", "#2f4a5a", "#d8cfc0", "#3b3b3d", "#a3866a", "#5c6b4f"]), 0.7))
            x += bw + 0.004


def model_desk(p, f, pal):
    w, d = f["w"], f["d"]
    wood = mat_wood(pal["wood"], 0.45)
    p.box(0, 0, 0.72, w, d, 0.035, wood)
    legs(p, w, d, 0.72, mat_metal(pal["metal"], 0.35), 0.04, 0.018, 1.0)
    p.cyl(w * 0.35, d * 0.2, 0.755, 0.06, 0.02, mat_metal(pal["metal"], 0.3))
    p.cyl(w * 0.35, d * 0.2, 0.775, 0.008, 0.35, mat_metal(pal["metal"], 0.3))
    p.cyl(w * 0.35, d * 0.1, 1.08, 0.09, 0.08, mat_emit("#ffe2b8", 3), top=0.5)


def model_chair(p, f, pal):
    w, d = f["w"], f["d"]
    wood = mat_wood(pal["wood"], 0.45)
    p.box(0, 0, 0.42, w * 0.9, d * 0.85, 0.05, mat_fabric(pal["fabric"], "Seat"))
    p.box(0, d / 2 - 0.04, 0.47, w * 0.85, 0.04, 0.42, wood)
    legs(p, w * 0.9, d * 0.85, 0.42, wood, 0.03, 0.016, 0.8)


def model_fridge(p, f, pal):
    w, d = f["w"], f["d"]
    steel = mat_metal("#c4c6c8", 0.28)
    p.box(0, 0, 0, w, d, 1.85, steel)
    p.box(0, -d / 2 - 0.004, 1.2, w - 0.01, 0.006, 0.004, mat_plastic("#222222", 0.4))
    p.box(w * 0.35, -d / 2 - 0.03, 0.7, 0.02, 0.03, 0.9, steel)


def model_lamp(p, f, pal):
    p.cyl(0, 0, 0, 0.16, 0.02, mat_metal(pal["metal"], 0.35), seg=32)
    p.cyl(0, 0, 0.02, 0.012, 1.35, mat_metal(pal["metal"], 0.35))
    p.cyl(0, 0, 1.35, 0.2, 0.28, mat_emit("#fff0d6", 4), top=0.7, seg=32)


def model_bedside(p, f, pal):
    model_cabinet(p, f, pal, 0.55)
    p.cyl(0, 0.04, 0.55, 0.06, 0.3, mat_ceramic(), top=0.5)
    p.cyl(0, 0.04, 0.85, 0.13, 0.17, mat_emit("#fff0d6", 3), top=0.7, seg=32)


def model_outdoor_chair(p, f, pal):
    w, d = f["w"], f["d"]
    teak = mat_wood("#8a5a30", 0.55)
    p.box(0, 0, 0.38, w, d, 0.04, teak)
    p.box(0, d / 2 - 0.05, 0.42, w, 0.05, 0.45, teak)
    legs(p, w, d, 0.38, teak, 0.04, 0.02, 1.0)
    p.box(0, 0.0, 0.42, w - 0.1, d - 0.15, 0.08, mat_fabric("#e9e2d4", "Outdoor cushion"))


def model_parts(p, f, pal):
    """Any piece from the catalogue's part list (boxes 'b' and cylinders 'c' as fractions of its size)."""
    w, d, h = f["w"], f["d"], f["h"] or 0.8
    for part in f["parts"]:
        x, y = part.get("x", 0) * w, -part.get("z", 0) * d
        z0 = part.get("y", 0) * h
        sw, sd, sh = part.get("w", 1) * w, part.get("d", 1) * d, part.get("h", 1) * h
        m = part_material(f["type"], f.get("color") if part is f["parts"][0] and f.get("color") else part.get("c"),
                          part.get("glass"))
        if part.get("s") == "c":
            p.cyl(x, y, z0, sw / 2, sh, m, ry=sd / 2)
        else:
            p.box(x, y, z0, sw, sd, sh, m)
    if not f["parts"]:
        p.box(0, 0, 0, w, d, h, part_material(f["type"], f.get("color") or "#b8b0a4"))


MODELS = {
    "furniture_bed": model_bed, "furniture_bed_queen": model_bed, "furniture_bed_single": model_bed,
    "furniture_sofa": model_sofa, "furniture_sofa2": model_sofa, "furniture_armchair": model_armchair,
    "furniture_table": model_table, "furniture_dining4": model_table, "furniture_dining8": model_table,
    "furniture_dining_round": lambda p, f, pal: model_table(p, f, pal, True),
    "furniture_coffee_table": model_coffee,
    "furniture_wardrobe": model_wardrobe, "furniture_wardrobe2": model_wardrobe, "furniture_wardrobe3": model_wardrobe,
    "furniture_wardrobe_sliding": lambda p, f, pal: model_wardrobe(p, f, pal, True),
    "furniture_kitchen": model_kitchen, "furniture_vanity": model_vanity, "furniture_basin": model_basin,
    "furniture_bathtub": model_bathtub, "furniture_wc": model_wc, "furniture_shower": model_shower,
    "furniture_plant": model_plant, "furniture_planter": lambda p, f, pal: model_plant(p, f, pal, True),
    "furniture_rug": model_rug, "furniture_wall_art": model_wall_art,
    "furniture_tv_unit": model_tv_unit, "furniture_tv": model_tv,
    "furniture_sideboard": lambda p, f, pal: model_cabinet(p, f, pal, 0.8),
    "furniture_dresser": lambda p, f, pal: model_cabinet(p, f, pal, 0.85),
    "furniture_bookshelf": model_bookshelf, "furniture_desk": model_desk, "furniture_chair": model_chair,
    "furniture_office_chair": model_chair, "furniture_fridge": model_fridge, "furniture_fridge_single": model_fridge,
    "furniture_floor_lamp": model_lamp, "furniture_bedside": model_bedside,
    "furniture_outdoor_chair": model_outdoor_chair,
}


def build_furniture(S):
    rooms = S["rooms"]
    for f in S["furniture"]:
        room = next((r for r in rooms if r["level"] == f["level"] and
                     r["rect"][0] <= f["cx"] <= r["rect"][2] and r["rect"][1] <= f["cy"] <= r["rect"][3]), None)
        pal = palette_for(room["id"] if room else f["id"])
        p = Piece(f)
        model = MODELS.get(f["type"])
        try:
            if model:
                model(p, f, pal)
            else:
                model_parts(p, f, pal)
        except Exception as e:                      # one odd piece never stops the house
            print(f"furniture {f['type']} skipped: {e}")
            p.bm.free()
            continue
        if not p.bm.verts:
            p.bm.free()
            continue
        p.done(floor_z(f["level"], S["plinth"]), 0.008 if f["type"] not in ("furniture_rug",) else 0.0)


# --------------------------------------------------------------------------------------------
# outside
# --------------------------------------------------------------------------------------------
def build_site(S):
    site = S["site"]
    lot = site["lot"]
    # the lawn, and the world beyond it a little greyer
    ground = bpy.data.meshes.new("Ground")
    bm = bmesh.new()
    bm_box(bm, 0, 0, -0.05, 400, 400, 0.1, 0)
    ob = mesh_object("Ground", bm, [mat_grass()], "Site")
    b = S["bounds"]
    ob.location = (b["cx"], -b["cy"], 0)
    # driveway and path from the street to the front door
    (ax, ay), (bx, by) = site["path"]
    L = math.hypot(bx - ax, by - ay)
    mid = P((ax + bx) / 2, (ay + by) / 2, 0.012)
    pavers = mat_tile("#bdb5a8", 0.6, 0.6, grout="#8d867c", pattern="running")
    box_object("Path", mid.x, mid.y, mid.z, max(1.6, S["front"].get("width", 1.2) + 0.6), L, 0.025, pavers,
               math.atan2(-(by - ay), bx - ax) + math.pi / 2, "Site")
    # steps up to the plinth at the front door
    fr = S["front"]
    ox, oy = fr["out"]
    plinth = S["plinth"]
    nsteps = max(1, round(plinth / 0.15))
    for k in range(nsteps):
        depth = 0.32 * (nsteps - k)
        c = P(fr["x"] + ox * (depth / 2 + 0.1), fr["y"] + oy * (depth / 2 + 0.1), plinth * (k + 0.5) / nsteps)
        box_object(f"Entry step {k}", c.x, c.y, c.z, max(1.6, fr.get("width", 1.2) + 0.8), depth,
                   plinth / nsteps, mat_concrete("#a9a39a", 0.6), math.atan2(-oy, ox) + math.pi / 2, "Site")
    # wall lights either side of the front door
    for sgn in (-1, 1):
        lx = fr["x"] + (-oy) * sgn * (fr.get("width", 1.2) / 2 + 0.35) + ox * 0.26
        ly = fr["y"] + ox * sgn * (fr.get("width", 1.2) / 2 + 0.35) + oy * 0.26
        lc = P(lx, ly, plinth + 2.05)
        box_object(f"Porch lamp {sgn}", lc.x, lc.y, lc.z, 0.12, 0.12, 0.3, mat_emit("#ffd9a8", 12), 0, "Lights", shadow=False)
        pl = bpy.data.lights.new(f"Porch {sgn}", "POINT")
        pl.energy = 60
        pl.color = (1.0, 0.75, 0.5)
        pl.shadow_soft_size = 0.1
        po = bpy.data.objects.new(f"Porch {sgn}", pl)
        po.location = lc + Vector((0, 0, -0.05))
        coll("Lights").objects.link(po)
    # a road across the front
    road_c = P(bx + ox * 6, by + oy * 6, 0.005)
    box_object("Road", road_c.x, road_c.y, road_c.z, 400 if abs(ox) < 0.5 else 8, 8 if abs(ox) < 0.5 else 400, 0.01,
               mat_concrete("#2e2e2f", 0.85), 0, "Site")
    # hedges round the lot, open at the path
    hedge = mat_leaf("#2f5a2b")
    x0, y0, x1, y1 = lot
    for k, ((sx, sy), (ex, ey)) in enumerate((((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0)))):
        segs = [((sx, sy), (ex, ey))]
        # leave a gap where the path crosses
        px, py = ax + (bx - ax) * 0.7, ay + (by - ay) * 0.7
        out = []
        for (a, b2) in segs:
            vx, vy = b2[0] - a[0], b2[1] - a[1]
            Ls = math.hypot(vx, vy)
            if Ls < 0.1:
                continue
            ux, uy = vx / Ls, vy / Ls
            t = (px - a[0]) * ux + (py - a[1]) * uy
            perp = abs((px - a[0]) * -uy + (py - a[1]) * ux)
            crossing = _crosses(a, b2, (ax, ay), (bx, by))
            if crossing is not None:
                t = crossing
                out += [(a, (a[0] + ux * max(0, t - 1.6), a[1] + uy * max(0, t - 1.6))),
                        ((a[0] + ux * min(Ls, t + 1.6), a[1] + uy * min(Ls, t + 1.6)), b2)]
            else:
                out.append((a, b2))
        for j, (a, b2) in enumerate(out):
            Ls = math.hypot(b2[0] - a[0], b2[1] - a[1])
            if Ls < 0.3:
                continue
            c = P((a[0] + b2[0]) / 2, (a[1] + b2[1]) / 2, 0.45)
            hb = box_object(f"Hedge {k}.{j}", c.x, c.y, c.z, Ls, 0.6, 0.9, hedge,
                            math.atan2(-(b2[1] - a[1]), b2[0] - a[0]), "Site", bevel=0.12)
            sub = hb.modifiers.new("Sub", "SUBSURF")
            sub.levels = 2
            sub.render_levels = 2
            hb.modifiers.move(hb.modifiers.find("Sub"), 0)
            disp = hb.modifiers.new("Leafy", "DISPLACE")
            tex = bpy.data.textures.new("Leafy", "CLOUDS")
            tex.noise_scale = 0.3
            disp.texture = tex
            disp.strength = 0.15
            foliage_modifier(hb, hedge, 220.0, 0.09)
    for k, t in enumerate(site["trees"]):
        build_tree(k, t)


def _crosses(a, b, c, d):
    """Where segment c-d crosses a-b, as a distance along a-b (None if it doesn't)."""
    (x1, y1), (x2, y2), (x3, y3), (x4, y4) = a, b, c, d
    den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    if abs(den) < 1e-9:
        return None
    t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den
    u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / den
    if 0 <= t <= 1 and 0 <= u <= 1:
        return t * math.hypot(x2 - x1, y2 - y1)
    return None


_FOLIAGE = {}


def _sock(sockets, name, kind):
    """The socket called `name` of type `kind` (nodes like Random Value carry one per data type)."""
    for x in sockets:
        if x.name == name and x.type == kind and getattr(x, "enabled", True):
            return x
    for x in sockets:
        if x.name == name and x.type == kind:
            return x
    raise KeyError(f"{name}/{kind}")


def foliage_modifier(ob, leaf_mat, density=60.0, size=0.13):
    """Covers the faces that carry `leaf_mat` with thousands of small leaves (geometry nodes), turned every
    which way, and drops the blob they grew on: trees and hedges read as foliage, not as green balls."""
    key = (leaf_mat.name, density, size)
    ng = _FOLIAGE.get(key)
    if ng is None:
        ng = bpy.data.node_groups.new(f"Foliage {len(_FOLIAGE)}", "GeometryNodeTree")
        ng.interface.new_socket(name="Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
        ng.interface.new_socket(name="Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
        N, L = ng.nodes, ng.links
        gi, go = N.new("NodeGroupInput"), N.new("NodeGroupOutput")
        sel = N.new("GeometryNodeMaterialSelection")
        sel.inputs["Material"].default_value = leaf_mat
        dist = N.new("GeometryNodeDistributePointsOnFaces")
        dist.inputs["Density"].default_value = density
        L.new(gi.outputs[0], dist.inputs["Mesh"])
        L.new(sel.outputs[0], dist.inputs["Selection"])
        leaf = N.new("GeometryNodeMeshGrid")
        leaf.inputs["Size X"].default_value = size
        leaf.inputs["Size Y"].default_value = size * 0.6
        leaf.inputs["Vertices X"].default_value = 2
        leaf.inputs["Vertices Y"].default_value = 2
        lm = N.new("GeometryNodeSetMaterial")
        lm.inputs["Material"].default_value = leaf_mat
        L.new(leaf.outputs[0], lm.inputs["Geometry"])
        rot = N.new("FunctionNodeRandomValue")
        rot.data_type = "FLOAT_VECTOR"
        _sock(rot.inputs, "Max", "VECTOR").default_value = (6.283, 6.283, 6.283)
        scl = N.new("FunctionNodeRandomValue")
        scl.data_type = "FLOAT"
        _sock(scl.inputs, "Min", "VALUE").default_value = 0.6
        _sock(scl.inputs, "Max", "VALUE").default_value = 1.4
        inst = N.new("GeometryNodeInstanceOnPoints")
        L.new(dist.outputs["Points"], inst.inputs["Points"])
        L.new(lm.outputs[0], inst.inputs["Instance"])
        L.new(_sock(rot.outputs, "Value", "VECTOR"), inst.inputs["Rotation"])
        L.new(_sock(scl.outputs, "Value", "VALUE"), inst.inputs["Scale"])
        dele = N.new("GeometryNodeDeleteGeometry")
        L.new(gi.outputs[0], dele.inputs["Geometry"])
        L.new(sel.outputs[0], dele.inputs["Selection"])
        join = N.new("GeometryNodeJoinGeometry")
        L.new(inst.outputs[0], join.inputs[0])
        L.new(dele.outputs[0], join.inputs[0])
        L.new(join.outputs[0], go.inputs[0])
        _FOLIAGE[key] = ng
    mod = ob.modifiers.new("Foliage", "NODES")
    mod.node_group = ng
    return mod


def build_tree(k, t):
    rnd = random.Random(t["seed"])
    bm = bmesh.new()
    trunk = mat_wood("#4a3626", 0.9, vertical=True)
    leaf = mat_leaf(rnd.choice(["#3c5f2f", "#4a6b33", "#365a35", "#56703a"]))
    h, r = t["h"], t["r"]
    bm_cyl(bm, 0, 0, 0, 0.16, 0.16, h * 0.55, 0, seg=12, r_top=0.6)
    for j in range(6):
        a = rnd.uniform(0, 2 * math.pi)
        rr = rnd.uniform(0, r * 0.5)
        bm_sphere(bm, math.cos(a) * rr, math.sin(a) * rr, h * rnd.uniform(0.55, 0.85),
                  r * rnd.uniform(0.55, 0.8), r * rnd.uniform(0.55, 0.8), r * rnd.uniform(0.45, 0.7), 1, sub=3)
    # a few branches up into the crown
    for j in range(4):
        a = j * 1.57 + rnd.uniform(-0.4, 0.4)
        bm_cyl(bm, math.cos(a) * 0.3, math.sin(a) * 0.3, h * 0.45, 0.05, 0.05, h * 0.3, 0, seg=6, r_top=0.5)
    ob = mesh_object(f"Tree {k}", bm, [trunk, leaf], "Site")
    c = P(t["x"], t["y"], 0)
    ob.location = c
    disp = ob.modifiers.new("Leafy", "DISPLACE")
    tex = bpy.data.textures.new(f"Leaves {k}", "CLOUDS")
    tex.noise_scale = 0.6
    disp.texture = tex
    disp.strength = 0.6
    foliage_modifier(ob, leaf, 70.0, 0.14)


# --------------------------------------------------------------------------------------------
# world, sun and the render
# --------------------------------------------------------------------------------------------
def setup_world(S, mood="golden"):
    sc = bpy.context.scene
    world = sc.world or bpy.data.worlds.new("World")
    sc.world = world
    try:
        world.use_nodes = True
    except Exception:
        pass
    nt = world.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    sky = nt.nodes.new("ShaderNodeTexSky")
    for st in ("MULTIPLE_SCATTERING", "NISHITA", "SINGLE_SCATTERING", "HOSEK_WILKIE"):
        try:
            sky.sky_type = st
            break
        except Exception:
            continue
    fr = S["front"]
    # the sun comes from in front of the house and to one side, so the facade is lit with long shadows
    face = math.atan2(-fr["out"][1], fr["out"][0])          # outward direction of the front, Blender axes
    # raking light across the front, so every ledge, sill and tree throws a shadow you can see
    sun_az = face + math.radians(68)
    elev = {"day": 46, "golden": 19, "dusk": -2.5, "night": -12}.get(mood, 19)
    try:
        sky.sun_elevation = math.radians(max(elev, 0.5) if mood != "dusk" else 1.5)
        sky.sun_rotation = sun_az - math.pi / 2
        sky.sun_disc = False
        sky.altitude = 120
    except Exception:
        pass
    nt.links.new(sky.outputs[0], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = {"day": 0.24, "golden": 0.22, "dusk": 0.09, "night": 0.02}.get(mood, 0.22)
    nt.links.new(bg.outputs[0], out.inputs["Surface"])
    # the sun itself, matched to the sky
    sun = bpy.data.objects.get("Sun")
    if not sun:
        ld = bpy.data.lights.new("Sun", "SUN")
        sun = bpy.data.objects.new("Sun", ld)
        coll("Lights").objects.link(sun)
    sun.data.energy = {"day": 5.5, "golden": 4.6, "dusk": 0.0, "night": 0.0}.get(mood, 4.6)
    sun.data.angle = math.radians(1.2)
    sun.data.color = {"day": (1.0, 0.96, 0.9), "golden": (1.0, 0.82, 0.62)}.get(mood, (1, 0.9, 0.8))
    e = math.radians(max(elev, 1))
    sun.rotation_mode = "XYZ"
    dirv = Vector((math.cos(sun_az) * math.cos(e), math.sin(sun_az) * math.cos(e), math.sin(e)))
    sun.rotation_euler = dirv.to_track_quat("Z", "Y").to_euler()
    # interior lights brighter after dark
    for ob in coll("Lights").objects:
        if ob.type == "LIGHT" and ob.data.type == "AREA":
            base = ob.get("base_energy") or ob.data.energy
            ob["base_energy"] = base
            ob.data.energy = base * ({"dusk": 2.2, "night": 2.6}.get(mood, 1.0))


def setup_render(quality, engine):
    sc = bpy.context.scene
    final = quality == "final"
    sc.render.engine = "CYCLES" if engine in ("cycles", "auto") else "BLENDER_EEVEE"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for kind in ("METAL", "OPTIX", "CUDA", "HIP", "ONEAPI"):
            try:
                prefs.compute_device_type = kind
                prefs.get_devices()
                if any(d.type == kind for d in prefs.devices):
                    for d in prefs.devices:
                        d.use = d.type == kind
                    sc.cycles.device = "GPU"
                    break
            except Exception:
                continue
    except Exception:
        pass
    c = sc.cycles
    c.samples = 384 if final else 96
    c.use_adaptive_sampling = True
    c.adaptive_threshold = 0.01 if final else 0.03
    c.use_denoising = True
    try:
        c.denoiser = "OPENIMAGEDENOISE"
    except Exception:
        pass
    c.max_bounces = 10 if final else 6
    c.diffuse_bounces = 5 if final else 3
    c.glossy_bounces = 4
    c.transmission_bounces = 8
    c.caustics_reflective = False
    c.caustics_refractive = False
    c.blur_glossy = 1.0
    try:
        sc.eevee.use_raytracing = True
        sc.eevee.ray_tracing_options.resolution_scale = "1" if final else "2"
        sc.eevee.use_shadows = True
        sc.eevee.taa_render_samples = 64 if final else 24
        sc.eevee.use_fast_gi = True
    except Exception:
        pass
    vs = sc.view_settings
    for vt in ("AgX", "Filmic"):
        try:
            vs.view_transform = vt
            break
        except Exception:
            continue
    for look in ("AgX - Medium High Contrast", "Medium High Contrast", "AgX - Base Contrast", "None"):
        try:
            vs.look = look
            break
        except Exception:
            continue
    sc.render.film_transparent = False


def make_camera(name, pos, target, lens):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    cd.clip_start = 0.05
    cd.clip_end = 1000
    cd.sensor_width = 36
    ob = bpy.data.objects.new(name, cd)
    coll("Cameras").objects.link(ob)
    p, t = P(*pos), P(*target)
    ob.location = p
    ob.rotation_euler = (t - p).to_track_quat("-Z", "Y").to_euler()
    return ob


def animated_camera(name, keys, fps, lens=20):
    """A camera that follows timed keys, always looking at a moving target, eased between keys."""
    cam = make_camera(name, keys[0]["pos"], keys[0]["look"], lens)
    tgt = bpy.data.objects.new(f"{name} target", None)
    coll("Cameras").objects.link(tgt)
    con = cam.constraints.new("TRACK_TO")
    con.target = tgt
    con.track_axis = "TRACK_NEGATIVE_Z"
    con.up_axis = "UP_Y"
    for k in keys:
        frame = 1 + round(k["t"] * fps)
        cam.location = P(*k["pos"])
        cam.keyframe_insert("location", frame=frame)
        tgt.location = P(*k["look"])
        tgt.keyframe_insert("location", frame=frame)
    for ob in (cam, tgt):
        ad = ob.animation_data
        if not ad or not ad.action:
            continue
        for fc in _fcurves(ad.action):
            for kp in fc.keyframe_points:
                kp.interpolation = "BEZIER"
                kp.handle_left_type = kp.handle_right_type = "AUTO_CLAMPED"
    return cam, 1 + round(keys[-1]["t"] * fps)


def _fcurves(action):
    """F-curves of an action (Blender 4.4+ keeps them in layers / strips / channelbags)."""
    try:
        return list(action.fcurves)
    except Exception:
        pass
    out = []
    try:
        for layer in action.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    out += list(bag.fcurves)
    except Exception:
        pass
    return out


def render_still(cam, path, res, exposure=0.0):
    sc = bpy.context.scene
    sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.view_settings.exposure = exposure
    im = sc.render.image_settings
    try:
        im.media_type = "IMAGE"
    except Exception:
        pass
    im.file_format = "JPEG"
    im.quality = 92
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)


def render_film(cam, last_frame, path, res, fps, exposure=0.0):
    sc = bpy.context.scene
    if ARGS.get("seconds"):
        try:
            last_frame = min(last_frame, max(2, int(float(ARGS["seconds"]) * fps)))
        except ValueError:
            pass
    sc.camera = cam
    sc.frame_start, sc.frame_end = 1, last_frame
    sc.render.fps = fps
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.view_settings.exposure = exposure
    im = sc.render.image_settings
    try:
        im.media_type = "VIDEO"
    except Exception:
        pass
    im.file_format = "FFMPEG"
    ff = sc.render.ffmpeg
    ff.format = "MPEG4"
    ff.codec = "H264"
    try:
        ff.constant_rate_factor = "HIGH"
        ff.ffmpeg_preset = "GOOD"
    except Exception:
        pass
    sc.render.filepath = path
    total = last_frame

    def on_frame(scene, *_):
        progress("film", scene.frame_current, total, file=os.path.basename(path))
    bpy.app.handlers.render_write.append(on_frame)
    try:
        bpy.ops.render.render(animation=True)
    finally:
        bpy.app.handlers.render_write.remove(on_frame)


# --------------------------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------------------------
def build(S, scene_dir):
    TEXTURE_SIZES.update(S.get("texture_sizes") or {})
    textures = {}
    for tid, rel in (S.get("textures") or {}).items():
        path = rel if os.path.isabs(rel) else os.path.join(scene_dir, rel)
        if os.path.exists(path):
            textures[tid] = path
    progress("build", 0, 6)
    build_walls(S, textures)
    progress("build", 1, 6)
    build_floors(S, textures)
    build_ceilings_and_lights(S)
    progress("build", 2, 6)
    build_stairs(S)
    build_railings(S)
    progress("build", 3, 6)
    build_furniture(S)
    progress("build", 4, 6)
    build_site(S)
    progress("build", 5, 6)


def main():
    with open(ARGS["scene"]) as fh:
        S = json.load(fh)
    scene_dir = os.path.dirname(os.path.abspath(ARGS["scene"]))
    out = os.path.abspath(ARGS["out"])
    os.makedirs(out, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.unit_settings.system = "METRIC"
    build(S, scene_dir)
    setup_render(ARGS["quality"], ARGS["engine"])
    mood = ARGS["time"] if ARGS["time"] in ("day", "golden") else "golden"
    setup_world(S, mood)

    cams = {}
    for c in S["cameras"]:
        cams[c["name"]] = (make_camera(c["label"], c["pos"], c["target"], c["lens"]), c)
    fps = 24
    walk = orbit = None
    if S.get("walkthrough"):
        walk = animated_camera("Walkthrough", S["walkthrough"], fps, 18)
    if S.get("orbit"):
        orbit = animated_camera("Orbit", S["orbit"], fps, 30)
    if cams:
        sc.camera = next(iter(cams.values()))[0]
    progress("build", 6, 6)

    todo = set(x.strip() for x in ARGS["do"].split(",") if x.strip())
    only = set(x.strip() for x in ARGS["only"].split(",") if x.strip())
    final = ARGS["quality"] == "final"
    still_res = (1920, 1080) if final else (1280, 720)
    film_res = (1920, 1080) if final else (960, 540)
    if ARGS["film_res"]:
        try:
            a, b = ARGS["film_res"].lower().split("x")
            film_res = (int(a), int(b))
        except ValueError:
            pass
    results = []
    if "blend" in todo:
        try:
            bpy.ops.file.pack_all()
        except Exception:
            pass
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, "house.blend"), compress=True)
        results.append({"file": "house.blend", "kind": "blend", "label": "Blender file"})
        progress("saved", 1, 1, file="house.blend")
    if "stills" in todo:
        shots = [(n, cv) for n, cv in cams.items() if not only or n in only]
        # the outside first (the picture people want first), then the rooms
        shots.sort(key=lambda s: (s[1][1]["kind"] != "exterior", s[0]))
        for k, (name, (cam, c)) in enumerate(shots):
            progress("stills", k, len(shots), label=c["label"])          # starting (no file yet)
            night = bool(c.get("night"))
            setup_world(S, "dusk" if night else mood)
            ev = 0.0 if c["kind"] == "exterior" else 0.35
            if night:
                ev = 0.4
            sc.render.engine = "CYCLES" if ARGS["engine"] in ("auto", "cycles") else "BLENDER_EEVEE"
            render_still(cam, os.path.join(out, f"{name}.jpg"), still_res, ev)
            results.append({"file": f"{name}.jpg", "kind": "still", "label": c["label"], "room": c.get("room")})
            progress("stills", k + 1, len(shots), file=f"{name}.jpg", label=c["label"])
        setup_world(S, mood)
    # a storyboard: frames from along the walkthrough, quick to make, to check the route before the film
    if "storyboard" in todo and walk:
        sc.render.engine = "BLENDER_EEVEE" if ARGS["engine"] != "cycles" else "CYCLES"
        n = 8
        for k in range(n):
            frame = 1 + int((walk[1] - 1) * (k + 0.5) / n)
            sc.frame_set(frame)
            name = f"walk_{k + 1:02d}.jpg"
            render_still(walk[0], os.path.join(out, name), (960, 540), 0.5)
            results.append({"file": name, "kind": "storyboard", "label": f"Walkthrough, frame {frame}"})
            progress("storyboard", k + 1, n, file=name, label=f"Walkthrough {k + 1} of {n}")
    # films render with Eevee (seconds a frame, not minutes) unless Cycles is asked for by name
    film_engine = "CYCLES" if ARGS["engine"] == "cycles" else "BLENDER_EEVEE"
    if "walk" in todo and walk:
        sc.render.engine = film_engine
        render_film(walk[0], walk[1], os.path.join(out, "walkthrough.mp4"), film_res, fps, 0.9)
        results.append({"file": "walkthrough.mp4", "kind": "film", "label": "Walkthrough"})
    if "orbit" in todo and orbit:
        sc.render.engine = film_engine
        render_film(orbit[0], orbit[1], os.path.join(out, "orbit.mp4"), film_res, fps, 0.0)
        results.append({"file": "orbit.mp4", "kind": "film", "label": "Around the house"})
    with open(os.path.join(out, "results.json"), "w") as fh:
        json.dump(results, fh, indent=1)
    progress("done", 1, 1, results=results)


if __name__ == "__main__":
    main()
