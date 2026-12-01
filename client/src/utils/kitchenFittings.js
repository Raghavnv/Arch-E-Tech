/*
 * One kitchen has one sink and one hob. The longest counter run in each room gets them; a second run
 * (an L or a parallel kitchen) and an island are plain worktop. A separate sink unit or hob in the
 * room takes that fitting off the counter. Plan units: 20 px = 1 m. Returns Map(element id -> 'both' |
 * 'sink' | 'hob' | 'none') for every furniture_kitchen element.
 */
const centre = (e) => {
  const a = ((e.angle || 0) * Math.PI) / 180;
  return [(e.left || 0) + ((e.width || 0) / 2) * Math.cos(a), (e.top || 0) + ((e.width || 0) / 2) * Math.sin(a)];
};

export function kitchenFittings(elements) {
  const out = new Map();
  const rooms = elements.filter(e => e?.type === 'room');
  const groups = new Map();
  for (const f of elements) {
    if (!['furniture_kitchen', 'furniture_sink_unit', 'furniture_hob'].includes(f?.type)) continue;
    const [x, y] = centre(f);
    const r = rooms.find(q => (q.floor || 1) === (f.floor || 1) && x > q.left && x < q.left + q.width && y > q.top - q.height / 2 && y < q.top + q.height / 2);
    const key = r ? r.id || `${r.left},${r.top},${r.floor || 1}` : `floor${f.floor || 1}`;
    groups.set(key, [...(groups.get(key) || []), f]);
  }
  for (const list of groups.values()) {
    const counters = list.filter(f => f.type === 'furniture_kitchen').sort((a, b) => (b.width || 0) - (a.width || 0));
    const sink = list.some(f => f.type === 'furniture_sink_unit'), hob = list.some(f => f.type === 'furniture_hob');
    counters.forEach((c, i) => out.set(c.id, i > 0 || (sink && hob) ? 'none' : sink ? 'hob' : hob ? 'sink' : 'both'));
  }
  return out;
}
