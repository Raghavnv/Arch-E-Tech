"""Read a floor plan drawing end to end: file -> image -> labels (model) + text (OCR) -> plan elements.

    reader = PlanReader("runs/resplan_r34_v1/best.pt")
    result = reader.read(open("plan.pdf", "rb").read(), "application/pdf")

result = {"elements": [...], "info": {...}, "texts": [...], "image": {"width", "height"}}
info["image_to_plan"] maps pixels of the *uploaded* image (first page, for a PDF) to plan units.
"""
from __future__ import annotations

import base64
import io
import time

import numpy as np
import torch
from PIL import Image, ImageOps

from .evaluate import load, predict
from .ocr import read_text
from .vectorize import vectorize

MAX_PIXELS = 40_000_000         # refuse decompression bombs
Image.MAX_IMAGE_PIXELS = MAX_PIXELS


def load_image(data: bytes, content_type: str = "") -> Image.Image:
    """An RGB image from PNG / JPEG / WebP bytes, or the first page of a PDF rendered at ~150 dpi."""
    if content_type == "application/pdf" or data[:5] == b"%PDF-":
        import pypdfium2 as pdfium
        pdf = pdfium.PdfDocument(data)
        try:
            page = pdf[0]
            w, h = page.get_size()                      # points (1/72 inch)
            scale = min(150 / 72, 2600 / max(w, h))
            return page.render(scale=scale).to_pil().convert("RGB")
        finally:
            pdf.close()
    img = Image.open(io.BytesIO(data))
    img = ImageOps.exif_transpose(img)                  # phone photos come rotated
    if img.mode in ("RGBA", "LA", "P"):
        img = img.convert("RGBA")
        bg = Image.new("RGBA", img.size, (255, 255, 255, 255))
        img = Image.alpha_composite(bg, img)
    return img.convert("RGB")


class PlanReader:
    def __init__(self, checkpoint: str, device: str | None = None, work_size: int = 768):
        if device is None:
            device = "mps" if torch.backends.mps.is_available() else "cpu"
        self.device = torch.device(device)
        self.model, ck = load(checkpoint, self.device)
        self.version = f"{ck['encoder']}-epoch{ck['epoch']}"
        self.work_size = work_size

    def read(self, data: bytes, content_type: str = "", px_per_m: float | None = None, use_ocr: bool = True):
        t0 = time.time()
        page = load_image(data, content_type)
        PW, PH = page.size
        # A big sheet (an A1 scan, a page with a title block) holds the plan in part of it: find the
        # building on a quick first read and work on just that, so the plan gets the model's full detail.
        img, (cx0, cy0) = page, (0, 0)
        s0 = min(1.0, self.work_size / max(PW, PH))
        if s0 < 1:
            quick = predict(self.model, page.resize((max(1, round(PW * s0)), max(1, round(PH * s0))), Image.LANCZOS), self.device)
            box = _building_box(quick)
            if box is not None:
                x0, y0, x1, y1 = (v / s0 for v in box)
                pad = 0.12 * max(x1 - x0, y1 - y0) + 16
                x0, y0, x1, y1 = max(0, x0 - pad), max(0, y0 - pad), min(PW, x1 + pad), min(PH, y1 + pad)
                if (x1 - x0) * (y1 - y0) < 0.5 * PW * PH:
                    cx0, cy0 = int(x0), int(y0)
                    img = page.crop((cx0, cy0, int(x1), int(y1)))
        W, H = img.size
        s = min(1.0, self.work_size / max(W, H))           # the model reads a smaller copy
        small = img.resize((max(1, round(W * s)), max(1, round(H * s))), Image.LANCZOS) if s < 1 else img
        mask = predict(self.model, small, self.device)
        # A big layout shrunk to the working size has walls too thin for the model (it learnt on walls about
        # 5 px thick): read it again at the scale that brings its walls back to that, in overlapping tiles.
        from .vectorize import wall_thickness, C
        t = wall_thickness(np.isin(mask, [C["wall"], C["door"], C["window"]]).astype(np.uint8))
        if 0 < t < WALL_PX * 0.8 and s < 1:
            s2 = min(1.0, s * WALL_PX / t, MAX_SIDE / max(W, H))
            if s2 > s * 1.15:
                s = s2
                small = img.resize((max(1, round(W * s)), max(1, round(H * s))), Image.LANCZOS)
                mask = predict_tiled(self.model, small, self.device)
        texts = read_text(img) if use_ocr else []
        texts_small = [{**t, "x": t["x"] * s, "y": t["y"] * s} for t in texts]
        elements, info = vectorize(mask, px_per_m=px_per_m * s if px_per_m else None, texts=texts_small)
        if "image_to_plan" in info:
            m = info["image_to_plan"]                       # from small-copy pixels to original pixels
            for key in ("a", "b", "c", "d"):
                m[key] *= s
            # and from the cropped drawing back to the uploaded page
            m["e"] -= m["a"] * cx0 + m["c"] * cy0
            m["f"] -= m["b"] * cx0 + m["d"] * cy0
            info["px_per_m"] = round(info["px_per_m"] / s, 3)
            if cx0 or cy0 or img is not page:
                info["cropped_to"] = [cx0, cy0, cx0 + W, cy0 + H]
        info.update({"model": self.version, "seconds": round(time.time() - t0, 2), "work_scale": round(s, 4)})
        info.pop("origin_px", None)
        return {"elements": elements, "info": info, "texts": [t["text"] for t in texts],
                "image": {"width": PW, "height": PH, "preview": _preview(page)},
                "mask_counts": np.bincount(mask.ravel(), minlength=10).tolist()}


def _building_box(mask):
    """(x0, y0, x1, y1) round the drawing's building in a label image: its walls, doors and windows,
    joined across small breaks, biggest connected piece; None if there is nothing like a building."""
    import cv2
    from .vectorize import C
    struct = np.isin(mask, [C["wall"], C["door"], C["window"]]).astype(np.uint8)
    if struct.sum() < 50:
        return None
    k = max(3, int(round(max(mask.shape) / 120))) | 1
    joined = cv2.dilate(struct, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    n, lab, st, _ = cv2.connectedComponentsWithStats(joined, connectivity=8)
    if n <= 1:
        return None
    # the building can come out of a quick read in several pieces: every big piece counts
    areas = st[1:, cv2.CC_STAT_AREA]
    keep = [i + 1 for i, a in enumerate(areas) if a >= 0.12 * areas.max()]
    x0 = min(st[i, 0] for i in keep); y0 = min(st[i, 1] for i in keep)
    x1 = max(st[i, 0] + st[i, 2] for i in keep); y1 = max(st[i, 1] + st[i, 3] for i in keep)
    # it has to hold nearly all the structure, or the crop would cut part of the house off
    inside = struct[y0:y1, x0:x1].sum()
    if inside < 0.85 * struct.sum():
        return None
    return x0, y0, x1, y1


WALL_PX = 5.5            # wall thickness, in pixels, the model reads best
MAX_SIDE = 2600          # the most pixels a side gets when a big layout is read at full detail
TILE, OVERLAP = 768, 128


def predict_tiled(model, img: Image.Image, dev) -> np.ndarray:
    """Labels for a big image, read in overlapping tiles (each tile's centre kept, where it sees most)."""
    W, H = img.size
    if max(W, H) <= TILE:
        return predict(model, img, dev)
    out = np.zeros((H, W), dtype=np.uint8)
    step = TILE - OVERLAP
    xs = list(range(0, max(1, W - TILE), step)) + [max(0, W - TILE)]
    ys = list(range(0, max(1, H - TILE), step)) + [max(0, H - TILE)]
    for y in sorted(set(ys)):
        for x in sorted(set(xs)):
            tile = img.crop((x, y, min(W, x + TILE), min(H, y + TILE)))
            lab = predict(model, tile, dev)
            h, w = lab.shape
            # keep the inner part of each tile (half the overlap in from any edge that has a neighbour)
            m = OVERLAP // 2
            x0 = 0 if x == 0 else m
            y0 = 0 if y == 0 else m
            x1 = w if x + w >= W else w - m
            y1 = h if y + h >= H else h - m
            out[y + y0:y + y1, x + x0:x + x1] = lab[y0:y1, x0:x1]
    return out


def _preview(img: Image.Image, longest: int = 1200) -> str:
    """A small JPEG of the drawing as a data URL, shown under the detected plan for checking.
    It is drawn at the original width and height, so image_to_plan applies to it unchanged."""
    small = img.copy()
    small.thumbnail((longest, longest))
    buf = io.BytesIO()
    small.save(buf, "JPEG", quality=80)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()
