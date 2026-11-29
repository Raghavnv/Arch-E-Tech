import { frontOf } from './facade.js';

/*
 * Landscape design for the land round the house: where the drive, path, lawn, beds, trees, kitchen
 * garden, play area, seating, drying yard and rainwater pits go, which plants suit, what it all
 * costs, how much water it needs through the year and what upkeep it asks for.
 *
 * Everything is worked out on the plot in metres, with the road at the bottom:
 *   x 0..W across the frontage (left to right as you face the plot from the road), y 0..D from the
 *   back boundary to the road.
 * The plot is laid on a 0.25 m grid; each zone claims free cells, so nothing overlaps.
 *
 * The rules are the usual garden-design and Indian practice ones (and NBC / city guidance where it
 * exists): big trees well clear of foundations (much further on black cotton soil), small trees only
 * under overhead lines, shade on the west and south of the house in hot climates and sun to the south
 * in cold ones, Vastu (heavy trees south-west, the north-east open and low), no toxic or thorny plants
 * where children or pets play, level non-slip paths for elders, a rain garden and recharge pit at the
 * low point, and planting chosen for the climate, soil, water and upkeep the owner has.
 * Figures are typical, for planning: rates and plant sizes vary by city and nursery.
 */
export const U = 20;                         // plan units per metre
const G = 0.25;                              // grid cell, metres
const OPEN_AIR = new Set(['patio', 'balcony', 'terrace', 'deck', 'ramp', 'carlift']);

// ------------------------------------------------------------------------------------------------
// Climate
// ------------------------------------------------------------------------------------------------
// zone: hd hot-dry, wh warm-humid, cp composite, tm temperate, cd cold. rain: mm a year.
// et: peak summer evaporation, mm a day. monsoon: wet months (0 = Jan). frost: winter nights near 0 °C.
export const CLIMATES = {
  Bengaluru: { zone: 'tm', rain: 970, et: 5.0, coastal: false, monsoon: [5, 6, 7, 8, 9] },
  Chennai: { zone: 'wh', rain: 1400, et: 6.0, coastal: true, monsoon: [9, 10, 11] },
  Hyderabad: { zone: 'cp', rain: 810, et: 6.5, coastal: false, monsoon: [5, 6, 7, 8] },
  Mumbai: { zone: 'wh', rain: 2400, et: 5.0, coastal: true, monsoon: [5, 6, 7, 8] },
  Pune: { zone: 'cp', rain: 720, et: 6.0, coastal: false, monsoon: [5, 6, 7, 8] },
  Ahmedabad: { zone: 'hd', rain: 780, et: 7.5, coastal: false, monsoon: [6, 7, 8] },
  Kolkata: { zone: 'wh', rain: 1600, et: 5.0, coastal: false, monsoon: [5, 6, 7, 8, 9] },
  Delhi: { zone: 'cp', rain: 790, et: 7.5, coastal: false, monsoon: [6, 7, 8], frost: true },
  Jaipur: { zone: 'hd', rain: 560, et: 8.0, coastal: false, monsoon: [6, 7, 8], frost: true },
  Kochi: { zone: 'wh', rain: 3000, et: 4.5, coastal: true, monsoon: [5, 6, 7, 8, 9, 10] },
  Chandigarh: { zone: 'cp', rain: 1100, et: 7.0, coastal: false, monsoon: [6, 7, 8], frost: true },
  Guwahati: { zone: 'wh', rain: 1700, et: 4.5, coastal: false, monsoon: [4, 5, 6, 7, 8, 9] },
  Shimla: { zone: 'cd', rain: 1500, et: 3.5, coastal: false, monsoon: [6, 7, 8], frost: true },
};
export const ZONE_NAMES = { hd: 'Hot and dry', wh: 'Warm and humid', cp: 'Composite', tm: 'Temperate', cd: 'Cold' };
const HOT = new Set(['hd', 'cp', 'wh']);

// ------------------------------------------------------------------------------------------------
// Plants
// ------------------------------------------------------------------------------------------------
// size: L large tree, M medium, S small, P palm, shrub, hedge, climber, ground, grass, herb
// h / c: height and canopy at maturity (m); water 1 low .. 3 high; sun full | part | shade
// roots 'strong' = keep well away from walls, pipes and the sump
const P = (id, name, size, h, c, water, zones, o = {}) => ({ id, name, size, h, c, water, zones, sun: 'full', ...o });
const ALL = ['hd', 'wh', 'cp', 'tm'];
export const PLANTS = [
  // ---- trees
  P('neem', 'Neem', 'L', 15, 10, 1, ['hd', 'cp', 'wh', 'tm'], { native: true, evergreen: true, roots: 'strong', tags: ['shade', 'birds', 'hardy'], salt: true }),
  P('pongamia', 'Pongamia (Karanj)', 'M', 10, 8, 1, ALL, { native: true, evergreen: true, roots: 'strong', tags: ['shade', 'hardy'], salt: true }),
  P('bakul', 'Bakul', 'M', 10, 8, 2, ['wh', 'cp', 'tm'], { native: true, evergreen: true, tags: ['shade', 'fragrant', 'birds'], salt: true }),
  P('amaltas', 'Amaltas (Indian laburnum)', 'M', 8, 6, 1, ['hd', 'cp', 'tm'], { native: true, tags: ['flower', 'hardy'], toxic: true }),
  P('gulmohar', 'Gulmohar', 'M', 10, 10, 2, ['hd', 'cp', 'wh', 'tm'], { tags: ['flower', 'shade'], note: 'brittle branches; keep 6 m from the house' }),
  P('jacaranda', 'Jacaranda', 'M', 10, 8, 2, ['tm', 'cp'], { tags: ['flower'] }),
  P('cork', 'Indian cork tree (Akash neem)', 'M', 15, 5, 1, ['cp', 'tm', 'hd'], { native: true, tags: ['fragrant', 'screen'] }),
  P('polyalthia', 'Mast tree (false Ashoka)', 'S', 12, 2.5, 2, ['wh', 'cp', 'tm', 'hd'], { native: true, evergreen: true, tags: ['screen', 'formal'] }),
  P('ashoka', 'Ashoka (Sita Ashok)', 'S', 7, 5, 2, ['wh', 'tm', 'cp'], { native: true, evergreen: true, sun: 'part', tags: ['flower', 'sacred'] }),
  P('mango', 'Mango', 'M', 10, 10, 2, ['wh', 'cp', 'tm', 'hd'], { native: true, evergreen: true, roots: 'strong', tags: ['fruit', 'shade', 'birds'] }),
  P('jamun', 'Jamun', 'L', 15, 10, 2, ['wh', 'cp', 'tm'], { native: true, evergreen: true, roots: 'strong', tags: ['fruit', 'birds', 'shade'] }),
  P('guava', 'Guava', 'S', 5, 4, 1, ['hd', 'cp', 'wh', 'tm'], { tags: ['fruit', 'birds', 'hardy'] }),
  P('chikoo', 'Chikoo (sapota)', 'S', 7, 5, 2, ['wh', 'cp', 'tm'], { evergreen: true, tags: ['fruit'], salt: true }),
  P('lemon', 'Lemon', 'S', 3, 2.5, 2, ['hd', 'cp', 'wh', 'tm'], { thorny: true, tags: ['fruit', 'edible'] }),
  P('moringa', 'Drumstick (Moringa)', 'S', 8, 4, 1, ['hd', 'cp', 'wh', 'tm'], { native: true, tags: ['edible', 'hardy'], note: 'brittle in storms' }),
  P('curryleaf', 'Curry leaf', 'S', 4, 2.5, 1, ['hd', 'cp', 'wh', 'tm'], { native: true, tags: ['edible', 'hardy'] }),
  P('pomegranate', 'Pomegranate', 'S', 3, 2.5, 1, ['hd', 'cp', 'tm'], { tags: ['fruit', 'flower', 'hardy'] }),
  P('plumeria', 'Frangipani (Champa)', 'S', 5, 4, 1, ['wh', 'cp', 'tm', 'hd'], { tags: ['flower', 'fragrant', 'modern'], toxic: true, salt: true }),
  P('parijat', 'Parijat (night jasmine)', 'S', 4, 3, 2, ['cp', 'tm', 'wh'], { native: true, tags: ['fragrant', 'sacred'] }),
  P('bottlebrush', 'Bottlebrush', 'S', 5, 3, 1, ['hd', 'cp', 'tm'], { evergreen: true, tags: ['flower', 'birds'] }),
  P('khejri', 'Khejri', 'M', 6, 6, 1, ['hd'], { native: true, thorny: true, tags: ['hardy', 'shade'] }),
  P('bael', 'Bael', 'S', 8, 5, 1, ['hd', 'cp', 'tm'], { native: true, thorny: true, tags: ['sacred', 'fruit'] }),
  P('deodar', 'Deodar', 'L', 20, 8, 2, ['cd'], { native: true, evergreen: true, roots: 'strong', tags: ['screen', 'windbreak'] }),
  P('silveroak', 'Silver oak', 'M', 15, 5, 2, ['tm', 'cd'], { evergreen: true, tags: ['screen', 'windbreak'] }),
  P('peach', 'Peach', 'S', 4, 4, 2, ['cd'], { tags: ['fruit', 'flower'] }),
  P('rhodo', 'Rhododendron (Burans)', 'S', 5, 4, 2, ['cd'], { native: true, evergreen: true, sun: 'part', tags: ['flower'] }),
  // ---- palms
  P('coconut', 'Coconut palm', 'P', 15, 6, 3, ['wh'], { salt: true, tags: ['fruit', 'tropical'], note: 'falling nuts: not over the drive or play area' }),
  P('areca', 'Areca palm', 'P', 6, 2.5, 3, ['wh', 'tm'], { sun: 'part', tags: ['screen', 'tropical'] }),
  P('foxtail', 'Foxtail palm', 'P', 8, 3, 2, ['wh', 'tm', 'cp'], { tags: ['tropical', 'modern'], salt: true }),
  P('fan', 'Fan palm (Livistona)', 'P', 5, 3, 2, ['wh', 'tm', 'cp'], { sun: 'part', tags: ['tropical'] }),
  // ---- shrubs and hedges
  P('hibiscus', 'Hibiscus (Gudhal)', 'shrub', 2, 1.5, 2, ALL, { tags: ['flower', 'birds', 'sacred'], salt: true }),
  P('ixora', 'Ixora', 'shrub', 1.5, 1, 2, ['wh', 'tm', 'cp'], { sun: 'part', tags: ['flower', 'tropical', 'birds'] }),
  P('jasmine', 'Mogra (Arabian jasmine)', 'shrub', 1.5, 1, 2, ALL, { native: true, tags: ['fragrant', 'sacred'] }),
  P('tecoma', 'Tecoma (yellow bells)', 'shrub', 3, 2, 1, ['hd', 'cp', 'tm'], { tags: ['flower', 'hardy', 'birds'] }),
  P('oleander', 'Oleander (Kaner)', 'shrub', 3, 2, 1, ['hd', 'cp', 'tm'], { toxic: true, tags: ['flower', 'hardy'], salt: true }),
  P('croton', 'Croton', 'shrub', 1.5, 1, 2, ['wh', 'tm'], { sun: 'part', toxic: true, tags: ['tropical'] }),
  P('heliconia', 'Heliconia', 'shrub', 2, 1.5, 3, ['wh'], { sun: 'part', tags: ['tropical', 'flower'] }),
  P('caesalpinia', 'Peacock flower', 'shrub', 3, 2, 1, ['hd', 'cp', 'tm', 'wh'], { thorny: true, tags: ['flower', 'hardy', 'birds'] }),
  P('agave', 'Agave', 'shrub', 1, 1.5, 1, ['hd', 'cp', 'tm'], { thorny: true, tags: ['dry', 'modern'], salt: true }),
  P('murraya', 'Orange jasmine (Kamini) hedge', 'hedge', 2.5, 1, 2, ALL, { evergreen: true, tags: ['screen', 'fragrant', 'formal'] }),
  P('duranta', 'Golden duranta hedge', 'hedge', 1.5, 0.8, 2, ALL, { toxic: true, tags: ['formal', 'screen'] }),
  P('bamboo', 'Clumping bamboo', 'hedge', 5, 1.5, 2, ['wh', 'tm', 'cp'], { tags: ['screen', 'zen', 'tropical'], note: 'clumping kinds only; running bamboo spreads under walls' }),
  P('karonda', 'Karonda (thorny hedge)', 'hedge', 2.5, 1.2, 1, ['hd', 'cp', 'tm'], { native: true, thorny: true, tags: ['security', 'fruit', 'hardy'] }),
  P('bougainvillea', 'Bougainvillea', 'climber', 4, 2, 1, ['hd', 'cp', 'tm', 'wh'], { thorny: true, tags: ['flower', 'dry', 'security'], salt: true }),
  P('rangoon', 'Rangoon creeper', 'climber', 5, 2, 2, ['wh', 'tm', 'cp'], { native: true, tags: ['flower', 'fragrant'] }),
  P('thunbergia', 'Thunbergia (sky vine)', 'climber', 6, 2, 2, ['wh', 'tm'], { sun: 'part', tags: ['flower', 'shade'] }),
  P('passion', 'Passion fruit', 'climber', 5, 2, 2, ['wh', 'tm', 'cd'], { tags: ['fruit', 'edible'] }),
  P('ivy', 'English ivy', 'climber', 5, 2, 2, ['cd'], { sun: 'shade', toxic: true, tags: ['screen'] }),
  // ---- ground and grass
  P('portulaca', 'Portulaca (moss rose)', 'ground', 0.15, 0.3, 1, ['hd', 'cp', 'tm', 'wh'], { tags: ['flower', 'dry'] }),
  P('cuphea', 'Mexican heather', 'ground', 0.4, 0.4, 2, ['wh', 'tm', 'cp'], { tags: ['flower', 'formal'] }),
  P('wedelia', 'Wedelia', 'ground', 0.3, 0.6, 2, ['wh', 'tm'], { sun: 'part', tags: ['tropical'], salt: true }),
  P('mondo', 'Mondo grass', 'ground', 0.2, 0.2, 2, ['tm', 'cd', 'wh'], { sun: 'shade', tags: ['zen', 'modern'] }),
  P('aloe', 'Aloe vera', 'ground', 0.5, 0.5, 1, ['hd', 'cp', 'tm', 'wh'], { tags: ['dry', 'edible'] }),
  P('fountaingrass', 'Fountain grass', 'ground', 0.8, 0.6, 1, ['hd', 'cp', 'tm'], { tags: ['dry', 'modern'] }),
  P('tulsi', 'Tulsi (holy basil)', 'herb', 0.8, 0.5, 2, ALL, { native: true, tags: ['sacred', 'edible'] }),
  P('lemongrass', 'Lemongrass', 'herb', 1, 0.8, 2, ALL, { tags: ['edible', 'hardy'] }),
];
export const GRASSES = {
  bermuda: { name: 'Bermuda (Doob) grass', water: 2, sun: 'full', wear: 3, zones: ['hd', 'cp', 'wh', 'tm'] },
  mexican: { name: 'Mexican grass (Zoysia)', water: 2, sun: 'full', wear: 1, zones: ['wh', 'cp', 'tm'] },
  paspalum: { name: 'Seashore paspalum', water: 2, sun: 'full', wear: 2, zones: ['wh'], salt: true },
  staugustine: { name: 'St Augustine grass', water: 3, sun: 'part', wear: 2, zones: ['wh', 'tm'] },
  fescue: { name: 'Tall fescue', water: 2, sun: 'part', wear: 2, zones: ['cd'] },
};
const POISON_NOTE = 'Oleander, duranta berries, croton, frangipani sap and amaltas pods are poisonous if eaten.';

// ------------------------------------------------------------------------------------------------
// The owner's choices
// ------------------------------------------------------------------------------------------------
export const STYLES = {
  tropical: 'Tropical', indian: 'Indian traditional', dry: 'Dry garden (xeriscape)', formal: 'Formal',
  zen: 'Japanese / zen', modern: 'Modern minimal', edible: 'Edible & cottage',
};
export const STYLE_TAGS = {
  tropical: ['tropical', 'flower'], indian: ['sacred', 'fragrant', 'fruit'], dry: ['dry', 'hardy'], formal: ['formal', 'screen'],
  zen: ['zen', 'screen'], modern: ['modern', 'dry'], edible: ['fruit', 'edible'],
};
export const SOILS = {
  red: 'Red loam', black: 'Black cotton (expands when wet)', sandy: 'Sandy', clay: 'Heavy clay', laterite: 'Laterite', rocky: 'Rocky / murram',
};
export const WATER = { ample: 'Plenty (municipal)', borewell: 'Borewell', scarce: 'Scarce (tanker / rationed)' };
export const NEEDS = {
  kids: 'Children', pets: 'Dogs / pets', elderly: 'Elderly', kitchen: 'Kitchen garden', seating: 'Outdoor seating',
  entertain: 'Parties', drying: 'Clothes drying', tulsi: 'Tulsi / pooja spot', water: 'Water feature', privacyStreet: 'Privacy from street',
  privacyNeighbours: 'Privacy from neighbours', noise: 'Road noise & dust', security: 'Security', wildlife: 'Birds & butterflies',
  fruit: 'Fruit trees', shade: 'Shade', lighting: 'Garden lights',
};
export const DEFAULTS = {
  city: 'Bengaluru', zone: null, soil: 'red', water: 'ample', upkeep: 'medium', budget: 'mid', style: 'tropical',
  cars: 1, bikes: 2, wall: false, slope: 'flat', flood: false, powerLines: false, corner: false, vastu: false, septic: false,
  needs: { drying: true, seating: true, tulsi: false, kitchen: true, shade: true, lighting: true },
  plotW: null, plotD: null, frontYard: null, seed: 1,
};

// ------------------------------------------------------------------------------------------------
// The plot and the house on it
// ------------------------------------------------------------------------------------------------
const rbox = (r) => [r.left / U, (r.top - r.height / 2) / U, (r.left + r.width) / U, (r.top + r.height / 2) / U];
const NORTH = { up: [0, -1], right: [1, 0], down: [0, 1], left: [-1, 0] };
// quarter turns clockwise that bring the front side (plan N/E/S/W = top/right/bottom/left) to the bottom
const TURN = { S: 0, E: 1, N: 2, W: 3 };
const turnPt = ([x, y], k) => { for (let i = 0; i < k; i++) [x, y] = [-y, x]; return [x, y]; };

/** The house's ground floor laid on the plot, road at the bottom. */
export function housePlacement(elements, site = {}, opts = {}) {
  const ground = elements.filter(e => (e.floor || 1) === 1 && e.type === 'room');
  const front = frontOf(elements);
  const k = TURN[front.side] ?? 0;
  const boxes = ground.map(r => {
    const [x0, y0, x1, y1] = rbox(r);
    const a = turnPt([x0, y0], k), b = turnPt([x1, y1], k);
    return { kind: r.kind, name: r.name, x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) };
  });
  if (!boxes.length) return null;
  const mx = Math.min(...boxes.map(b => b.x0)), my = Math.min(...boxes.map(b => b.y0));
  boxes.forEach(b => { b.x0 -= mx; b.x1 -= mx; b.y0 -= my; b.y1 -= my; });
  const hw = Math.max(...boxes.map(b => b.x1)), hd = Math.max(...boxes.map(b => b.y1));
  let door = front.x != null ? turnPt([front.x / U, front.y / U], k) : null;
  if (door) door = [door[0] - mx, door[1] - my];

  const sb = site?.setbacks_m || {};
  const W = opts.plotW || site?.plot_m?.[0] || Math.round((hw + 2 * Math.max(1.5, sb.sides || 0)) * 2) / 2;
  const D = opts.plotD || site?.plot_m?.[1] || Math.round((hd + Math.max(3, sb.front || 0) + Math.max(2, sb.rear || 0)) * 2) / 2;
  const free = D - hd;
  const ramp = boxes.some(b => b.kind === 'ramp' || b.kind === 'carlift');   // a basement ramp starts at the gate
  const want = ramp ? 0 : opts.frontYard ?? Math.max(sb.front || 0, Math.min(free - Math.max(sb.rear || 1, 1), Math.max(3, free * 0.55)));
  const fy = Math.max(0, Math.min(free, want));
  const ox = Math.max(0, (W - hw) / 2), oy = D - fy - hd;
  boxes.forEach(b => { b.x0 += ox; b.x1 += ox; b.y0 += oy; b.y1 += oy; });
  if (door) door = [door[0] + ox, door[1] + oy];
  else door = [ox + hw / 2, oy + hd];
  // north on the plot: the plan's north turned the same way
  const n = turnPt(NORTH[site?.north] || NORTH.up, k);
  return { W, D, house: boxes, door, north: n, fits: hw <= W && hd <= D, hw, hd, turn: k, shift: [ox - mx, oy - my] };
}

/** Compass name (N, NE, E…) of a direction on the plot. */
function compass([dx, dy], north) {
  const e = [-north[1], north[0]];
  const deg = (Math.atan2(dx * e[0] + dy * e[1], dx * north[0] + dy * north[1]) * 180) / Math.PI;
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

// ------------------------------------------------------------------------------------------------
// The grid
// ------------------------------------------------------------------------------------------------
function makeGrid(W, D) {
  const nx = Math.ceil(W / G - 1e-6), ny = Math.ceil(D / G - 1e-6);
  return { nx, ny, W, D, cell: new Uint8Array(nx * ny), owner: new Int16Array(nx * ny).fill(-1) };
}
const HOUSE = 1, HARD = 2, SOFT = 3;
function claim(grid, x0, y0, x1, y1, kind, idx) {
  const { nx, ny } = grid;
  for (let j = Math.max(0, Math.floor(y0 / G)); j < Math.min(ny, Math.ceil(y1 / G - 1e-6)); j++) {
    for (let i = Math.max(0, Math.floor(x0 / G)); i < Math.min(nx, Math.ceil(x1 / G - 1e-6)); i++) {
      grid.cell[j * nx + i] = kind; grid.owner[j * nx + i] = idx;
    }
  }
}
function isFree(grid, x0, y0, x1, y1) {
  if (x0 < -1e-6 || y0 < -1e-6 || x1 > grid.W + 1e-6 || y1 > grid.D + 1e-6) return false;
  const { nx } = grid;
  for (let j = Math.floor(y0 / G + 1e-6); j < Math.ceil(y1 / G - 1e-6); j++) {
    for (let i = Math.floor(x0 / G + 1e-6); i < Math.ceil(x1 / G - 1e-6); i++) if (grid.cell[j * nx + i]) return false;
  }
  return true;
}
/** The best free spot for a w x h rectangle (either way round) in a region, by a score; or null. */
function findSpot(grid, region, w, h, score, turn = true) {
  let best = null;
  const sizes = turn && Math.abs(w - h) > 0.01 ? [[w, h], [h, w]] : [[w, h]];
  for (const [rw, rh] of sizes) {
    for (let y = region.y0; y + rh <= region.y1 + 1e-6; y += 0.5) {
      for (let x = region.x0; x + rw <= region.x1 + 1e-6; x += 0.5) {
        if (!isFree(grid, x, y, x + rw, y + rh)) continue;
        const s = score(x, y, rw, rh);
        if (best === null || s > best.s) best = { s, x, y, w: rw, h: rh };
      }
    }
  }
  return best;
}
/** The largest free rectangle (area) in a region, at least minW across. */
function largestFree(grid, region, minW) {
  const { nx } = grid;
  const i0 = Math.max(0, Math.floor(region.x0 / G)), i1 = Math.min(nx, Math.ceil(region.x1 / G));
  const j0 = Math.max(0, Math.floor(region.y0 / G)), j1 = Math.min(grid.ny, Math.ceil(region.y1 / G));
  const hgt = new Array(i1 - i0).fill(0);
  let best = null;
  for (let j = j0; j < j1; j++) {
    for (let i = i0; i < i1; i++) hgt[i - i0] = grid.cell[j * nx + i] ? 0 : hgt[i - i0] + 1;
    // largest rectangle in the histogram
    const st = [];
    for (let i = 0; i <= hgt.length; i++) {
      const hv = i < hgt.length ? hgt[i] : 0;
      let start = i;
      while (st.length && st[st.length - 1][1] >= hv) {
        const [si, sh] = st.pop();
        const wC = i - si, a = wC * sh;
        if (sh * G >= minW && wC * G >= minW && (!best || a > best.a)) best = { a, x: (i0 + si) * G, y: (j + 1 - sh) * G, w: wC * G, h: sh * G };
        start = si;
      }
      st.push([start, hv]);
    }
  }
  return best;
}

// ------------------------------------------------------------------------------------------------
// Rates
// ------------------------------------------------------------------------------------------------
// ₹, typical 2025-26 installed rates; [basic, mid, premium]
export const RATES = {
  lawn: [300, 450, 650], drive: [900, 1400, 2600], path: [1000, 1700, 3000], gravel: [250, 400, 650], bed: [300, 450, 700],
  ground: [350, 550, 900], shrub: [120, 250, 500], hedge: [90, 160, 300], climber: [150, 300, 600], treeS: [600, 1200, 3000],
  treeM: [900, 2000, 5000], treeL: [1200, 2500, 6000], palm: [1500, 3000, 7000], drip: [120, 180, 280], sprinkler: [150, 250, 400],
  light: [1500, 3000, 6000], pit: [20000, 30000, 40000], raingarden: [1200, 1800, 2800], kitchen: [800, 1500, 2500],
  play: [600, 1500, 3000], seating: [3000, 5500, 9000], feature: [15000, 40000, 100000], tulsi: [4000, 9000, 20000],
  drying: [1500, 2500, 4000], wall: [4500, 6500, 9000], gate: [25000, 60000, 150000], wicket: [8000, 15000, 35000],
};
const TIER = { basic: 0, mid: 1, premium: 2 };

// ------------------------------------------------------------------------------------------------
// The design
// ------------------------------------------------------------------------------------------------
const rngOf = (seed) => { let s = (seed * 2654435761) % 4294967296 || 1; return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; }; };

/** Plants that suit the conditions, best first for the style. */
export function suitable(o, climate) {
  const zone = o.zone || climate.zone;
  const maxWater = o.water === 'scarce' ? 1 : o.water === 'borewell' || o.upkeep === 'low' ? 2 : 3;
  const tags = STYLE_TAGS[o.style] || [];
  const careful = o.needs.kids || o.needs.pets;
  return PLANTS.filter(p => p.zones.includes(zone) && p.water <= maxWater
      && (!climate.coastal || p.salt || p.size === 'herb' || zone !== 'wh' || p.water < 3)
      && !(careful && p.toxic) && !(o.soil === 'black' && p.size === 'L')
      && !(o.soil === 'rocky' && ['L'].includes(p.size) && p.roots !== 'strong'))
    .map(p => {
      let s = (p.tags || []).filter(t => tags.includes(t)).length * 2;
      if (p.native) s += o.needs.wildlife ? 2 : 1;
      if (o.needs.wildlife && (p.tags || []).includes('birds')) s += 2;
      if (o.needs.fruit && (p.tags || []).includes('fruit')) s += 2;
      if (o.needs.shade && (p.tags || []).includes('shade')) s += 1;
      if (o.needs.security && (p.tags || []).includes('security')) s += 2;
      if (o.upkeep === 'low' && (p.tags || []).includes('hardy')) s += 1;
      if (o.style === 'dry' && p.water === 1) s += 1;
      if (careful && p.thorny) s -= 3;
      return { ...p, score: s };
    })
    .sort((a, b) => b.score - a.score);
}

export function design(elements, site, opts = {}) {
  const o = { ...DEFAULTS, ...opts, needs: { ...DEFAULTS.needs, ...(opts.needs || {}) } };
  const climate = { ...(CLIMATES[o.city] || CLIMATES.Bengaluru) };
  if (o.zone) climate.zone = o.zone;
  const zone = climate.zone;
  const tier = TIER[o.budget] ?? 1;
  const rand = rngOf(o.seed || 1);
  const place = housePlacement(elements, site || {}, o);
  if (!place) return { error: 'Draw the house first: the garden is designed round it.' };
  const { W, D, house, north } = place;
  const notes = [], checks = [];
  const note = (t, kind = 'info') => notes.push({ kind, text: t });
  if (!place.fits) return { error: `The house (${place.hw.toFixed(1)} × ${place.hd.toFixed(1)} m) is bigger than the plot (${W} × ${D} m). Check the plot size.` };

  const grid = makeGrid(W, D);
  const zones = [];
  const add = (z, cellKind) => { zones.push(z); claim(grid, z.x, z.y, z.x + z.w, z.y + z.h, cellKind, zones.length - 1); return z; };
  house.forEach(b => claim(grid, b.x0, b.y0, b.x1, b.y1, HOUSE, -1));
  const hx0 = Math.min(...house.map(b => b.x0)), hx1 = Math.max(...house.map(b => b.x1));
  const hy0 = Math.min(...house.map(b => b.y0)), hy1 = Math.max(...house.map(b => b.y1));
  const yards = {
    front: { x0: 0, y0: hy1, x1: W, y1: D }, back: { x0: 0, y0: 0, x1: W, y1: hy0 },
    left: { x0: 0, y0: hy0, x1: hx0, y1: hy1 }, right: { x0: hx1, y0: hy0, x1: W, y1: hy1 },
  };
  const dims = (y) => [y.x1 - y.x0, y.y1 - y.y0];
  const dir = { front: [0, 1], back: [0, -1], left: [-1, 0], right: [1, 0] };
  const yardCompass = Object.fromEntries(Object.keys(dir).map(k => [k, compass(dir[k], north)]));
  const sunny = (c) => ({ S: 3, SW: 2.5, SE: 2.5, W: 2, E: 2, NW: 1, NE: 1, N: 0 }[c]);
  const centre = (z) => [z.x + z.w / 2, z.y + z.h / 2];
  const plotCompass = (x, y) => compass([x - W / 2, y - D / 2], north);
  const [dx, dy] = place.door;
  const elders = o.needs.elderly, careful = o.needs.kids || o.needs.pets;

  // ---- 1. the gate, drive and parking
  const cars = Math.max(0, Math.min(4, Number(o.cars) || 0));
  let driveSide = dx > W / 2 ? 'left' : 'right';
  if (rand() < 0.25 && Math.abs(dx - W / 2) < W * 0.15) driveSide = driveSide === 'left' ? 'right' : 'left';
  const [fw, fdep] = dims(yards.front);
  let parked = 0;
  if (cars) {
    const bayW = 2.7, bayD = 5.5;
    if (fdep >= bayD) {
      const n = Math.min(cars, Math.floor(fw / bayW));
      const w = n * bayW;
      const x = driveSide === 'left' ? 0 : W - w;
      if (n) add({ kind: 'drive', label: `Parking for ${n} car${n > 1 ? 's' : ''}`, x, y: D - Math.min(fdep, bayD + 0.5), w, h: Math.min(fdep, bayD + 0.5) }, HARD);
      parked = n;
    }
    if (parked < cars) {
      // down a side of the house, from the road
      for (const side of [driveSide, driveSide === 'left' ? 'right' : 'left']) {
        const sw = side === 'left' ? hx0 : W - hx1;
        if (sw < 3 || parked >= cars) continue;
        const len = Math.min(D, fdep + bayD * (cars - parked));
        const x = side === 'left' ? 0 : W - 3;
        if (isFree(grid, x, D - len, x + 3, D)) {
          add({ kind: 'drive', label: 'Car porch down the side', x, y: D - len, w: 3, h: len }, HARD);
          parked = cars;
          driveSide = side;
        }
      }
    }
    if (parked < cars) note(`There is room for ${parked} of the ${cars} car${cars > 1 ? 's' : ''}: a parking bay needs 2.7 × 5.5 m. Park on the street, or add a stilt.`, 'warn');
  }
  const bikes = Math.max(0, Math.min(6, Number(o.bikes) || 0));
  if (bikes && fdep >= 2.2) {
    const spot = findSpot(grid, { x0: 0, y0: hy1, x1: W, y1: D }, Math.min(bikes, 4) * 1.0, 2.0,
      (x) => -Math.abs((driveSide === 'left' ? 0 : W) - x));
    if (spot) add({ kind: 'drive', label: `${bikes} two-wheeler${bikes > 1 ? 's' : ''}`, ...spot }, HARD);
  }

  // ---- 1b. a block of flats: the drive into the stilt, visitor parking, and a clear lane for fire tenders
  const apt = site?.building && typeof site.building === 'object' ? site.building : null;
  let stiltDrive = null;
  const rampBox = house.find(b => (b.kind === 'ramp' || b.kind === 'carlift') && D - b.y1 < 0.5);
  if (rampBox) stiltDrive = { x: rampBox.x0, w: rampBox.x1 - rampBox.x0 };    // the gate opens onto the ramp
  if (apt) {
    const flats = apt.flats_total || 1;
    const park = house.filter(b => b.kind === 'parking' && hy1 - b.y1 < 0.5);
    if (park.length && fdep > 0.5) {
      const x0 = Math.min(...park.map(b => b.x0)), x1 = Math.max(...park.map(b => b.x1));
      const w = Math.min(x1 - x0, 6), x = Math.abs(x0 - dx) > Math.abs(x1 - dx) ? x0 : x1 - w;
      stiltDrive = add({ kind: 'drive', label: 'Drive into the stilt parking', x, y: hy1, w, h: D - hy1 }, HARD);
    } else if (apt.stilt) note('The stilt parking is reached from the side: keep a 3.6 m drive clear along it.', 'warn');
    const visitors = Math.max(1, Math.round(flats / 10));
    const vs = fdep >= 5.5 ? findSpot(grid, { x0: 0, y0: hy1, x1: W, y1: D }, Math.min(visitors, 3) * 2.7, 5.5, (x) => -Math.abs(x - (stiltDrive ? stiltDrive.x : 0)), false) : null;
    if (vs) add({ kind: 'drive', label: `Visitor parking (${Math.min(visitors, 3)})`, ...vs }, HARD);
    else note(`No room in front for visitor parking (about ${visitors} bay${visitors > 1 ? 's' : ''} for ${flats} flats): mark visitor bays in the stilt.`);
    if (apt.height_m > 15) {
      const sides = [['left', yards.left], ['right', yards.right]].map(([k, y]) => [k, y, dims(y)[0]]).sort((a, b) => b[2] - a[2]);
      const [side, y, w] = sides[0];
      if (w >= 3.6) {
        const lw = Math.min(w, 6);
        add({ kind: 'drive', label: 'Fire tender lane (kept clear)', x: side === 'left' ? y.x1 - lw : y.x0, y: 0, w: lw, h: hy1 }, HARD);
      }
      checks.push({ name: 'Fire tender access', status: w >= 6 ? 'pass' : w >= 3.6 ? 'warn' : 'fail',
        detail: w >= 6 ? 'A 6 m lane runs down the side to the back, kept free of trees and beds.'
          : w >= 3.6 ? `The widest side margin is ${w.toFixed(1)} m; above 15 m tall the fire service usually wants 6 m.` : `No side margin wide enough for a fire tender (${w.toFixed(1)} m); above 15 m tall one is needed.` });
    }
  }

  // ---- 2. the path from the gate to the front door (straight, then across)
  const pw = elders ? 1.5 : o.style === 'formal' ? 1.5 : 1.2;
  const px = Math.max(0, Math.min(W - pw, dx - pw / 2));
  const pathCells = [];
  // start right at the door (it may be recessed behind the front line), on the first free row
  let py = Math.ceil(dy / G - 1e-6) * G;
  while (py < D && !isFree(grid, px, py, px + pw, py + G)) py += G;
  if (D - py > 0.2) {
    if (isFree(grid, px, py, px + pw, D)) {
      pathCells.push(add({ kind: 'path', label: elders ? 'Level path, 1.5 m, non-slip' : 'Path', x: px, y: py, w: pw, h: D - py }, HARD));
    } else {
      // something is in the way (parking): walk across in front of the house, then out to the road
      const ry = Math.min(D - pw, Math.max(py, Math.ceil(hy1 / G) * G));
      const xs = [];
      for (let t = 0; t <= W - pw; t += 0.25) if (isFree(grid, t, ry + pw, t + pw, D)) xs.push(t);
      const x = xs.sort((a, b) => Math.abs(a - px) - Math.abs(b - px))[0];
      if (x !== undefined) {
        if (ry > py && isFree(grid, px, py, px + pw, ry)) pathCells.push(add({ kind: 'path', label: 'Path', x: px, y: py, w: pw, h: ry - py }, HARD));
        const x0 = Math.min(x, px), x1 = Math.max(x, px) + pw;
        if (isFree(grid, x0, ry, x1, ry + pw)) pathCells.push(add({ kind: 'path', label: 'Path', x: x0, y: ry, w: x1 - x0, h: pw }, HARD));
        pathCells.push(add({ kind: 'path', label: elders ? 'Level path, 1.5 m, non-slip' : 'Path', x, y: ry + pw, w: pw, h: D - ry - pw }, HARD));
      } else note('The way in is blocked by the parking: walk in across the drive.', 'warn');
    }
  }
  const exitX = pathCells.length ? pathCells[pathCells.length - 1].x : px;
  const carGate = (cars && parked) || stiltDrive;
  const gateX = stiltDrive ? stiltDrive.x : cars && parked ? (driveSide === 'left' ? 0 : W - Math.max(3.6, parked * 2.7)) : exitX - 0.2;
  const gateW = stiltDrive ? Math.max(3.6, stiltDrive.w) : cars && parked ? Math.max(3.6, Math.min(parked * 2.7, 5.4)) : 1.2;
  const wicket = carGate ? { x: exitX - 0.1, w: pw + 0.2 } : null;

  // ---- 3. the low point: recharge pit and rain garden
  const low = { flat: [driveSide === 'left' ? W - 1.5 : 1.5, D - 1.5], road: [W / 2, D - 1], back: [W / 2, 1], left: [1, D / 2], right: [W - 1, D / 2] }[o.slope] || [W / 2, D - 1];
  const roofM2 = house.filter(b => !OPEN_AIR.has(b.kind)).reduce((s, b) => s + (b.x1 - b.x0) * (b.y1 - b.y0), 0);
  const pits = Math.max(1, Math.ceil(roofM2 / 100));
  for (let i = 0; i < pits; i++) {
    const s = findSpot(grid, { x0: 0, y0: 0, x1: W, y1: D }, 1.2, 1.2, (x, y) => -Math.hypot(x + 0.6 - low[0], y + 0.6 - low[1]) - (o.septic && y < 3 ? 5 : 0)
      - (Math.min(...house.map(b => Math.max(b.x0 - x - 1.2, x - b.x1, 0) + Math.max(b.y0 - y - 1.2, y - b.y1, 0))) < 1.5 ? 5 : 0), false);
    if (s) add({ kind: 'pit', label: 'Recharge pit', ...s }, HARD);
  }
  if (o.flood || climate.rain > 1500 || o.slope !== 'flat') {
    const s = findSpot(grid, { x0: 0, y0: 0, x1: W, y1: D }, 2, 3, (x, y) => -Math.hypot(x + 1 - low[0], y + 1.5 - low[1]));
    if (s) add({ kind: 'raingarden', label: 'Rain garden', ...s }, SOFT);
  }

  // ---- 4. the drying / utility yard, by the kitchen
  const kit = house.find(b => b.kind === 'utility') || house.find(b => b.kind === 'kitchen');
  if (o.needs.drying && !apt) {
    const [kx, ky] = kit ? [(kit.x0 + kit.x1) / 2, (kit.y0 + kit.y1) / 2] : [W / 2, hy0];
    const s = findSpot(grid, { x0: 0, y0: 0, x1: W, y1: hy1 }, 2, 3, (x, y) => -Math.hypot(x + 1 - kx, y + 1.5 - ky) + (sunny(plotCompass(x + 1, y + 1.5)) || 0) * 0.5);
    if (s) add({ kind: 'utility', label: 'Drying & utility yard', ...s }, HARD);
    else note('No 2 × 3 m spot for drying clothes by the kitchen: use a ceiling drying rack or the terrace.');
  }

  // ---- 5. a kitchen garden in the sunniest open spot
  if (o.needs.kitchen) {
    const want = o.needs.fruit ? [3, 4] : [2.4, 3];
    const s = findSpot(grid, { x0: 0, y0: 0, x1: W, y1: D }, want[0], want[1], (x, y) => {
      const c = compass([x + want[0] / 2 - (hx0 + hx1) / 2, y + want[1] / 2 - (hy0 + hy1) / 2], north);
      return sunny(c) * 3 - (y > hy1 ? 1.5 : 0) + rand() * 0.3;      // the back is more private, the sun matters most
    });
    if (s) add({ kind: 'kitchen', label: apt ? 'Shared kitchen garden (raised beds)' : elders ? 'Raised vegetable beds (0.7 m high)' : 'Kitchen garden (raised beds)', ...s, sun: plotCompass(s.x + s.w / 2, s.y + s.h / 2) }, SOFT);
    else note('No sunny 2.4 × 3 m spot for vegetables: grow herbs in pots or grow bags on the terrace.');
  }

  // ---- 6. play area and seating near the living room
  const living = (apt && house.find(b => b.kind === 'lobby')) || house.find(b => b.kind === 'living') || house.find(b => b.kind === 'lounge') || house[0];
  const [lx, ly] = [(living.x0 + living.x1) / 2, (living.y0 + living.y1) / 2];
  const nearLiving = (x, y, w, h) => -Math.hypot(x + w / 2 - lx, y + h / 2 - ly);
  if (o.needs.seating || o.needs.entertain) {
    const [w, h] = o.needs.entertain ? [4, 5] : [3, 3];
    const s = findSpot(grid, { x0: 0, y0: 0, x1: W, y1: D }, w, h, (x, y, ww, hh) => nearLiving(x, y, ww, hh) * 1.5 - (y > hy1 ? 3 : 0) + rand() * 0.5);
    if (s) add({ kind: 'seating', label: apt ? "Residents' seating" : HOT.has(zone) ? 'Seating under a pergola' : 'Sit-out', ...s }, HARD);
  }
  if (o.needs.kids || (apt && apt.flats_total >= 4)) {
    const side = apt ? Math.max(3.5, Math.min(6, Math.sqrt(apt.flats_total * 1.5))) : 3.5;
    const score = (x, y, w, h) => nearLiving(x, y, w, h) - (y + h > D - 1.5 ? 4 : 0) + rand() * 0.5;
    const whole = { x0: 0, y0: 0, x1: W, y1: D };
    // a block of flats on narrow margins: a long strip of the same area down a side or across the back
    const s = findSpot(grid, whole, side, side, score)
      || (apt ? findSpot(grid, whole, 2.5, Math.ceil(side * side / 2.5 * 4) / 4, score) || findSpot(grid, whole, Math.ceil(side * side / 2.5 * 4) / 4, 2.5, score) : null);
    if (s) add({ kind: 'play', label: apt ? 'Tot-lot for the residents (soft surface)' : 'Play area (soft surface, in view of the living room)', ...s }, SOFT);
    else note('No 3.5 × 3.5 m play space: a small lawn or the terrace will have to do.');
  }

  // ---- 7. tulsi and a water feature: north-east by Vastu, else by the entrance / seating
  const ne = [north[0] + (-north[1]), north[1] + north[0]];                // north + east
  const cornerNE = [W / 2 + ne[0] * W, D / 2 + ne[1] * D];
  const toward = (pt) => (x, y, w, h) => -Math.hypot(x + w / 2 - pt[0], y + h / 2 - pt[1]);
  if (o.needs.tulsi && !apt) {
    const s = findSpot(grid, { x0: 0, y0: 0, x1: W, y1: D }, 1.2, 1.2, o.vastu ? toward(cornerNE) : toward([dx, dy + 1.5]), false);
    if (s) add({ kind: 'tulsi', label: 'Tulsi platform', ...s }, HARD);
  }
  if (o.needs.water) {
    const s = findSpot(grid, { x0: 0, y0: 0, x1: W, y1: D }, 1.5, 1.5, o.vastu ? toward(cornerNE) : toward([lx, ly]), false);
    if (s) add({ kind: 'feature', label: o.needs.kids ? 'Water feature (bubbler, no standing water)' : 'Water feature', ...s }, HARD);
    if (o.needs.kids) note('With small children the water feature is a bubbling stone or a covered bowl, never open water.', 'warn');
  }

  // ---- 8. planting strips along the boundaries
  const strip = (o.needs.privacyNeighbours || o.needs.noise || o.needs.security) ? 1.2 : 0.9;
  const edges = [
    { side: 'back', x: 0, y: 0, w: W, h: strip, screen: o.needs.privacyNeighbours },
    { side: 'left', x: 0, y: 0, w: strip, h: D, screen: o.needs.privacyNeighbours && !o.corner },
    { side: 'right', x: W - strip, y: 0, w: strip, h: D, screen: o.needs.privacyNeighbours },
    { side: 'front', x: 0, y: D - strip, w: W, h: strip, screen: o.needs.privacyStreet || o.needs.noise || o.corner },
  ];
  edges.forEach(e => {
    // keep the strip only where it is free and wide enough
    const runs = [];
    const horiz = e.w > e.h;
    const L = horiz ? e.w : e.h;
    let start = null;
    for (let t = 0; t <= L + 1e-6; t += 0.5) {
      const ok = t < L && (horiz ? isFree(grid, e.x + t, e.y, e.x + t + 0.5, e.y + e.h) : isFree(grid, e.x, e.y + t, e.x + e.w, e.y + t + 0.5));
      if (ok && start === null) start = t;
      if (!ok && start !== null) { if (t - start >= 1.5) runs.push([start, t]); start = null; }
    }
    runs.forEach(([a, b]) => add({ kind: e.screen ? 'screen' : 'bed', side: e.side, label: e.screen ? (e.side === 'front' && o.needs.noise ? 'Dense green buffer against noise and dust' : 'Screening hedge') : 'Border planting',
      ...(horiz ? { x: e.x + a, y: e.y, w: b - a, h: e.h } : { x: e.x, y: e.y + a, w: e.w, h: b - a }) }, SOFT));
  });

  // ---- 9. the lawn or a dry garden in the biggest open space
  const dryGarden = o.water === 'scarce' || o.style === 'dry' || (o.upkeep === 'low' && !o.needs.kids && !o.needs.pets) || o.style === 'zen';
  let lawn = null;
  const cand = ['back', 'front', 'left', 'right'].map(k => ({ k, r: largestFree(grid, yards[k], 2.5) })).filter(c => c.r)
    .map(c => ({ ...c, score: c.r.w * c.r.h * (c.k === 'back' && (o.needs.kids || o.needs.pets) ? 1.4 : c.k === 'front' && !o.needs.privacyStreet ? 1.1 : 1) }))
    .sort((a, b) => b.score - a.score);
  if (cand.length && cand[0].r.w * cand[0].r.h >= 8) {
    const r = cand[0].r;
    lawn = add({ kind: dryGarden ? 'dry' : 'lawn', label: dryGarden ? (o.style === 'zen' ? 'Raked gravel and stones' : 'Gravel garden with dry planting') : 'Lawn', ...r, yard: cand[0].k }, SOFT);
  }

  // ---- 10. whatever is left: beds where wide enough, paving in narrow passages
  ['back', 'front', 'left', 'right'].forEach(k => {
    for (let guard = 0; guard < 12; guard++) {
      const r = largestFree(grid, yards[k], 0.5);
      if (!r || r.w * r.h < 0.75) break;
      const narrow = Math.min(r.w, r.h) < 1.0;
      const passage = (k === 'left' || k === 'right') && Math.min(r.w, r.h) < 1.6;
      add({ kind: narrow || passage ? 'paving' : 'bed', label: narrow || passage ? 'Paved passage (pots along the wall)' : 'Planting bed', ...r }, narrow || passage ? HARD : SOFT);
    }
  });

  // ---- 11. trees
  const plants = suitable(o, climate);
  const treesOk = plants.filter(p => ['L', 'M', 'S', 'P'].includes(p.size));
  const distHouse = (x, y) => Math.min(...house.map(b => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1))));
  const clearOf = { L: o.soil === 'black' ? 12 : 6, M: o.soil === 'black' ? 8 : 4, S: o.soil === 'black' ? 4 : 2, P: 2 };
  const target = Math.max(1, Math.round((W * D) / 80));
  const trees = [];
  const softAt = (x, y) => {
    const i = Math.floor(x / G), j = Math.floor(y / G);
    if (i < 0 || j < 0 || i >= grid.nx || j >= grid.ny) return null;
    const c = grid.cell[j * grid.nx + i];
    return c === SOFT ? zones[grid.owner[j * grid.nx + i]] : null;
  };
  const hot = zone === 'hd' || zone === 'cp' || zone === 'wh';
  for (let n = 0; n < target + 2 && trees.length < target; n++) {
    let best = null;
    for (const size of ['M', 'S', 'L', 'P']) {
      const pool = treesOk.filter(p => p.size === size);
      if (!pool.length) continue;
      for (const sp of pool.slice(0, 5)) {
      const r = sp.c / 2;
      for (let y = 0.75; y < D; y += 0.5) {
        for (let x = 0.75; x < W; x += 0.5) {
          const z = softAt(x, y);
          if (!z || ['kitchen', 'play', 'raingarden'].includes(z.kind)) continue;
          if (sp.size === 'P' && sp.id === 'coconut' && zones.some(q => ['drive', 'play', 'seating'].includes(q.kind) && Math.hypot(x - centre(q)[0], y - centre(q)[1]) < 6)) continue;
          const dH = distHouse(x, y);
          if (dH < clearOf[size]) continue;
          if (Math.min(x, W - x, y, D - y) < Math.min(2, r * 0.4) && size !== 'P' && size !== 'S') continue;
          if (o.powerLines && y > D - 3 && sp.h > 4) continue;
          if (trees.some(t => Math.hypot(t.x - x, t.y - y) < (t.c / 2 + r) * 0.85)) continue;
          if (o.septic && y < 4 && sp.roots === 'strong') continue;
          const kg = zones.find(q => q.kind === 'kitchen');
          if (kg && Math.hypot(x - centre(kg)[0], y - centre(kg)[1]) < r + Math.max(kg.w, kg.h) / 2 + 1) continue;
          const c8 = plotCompass(x, y);
          const fromHouse = compass([x - (hx0 + hx1) / 2, y - (hy0 + hy1) / 2], north);
          let s = sp.score * 0.5 + sp.c * 0.15;
          if (hot && ['W', 'SW', 'S'].includes(fromHouse) && dH < sp.c + 2) s += 3;          // shade on the hot walls
          if (zone === 'cd' && ['S', 'SE', 'SW'].includes(fromHouse) && sp.evergreen) s -= 4; // keep winter sun
          if (zone === 'cd' && ['N', 'NW'].includes(fromHouse)) s += 2;                     // windbreak
          if (o.vastu) { if (['SW', 'S', 'W'].includes(c8)) s += 2; if (['NE', 'N', 'E'].includes(c8) && sp.h > 6) s -= 6; }
          if (o.needs.privacyNeighbours && (z.kind === 'screen' || x < 2 || x > W - 2)) s += 1.5;
          if (z.kind === 'lawn' || z.kind === 'dry') s -= 0.5;                               // a tree mid-lawn last
          if (lawn && z === lawn && Math.min(x - lawn.x, lawn.x + lawn.w - x, y - lawn.y, lawn.y + lawn.h - y) > 1.5) s -= 2;
          s -= Math.abs(dH - (clearOf[size] + 1)) * 0.05;
          s -= trees.filter(t => t.id === sp.id).length * 2.5;                         // a mix of trees
          s += rand() * 0.6;
          if (!best || s > best.s) best = { s, x, y, sp, c8 };
        }
      }
      }
    }
    if (!best) break;
    trees.push({ x: best.x, y: best.y, c: best.sp.c, h: best.sp.h, id: best.sp.id, name: best.sp.name, size: best.sp.size, where: best.c8 });
  }
  if (!trees.length) note(o.soil === 'black' ? 'On black cotton soil large trees must stand far from the house; on this plot use small trees, palms and pots.' : 'No room for a tree clear of the house: plant small trees in large pots or a climber on a pergola.');

  // ---- 12. what grows in the beds, strips and screens
  const pick = (sizes, n, tagWant = null) => {
    const pool = plants.filter(p => sizes.includes(p.size) && (!tagWant || (p.tags || []).some(t => tagWant.includes(t))));
    const list = pool.length ? pool : plants.filter(p => sizes.includes(p.size));
    const out = [];
    for (let i = 0; i < Math.min(n, list.length); i++) out.push(list[(i + Math.floor(rand() * 2)) % list.length]);
    return [...new Map(out.map(p => [p.id, p])).values()];
  };
  const counts = new Map();
  const addPlant = (p, n, where) => { const k = p.id; const prev = counts.get(k) || { ...p, qty: 0, where: new Set() }; prev.qty += n; prev.where.add(where); counts.set(k, prev); };
  trees.forEach(t => addPlant(PLANTS.find(p => p.id === t.id), 1, 'Trees'));
  zones.forEach(z => {
    const len = Math.max(z.w, z.h), area = z.w * z.h;
    if (z.kind === 'screen') {
      const hedge = pick(['hedge'], 1, o.needs.security && z.side !== 'front' ? ['security'] : ['screen'])[0];
      if (hedge) { addPlant(hedge, Math.ceil(len / 0.6), 'Hedges'); z.plants = [hedge.name]; }
    } else if (z.kind === 'bed') {
      const shrubs = pick(['shrub'], 2, STYLE_TAGS[o.style]);
      const ground = pick(['ground'], 1);
      shrubs.forEach(s => addPlant(s, Math.max(1, Math.round(area / 1.2 / shrubs.length)), 'Beds'));
      ground.forEach(g => addPlant(g, Math.ceil(area * 2), 'Beds (ground cover)'));
      z.plants = [...shrubs, ...ground].map(p => p.name);
    } else if (z.kind === 'dry') {
      const dry = plants.filter(p => ['shrub', 'ground'].includes(p.size) && p.water === 1).slice(0, 3);
      dry.forEach(p => addPlant(p, Math.max(1, Math.round(area / 3 / dry.length)), 'Gravel garden'));
      z.plants = dry.map(p => p.name);
    } else if (z.kind === 'raingarden') {
      const wet = plants.filter(p => ['shrub', 'ground', 'herb'].includes(p.size) && p.water >= 2).slice(0, 2);
      wet.forEach(p => addPlant(p, Math.ceil(area), 'Rain garden'));
      z.plants = wet.map(p => p.name);
    } else if (z.kind === 'seating' && HOT.has(zone)) {
      const cl = pick(['climber'], 1, ['flower', 'shade'])[0];
      if (cl) { addPlant(cl, 2, 'Over the pergola'); z.plants = [cl.name]; }
    } else if (z.kind === 'tulsi') {
      addPlant(PLANTS.find(p => p.id === 'tulsi'), 2, 'Tulsi platform');
    }
  });
  const lawnGrass = lawn && lawn.kind === 'lawn'
    ? Object.entries(GRASSES).filter(([, g]) => g.zones.includes(zone) && (!climate.coastal || zone !== 'wh' || g.salt || true))
      .sort((a, b) => ((careful ? b[1].wear - a[1].wear : 0) || (climate.coastal ? (b[1].salt ? 1 : 0) - (a[1].salt ? 1 : 0) : 0)
        || (trees.length > 2 ? (b[1].sun === 'part' ? 1 : 0) - (a[1].sun === 'part' ? 1 : 0) : 0)))[0]
    : null;
  if (lawn && lawnGrass) lawn.plants = [lawnGrass[1].name];
  const plantList = [...counts.values()].map(p => ({ ...p, where: [...p.where].join(', ') }))
    .sort((a, b) => 'LMSPhedgeshrubclimbergroundherb'.indexOf(a.size) - 'LMSPhedgeshrubclimbergroundherb'.indexOf(b.size));

  // ---- 13. quantities and cost
  const area = (k) => zones.filter(z => (Array.isArray(k) ? k : [k]).includes(z.kind)).reduce((s, z) => s + z.w * z.h, 0);
  const rate = (k) => RATES[k][tier];
  const perimeter = 2 * (W + D);
  const items = [];
  const line = (name, qty, unit, r) => { if (qty > 0.05) items.push({ name, qty: Math.round(qty * 10) / 10, unit, rate: r, cost: Math.round(qty * r) }); };
  line(o.flood ? 'Drive & parking: permeable pavers' : tier === 2 ? 'Drive & parking: natural stone' : 'Drive & parking: interlocking pavers', area('drive'), 'm²', rate('drive') * (o.flood && tier === 0 ? 1.3 : 1));
  line(elders ? 'Path: level, non-slip stone' : 'Path', area(['path', 'paving']), 'm²', rate('path'));
  line(lawnGrass ? `Lawn: ${lawnGrass[1].name}` : 'Lawn', area('lawn'), 'm²', rate('lawn'));
  line('Gravel garden', area('dry'), 'm²', rate('gravel'));
  line('Beds and screens: soil, compost, mulch', area(['bed', 'screen', 'raingarden']), 'm²', rate('bed'));
  plantList.forEach(p => {
    const k = { L: 'treeL', M: 'treeM', S: 'treeS', P: 'palm', shrub: 'shrub', hedge: 'hedge', climber: 'climber', ground: 'ground', herb: 'shrub' }[p.size];
    line(`${p.name}${p.size === 'ground' ? ' (plugs)' : ''}`, p.size === 'ground' ? p.qty / 9 : p.qty, p.size === 'ground' ? 'm²' : 'no.', rate(k));
  });
  line('Kitchen garden: raised beds', area('kitchen'), 'm²', rate('kitchen'));
  line(o.needs.kids ? 'Play area: rubber mulch / sand' : 'Play area', area('play'), 'm²', rate('play'));
  line(HOT.has(zone) ? 'Sit-out with pergola' : 'Sit-out', area('seating'), 'm²', rate('seating'));
  line('Drying yard: paving and lines', area('utility'), 'm²', rate('drying'));
  line('Rain garden', area('raingarden'), 'm²', rate('raingarden'));
  line('Recharge pit (rings, filter media)', zones.filter(z => z.kind === 'pit').length, 'no.', rate('pit'));
  if (zones.some(z => z.kind === 'feature')) line('Water feature', 1, 'no.', rate('feature'));
  if (zones.some(z => z.kind === 'tulsi')) line('Tulsi platform', 1, 'no.', rate('tulsi'));
  const planted = area(['bed', 'screen', 'kitchen', 'raingarden', 'dry']) + trees.length * 1;
  if (!dryGarden || o.water !== 'scarce') line('Drip irrigation for beds and trees', planted, 'm²', rate('drip'));
  line('Sprinklers for the lawn', area('lawn'), 'm²', rate('sprinkler'));
  if (o.needs.lighting) line('Garden and path lights', Math.max(3, Math.round(area(['path', 'drive']) / 6 + trees.length / 2)), 'no.', rate('light'));
  if (o.wall) line('Compound wall (1.5 m)', perimeter - gateW - (wicket ? wicket.w : 0), 'm', rate('wall'));
  line(cars ? 'Car gate' : 'Gate', 1, 'no.', rate('gate') * (cars ? 1 : 0.35));
  if (wicket) line('Pedestrian gate', 1, 'no.', rate('wicket'));
  const total = items.reduce((s, i) => s + i.cost, 0);

  // ---- 14. water through the year (litres a day for each month)
  const kc = (k) => ({ lawn: 0.8, kitchen: 0.9, bed: 0.5, screen: 0.5, raingarden: 0.3, dry: 0.15, play: 0 })[k] ?? 0;
  const lowWaterShare = plantList.length ? plantList.filter(p => p.water === 1).length / plantList.length : 0;
  const peakDay = zones.reduce((s, z) => s + z.w * z.h * kc(z.kind) * (['bed', 'screen'].includes(z.kind) ? 1 - lowWaterShare * 0.5 : 1), 0) * climate.et
    + trees.length * 15;                                     // young trees: about 100 litres a week each
  const month = (m) => {
    if (climate.monsoon.includes(m)) return 0;
    const summer = zone === 'cd' ? [4, 5, 6] : [2, 3, 4];
    const winter = [11, 0, 1];
    return Math.round(peakDay * (summer.includes(m) ? 1 : winter.includes(m) ? 0.45 : 0.7));
  };
  const water = Array.from({ length: 12 }, (_, m) => month(m));
  const yearL = water.reduce((s, l, m) => s + l * [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m], 0);
  const harvestL = Math.round(roofM2 * climate.rain * 0.8);
  const permeable = (area(['lawn', 'bed', 'screen', 'kitchen', 'raingarden', 'dry', 'play']) + (o.flood ? area('drive') : 0)) / Math.max(1, W * D - house.reduce((s, b) => s + (b.x1 - b.x0) * (b.y1 - b.y0), 0));

  // ---- 15. checks and notes for this plot
  const open = W * D - house.reduce((s, b) => s + (b.x1 - b.x0) * (b.y1 - b.y0), 0);
  const chk = (name, status, detail) => checks.push({ name, status, detail });
  chk('Trees', trees.length >= Math.max(1, Math.round((W * D) / 100)) ? 'pass' : 'warn',
    `${trees.length} tree${trees.length === 1 ? '' : 's'} on a ${Math.round(W * D)} m² plot. Many cities ask for about one for every 100 m² of plot.`);
  chk('Ground that soaks up rain', permeable >= 0.4 ? 'pass' : 'warn', `${Math.round(permeable * 100)} % of the open ground lets rain in${permeable < 0.4 ? '; use permeable pavers on the drive' : ''}.`);
  chk('Rainwater recharge', 'pass', `${zones.filter(z => z.kind === 'pit').length} recharge pit${pits > 1 ? 's' : ''} for ${Math.round(roofM2)} m² of roof, at the low point.`);
  if (apt) {
    const shared = area(['lawn', 'play', 'seating', 'bed', 'dry']);
    chk('Shared open space', shared >= W * D * 0.1 ? 'pass' : 'warn', `${Math.round(shared)} m² of shared green and play space (${Math.round((shared / (W * D)) * 100)} % of the plot); about 10 % is usual for a block of flats.`);
  }
  if (cars) chk('Parking', parked >= cars ? 'pass' : 'fail', parked >= cars ? `${cars} car${cars > 1 ? 's' : ''} parked inside the plot.` : `Room for ${parked} of ${cars}.`);
  chk('Water', yearL <= harvestL * 0.6 || o.water === 'ample' ? 'pass' : 'warn',
    `The garden needs about ${Math.round(yearL / 1000)} kL a year; the roof collects about ${Math.round(harvestL / 1000)} kL.`);
  if (careful) chk('Safe for children and pets', 'pass', `No poisonous plants chosen. ${POISON_NOTE.split('.')[0]}: avoid adding them.`);
  if (elders) chk('Easy for elders', 'pass', 'Level paths 1.5 m wide with a non-slip finish, no gravel on the way in, raised beds to work standing.');

  if (open < 15) note('Very little open ground: think vertical: climbers on the walls, a green wall by the entrance, pots and the terrace for vegetables.');
  if (Math.min(hx0, W - hx1) < 1.2) note('A side margin is under 1.2 m: keep it paved for access to the meters and drains, with pots or climbers rather than beds.');
  if (o.soil === 'black') note('Black cotton soil swells when wet and shrinks when dry: trees are kept far from the house, beds get 0.3 m of red soil and compost on top, and paths need a sand and murram base.', 'warn');
  if (o.soil === 'clay') note('Heavy clay drains slowly: mix in sand and compost and give the lawn a slight fall to the rain garden.');
  if (o.soil === 'sandy') note('Sandy soil dries fast: mulch every bed 75 mm deep and water little and often (drip, early morning).');
  if (o.soil === 'laterite' || o.soil === 'rocky') note('Thin soil over rock: dig tree pits 1 × 1 × 1 m and fill them with good soil; raised beds for everything else.');
  if (o.water === 'scarce') note('With scarce water there is no lawn: drip on a timer, 75 mm mulch, plants that need little water, and the kitchen and bath greywater led to the trees.', 'warn');
  if (climate.coastal) note('Coastal air carries salt: the plants chosen tolerate it; rinse leaves after storms and use stainless or galvanised fittings.');
  if (o.powerLines) note('Under the overhead lines along the road only small trees (under 4 m) are used.');
  if (o.flood) note('Flood-prone: the drive is permeable, beds are raised 150 mm, the rain garden takes the run-off and the pits recharge it; keep the plinth and the gate drain clear.', 'warn');
  if (o.slope !== 'flat') note(`The ground falls towards the ${o.slope === 'road' ? 'road' : o.slope}: the rain garden and pits sit at the low end; terrace beds across the slope.`);
  if (o.corner) note('A corner plot has two street sides: the side street gets a screening hedge, and sight lines at the corner are kept low (under 0.9 m) for traffic.');
  if (o.vastu) note('Vastu: taller trees to the south and west, the north-east kept open with the tulsi or water, no big trees close to the house.');
  if (o.septic) note('The septic tank or soak pit is at the back: no deep-rooted trees within 4 m of it, and nothing heavy driven over it.');
  if (o.needs.pets) note(`For dogs: a hard-wearing grass, a fenced run by the utility yard, and no cocoa mulch. ${POISON_NOTE}`);
  if (zone === 'cd') note('Cold climate: deciduous trees to the south let in winter sun; evergreens on the north and west break the wind; protect pots from frost.');
  else if (zone === 'hd') note('Hot and dry: trees shade the west and south walls, the paving is light-coloured, and beds are mulched against evaporation.');
  else if (zone === 'wh') note('Warm and humid: canopies are kept high so breezes reach the house; hedges are kept off the windward side and drains are generous.');
  if (climate.frost) note('Winter nights can go near freezing: cover tender plants (heliconia, croton) in December and January.');
  if (site?.building) note('For a block of flats: the setback strips become shared green, trees go along the boundary clear of the parking, and the terrace can take a shared kitchen garden.');

  // ---- 16. the year's upkeep
  const lawnM = area('lawn'), bedM = area(['bed', 'screen', 'raingarden', 'kitchen']);
  const hours = Math.round((lawnM * 0.015 + bedM * 0.03 + area('dry') * 0.005 + trees.length * 0.1 + (o.needs.kitchen ? 1 : 0)) * 10) / 10;
  const wet = climate.monsoon, firstWet = wet[0], lastWet = wet[wet.length - 1];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const calendar = [
    { m: (firstWet + 11) % 12, task: 'Before the rains: clean drains, gutters and the recharge pit filter; prune trees away from the roof and wires.' },
    { m: firstWet, task: 'Rains begin: plant trees and hedges now; stop irrigation; stake young trees.' },
    { m: lastWet, task: 'End of the rains: weed, top up mulch, feed shrubs with compost; restart drip.' },
    { m: zone === 'cd' ? 3 : 1, task: 'Before the heat: mulch every bed 75 mm, check drip lines and timers.' },
    { m: zone === 'cd' ? 10 : 9, task: o.needs.kitchen ? 'Sow winter vegetables (palak, methi, carrots, tomatoes).' : 'Divide and replant ground cover; trim hedges.' },
    { m: 5 % 12, task: o.needs.kitchen ? 'Sow monsoon vegetables (beans, okra, gourds).' : 'Trim hedges after the flush of growth.' },
  ].filter(c => c.m >= 0).sort((a, b) => a.m - b.m).map(c => ({ month: months[c.m], task: c.task }));

  return {
    W, D, house, door: place.door, north, zones, turn: place.turn, shift: place.shift, trees, gate: { x: gateX, w: gateW }, wicket,
    yards: yardCompass, plants: plantList, lawnGrass: lawnGrass?.[1]?.name || null,
    cost: { items, total }, water: { monthly: water, yearL, harvestL, peakDay: Math.round(peakDay) },
    upkeep: { hours, calendar }, checks, notes, climate: { ...climate, name: ZONE_NAMES[zone] },
    summary: {
      open: Math.round(open), green: Math.round(area(['lawn', 'bed', 'screen', 'kitchen', 'raingarden', 'dry', 'play'])),
      hard: Math.round(area(['drive', 'path', 'paving', 'utility', 'seating', 'pit', 'tulsi', 'feature'])), permeable: Math.round(permeable * 100), trees: trees.length,
    },
    options: o,
  };
}

/** A point on the garden plan (plot metres, road at the bottom) in the house plan's metres. */
export function toPlan(g, x, y) {
  return turnPt([x - g.shift[0], y - g.shift[1]], (4 - g.turn) % 4);
}

/** A rectangle on the garden plan as {x0, y0, x1, y1} in the house plan's metres. */
export function rectToPlan(g, x, y, w, h) {
  const a = toPlan(g, x, y), b = toPlan(g, x + w, y + h);
  return { x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) };
}
