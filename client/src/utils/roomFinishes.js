import { roomsAlong } from './designStyles';

/*
 * A room's finishes as the plan has them, for the AI photos: its wall paint (the finish covering most
 * of its walls), an accent wall if one stretch is finished differently, floor, ceiling and light,
 * window frames and dressing, and any furniture given its own colour. The server turns these into
 * words, so the photo shows the room as it was designed rather than a generic one.
 */
const listOf = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const box = (r) => ({ x0: r.left, x1: r.left + r.width, y0: r.top - r.height / 2, y1: r.top + r.height / 2 });

export function roomFinishes(room, elements) {
  const f = room.floor || 1;
  const tally = new Map();
  elements.filter(w => w.type === 'wall' && (w.floor || 1) === f).forEach(w => {
    roomsAlong(w, [room]).forEach(seg => {
      listOf(w.sides?.[seg.side]).filter(x => x && x.material && x.y0 == null).forEach(x => {
        const len = Math.min(seg.to, x.to ?? seg.to) - Math.max(seg.from, x.from ?? 0);
        if (len <= 0.05) return;
        const key = `${x.material}|${x.isColor ? 1 : 0}`;
        tally.set(key, (tally.get(key) || 0) + len);
      });
    });
  });
  const ranked = [...tally.entries()].sort((a, b) => b[1] - a[1]);
  const out = {};
  if (ranked.length) {
    const [mat, col] = ranked[0][0].split('|');
    out.wall = mat; out.wallIsColor = col === '1';
    if (ranked[1] && ranked[1][1] > 0.8) {
      const [m2, c2] = ranked[1][0].split('|');
      out.feature = m2; out.featureIsColor = c2 === '1';
    }
  }
  if (room.flooring) out.floor = room.flooring;
  if (room.ceiling) {
    out.ceiling = room.ceiling.style;
    out.light = room.ceiling.light;
    if (room.ceiling.color && room.ceiling.color !== '#f3f1ed') out.ceilingColor = room.ceiling.color;
  }
  const b = box(room);
  const win = elements.find(w => {
    if (w.type !== 'window' || (w.floor || 1) !== f) return false;
    const a = ((w.angle || 0) * Math.PI) / 180, mx = w.left + (w.width / 2) * Math.cos(a), my = w.top + (w.width / 2) * Math.sin(a);
    return ((Math.abs(my - b.y0) < 8 || Math.abs(my - b.y1) < 8) && mx > b.x0 && mx < b.x1) || ((Math.abs(mx - b.x0) < 8 || Math.abs(mx - b.x1) < 8) && my > b.y0 && my < b.y1);
  });
  if (win?.frame) out.frame = win.frame;
  if (win?.treatment) { out.treatment = win.treatment; if (win.fabric) out.fabric = win.fabric; }
  out.furniture = elements.filter(e => typeof e.type === 'string' && e.type.startsWith('furniture_') && e.color && !e.decor && (e.floor || 1) === f)
    .filter(e => {
      const a = ((e.angle || 0) * Math.PI) / 180, cx = e.left + (e.width / 2) * Math.cos(a), cy = e.top + (e.width / 2) * Math.sin(a);
      return cx > b.x0 && cx < b.x1 && cy > b.y0 && cy < b.y1;
    })
    .slice(0, 6)
    .map(e => ({ name: e.type.replace('furniture_', '').replace(/_/g, ' ').replace(/\d+$/, '').trim(), color: e.color }));
  if (!out.furniture.length) delete out.furniture;
  return out;
}

