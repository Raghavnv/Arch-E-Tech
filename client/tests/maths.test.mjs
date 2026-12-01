// The app's own maths: loan, solar and rainwater, the plot from the map, accessibility and earthquake checks,
// colour. Run from client/:  npm test   (node --test with tests/resolve.mjs). The demo house is the fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emiOf, loanFor, ltvCap, emiForCost, lakh } from '../src/utils/loan.js';
import { subsidy, plan as solarPlan, roofAreas, panelLayout } from '../src/utils/solar.js';
import { plotFromCorners } from '../src/utils/plotGeometry.js';
import { accessibility, quakeWind } from '../src/utils/houseChecks.js';
import { rgbToLab } from '../src/utils/photoPalette.js';

const DEMO = JSON.parse(readFileSync(new URL('../../backend/demo_house.json', import.meta.url)));
const els = () => structuredClone(DEMO.elements);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} is not within ${tol} of ${b}`);

test('EMI matches the standard formula', () => {
  // Rs 43.14 L at 8.5 % over 20 years: about Rs 37,438 a month (checked by hand)
  near(emiOf(4314000, 8.5, 20), 37438, 5);
  assert.equal(emiOf(0, 8.5, 20), 0);
  near(emiOf(120000, 0, 1), 10000, 0.01, 'no interest');
  // what an EMI buys back is the loan
  near(loanFor(emiOf(3000000, 9, 15), 9, 15), 3000000, 1);
});

test('RBI loan-to-value limits', () => {
  assert.equal(ltvCap(2500000), 0.9);
  assert.equal(ltvCap(5000000), 0.8);
  assert.equal(ltvCap(9000000), 0.75);
  assert.ok(emiForCost(5000000, { savings: 5000000 }) === 0, 'no loan when savings cover it');
  assert.equal(lakh(4314000), '₹43.14 L');
});

test('PM Surya Ghar subsidy', () => {
  assert.equal(subsidy(1), 30000);
  assert.equal(subsidy(2), 60000);
  assert.equal(subsidy(3), 78000);
  assert.equal(subsidy(10), 78000);
  assert.equal(subsidy(2.5), 69000);
});

test('solar and rainwater for the demo house', () => {
  const p = solarPlan(els(), { city: 'Bengaluru', units: 420, tariff: 8 });
  assert.ok(p.size > 0 && p.size <= p.maxKw, 'fits the roof');
  assert.equal(p.panels, Math.ceil((p.size * 1000) / 550));
  near(p.genMonth, (p.size * 1450) / 12, 0.01);
  assert.equal(p.net, Math.max(0, p.cost - p.subsidy));
  assert.ok([1000, 1500, 2000, 3000, 5000, 7500, 10000, 15000, 20000].includes(p.rain.tank), 'a stock tank size');
  assert.ok(p.rain.tank >= p.rain.catchment * 20, 'at least 20 L per m² of roof');
  const a = roofAreas(els());
  assert.ok(a.catchment >= a.roof, 'rain falls on every roof, not only the top one');
});

test('solar panels stay on the roof', () => {
  const rooms = els().filter(e => e.type === 'room' && (e.floor || 1) === 2 && !['balcony', 'terrace'].includes(e.kind))
    .map(r => ({ x: r.left / 20, z: (r.top - r.height / 2) / 20, w: r.width / 20, d: r.height / 20 }));
  const spots = panelLayout(rooms, 7, 'up');
  assert.equal(spots.length, 7);
  const x0 = Math.min(...rooms.map(r => r.x)), x1 = Math.max(...rooms.map(r => r.x + r.w));
  spots.forEach(s => assert.ok(s.x > x0 && s.x < x1));
});

test('plot from the map: a 12 × 18 m plot', () => {
  const lat0 = 12.9, lng0 = 77.6, dLat = 18 / 110540, dLng = 12 / (111320 * Math.cos((lat0 * Math.PI) / 180));
  const c = [[lat0 + dLat, lng0], [lat0 + dLat, lng0 + dLng], [lat0, lng0 + dLng], [lat0, lng0]];   // NW, NE, SE, SW
  const south = plotFromCorners(c, 2, 'S');                    // road on the south side
  assert.deepEqual(south.plot_m, [12, 18]);
  assert.equal(south.facing, 'S');
  assert.equal(south.north, 'up');
  near(south.plot_area_m2, 216, 1);
  const east = plotFromCorners(c, 1, 'S');                     // road on the east side
  assert.deepEqual(east.plot_m, [18, 12]);
  assert.equal(east.facing, 'E');
  assert.equal(east.north, 'right');
  assert.equal(plotFromCorners(c, 0, 'S').facing, 'N');
});

test('accessibility of the demo house', () => {
  const items = accessibility(els(), { setbacks_m: { front: 1.5 } });
  const by = Object.fromEntries(items.map(i => [i.title, i.status]));
  assert.equal(by['Main door width'], 'pass');
  assert.equal(by['Step-free entrance'], 'warn', 'a 5.4 m ramp does not fit a 1.5 m setback');
  // narrow a bathroom door and it is caught
  const narrow = els();
  const door = narrow.find(e => e.type === 'door' && e.width > 15);
  door.width = 14;
  assert.equal(Object.fromEntries(accessibility(narrow).map(i => [i.title, i.status]))['Other doors'], 'warn');
});

test('earthquake and wind by city', () => {
  const blr = quakeWind(els(), { city: 'Bengaluru' });
  assert.ok(blr.some(i => i.title === 'Seismic zone II'));
  assert.ok(!blr.some(i => i.title === 'Bands and ties'), 'bands are advised from zone III');
  const guw = quakeWind(els(), { city: 'Guwahati' });
  assert.ok(guw.some(i => i.title === 'Seismic zone V'));
  assert.ok(guw.some(i => i.title === 'Bands and ties'));
  assert.ok(quakeWind(els(), { city: 'Chennai' }).some(i => i.title.startsWith('Wind') && i.status === 'warn'), 'cyclone coast');
});

test('colour: white, black and a known red in Lab', () => {
  near(rgbToLab(255, 255, 255)[0], 100, 0.5);
  near(rgbToLab(0, 0, 0)[0], 0, 0.5);
  const red = rgbToLab(255, 0, 0);
  near(red[0], 53.2, 0.5); near(red[1], 80.1, 1); near(red[2], 67.2, 1);
});

// ---- garden & landscape ------------------------------------------------------------------------
import { design as garden, PLANTS } from '../src/utils/landscape.js';

const overlaps = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.01 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.01;
const gardenOf = (o) => garden(els(), DEMO.site, { seed: 7, ...o });

test('garden zones never overlap each other or the house, and stay on the plot', () => {
  for (const o of [{}, { cars: 2, needs: { kids: true, pets: true } }, { plotW: 25, plotD: 35, needs: { entertain: true, water: true, tulsi: true } }]) {
    const r = gardenOf(o);
    assert.ok(!r.error, r.error);
    r.zones.forEach((z, i) => {
      assert.ok(z.x >= -0.01 && z.y >= -0.01 && z.x + z.w <= r.W + 0.01 && z.y + z.h <= r.D + 0.01, `${z.kind} off the plot`);
      r.zones.slice(i + 1).forEach(q => assert.ok(!overlaps(z, q), `${z.kind} overlaps ${q.kind}`));
      r.house.forEach(b => assert.ok(!overlaps(z, { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 }), `${z.kind} on the house`));
    });
  }
});

test('a path runs from the front door to the road', () => {
  const r = gardenOf({});
  const paths = r.zones.filter(z => z.kind === 'path');
  assert.ok(paths.length);
  assert.ok(paths.some(p => Math.abs(p.y + p.h - r.D) < 0.01), 'reaches the road');
  assert.ok(paths.some(p => Math.abs(p.y - r.door[1]) < 0.5 && r.door[0] >= p.x - 0.1 && r.door[0] <= p.x + p.w + 0.1), 'starts at the door');
});

test('trees keep clear of the house, more so on black cotton soil', () => {
  const clear = { L: 6, M: 4, S: 2, P: 2 };
  for (const soil of ['red', 'black']) {
    const r = gardenOf({ soil, plotW: 24, plotD: 32 });
    assert.ok(r.trees.length > 0);
    r.trees.forEach(t => {
      const d = Math.min(...r.house.map(b => Math.hypot(Math.max(b.x0 - t.x, 0, t.x - b.x1), Math.max(b.y0 - t.y, 0, t.y - b.y1))));
      assert.ok(d >= clear[t.size] * (soil === 'black' && t.size !== 'P' ? 2 : 1) - 0.01, `${t.name} ${d.toFixed(1)} m from the house`);
      if (soil === 'black') assert.notEqual(t.size, 'L');
    });
  }
});

test('the garden follows the household and the site', () => {
  const kids = gardenOf({ needs: { kids: true, pets: true } });
  assert.ok(kids.plants.every(p => !PLANTS.find(q => q.id === p.id).toxic), 'nothing poisonous with children and pets');
  const dry = gardenOf({ water: 'scarce', city: 'Jaipur' });
  assert.ok(!dry.zones.some(z => z.kind === 'lawn'), 'no lawn when water is scarce');
  assert.ok(dry.plants.every(p => p.water === 1));
  const lines = gardenOf({ powerLines: true, plotW: 24, plotD: 32 });
  assert.ok(lines.trees.every(t => t.y <= lines.D - 3 || t.h <= 4), 'only small trees under the wires');
  const wet = gardenOf({ flood: true });
  assert.ok(wet.zones.some(z => z.kind === 'raingarden') && wet.zones.some(z => z.kind === 'pit'));
  const cold = gardenOf({ city: 'Shimla' });
  assert.ok(cold.plants.every(p => PLANTS.find(q => q.id === p.id).zones.includes('cd')));
  assert.equal(gardenOf({ needs: { kitchen: true } }).zones.filter(z => z.kind === 'kitchen').length, 1);
  assert.ok(gardenOf({ water: 'scarce' }).water.peakDay < gardenOf({ water: 'ample' }).water.peakDay, 'less water when it is scarce');
});

test('another layout gives a different garden', () => {
  const shapes = new Set([1, 2, 3, 4, 5, 6].map(seed => JSON.stringify(garden(els(), DEMO.site, { seed, plotW: 22, plotD: 30 }).trees.map(t => [t.id, t.x, t.y]))));
  assert.ok(shapes.size >= 4, `only ${shapes.size} different layouts`);
});

test('a block of flats gets a drive into the stilt, shared play, a fire lane, and no private yard', () => {
  const apt = JSON.parse(readFileSync(new URL('./apartment-ground.json', import.meta.url)));
  const r = garden(apt.elements, apt.site, { seed: 3, cars: 0, bikes: 0, wall: true });
  assert.ok(!r.error, r.error);
  const kinds = r.zones.map(z => z.label);
  assert.ok(kinds.some(l => /stilt/.test(l)), 'drive into the stilt');
  assert.ok(kinds.some(l => /Tot-lot/.test(l)), 'shared play');
  assert.ok(!r.zones.some(z => z.kind === 'utility' || z.kind === 'tulsi'), 'no private drying yard or tulsi');
  assert.ok(r.checks.some(c => c.name === 'Fire tender access'), 'over 15 m: fire tender access checked');
  assert.ok(r.checks.some(c => c.name === 'Shared open space'));
  r.zones.forEach((z, i) => r.zones.slice(i + 1).forEach(q => assert.ok(!overlaps(z, q), `${z.label} overlaps ${q.label}`)));
});

test('the garden maps back onto the house plan for 3D', async () => {
  const { toPlan } = await import('../src/utils/landscape.js');
  const apt = JSON.parse(readFileSync(new URL('./apartment-ground.json', import.meta.url)));
  const r = garden(apt.elements, apt.site, { seed: 1 });
  // every house box on the garden plan lands back on its room in the house plan
  const rooms = apt.elements.filter(e => e.type === 'room');
  r.house.forEach((b, i) => {
    const [x, y] = toPlan(r, b.x0, b.y0), [x2, y2] = toPlan(r, b.x1, b.y1);
    const e = rooms[i], ex = e.left / 20, ey = (e.top - e.height / 2) / 20;
    assert.ok(Math.abs(Math.min(x, x2) - ex) < 0.01 && Math.abs(Math.min(y, y2) - ey) < 0.01, `${e.name} moved`);
  });
});

// ---- furniture where it can really be ----------------------------------------------------------
import { furnitureProblems, fixFurniture, clearanceProblems } from '../src/utils/furnitureCheck.js';

test('a TV hung on an open-plan edge is moved onto a real wall', () => {
  // two rooms side by side with no wall between them at x = 200; walls round the outside
  const wall = (x0, y0, x1, y1) => ({ id: `w${x0}${y0}${x1}${y1}`, type: 'wall', left: x0, top: y0, width: Math.hypot(x1 - x0, y1 - y0), height: 8, angle: y0 === y1 ? 0 : 90 });
  const els = [
    { id: 'a', type: 'room', kind: 'living', left: 100, top: 150, width: 100, height: 100 },
    { id: 'b', type: 'room', kind: 'dining', left: 200, top: 150, width: 100, height: 100 },
    wall(100, 100, 300, 100), wall(100, 200, 300, 200), wall(100, 100, 100, 200), wall(300, 100, 300, 200),
    { id: 'tv', type: 'furniture_tv', left: 196, top: 137, width: 25, height: 2, angle: 270 },   // on the open edge
  ];
  assert.equal(furnitureProblems(els)[0]?.problem, 'hung where there is no wall');
  const { elements, moved } = fixFurniture(els);
  assert.equal(moved, 1);
  assert.deepEqual(furnitureProblems(elements), []);
});

test('furniture needs room to be used: a wardrobe that faces a bed, a bed boxed in on both sides', () => {
  const room = { id: 'r', type: 'room', kind: 'bedroom', left: 100, top: 150, width: 80, height: 100 };   // 4 x 5 m
  const bed = { id: 'bed', type: 'furniture_bed_queen', left: 124, top: 101.5 + 20.5, width: 32, height: 41, angle: 0 };  // head on the north wall
  assert.deepEqual(clearanceProblems([room, bed]), [], 'a bed in the middle of a wall is fine');
  // a wardrobe right at the foot of the bed, facing it: no room to open its doors
  const robe = { id: 'w', type: 'furniture_wardrobe2', left: 152, top: 148, width: 24, height: 12, angle: 180 };   // angle 180 runs west from left
  const p = clearanceProblems([room, bed, robe]);
  assert.ok(p.some(x => x.id === 'w' && /in front/.test(x.problem)), JSON.stringify(p));
  // the demo house as built: every piece can be used
  assert.deepEqual(clearanceProblems(els()).filter(x => x.type === 'furniture_bed'), []);
});

test('one sink and one hob per kitchen: the longest counter has them, other runs and islands are plain', async () => {
  const { kitchenFittings } = await import('../src/utils/kitchenFittings.js');
  const room = { id: 'k', type: 'room', kind: 'kitchen', left: 0, top: 50, width: 100, height: 100 };
  const run = { id: 'a', type: 'furniture_kitchen', left: 5, top: 10, width: 56, height: 13, angle: 0 };
  const ell = { id: 'b', type: 'furniture_kitchen', left: 90, top: 20, width: 34, height: 13, angle: 90 };
  const island = { id: 'c', type: 'furniture_kitchen', left: 30, top: 60, width: 36, height: 16, angle: 0 };
  const f = kitchenFittings([room, run, ell, island]);
  assert.deepEqual([f.get('a'), f.get('b'), f.get('c')], ['both', 'none', 'none']);
  const g = kitchenFittings([room, run, { id: 's', type: 'furniture_sink_unit', left: 40, top: 80, width: 18, height: 12, angle: 0 }]);
  assert.equal(g.get('a'), 'hob');
});
