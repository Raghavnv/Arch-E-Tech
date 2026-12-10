/*
 * The house as the Blender Studio needs it: the plan as it is on screen (saved or not), plus what only
 * the Studio knows: the furniture catalogue's part lists, each finish's colour, and scanned materials'
 * pictures. The server turns this into a Blender scene (backend/blender/scene_logic.py).
 */
import { CATALOG_BY_TYPE } from './furnitureCatalog';
import { FLOOR_BY_ID } from './floorFinishes';
import { ARCHITECTURAL_TEXTURES, CLADDING, SCANNED_WALLS, WALLPAPERS, WOOD_FINISHES } from './textureLibrary';

const WALL_LIBRARY = () => [...ARCHITECTURAL_TEXTURES, ...WOOD_FINISHES, ...WALLPAPERS, ...CLADDING, ...SCANNED_WALLS];

const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);

/** Every finish id the plan uses on its walls. */
function wallFinishIds(elements) {
  const ids = new Set();
  for (const w of elements) {
    if (w?.type !== 'wall') continue;
    if (w.material && !String(w.material).startsWith('#')) ids.add(w.material);
    for (const side of ['A', 'B']) for (const f of list(w.sides?.[side])) if (f?.material && !String(f.material).startsWith('#')) ids.add(f.material);
  }
  return ids;
}

export function blenderPayload({ elements = [], name, facade, site, materials = [] }) {
  const els = elements.filter(e => e && e.type);
  const catalog = {};
  for (const t of new Set(els.filter(e => e.type.startsWith('furniture_')).map(e => e.type))) {
    const it = CATALOG_BY_TYPE[t];
    if (!it) continue;
    catalog[t] = {
      w: it.w, d: it.d, h: it.h, name: it.name,
      parts: (it.parts || []).map(p => ({ s: p.s, x: p.x, z: p.z, y: p.y, w: p.w, d: p.d, h: p.h, c: p.c, ...(p.glass ? { glass: true } : {}) })),
    };
  }
  const floors = {};
  for (const r of els.filter(e => e.type === 'room' && e.flooring)) {
    const f = FLOOR_BY_ID[r.flooring];
    if (f) floors[r.flooring] = { color: f.color, rough: f.rough ?? 0.4 };
  }
  const lib = WALL_LIBRARY();
  const wall_finishes = {};
  for (const id of wallFinishIds(els)) {
    const f = lib.find(x => x.id === id);
    if (f) wall_finishes[id] = { color: f.color || f.base || '#d8d2c8' };
  }
  // the pictures of the scanned materials the plan actually uses
  const used = new Set([...Object.keys(floors), ...Object.keys(wall_finishes)].filter(id => id.startsWith('scan_')));
  for (const r of els) if (r.type === 'room' && String(r.flooring || '').startsWith('scan_')) used.add(r.flooring);
  for (const id of wallFinishIds(els)) if (id.startsWith('scan_')) used.add(id);
  const textures = {};
  for (const m of materials || []) {
    if (used.has(m?.id) && m.image) textures[m.id] = { image: m.image, tile_m: m.tile_m || 1 };
    if (used.has(m?.id) && m.color) {
      if (floors[m.id]) floors[m.id].color = m.color;
      else if (els.some(r => r.type === 'room' && r.flooring === m.id)) floors[m.id] = { color: m.color, rough: 0.45 };
      if (wall_finishes[m.id]) wall_finishes[m.id].color = m.color;
    }
  }
  return { elements: els, name: name || 'House', facade: facade || null, site: site || null, catalog, floors, wall_finishes, textures };
}

/** A rough time for a render, in seconds, so nobody starts a two-hour film by accident. */
export function estimateSeconds({ outputs, rooms, quality, film, walkSeconds = 90, gpu = true }) {
  const still = (quality === 'final' ? 55 : 14) * (gpu ? 1 : 4);
  const frame = (quality === 'final' ? 2.2 : 0.85) * (gpu ? 1 : 3);
  let s = 20;
  if (outputs.includes('exterior')) s += 2 * still;
  if (outputs.includes('dusk')) s += still;
  if (outputs.includes('rooms')) s += rooms * still;
  if (outputs.includes('storyboard')) s += 8 * 2;
  const walk = film === 'short' ? Math.min(45, walkSeconds) : walkSeconds;
  if (outputs.includes('walk')) s += walk * 24 * frame;
  if (outputs.includes('orbit')) s += Math.min(film === 'short' ? 45 : 12, 12) * 24 * frame;
  if (outputs.includes('blend')) s += 5;
  return Math.round(s);
}

export function formatDuration(s) {
  if (s < 90) return `about ${Math.max(10, Math.round(s / 10) * 10)} seconds`;
  const m = Math.round(s / 60);
  if (m < 90) return `about ${m} minute${m === 1 ? '' : 's'}`;
  return `about ${(s / 3600).toFixed(1)} hours`;
}
