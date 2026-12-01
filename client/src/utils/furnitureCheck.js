/*
 * Is every piece of furniture where it could really be? Wall-mounted things (TV, wall art, wall
 * cabinets, chimney, mirror cabinet) need a real wall behind them, not an open-plan edge or a window;
 * nothing may stand outside its room, through a wall, in a doorway or on top of another piece.
 * Plan units: 20 px = 1 m. A piece is anchored at (left, top): top is the middle of its depth, and
 * angle 0 has its back to the north.
 */
import { catalogItem } from './furnitureCatalog';

export const WALL_MOUNTED = new Set(['furniture_tv', 'furniture_wall_art', 'furniture_wall_cabinet', 'furniture_chimney', 'furniture_mirror_cabinet']);
const FLAT = new Set(['furniture_rug']);
const floorOf = (e) => e.floor || 1;
const rad = (a) => ((a || 0) * Math.PI) / 180;

/** Centre, half extents (axis-aligned) and the direction its back faces. */
export function footprint(e) {
  const a = rad(e.angle), w = e.width, d = e.height;
  const cx = e.left + (w / 2) * Math.cos(a), cy = e.top + (w / 2) * Math.sin(a);
  const hx = Math.abs((w / 2) * Math.cos(a)) + Math.abs((d / 2) * Math.sin(a));
  const hy = Math.abs((w / 2) * Math.sin(a)) + Math.abs((d / 2) * Math.cos(a));
  return { cx, cy, x0: cx - hx, x1: cx + hx, y0: cy - hy, y1: cy + hy, back: [Math.round(Math.sin(a)), -Math.round(Math.cos(a))] };
}

/** A wall, door or window as a segment: {h, c (its line), lo, hi}. */
export function segment(e) {
  const a = rad(e.angle), x1 = e.left + e.width * Math.cos(a), y1 = e.top + e.width * Math.sin(a);
  const h = Math.abs(Math.sin(a)) < 0.5;
  return h ? { h, c: e.top, lo: Math.min(e.left, x1), hi: Math.max(e.left, x1) } : { h, c: e.left, lo: Math.min(e.top, y1), hi: Math.max(e.top, y1) };
}

const roomBox = (r) => ({ x0: r.left, x1: r.left + r.width, y0: r.top - r.height / 2, y1: r.top + r.height / 2 });
const inBox = (x, y, b) => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1;
const overlapArea = (p, q) => Math.max(0, Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0)) * Math.max(0, Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0));

/** What is behind a wall-mounted piece: 'wall', 'opening' (a window or door in the way) or 'none'. */
export function behind(e, walls, openings = []) {
  const f = footprint(e);
  const [bx, by] = f.back;
  const h = by !== 0;                                     // backed onto a wall running east-west
  const line = h ? (by < 0 ? f.y0 : f.y1) : (bx < 0 ? f.x0 : f.x1);
  const lo = h ? f.x0 : f.y0, hi = h ? f.x1 : f.y1;
  const near = walls.map(segment).filter(s => s.h === h && Math.abs(s.c - line) <= 10);
  const cover = near.reduce((n, s) => n + Math.max(0, Math.min(hi, s.hi) - Math.max(lo, s.lo)), 0);
  if (cover < (hi - lo) * 0.8) return 'none';
  const blocked = openings.map(segment).some(s => s.h === h && Math.abs(s.c - line) <= 10 && Math.min(hi, s.hi) - Math.max(lo, s.lo) > 4);
  return blocked ? 'opening' : 'wall';
}

/** [{id, type, problem}] for every piece that couldn't really be where it is. */
export function furnitureProblems(elements) {
  const out = [];
  const floors = [...new Set(elements.map(floorOf))];
  for (const fl of floors) {
    const here = elements.filter(e => floorOf(e) === fl);
    const walls = here.filter(e => e.type === 'wall');
    const openings = here.filter(e => e.type === 'door' || e.type === 'window');
    const doors = here.filter(e => e.type === 'door').map(segment);
    const rooms = here.filter(e => e.type === 'room').map(roomBox);
    const items = here.filter(e => e.type?.startsWith('furniture_'));
    items.forEach((e, i) => {
      const f = footprint(e);
      const bad = (problem) => out.push({ id: e.id, type: e.type, floor: fl, problem });
      if (!rooms.some(b => inBox(f.cx, f.cy, b))) return bad('outside every room');
      if (WALL_MOUNTED.has(e.type)) {
        const b = behind(e, walls, openings);
        if (b === 'none') return bad('hung where there is no wall');
        if (b === 'opening') return bad('hung over a window or door');
      }
      // through a wall: a wall line crossing well inside the footprint
      const through = walls.map(segment).some(s => (s.h
        ? s.c > f.y0 + 6 && s.c < f.y1 - 6 && Math.min(f.x1, s.hi) - Math.max(f.x0, s.lo) > 6
        : s.c > f.x0 + 6 && s.c < f.x1 - 6 && Math.min(f.y1, s.hi) - Math.max(f.y0, s.lo) > 6));
      if (through) return bad('through a wall');
      // in a doorway: the square a door swings through
      const inDoor = doors.some(s => {
        const L = s.hi - s.lo;
        const z = s.h ? { x0: s.lo, x1: s.hi, y0: s.c - L, y1: s.c + L } : { x0: s.c - L, x1: s.c + L, y0: s.lo, y1: s.hi };
        return !FLAT.has(e.type) && !WALL_MOUNTED.has(e.type) && overlapArea(f, z) > Math.min(L * L, (f.x1 - f.x0) * (f.y1 - f.y0)) * 0.25;
      });
      if (inDoor) return bad('in a doorway');
      if (FLAT.has(e.type) || WALL_MOUNTED.has(e.type)) return;
      const clash = items.slice(i + 1).some(o => {
        if (FLAT.has(o.type) || WALL_MOUNTED.has(o.type)) return false;
        const g = footprint(o);
        const small = Math.min((f.x1 - f.x0) * (f.y1 - f.y0), (g.x1 - g.x0) * (g.y1 - g.y0));
        return overlapArea(f, g) > small * 0.2;
      });
      if (clash) bad('on top of another piece');
    });
  }
  return out;
}

// Room to use a piece, in metres: [clear in front, clear along one long side]. Kept the same as the
// placer's CLEARANCE on the server (backend/plan_actions.py).
export const CLEARANCE = {
  furniture_bed: [0.5, 0.6], furniture_bed_queen: [0.5, 0.6], furniture_bed_single: [0.45, 0.55], furniture_bunk_bed: [0.45, 0.55],
  furniture_wardrobe: [0.7, 0], furniture_wardrobe2: [0.7, 0], furniture_wardrobe3: [0.7, 0], furniture_wardrobe_sliding: [0.6, 0],
  furniture_dresser: [0.6, 0], furniture_kitchen: [0.9, 0], furniture_fridge: [0.8, 0], furniture_desk: [0.7, 0],
  furniture_vanity: [0.6, 0], furniture_wc: [0.5, 0], furniture_washing_machine: [0.6, 0], furniture_sofa: [0.45, 0],
  furniture_sofa2: [0.45, 0], furniture_bookshelf: [0.6, 0], furniture_sideboard: [0.6, 0], furniture_tv_unit: [0.4, 0],
  furniture_storage_shelf: [0.6, 0],
};
const U = 20;
const clashes = (p, q, tol = 0.5) => Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0) > tol && Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0) > tol;

/** The strips a piece needs kept free: { front, sides } as boxes (sides only for beds). */
export function clearStrips(e) {
  const [fm, sm] = CLEARANCE[e.type] || [0, 0];
  const f = footprint(e);
  const [fx, fy] = [-f.back[0], -f.back[1]];
  const D = fm * U, S = sm * U, head = 0.5 * U;
  let front = null;
  if (D) {
    front = fy > 0 ? { x0: f.x0, x1: f.x1, y0: f.y1, y1: f.y1 + D } : fy < 0 ? { x0: f.x0, x1: f.x1, y0: f.y0 - D, y1: f.y0 }
      : fx > 0 ? { x0: f.x1, x1: f.x1 + D, y0: f.y0, y1: f.y1 } : { x0: f.x0 - D, x1: f.x0, y0: f.y0, y1: f.y1 };
  }
  let sides = [];
  if (S) {
    if (fy) {
      const [ya, yb] = fy > 0 ? [f.y0 + head, f.y1] : [f.y0, f.y1 - head];
      sides = [{ x0: f.x0 - S, x1: f.x0, y0: ya, y1: yb }, { x0: f.x1, x1: f.x1 + S, y0: ya, y1: yb }];
    } else {
      const [xa, xb] = fx > 0 ? [f.x0 + head, f.x1] : [f.x0, f.x1 - head];
      sides = [{ x0: xa, x1: xb, y0: f.y0 - S, y1: f.y0 }, { x0: xa, x1: xb, y0: f.y1, y1: f.y1 + S }];
    }
  }
  return { front, sides };
}

/** [{id, type, floor, problem, box}] for every piece there isn't room to use: a wardrobe that can't
 *  open, a counter with no room to stand, a bed you can't get into. box is the strip that is blocked. */
export function clearanceProblems(elements) {
  const out = [];
  for (const fl of new Set(elements.map(floorOf))) {
    const here = elements.filter(e => floorOf(e) === fl);
    const rooms = here.filter(e => e.type === 'room').map(roomBox);
    const walls = here.filter(e => e.type === 'wall').map(segment);
    const solid = here.filter(e => e.type?.startsWith('furniture_'))
      .filter(e => !FLAT.has(e.type) && !WALL_MOUNTED.has(e.type));
    const boxes = new Map(solid.map(e => [e.id, footprint(e)]));
    const blocked = (b, self) => {
      const room = rooms.find(r => inBox((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, r));
      if (!room || b.x0 < room.x0 - 1 || b.y0 < room.y0 - 1 || b.x1 > room.x1 + 1 || b.y1 > room.y1 + 1) return 'a wall';
      if (walls.some(s => (s.h ? s.c > b.y0 + 2 && s.c < b.y1 - 2 && Math.min(b.x1, s.hi) - Math.max(b.x0, s.lo) > 2
        : s.c > b.x0 + 2 && s.c < b.x1 - 2 && Math.min(b.y1, s.hi) - Math.max(b.y0, s.lo) > 2))) return 'a wall';
      const hit = solid.find(o => o.id !== self && clashes(b, boxes.get(o.id), 2));
      return hit ? (catalogItem(hit.type)?.name || hit.type.replace('furniture_', '').replace(/_/g, ' ')).toLowerCase() : null;
    };
    for (const e of solid) {
      if (!CLEARANCE[e.type]) continue;
      const { front, sides } = clearStrips(e);
      const name = catalogItem(e.type)?.name || e.type.replace('furniture_', '').replace(/_/g, ' ');
      const need = CLEARANCE[e.type];
      if (front) {
        const by = blocked(front, e.id);
        if (by) out.push({ id: e.id, type: e.type, floor: fl, box: front, problem: `${name}: less than ${need[0]} m clear in front (blocked by ${by})` });
      }
      if (sides.length && sides.every(z => blocked(z, e.id))) {
        out.push({ id: e.id, type: e.type, floor: fl, box: sides[0], problem: `${name}: no ${need[1]} m walkway along either side to get in` });
      }
    }
  }
  return out;
}

/** A wall-mounted piece moved to the nearest stretch of real wall in its room (clear of windows,
 *  doors and other furniture), or null when there is none. */
export function rehang(e, elements) {
  const fl = floorOf(e), f = footprint(e);
  const here = elements.filter(o => floorOf(o) === fl && o.id !== e.id);
  const room = here.filter(o => o.type === 'room').map(r => ({ r, b: roomBox(r) })).find(({ b }) => inBox(f.cx, f.cy, b));
  if (!room) return null;
  const b = room.b, walls = here.filter(o => o.type === 'wall'), openings = here.filter(o => o.type === 'door' || o.type === 'window');
  // only tall pieces get in the way: a TV or a picture hangs above a TV unit, a sofa or a bed
  const others = here.filter(o => o.type?.startsWith('furniture_') && (WALL_MOUNTED.has(o.type) || (catalogItem(o.type)?.h ?? 1) > 1.2)).map(footprint);
  const w = e.width, d = e.height, inset = 4 + d / 2;
  let best = null;
  for (const [side, a] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) {
    const along = side === 'N' || side === 'S';
    const [lo, hi] = along ? [b.x0, b.x1] : [b.y0, b.y1];
    for (let v = lo + w / 2 + 4; v <= hi - w / 2 - 4; v += 5) {
      const cx = along ? v : side === 'W' ? b.x0 + inset : b.x1 - inset;
      const cy = along ? (side === 'N' ? b.y0 + inset : b.y1 - inset) : v;
      const r = rad(a);
      const cand = { ...e, angle: a, left: cx - (w / 2) * Math.cos(r), top: cy - (w / 2) * Math.sin(r) };
      if (behind(cand, walls, openings) !== 'wall') continue;
      const g = footprint(cand);
      if (others.some(o => overlapArea(o, g) > 1)) continue;
      const dist = Math.hypot(cx - f.cx, cy - f.cy);
      if (!best || dist < best.dist) best = { dist, cand };
    }
  }
  return best ? { ...best.cand, left: Math.round(best.cand.left), top: Math.round(best.cand.top) } : null;
}

/** The plan with every wall-mounted piece that is hung on nothing moved onto a real wall (or taken
 *  out when its room has none free). Returns { elements, moved, removed }. */
export function fixFurniture(elements) {
  const bad = new Map(furnitureProblems(elements).filter(p => p.problem.startsWith('hung')).map(p => [p.id, p]));
  if (!bad.size) return { elements, moved: 0, removed: 0 };
  let moved = 0, removed = 0, out = elements;
  for (const id of bad.keys()) {
    const e = out.find(o => o.id === id);
    if (!e) continue;
    const next = rehang(e, out);
    if (next) { out = out.map(o => (o.id === id ? next : o)); moved += 1; } else { out = out.filter(o => o.id !== id); removed += 1; }
  }
  return { elements: out, moved, removed };
}
