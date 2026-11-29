import { useMemo } from 'react';
import { rectToPlan, toPlan } from '../utils/landscape';
import { usePBR } from '../utils/pbr';

/*
 * The saved garden in the 3D view: the plot, every zone as a surface (lawn, paving, beds, hedges,
 * raised beds), the trees at their grown size and the compound wall with its gate. Plan metres map
 * straight to 3D metres (x across, z down the plan), the same as the house.
 */
const LOOK = {
  lawn: { color: '#4f8a3c', h: 0.03, set: 'leafy_grass', tint: '#c8d8b0' },
  dry: { color: '#bfae8e', h: 0.04 },
  bed: { color: '#3a5a2c', h: 0.12, shrubs: true },
  screen: { color: '#2f5426', h: 1.6 },
  kitchen: { color: '#6b4a2f', h: 0.45, shrubs: true },
  raingarden: { color: '#3d6b56', h: 0.02, shrubs: true },
  drive: { color: '#77736c', h: 0.05, set: 'interlocking_concrete_pavers', tint: '#d9d4cc' },
  path: { color: '#c9bfae', h: 0.06, set: 'stone_pavers', tint: '#ffffff' },
  paving: { color: '#a59c8d', h: 0.05, set: 'stone_pavers', tint: '#e9e3d9' },
  utility: { color: '#9a958c', h: 0.05, set: 'interlocking_concrete_pavers', tint: '#cfcac2' },
  seating: { color: '#b49a7a', h: 0.08, pergola: true, set: 'stone_pavers', tint: '#f1e6d4' },
  play: { color: '#b0543f', h: 0.06 },
  pit: { color: '#2b2b2b', h: 0.07 },
  tulsi: { color: '#d8c7a6', h: 0.75 },
  feature: { color: '#3d7fa8', h: 0.35 },
};

function Box({ x0, y0, x1, y1, h, color, y = 0, set, tint }) {
  const maps = usePBR(set, Math.max(0.05, x1 - x0), Math.max(0.05, y1 - y0));
  return (
    <mesh position={[(x0 + x1) / 2, y + h / 2, (y0 + y1) / 2]} castShadow={h > 0.3} receiveShadow>
      <boxGeometry args={[Math.max(0.05, x1 - x0), h, Math.max(0.05, y1 - y0)]} />
      {maps ? <meshStandardMaterial {...maps} color={tint || '#ffffff'} roughness={1} /> : <meshStandardMaterial color={color} roughness={0.95} />}
    </mesh>
  );
}

function Tree({ x, z, c, h, palm }) {
  const trunk = palm ? h * 0.9 : h * 0.4;
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, trunk / 2, 0]} castShadow>
        <cylinderGeometry args={[palm ? 0.12 : 0.15, palm ? 0.16 : 0.22, trunk, 8]} />
        <meshStandardMaterial color="#5b4636" roughness={1} />
      </mesh>
      {palm ? (
        <mesh position={[0, trunk + 0.3, 0]} scale={[1, 0.35, 1]} castShadow>
          <sphereGeometry args={[c / 2, 10, 8]} />
          <meshStandardMaterial color="#4c7a35" roughness={0.9} />
        </mesh>
      ) : (
        <mesh position={[0, trunk + (h - trunk) / 2, 0]} scale={[1, (h - trunk) / c, 1]} castShadow>
          <sphereGeometry args={[c / 2, 14, 10]} />
          <meshStandardMaterial color="#3f6e2f" roughness={0.9} />
        </mesh>
      )}
    </group>
  );
}

// a rectangle less the holes in it (ramps), as rectangles
const minus = (r, h) => {
  const x0 = Math.max(r.x, h.x), x1 = Math.min(r.x + r.w, h.x + h.w), z0 = Math.max(r.z, h.z), z1 = Math.min(r.z + r.d, h.z + h.d);
  if (x0 >= x1 || z0 >= z1) return [r];
  return [{ x: r.x, z: r.z, w: r.w, d: z0 - r.z }, { x: r.x, z: z1, w: r.w, d: r.z + r.d - z1 },
    { x: r.x, z: z0, w: x0 - r.x, d: z1 - z0 }, { x: x1, z: z0, w: r.x + r.w - x1, d: z1 - z0 }].filter(p => p.w > 0.01 && p.d > 0.01);
};

export default function Garden3D({ garden: g, holes = [] }) {
  const parts = useMemo(() => {
    if (!g || g.error) return null;
    const plot = rectToPlan(g, 0, 0, g.W, g.D);
    const zones = g.zones.map(z => ({ ...rectToPlan(g, z.x, z.y, z.w, z.h), kind: z.kind }));
    const trees = g.trees.map(t => { const [x, z] = toPlan(g, t.x, t.y); return { x, z, c: t.c, h: t.h, palm: t.size === 'P' }; });
    // small shrubs dotted through planted beds
    const shrubs = [];
    zones.filter(z => LOOK[z.kind]?.shrubs).forEach(z => {
      for (let x = z.x0 + 0.4; x < z.x1 - 0.2; x += 0.9) for (let y = z.y0 + 0.4; y < z.y1 - 0.2; y += 0.9) shrubs.push([x, y, LOOK[z.kind].h]);
    });
    // the compound wall along the plot edge, open at the gate (and the wicket beside it)
    const walls = [];
    if (g.options?.wall) {
      const t = 0.23, wh = 1.5;
      const edge = (x0, y0, x1, y1) => walls.push({ ...rectToPlan(g, Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0) || t, Math.abs(y1 - y0) || t), h: wh });
      edge(0, 0, g.W, 0); edge(0, 0, 0, g.D); edge(g.W - t, 0, g.W - t, g.D);
      const gaps = [g.gate, g.wicket].filter(Boolean).map(o => [o.x, o.x + o.w]).sort((a, b) => a[0] - b[0]);
      let x = 0;
      gaps.forEach(([a, b]) => { if (a > x) edge(x, g.D - t, a, g.D - t); x = Math.max(x, b); });
      if (x < g.W) edge(x, g.D - t, g.W, g.D - t);
    }
    return { plot, zones, trees, shrubs: shrubs.slice(0, 400), walls };
  }, [g]);
  if (!parts) return null;
  const { plot, zones, trees, shrubs, walls } = parts;
  return (
    <group>
      {/* the plot's soil, just under the garden surfaces, open where a ramp goes down */}
      {holes.reduce((acc, h) => acc.flatMap(r => minus(r, h)), [{ x: plot.x0, z: plot.y0, w: plot.x1 - plot.x0, d: plot.y1 - plot.y0 }]).map((p, i) => (
        <mesh key={i} position={[p.x + p.w / 2, -0.02, p.z + p.d / 2]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[p.w, p.d]} />
          <meshStandardMaterial color="#5a4a38" roughness={1} />
        </mesh>
      ))}
      {zones.map((z, i) => {
        const look = LOOK[z.kind] || { color: '#777', h: 0.05 };
        return (
          <group key={i}>
            <Box {...z} h={look.h} color={look.color} set={look.set} tint={look.tint} />
            {look.pergola && [[z.x0, z.y0], [z.x1, z.y0], [z.x0, z.y1], [z.x1, z.y1]].map(([x, y], k) => (
              <Box key={k} x0={x - 0.08 + (x === z.x1 ? -0.1 : 0.1)} x1={x + 0.08 + (x === z.x1 ? -0.1 : 0.1)} y0={y - 0.08 + (y === z.y1 ? -0.1 : 0.1)} y1={y + 0.08 + (y === z.y1 ? -0.1 : 0.1)} h={2.4} color="#6e5844" />
            ))}
            {look.pergola && <Box x0={z.x0} x1={z.x1} y0={z.y0} y1={z.y1} h={0.08} y={2.4} color="#7a6450" />}
          </group>
        );
      })}
      {shrubs.map(([x, z, h], i) => (
        <mesh key={i} position={[x, h + 0.25, z]} castShadow>
          <sphereGeometry args={[0.3, 8, 6]} />
          <meshStandardMaterial color={i % 3 ? '#4a7a36' : '#6d8f3a'} roughness={0.9} />
        </mesh>
      ))}
      {trees.map((t, i) => <Tree key={i} {...t} />)}
      {walls.map((w, i) => <Box key={i} {...w} color="#bdb5a6" />)}
    </group>
  );
}
