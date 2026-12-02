import { useMemo } from 'react';
import { Block, Leg, useSurface } from './Furniture3D';

/*
 * Detailed 3D models for the pieces a furnished house is mostly made of, so no two rooms look alike.
 *
 * Every room gets a scheme (its fabrics, wood, metal and lacquer, chosen from the room's id), so the
 * pieces in it go together; every piece then gets its own details from its own id: a channel-tufted,
 * slatted, wing or cane headboard, tapered, hairpin or plinth legs, bar or knob handles, a mirrored
 * wardrobe door, the books on a shelf. The same plan always draws the same way. A colour a style or the
 * Room Designer set on a piece still wins over the scheme.
 *
 * Local axes: x along the piece's width, z its depth with the back at -d/2, y up; sizes in metres.
 */

// --- schemes and choices --------------------------------------------------------------------------
export function hashOf(s) {
  let h = 2166136261;
  for (const ch of String(s ?? '')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}
const pick = (list, seed, salt = '') => list[hashOf(`${seed}:${salt}`) % list.length];
const frac = (seed, salt) => (hashOf(`${seed}:${salt}`) % 1000) / 1000;

export const SCHEMES = [
  { name: 'Scandi', fabric: '#d9d4cb', fabric2: '#bdb5a7', accent: '#6f8f7a', wood: 'oak', woodC: '#c8a27a', metal: '#1f1f1f', lacquer: '#f2efe9', linen: '#f5f3ee' },
  { name: 'Mid-century', fabric: '#2f5d62', fabric2: '#3d7378', accent: '#d08a3a', wood: 'walnut', woodC: '#5b3a29', metal: '#b08d57', lacquer: '#e9e1d3', linen: '#f3efe6' },
  { name: 'Indigo', fabric: '#2e3a5c', fabric2: '#46557f', accent: '#e0b05c', wood: 'walnut', woodC: '#5b3a29', metal: '#c9cbcf', lacquer: '#f4f4f2', linen: '#eef0f4' },
  { name: 'Terracotta', fabric: '#b5654a', fabric2: '#c98a6f', accent: '#e8d9b8', wood: 'oak', woodC: '#c8a27a', metal: '#2a2724', lacquer: '#efe6d8', linen: '#f6efe6' },
  { name: 'Sage', fabric: '#8a9a7b', fabric2: '#a7b597', accent: '#f2e6c9', wood: 'oak', woodC: '#c8a27a', metal: '#b08d57', lacquer: '#f5f2ea', linen: '#f7f5ef' },
  { name: 'Charcoal', fabric: '#4a4a4f', fabric2: '#66666d', accent: '#c2412d', wood: 'walnut', woodC: '#5b3a29', metal: '#d4d4d8', lacquer: '#26262a', linen: '#ecebe8' },
  { name: 'Blush', fabric: '#d6a8a0', fabric2: '#e6c4bd', accent: '#4c6a72', wood: 'oak', woodC: '#c8a27a', metal: '#b08d57', lacquer: '#f6f1ec', linen: '#fbf7f4' },
  { name: 'Mustard', fabric: '#c9973a', fabric2: '#d9b469', accent: '#2f4858', wood: 'walnut', woodC: '#5b3a29', metal: '#1f1f1f', lacquer: '#ece5d8', linen: '#f4efe4' },
  { name: 'Ocean', fabric: '#3f6e8c', fabric2: '#6b93ab', accent: '#f0c987', wood: 'oak', woodC: '#c8a27a', metal: '#c9cbcf', lacquer: '#eef3f6', linen: '#f2f6f8' },
  { name: 'Forest', fabric: '#2f4a3a', fabric2: '#4b6b57', accent: '#c9a46a', wood: 'walnut', woodC: '#5b3a29', metal: '#b08d57', lacquer: '#e6e2d6', linen: '#f1efe8' },
];
const BOOK = ['#7b2d26', '#2f4858', '#c9973a', '#3d5a40', '#e8d9b8', '#5b3a29', '#8c5a8c', '#1f1f22', '#b5654a', '#6b93ab', '#d6cfc2'];

/** The scheme and choices for one piece: v.s (scheme), v.seed (the piece), v.pick(list, salt). */
function useVariant(el, roomSeed) {
  return useMemo(() => {
    const room = roomSeed ?? `${el.floor || 1}`;
    const s = { ...SCHEMES[hashOf(room) % SCHEMES.length] };
    if (el.color) s.fabric = el.color;                // a style or the designer recoloured it
    const seed = `${room}|${el.id}`;
    return { s, seed, room, pick: (list, salt) => pick(list, seed, salt), roomPick: (list, salt) => pick(list, room, salt), f: (salt) => frac(seed, salt) };
  }, [el.id, el.color, el.floor, roomSeed]);
}

/** The materials a scheme makes: fabric, fabric2, accent, wood, lacquer, metal, linen. */
function useMats(s) {
  const fabric = useSurface('fabric', s.fabric, true);
  const fabric2 = useSurface('fabric', s.fabric2, true);
  const accent = useSurface('fabric', s.accent, true);
  const wood = useSurface(s.wood, s.woodC);
  const linen = useSurface('fabric', s.linen, true);
  const lacquer = useMemo(() => ({ color: s.lacquer, roughness: 0.42, envMapIntensity: 0.8 }), [s.lacquer]);
  const metal = useMemo(() => ({ color: s.metal, roughness: 0.28, metalness: 0.9 }), [s.metal]);
  return { fabric, fabric2, accent, wood, linen, lacquer, metal };
}

const Box = ({ size, at, mat, rot, cast = true }) => (
  <mesh position={at} rotation={rot} castShadow={cast} receiveShadow>
    <boxGeometry args={size.map(v => Math.max(0.003, v))} /><meshStandardMaterial {...mat} />
  </mesh>
);
const Cyl = ({ r, r2 = r, h, at, mat, rot, seg = 24, cast = true }) => (
  <mesh position={at} rotation={rot} castShadow={cast} receiveShadow>
    <cylinderGeometry args={[r2, r, Math.max(0.003, h), seg]} /><meshStandardMaterial {...mat} />
  </mesh>
);

/** Four legs under a w x d footprint, `h` tall: tapered wood, square, metal hairpin, or a recessed plinth. */
function Legs({ w, d, h, style, wood, metal, inset = 0.06 }) {
  const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => [x * (w / 2 - inset), z * (d / 2 - inset)]);
  if (style === 'plinth') return <Box size={[w - inset * 2, h, d - inset * 2]} at={[0, h / 2, 0]} mat={{ color: '#1d1c1b', roughness: 0.8 }} />;
  if (style === 'hairpin') {
    return <>{corners.map(([x, z], i) => (
      <group key={i}>
        <Cyl r={0.006} h={h} at={[x - 0.015, h / 2, z]} mat={metal} seg={8} />
        <Cyl r={0.006} h={h} at={[x + 0.015, h / 2, z]} mat={metal} seg={8} />
      </group>
    ))}</>;
  }
  if (style === 'square') return <>{corners.map(([x, z], i) => <Box key={i} size={[0.045, h, 0.045]} at={[x, h / 2, z]} mat={wood} />)}</>;
  if (style === 'metal') return <>{corners.map(([x, z], i) => <Cyl key={i} r={0.012} h={h} at={[x, h / 2, z]} mat={metal} seg={10} />)}</>;
  return <>{corners.map(([x, z], i) => <Leg key={i} at={[x, z]} h={h} r={0.024} mat={wood} taper={0.55} />)}</>;
}

/** A table lamp with a glowing shade, standing at `at` (its foot). */
function Lamp({ at, metal, shade = '#f3e6cc', kind = 'drum' }) {
  const [x, y, z] = at;
  return (
    <group position={[x, y, z]}>
      {kind === 'globe'
        ? <mesh position={[0, 0.17, 0]} castShadow><sphereGeometry args={[0.11, 24, 16]} /><meshStandardMaterial color="#fff4dc" emissive="#ffcf8a" emissiveIntensity={0.9} roughness={0.3} transparent opacity={0.92} /></mesh>
        : <>
          <Cyl r={0.06} r2={0.045} h={0.08} at={[0, 0.04, 0]} mat={{ color: '#d9d2c5', roughness: 0.35 }} />
          <Cyl r={0.008} h={0.22} at={[0, 0.19, 0]} mat={metal} seg={8} />
          <mesh position={[0, 0.36, 0]} castShadow>
            <cylinderGeometry args={[kind === 'cone' ? 0.07 : 0.11, 0.13, 0.17, 28, 1, true]} />
            <meshStandardMaterial color={shade} emissive="#ffcf8a" emissiveIntensity={0.55} roughness={0.9} side={2} />
          </mesh>
        </>}
    </group>
  );
}

/** A row of books (and a lying stack when there is room) from x0 to x1 on a shelf at height y. */
function Books({ x0, x1, y, z, depth, seed, maxH = 0.28 }) {
  const books = useMemo(() => {
    const out = [];
    let x = x0;
    let i = 0;
    while (x < x1 - 0.03) {
      const t = frac(seed, `b${i}`);
      if (t < 0.12 && x + 0.22 < x1) { x += 0.12 + t; i += 1; continue; }     // a gap
      const w = 0.018 + (hashOf(`${seed}w${i}`) % 30) / 1000;
      const h = Math.min(maxH, 0.17 + (hashOf(`${seed}h${i}`) % 110) / 1000);
      out.push({ x: x + w / 2, w, h, c: BOOK[hashOf(`${seed}c${i}`) % BOOK.length], lean: t > 0.93 ? 0.18 : 0 });
      x += w + 0.002;
      i += 1;
    }
    return out;
  }, [x0, x1, seed, maxH]);
  return <>{books.map((b, i) => (
    <Box key={i} size={[b.w, b.h, depth * (0.7 + (i % 3) * 0.08)]} at={[b.x, y + b.h / 2, z]} rot={[0, 0, b.lean]} mat={{ color: b.c, roughness: 0.75 }} />
  ))}</>;
}

/** A small vase with stems, or a bowl, for the tops of tables and sideboards. */
function Decor({ at, seed, kind }) {
  const k = kind || pick(['vase', 'bowl', 'books', 'plant'], seed, 'decor');
  const [x, y, z] = at;
  const c = pick(['#e9e4da', '#2b2b2e', '#b5654a', '#7d9aa6', '#c9973a'], seed, 'decorc');
  if (k === 'bowl') return <Cyl r={0.08} r2={0.13} h={0.07} at={[x, y + 0.035, z]} mat={{ color: c, roughness: 0.3 }} />;
  if (k === 'books') {
    return <group position={[x, y, z]}>{[0, 1, 2].map(i => <Box key={i} size={[0.24 - i * 0.03, 0.035, 0.17 - i * 0.015]} at={[0, 0.018 + i * 0.035, 0]} rot={[0, i * 0.2, 0]} mat={{ color: BOOK[(hashOf(seed) + i) % BOOK.length], roughness: 0.8 }} />)}</group>;
  }
  if (k === 'plant') {
    return (
      <group position={[x, y, z]}>
        <Cyl r={0.06} r2={0.075} h={0.12} at={[0, 0.06, 0]} mat={{ color: c, roughness: 0.6 }} />
        {[0, 1, 2, 3, 4, 5].map(i => <mesh key={i} position={[Math.cos(i * 2.4) * 0.05, 0.18 + (i % 3) * 0.03, Math.sin(i * 2.4) * 0.05]} scale={[0.05, 0.08, 0.05]} castShadow><icosahedronGeometry args={[1, 0]} /><meshStandardMaterial color={['#3f6b35', '#4f7d3f', '#5a8a46'][i % 3]} roughness={0.8} /></mesh>)}
      </group>
    );
  }
  return (
    <group position={[x, y, z]}>
      <Cyl r={0.045} r2={0.03} h={0.24} at={[0, 0.12, 0]} mat={{ color: c, roughness: 0.25 }} />
      {[-1, 0, 1].map(i => <Cyl key={i} r={0.002} h={0.2} at={[i * 0.02, 0.32, 0]} rot={[0, 0, i * 0.25]} mat={{ color: '#5e6b4a', roughness: 0.9 }} seg={4} />)}
    </group>
  );
}

// --- bedroom --------------------------------------------------------------------------------------
function Bed({ w, d, v, m }) {
  const head = v.pick(['channel', 'slat', 'panel', 'wing', 'cane'], 'head');
  const legs = v.roomPick(['taper', 'plinth', 'square', 'metal'], 'legs');
  const single = w < 1.2;
  const frameH = 0.3;
  const throwC = useSurface('fabric', v.pick([v.s.accent, v.s.fabric2], 'throw'), true);
  const duvetC = useSurface('fabric', v.pick([v.s.linen, v.s.fabric2, '#e9e6df'], 'duvet'), true);
  const caneMat = useSurface('fabric', '#d8c39a', true);
  const hb = Math.min(1.25, 0.95 + v.f('hbh') * 0.3);
  return (
    <group>
      <Legs w={w} d={d} h={0.1} style={legs} wood={m.wood} metal={m.metal} inset={0.08} />
      <Block size={[w, frameH - 0.1, d]} at={[0, 0.1 + (frameH - 0.1) / 2, 0]} r={0.02} mat={head === 'slat' || head === 'cane' ? m.wood : m.fabric} />
      {/* mattress, sheet, a duvet turned back and a throw across the foot */}
      <Block size={[w * 0.96, 0.22, d * 0.95]} at={[0, frameH + 0.11, 0.01]} r={0.06} mat={m.linen} />
      <Block size={[w * 0.99, 0.08, d * 0.7]} at={[0, frameH + 0.26, d * 0.13]} r={0.04} mat={duvetC} />
      <Block size={[w * 1.0, 0.06, 0.2]} at={[0, frameH + 0.28, -d * 0.21]} r={0.03} mat={duvetC} />
      <Block size={[w * 1.02, 0.07, d * 0.24]} at={[0, frameH + 0.3, d * 0.33]} r={0.03} mat={throwC} />
      {/* pillows, and a cushion or two in front */}
      {(single ? [0] : [-1, 1]).map(s => (
        <Block key={s} size={[single ? w * 0.7 : Math.min(0.68, w * 0.42), 0.14, 0.42]} at={[s * w * 0.23, frameH + 0.32, -d * 0.36]} rot={[-0.25, 0, 0]} r={0.06} mat={m.linen} />
      ))}
      {!single && <Block size={[0.42, 0.34, 0.12]} at={[0, frameH + 0.4, -d * 0.24]} rot={[-0.3, 0, 0]} r={0.05} mat={m.accent} />}
      {!single && v.f('cush2') > 0.5 && <Block size={[0.32, 0.3, 0.11]} at={[w * 0.18, frameH + 0.38, -d * 0.2]} rot={[-0.3, 0.2, 0]} r={0.05} mat={m.fabric2} />}
      {/* the headboard */}
      {head === 'channel' && (
        <group position={[0, 0, -d / 2 + 0.05]}>
          <Block size={[w * 1.04, hb, 0.06]} at={[0, hb / 2 + 0.05, -0.02]} r={0.02} mat={m.fabric} />
          {Array.from({ length: Math.round(w / 0.16) }).map((_, i, all) => (
            <Block key={i} size={[w * 1.04 / all.length - 0.008, hb - 0.06, 0.08]} at={[-w * 0.52 + (w * 1.04 / all.length) * (i + 0.5), hb / 2 + 0.06, 0.02]} r={0.035} mat={m.fabric} />
          ))}
        </group>
      )}
      {head === 'slat' && (
        <group position={[0, 0, -d / 2 + 0.03]}>
          <Box size={[w * 1.06, 0.05, 0.05]} at={[0, hb + 0.08, 0]} mat={m.wood} />
          {Array.from({ length: Math.round(w / 0.09) }).map((_, i, all) => (
            <Box key={i} size={[0.045, hb, 0.03]} at={[-w * 0.5 + (w / (all.length - 1 || 1)) * i, hb / 2 + 0.08, 0]} mat={m.wood} />
          ))}
        </group>
      )}
      {head === 'panel' && (
        <group position={[0, 0, -d / 2 + 0.04]}>
          <Block size={[w * 1.1, hb + 0.05, 0.05]} at={[0, (hb + 0.05) / 2 + 0.05, -0.02]} r={0.01} mat={m.wood} />
          <Block size={[w * 0.98, hb - 0.12, 0.08]} at={[0, hb / 2 + 0.08, 0.02]} r={0.04} mat={m.fabric} />
          {[-1, 0, 1].map(i => <mesh key={i} position={[i * w * 0.3, hb * 0.6 + 0.08, 0.065]}><sphereGeometry args={[0.012, 8, 6]} /><meshStandardMaterial {...m.metal} /></mesh>)}
        </group>
      )}
      {head === 'wing' && (
        <group position={[0, 0, -d / 2 + 0.05]}>
          <Block size={[w * 0.98, hb + 0.1, 0.12]} at={[0, (hb + 0.1) / 2 + 0.05, 0]} r={0.06} mat={m.fabric} />
          {[-1, 1].map(s => <Block key={s} size={[0.12, hb, 0.34]} at={[s * (w * 0.49 + 0.04), hb / 2 + 0.05, 0.12]} rot={[0, s * 0.35, 0]} r={0.05} mat={m.fabric} />)}
        </group>
      )}
      {head === 'cane' && (
        <group position={[0, 0, -d / 2 + 0.03]}>
          {[-1, 1].map(s => <Box key={s} size={[0.06, hb + 0.1, 0.06]} at={[s * w * 0.52, (hb + 0.1) / 2 + 0.05, 0]} mat={m.wood} />)}
          <Box size={[w * 1.04, 0.06, 0.06]} at={[0, hb + 0.13, 0]} mat={m.wood} />
          <Box size={[w * 1.04, 0.06, 0.06]} at={[0, frameH + 0.24, 0]} mat={m.wood} />
          <Box size={[w * 0.99, hb + 0.1 - frameH - 0.3, 0.02]} at={[0, (hb + 0.13 + frameH + 0.24) / 2, 0]} mat={caneMat} />
        </group>
      )}
    </group>
  );
}

function Bedside({ w, d, h, v, m }) {
  const legs = v.roomPick(['taper', 'plinth', 'square', 'metal'], 'legs');
  const body = v.roomPick(['wood', 'lacquer'], 'casework') === 'wood' ? m.wood : m.lacquer;
  const top = Math.min(0.55, h);
  return (
    <group>
      <Legs w={w} d={d} h={0.12} style={legs} wood={m.wood} metal={m.metal} inset={0.04} />
      <Block size={[w, top - 0.12, d]} at={[0, 0.12 + (top - 0.12) / 2, 0]} r={0.012} mat={body} />
      <Box size={[w * 0.9, 0.004, 0.004]} at={[0, top * 0.62, d / 2 + 0.002]} mat={{ color: '#1a1a1a' }} cast={false} />
      <mesh position={[0, top * 0.8, d / 2 + 0.012]} castShadow><sphereGeometry args={[0.014, 10, 8]} /><meshStandardMaterial {...m.metal} /></mesh>
      <Lamp at={[w * 0.08, top, -d * 0.1]} metal={m.metal} kind={v.roomPick(['drum', 'cone', 'globe'], 'lamp')} />
      {v.f('book') > 0.4 && <Decor at={[-w * 0.22, top, d * 0.15]} seed={v.seed} kind="books" />}
    </group>
  );
}

function Wardrobe({ w, d, h, v, m, sliding }) {
  const finish = v.roomPick(['lacquer', 'wood', 'wood+lacquer'], 'robe');
  const fronts = finish === 'lacquer' ? m.lacquer : m.wood;
  const handle = v.pick(['bar', 'knob', 'edge', 'long'], 'handle');
  const H = Math.min(h, 2.2);
  const doors = sliding ? 2 : Math.max(2, Math.round(w / 0.5));
  const dw = w / doors;
  const mirrorAt = v.f('mirror') > 0.55 ? hashOf(v.seed) % doors : -1;
  return (
    <group>
      <Box size={[w - 0.04, 0.08, d - 0.04]} at={[0, 0.04, -0.02]} mat={{ color: '#1d1c1b', roughness: 0.8 }} />
      <Block size={[w, H - 0.08, d - 0.03]} at={[0, 0.08 + (H - 0.08) / 2, -0.015]} r={0.006} mat={finish === 'wood+lacquer' ? m.wood : fronts} />
      {Array.from({ length: doors }).map((_, i) => {
        const x = -w / 2 + dw * (i + 0.5);
        const z = d / 2 - 0.012 + (sliding && i === 1 ? -0.03 : 0);
        const mat = i === mirrorAt ? { color: '#dfe9ef', roughness: 0.03, metalness: 0.95 } : (finish === 'wood+lacquer' ? m.lacquer : fronts);
        return (
          <group key={i}>
            <Box size={[dw - 0.006, H - 0.12, 0.022]} at={[x, 0.1 + (H - 0.12) / 2, z]} mat={mat} />
            {sliding && <Box size={[0.03, H - 0.16, 0.004]} at={[x + (i ? -1 : 1) * (dw / 2 - 0.08), 0.1 + (H - 0.12) / 2, z + 0.013]} mat={m.metal} />}
            {!sliding && handle === 'bar' && <Box size={[0.012, 0.32, 0.018]} at={[x + (i % 2 ? -1 : 1) * (dw / 2 - 0.05), 1.05, z + 0.02]} mat={m.metal} />}
            {!sliding && handle === 'long' && <Box size={[0.012, 0.9, 0.018]} at={[x + (i % 2 ? -1 : 1) * (dw / 2 - 0.04), 1.05, z + 0.02]} mat={m.metal} />}
            {!sliding && handle === 'knob' && <mesh position={[x + (i % 2 ? -1 : 1) * (dw / 2 - 0.05), 1.05, z + 0.02]} castShadow><sphereGeometry args={[0.018, 12, 8]} /><meshStandardMaterial {...m.metal} /></mesh>}
            {!sliding && handle === 'edge' && <Box size={[0.006, H - 0.16, 0.026]} at={[x + (i % 2 ? -1 : 1) * (dw / 2 - 0.004), 0.1 + (H - 0.12) / 2, z + 0.004]} mat={{ color: '#151515' }} />}
          </group>
        );
      })}
      {H < h - 0.1 && <Block size={[w, Math.min(0.4, h - H - 0.05), d - 0.03]} at={[0, H + Math.min(0.4, h - H - 0.05) / 2 + 0.01, -0.015]} r={0.006} mat={fronts} />}
    </group>
  );
}

function Dresser({ w, d, h, v, m }) {
  const top = 0.76;
  const legs = v.roomPick(['taper', 'square', 'metal'], 'legs');
  const oval = v.f('mirror') > 0.5;
  return (
    <group>
      <Legs w={w} d={d} h={0.5} style={legs} wood={m.wood} metal={m.metal} inset={0.04} />
      <Block size={[w, 0.26, d]} at={[0, 0.63, 0]} r={0.01} mat={m.wood} />
      {[-1, 1].map(s => <Box key={s} size={[w * 0.46, 0.2, 0.01]} at={[s * w * 0.245, 0.63, d / 2 + 0.004]} mat={m.lacquer} />)}
      {[-1, 1].map(s => <Box key={`h${s}`} size={[0.1, 0.012, 0.016]} at={[s * w * 0.245, 0.66, d / 2 + 0.014]} mat={m.metal} />)}
      {oval
        ? <mesh position={[0, top + 0.5, -d / 2 + 0.03]} scale={[Math.min(0.32, w * 0.33), 0.42, 1]}><cylinderGeometry args={[1, 1, 0.02, 40]} /><meshStandardMaterial color="#dfe9ef" roughness={0.03} metalness={0.95} /></mesh>
        : <Block size={[Math.min(0.7, w * 0.7), 0.85, 0.03]} at={[0, top + 0.5, -d / 2 + 0.02]} r={0.01} mat={{ color: '#dfe9ef', roughness: 0.03, metalness: 0.95 }} />}
      {oval && <mesh position={[0, top + 0.5, -d / 2 + 0.02]} rotation={[Math.PI / 2, 0, 0]} scale={[Math.min(0.32, w * 0.33) + 0.02, 1, 0.44]}><cylinderGeometry args={[1, 1, 0.015, 40]} /><meshStandardMaterial {...m.metal} /></mesh>}
      {[0, 1, 2].map(i => <Cyl key={i} r={0.022} h={0.06 + i * 0.03} at={[w * 0.28 - i * 0.06, top + 0.03 + i * 0.015, d * 0.1]} mat={{ color: ['#e9d5c9', '#c9a46a', '#f5f5f4'][i], roughness: 0.2 }} seg={14} />)}
      {/* a stool tucked in front */}
      <group position={[0, 0, d / 2 + 0.25]}>
        <Cyl r={0.17} h={0.08} at={[0, 0.44, 0]} mat={m.fabric2} />
        {[0, 1, 2].map(i => <Cyl key={i} r={0.012} h={0.4} at={[Math.cos(i * 2.1) * 0.12, 0.2, Math.sin(i * 2.1) * 0.12]} mat={m.wood} seg={8} />)}
      </group>
    </group>
  );
}

// --- living ---------------------------------------------------------------------------------------
function Sofa({ w, d, v, m }) {
  const arms = v.pick(['track', 'round', 'slim'], 'arms');
  const legs = v.roomPick(['taper', 'metal', 'plinth', 'square'], 'legs');
  const n = w > 2.0 ? 3 : 2;
  const arm = arms === 'slim' ? 0.08 : arms === 'round' ? 0.2 : 0.15;
  const cw = (w - arm * 2) / n;
  const pillows = Math.min(4, 1 + (hashOf(v.seed) % 3) + (n > 2 ? 1 : 0));
  const tufted = v.f('tuft') > 0.6;
  return (
    <group>
      <Legs w={w} d={d * 0.9} h={0.14} style={legs} wood={m.wood} metal={m.metal} inset={0.07} />
      <Block size={[w, 0.24, d * 0.92]} at={[0, 0.26, 0.01]} r={0.04} mat={m.fabric} />
      <Block size={[w, 0.5, d * 0.22]} at={[0, 0.63, -d * 0.36]} r={0.07} mat={m.fabric} />
      {[-1, 1].map(s => (arms === 'round'
        ? <group key={s}>
            <Block size={[arm, 0.3, d * 0.92]} at={[s * (w / 2 - arm / 2), 0.47, 0.01]} r={0.06} mat={m.fabric} />
            <Cyl r={arm * 0.6} h={d * 0.92} at={[s * (w / 2 - arm / 2), 0.6, 0.01]} rot={[Math.PI / 2, 0, 0]} mat={m.fabric} />
          </group>
        : <Block key={s} size={[arm, arms === 'slim' ? 0.3 : 0.38, d * 0.92]} at={[s * (w / 2 - arm / 2), arms === 'slim' ? 0.53 : 0.57, 0.01]} r={arms === 'slim' ? 0.025 : 0.06} mat={m.fabric} />
      ))}
      {Array.from({ length: n }).map((_, i) => {
        const x = -w / 2 + arm + cw * (i + 0.5);
        return (
          <group key={i}>
            <Block size={[cw - 0.015, 0.15, d * 0.64]} at={[x, 0.455, d * 0.07]} r={0.06} mat={m.fabric} />
            <Block size={[cw - 0.03, 0.44, 0.17]} at={[x, 0.73, -d * 0.2]} rot={[-0.17, 0, 0]} r={0.08} mat={m.fabric} />
            {tufted && [-0.25, 0.25].map(t => <mesh key={t} position={[x + t * cw * 0.6, 0.76, -d * 0.11]}><sphereGeometry args={[0.012, 8, 6]} /><meshStandardMaterial color="#151515" /></mesh>)}
          </group>
        );
      })}
      {Array.from({ length: pillows }).map((_, i) => {
        const t = pillows === 1 ? -0.5 : -0.5 + i / (pillows - 1);
        const x = t * (w - arm * 2 - 0.45);
        return <Block key={`p${i}`} size={[0.42, 0.4, 0.13]} at={[x, 0.73, -d * 0.07]} rot={[-0.22, (i % 2 ? -1 : 1) * 0.18, 0]} r={0.06} mat={i % 2 ? m.fabric2 : m.accent} />;
      })}
      {v.f('throw') > 0.5 && <Block size={[0.38, 0.05, d * 0.7]} at={[w / 2 - arm - 0.25, 0.54, d * 0.07]} rot={[0, 0, 0.05]} r={0.02} mat={m.linen} />}
    </group>
  );
}

function Armchair({ w, d, v, m }) {
  const kind = v.pick(['lounge', 'tub', 'wing'], 'chair');
  if (kind === 'lounge') {
    return (
      <group>
        {[-1, 1].map(s => <group key={s}>
          <Box size={[0.04, 0.6, 0.04]} at={[s * (w / 2 - 0.03), 0.3, d * 0.35]} mat={m.wood} />
          <Box size={[0.04, 0.7, 0.04]} at={[s * (w / 2 - 0.03), 0.35, -d * 0.38]} rot={[-0.12, 0, 0]} mat={m.wood} />
          <Box size={[0.06, 0.03, d * 0.85]} at={[s * (w / 2 - 0.03), 0.6, 0]} mat={m.wood} />
        </group>)}
        <Block size={[w - 0.1, 0.13, d * 0.75]} at={[0, 0.38, 0.03]} r={0.05} mat={m.fabric} />
        <Block size={[w - 0.12, 0.5, 0.12]} at={[0, 0.66, -d * 0.33]} rot={[-0.22, 0, 0]} r={0.05} mat={m.fabric} />
        <Block size={[0.34, 0.32, 0.1]} at={[0, 0.6, -d * 0.18]} rot={[-0.25, 0, 0]} r={0.05} mat={m.accent} />
      </group>
    );
  }
  if (kind === 'tub') {
    return (
      <group>
        <Legs w={w * 0.8} d={d * 0.8} h={0.14} style="taper" wood={m.wood} metal={m.metal} />
        <Cyl r={Math.min(w, d) * 0.47} h={0.26} at={[0, 0.27, 0]} mat={m.fabric} seg={32} />
        <mesh position={[0, 0.55, 0]} castShadow><cylinderGeometry args={[Math.min(w, d) * 0.48, Math.min(w, d) * 0.47, 0.34, 32, 1, true, Math.PI * 0.75, Math.PI * 1.5]} /><meshStandardMaterial {...m.fabric} side={2} /></mesh>
        <Cyl r={Math.min(w, d) * 0.38} h={0.1} at={[0, 0.44, 0.02]} mat={m.fabric2} seg={32} />
      </group>
    );
  }
  return (
    <group>
      <Legs w={w} d={d} h={0.16} style="taper" wood={m.wood} metal={m.metal} />
      <Block size={[w * 0.9, 0.2, d * 0.85]} at={[0, 0.27, 0.02]} r={0.04} mat={m.fabric} />
      <Block size={[w * 0.72, 0.12, d * 0.68]} at={[0, 0.42, 0.06]} r={0.05} mat={m.fabric2} />
      <Block size={[w * 0.9, 0.78, 0.13]} at={[0, 0.66, -d * 0.38]} r={0.06} mat={m.fabric} />
      {[-1, 1].map(s => <Block key={s} size={[0.11, 0.52, d * 0.5]} at={[s * w * 0.44, 0.72, -d * 0.18]} rot={[0, s * 0.3, 0]} r={0.05} mat={m.fabric} />)}
      {[-1, 1].map(s => <Block key={`a${s}`} size={[0.1, 0.2, d * 0.72]} at={[s * w * 0.42, 0.47, 0.03]} r={0.04} mat={m.fabric} />)}
    </group>
  );
}

function CoffeeTable({ w, d, v, m }) {
  const kind = v.pick(['rect', 'round', 'glass', 'block'], 'coffee');
  const h = 0.4;
  return (
    <group>
      {kind === 'round' && <>
        <Cyl r={Math.min(w, d) / 2} h={0.04} at={[0, h - 0.02, 0]} mat={m.wood} seg={40} />
        <Cyl r={Math.min(w, d) * 0.32} r2={Math.min(w, d) * 0.22} h={h - 0.04} at={[0, (h - 0.04) / 2, 0]} mat={m.wood} seg={32} />
      </>}
      {kind === 'glass' && <>
        <Block size={[w, 0.015, d]} at={[0, h - 0.008, 0]} r={0.005} mat={{ color: '#cfe3ea', roughness: 0.03, metalness: 0.1, transparent: true, opacity: 0.4 }} cast={false} />
        {[-1, 1].map(s => <Box key={s} size={[0.02, h - 0.02, d * 0.9]} at={[s * (w / 2 - 0.05), (h - 0.02) / 2, 0]} mat={m.metal} />)}
        <Box size={[w * 0.9, 0.02, d * 0.85]} at={[0, 0.1, 0]} mat={m.wood} />
      </>}
      {kind === 'block' && <Block size={[w, h, d]} at={[0, h / 2, 0]} r={0.03} mat={m.wood} />}
      {kind === 'rect' && <>
        <Block size={[w, 0.04, d]} at={[0, h - 0.02, 0]} r={0.012} mat={m.wood} />
        <Box size={[w * 0.9, 0.02, d * 0.85]} at={[0, 0.12, 0]} mat={m.wood} />
        <Legs w={w} d={d} h={h - 0.04} style={v.roomPick(['taper', 'square', 'metal', 'hairpin'], 'legs')} wood={m.wood} metal={m.metal} inset={0.05} />
      </>}
      <Decor at={[-w * 0.2, h, 0]} seed={v.seed} kind="books" />
      <Decor at={[w * 0.22, h, -d * 0.05]} seed={`${v.seed}2`} kind={v.pick(['vase', 'bowl', 'plant'], 'ct')} />
    </group>
  );
}

function TVUnit({ w, d, v, m }) {
  const floating = v.f('float') > 0.5;
  const style = v.pick(['drawers', 'open', 'fluted'], 'tvunit');
  const y0 = floating ? 0.22 : 0.1;
  const h = 0.42;
  const tvW = Math.min(1.45, w * 0.78);
  const flutes = useSurface(v.s.wood, v.s.woodC);
  return (
    <group>
      {!floating && <Legs w={w} d={d} h={0.1} style={v.roomPick(['taper', 'plinth', 'metal'], 'legs')} wood={m.wood} metal={m.metal} inset={0.05} />}
      <Block size={[w, h, d]} at={[0, y0 + h / 2, 0]} r={0.01} mat={style === 'fluted' ? m.lacquer : m.wood} />
      {style === 'drawers' && [-1, 0, 1].map(i => <group key={i}>
        <Box size={[w / 3 - 0.012, h - 0.04, 0.012]} at={[i * w / 3, y0 + h / 2, d / 2 + 0.003]} mat={m.lacquer} />
        <Box size={[0.12, 0.01, 0.014]} at={[i * w / 3, y0 + h - 0.06, d / 2 + 0.012]} mat={m.metal} />
      </group>)}
      {style === 'open' && <>
        <Box size={[w * 0.4, h - 0.08, 0.01]} at={[0, y0 + h / 2, d / 2 - 0.004]} mat={{ color: '#151515', roughness: 0.8 }} />
        <Box size={[0.32, 0.06, 0.24]} at={[-0.05, y0 + 0.08, 0]} mat={{ color: '#111', roughness: 0.4 }} />
        {[-1, 1].map(s => <Box key={s} size={[w * 0.29, h - 0.04, 0.012]} at={[s * w * 0.35, y0 + h / 2, d / 2 + 0.003]} mat={m.lacquer} />)}
      </>}
      {style === 'fluted' && Array.from({ length: Math.round(w / 0.04) }).map((_, i, all) => (
        <Cyl key={i} r={0.016} h={h - 0.04} at={[-w / 2 + (w / all.length) * (i + 0.5), y0 + h / 2, d / 2 - 0.004]} mat={flutes} seg={8} cast={false} />
      ))}
      {/* the television on its stand, and a little decor */}
      <group position={[-w * 0.05, y0 + h, -d * 0.1]}>
        <Box size={[0.3, 0.012, 0.18]} at={[0, 0.006, 0]} mat={{ color: '#222', roughness: 0.4, metalness: 0.5 }} />
        <Box size={[0.04, 0.08, 0.03]} at={[0, 0.05, -0.02]} mat={{ color: '#222', roughness: 0.4, metalness: 0.5 }} />
        <Box size={[tvW, tvW * 0.57, 0.03]} at={[0, 0.09 + tvW * 0.285, -0.03]} mat={{ color: '#0b0c0e', roughness: 0.15, metalness: 0.3 }} />
        <Box size={[tvW - 0.02, tvW * 0.57 - 0.02, 0.002]} at={[0, 0.09 + tvW * 0.285, -0.014]} mat={{ color: '#111827', roughness: 0.05, metalness: 0.2, emissive: '#1e3a5f', emissiveIntensity: 0.25 }} cast={false} />
      </group>
      <Decor at={[w * 0.4, y0 + h, 0]} seed={v.seed} />
    </group>
  );
}

function WallTV({ w, v }) {
  const tvW = Math.min(1.5, w);
  return (
    <group position={[0, 1.25, 0]}>
      <Box size={[tvW, tvW * 0.57, 0.035]} at={[0, 0, 0]} mat={{ color: '#0b0c0e', roughness: 0.15, metalness: 0.3 }} />
      <Box size={[tvW - 0.02, tvW * 0.57 - 0.02, 0.002]} at={[0, 0, 0.018]} mat={{ color: '#111827', roughness: 0.05, emissive: '#1e3a5f', emissiveIntensity: 0.25 }} cast={false} />
      {v.f('bar') > 0.4 && <Block size={[tvW * 0.7, 0.07, 0.09]} at={[0, -tvW * 0.285 - 0.12, 0.03]} r={0.02} mat={{ color: '#1a1a1a', roughness: 0.6 }} />}
    </group>
  );
}

function Sideboard({ w, d, h, v, m }) {
  const legs = v.roomPick(['taper', 'metal', 'hairpin', 'square'], 'legs');
  const doors = Math.max(2, Math.round(w / 0.45));
  const fluted = v.f('fluted') > 0.55;
  const top = Math.min(0.85, h);
  return (
    <group>
      <Legs w={w} d={d} h={0.2} style={legs} wood={m.wood} metal={m.metal} inset={0.05} />
      <Block size={[w, top - 0.2, d]} at={[0, 0.2 + (top - 0.2) / 2, 0]} r={0.01} mat={m.wood} />
      {Array.from({ length: doors }).map((_, i) => {
        const x = -w / 2 + (w / doors) * (i + 0.5);
        return (
          <group key={i}>
            <Box size={[w / doors - 0.01, top - 0.26, 0.012]} at={[x, 0.2 + (top - 0.2) / 2, d / 2 + 0.003]} mat={fluted ? m.wood : m.lacquer} />
            {fluted && Array.from({ length: 6 }).map((_, k) => <Box key={k} size={[0.006, top - 0.28, 0.006]} at={[x - w / doors / 2 + (w / doors) * (k + 0.5) / 6, 0.2 + (top - 0.2) / 2, d / 2 + 0.011]} mat={{ color: '#2b211b' }} cast={false} />)}
            <mesh position={[x + (i % 2 ? -1 : 1) * (w / doors / 2 - 0.04), 0.2 + (top - 0.2) / 2, d / 2 + 0.016]}><sphereGeometry args={[0.013, 10, 8]} /><meshStandardMaterial {...m.metal} /></mesh>
          </group>
        );
      })}
      <Lamp at={[-w * 0.35, top, -d * 0.1]} metal={m.metal} kind={v.roomPick(['drum', 'cone', 'globe'], 'lamp')} />
      <Decor at={[w * 0.1, top, 0]} seed={v.seed} />
      <Decor at={[w * 0.33, top, 0]} seed={`${v.seed}b`} kind="books" />
    </group>
  );
}

function Bookshelf({ w, d, h, v, m }) {
  const H = Math.min(h, 2.0);
  const shelves = Math.max(3, Math.round(H / 0.38));
  const sp = (H - 0.06) / shelves;
  const frame = v.roomPick(['wood', 'lacquer', 'metal'], 'shelf');
  const fm = frame === 'wood' ? m.wood : frame === 'lacquer' ? m.lacquer : m.metal;
  return (
    <group>
      {[-1, 1].map(s => <Box key={s} size={[0.025, H, d]} at={[s * (w / 2 - 0.0125), H / 2, 0]} mat={fm} />)}
      {frame !== 'metal' && <Box size={[w, H, 0.012]} at={[0, H / 2, -d / 2 + 0.006]} mat={fm} />}
      {Array.from({ length: shelves + 1 }).map((_, i) => <Box key={i} size={[w - 0.05, 0.025, d - 0.01]} at={[0, 0.03 + i * sp, 0]} mat={frame === 'metal' ? m.wood : fm} />)}
      {Array.from({ length: shelves }).map((_, i) => (
        <group key={`r${i}`}>
          <Books x0={-w / 2 + 0.04} x1={w / 2 - 0.04 - (i % 2 ? 0.2 : 0)} y={0.043 + i * sp} z={0.01} depth={d * 0.8} seed={`${v.seed}${i}`} maxH={sp - 0.05} />
          {i % 2 === 1 && <Decor at={[w / 2 - 0.13, 0.043 + i * sp, 0]} seed={`${v.seed}d${i}`} kind={pick(['vase', 'bowl', 'plant'], v.seed, i)} />}
        </group>
      ))}
    </group>
  );
}

// --- dining and study -----------------------------------------------------------------------------
function DiningTable({ w, d, v, m, round }) {
  const h = 0.75;
  const base = round ? 'pedestal' : v.pick(['four', 'trestle', 'four', 'pedestal'], 'table');
  const tw = Math.min(w, d);
  return (
    <group>
      {round
        ? <Cyl r={tw / 2} h={0.04} at={[0, h - 0.02, 0]} mat={m.wood} seg={48} />
        : <Block size={[w, 0.04, d]} at={[0, h - 0.02, 0]} r={0.012} mat={m.wood} />}
      {base === 'four' && <>
        <Box size={[w * 0.9, 0.06, d * 0.85]} at={[0, h - 0.07, 0]} mat={m.wood} />
        <Legs w={w} d={d} h={h - 0.04} style={v.roomPick(['taper', 'square', 'metal'], 'legs')} wood={m.wood} metal={m.metal} inset={0.06} />
      </>}
      {base === 'trestle' && [-1, 1].map(s => (
        <group key={s} position={[s * w * 0.36, 0, 0]}>
          <Box size={[0.06, h - 0.04, 0.06]} at={[0, (h - 0.04) / 2, 0]} mat={m.wood} />
          <Box size={[0.07, 0.05, d * 0.8]} at={[0, 0.025, 0]} mat={m.wood} />
          <Box size={[0.07, 0.05, d * 0.8]} at={[0, h - 0.07, 0]} mat={m.wood} />
        </group>
      ))}
      {base === 'pedestal' && <>
        <Cyl r={0.07} h={h - 0.08} at={[0, (h - 0.08) / 2 + 0.04, 0]} mat={m.wood} />
        <Cyl r={Math.min(0.32, tw * 0.3)} r2={0.1} h={0.06} at={[0, 0.03, 0]} mat={m.wood} />
        {!round && w > 1.4 && <Cyl r={0.07} h={h - 0.08} at={[w * 0.3, (h - 0.08) / 2 + 0.04, 0]} mat={m.wood} />}
      </>}
      {/* a runner or a bowl, and a jug */}
      {!round && v.f('runner') > 0.4 && <Box size={[w * 0.75, 0.004, 0.3]} at={[0, h + 0.002, 0]} mat={m.accent} cast={false} />}
      <Decor at={[0, h, 0]} seed={v.seed} kind={v.pick(['vase', 'bowl', 'plant'], 'centre')} />
    </group>
  );
}

function DiningChair({ w, d, v, m }) {
  const kind = v.roomPick(['slat', 'upholstered', 'spindle', 'shell'], 'dchair');
  const seatH = 0.46;
  return (
    <group>
      {kind === 'shell'
        ? <>
          {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z], i) => <Cyl key={i} r={0.012} h={seatH} at={[x * w * 0.36, seatH / 2, z * d * 0.34]} rot={[z * 0.12, 0, -x * 0.12]} mat={m.wood} seg={8} />)}
          <Block size={[w * 0.92, 0.05, d * 0.85]} at={[0, seatH, 0.02]} r={0.022} mat={m.lacquer} />
          <Block size={[w * 0.92, 0.38, 0.05]} at={[0, seatH + 0.2, -d * 0.38]} rot={[-0.15, 0, 0]} r={0.022} mat={m.lacquer} />
        </>
        : <>
          <Legs w={w} d={d} h={seatH - 0.03} style={kind === 'spindle' ? 'taper' : 'square'} wood={m.wood} metal={m.metal} inset={0.04} />
          <Block size={[w, 0.05, d * 0.92]} at={[0, seatH, 0]} r={0.012} mat={kind === 'upholstered' ? m.fabric : m.wood} />
          {kind === 'upholstered' && <Block size={[w * 0.92, 0.48, 0.06]} at={[0, seatH + 0.27, -d / 2 + 0.05]} rot={[-0.08, 0, 0]} r={0.025} mat={m.fabric} />}
          {kind !== 'upholstered' && [-1, 1].map(s => <Box key={s} size={[0.035, 0.48, 0.035]} at={[s * (w / 2 - 0.04), seatH + 0.24, -d / 2 + 0.04]} mat={m.wood} />)}
          {kind === 'slat' && [0.18, 0.32, 0.44].map(y => <Box key={y} size={[w - 0.08, 0.05, 0.02]} at={[0, seatH + y, -d / 2 + 0.04]} mat={m.wood} />)}
          {kind === 'spindle' && <>
            <Box size={[w - 0.06, 0.05, 0.03]} at={[0, seatH + 0.46, -d / 2 + 0.04]} mat={m.wood} />
            {[-0.25, -0.08, 0.08, 0.25].map(x => <Cyl key={x} r={0.008} h={0.42} at={[x * w, seatH + 0.24, -d / 2 + 0.04]} mat={m.wood} seg={6} />)}
          </>}
        </>}
    </group>
  );
}

function Desk({ w, d, v, m }) {
  const h = 0.75;
  const kind = v.pick(['legs', 'panel', 'drawers'], 'desk');
  return (
    <group>
      <Block size={[w, 0.035, d]} at={[0, h - 0.018, 0]} r={0.008} mat={m.wood} />
      {kind === 'legs' && <Legs w={w} d={d} h={h - 0.035} style={v.roomPick(['metal', 'hairpin', 'taper'], 'legs')} wood={m.wood} metal={m.metal} inset={0.05} />}
      {kind === 'panel' && [-1, 1].map(s => <Box key={s} size={[0.03, h - 0.035, d * 0.95]} at={[s * (w / 2 - 0.02), (h - 0.035) / 2, 0]} mat={m.wood} />)}
      {kind === 'drawers' && <>
        <Block size={[0.4, h - 0.04, d * 0.92]} at={[w / 2 - 0.22, (h - 0.04) / 2, 0]} r={0.008} mat={m.lacquer} />
        {[0.15, 0.37, 0.58].map(y => <Box key={y} size={[0.12, 0.01, 0.014]} at={[w / 2 - 0.22, y, d * 0.46 + 0.008]} mat={m.metal} />)}
        <group position={[-w / 2 + 0.04, 0, 0]}><Legs w={0.06} d={d} h={h - 0.035} style="metal" wood={m.wood} metal={m.metal} inset={0.03} /></group>
      </>}
      {/* a monitor or a laptop, a lamp and a mug */}
      {v.f('monitor') > 0.45
        ? <group position={[-w * 0.05, h, -d * 0.25]}>
            <Box size={[0.22, 0.012, 0.16]} at={[0, 0.006, 0]} mat={{ color: '#2a2a2a', metalness: 0.6, roughness: 0.3 }} />
            <Box size={[0.03, 0.2, 0.03]} at={[0, 0.1, -0.03]} mat={{ color: '#2a2a2a', metalness: 0.6, roughness: 0.3 }} />
            <Box size={[0.6, 0.36, 0.025]} at={[0, 0.36, -0.02]} mat={{ color: '#0d0e10', roughness: 0.2 }} />
            <Box size={[0.58, 0.33, 0.002]} at={[0, 0.365, -0.006]} mat={{ color: '#1f2a44', emissive: '#2c4a7a', emissiveIntensity: 0.25, roughness: 0.1 }} cast={false} />
          </group>
        : <group position={[-w * 0.05, h, 0]}>
            <Box size={[0.33, 0.012, 0.23]} at={[0, 0.006, 0.02]} mat={{ color: '#bfc3c8', metalness: 0.8, roughness: 0.3 }} />
            <Box size={[0.33, 0.22, 0.008]} at={[0, 0.12, -0.1]} rot={[-0.2, 0, 0]} mat={{ color: '#bfc3c8', metalness: 0.8, roughness: 0.3 }} />
          </group>}
      <Lamp at={[-w * 0.4, h, -d * 0.2]} metal={m.metal} kind="cone" />
      <Cyl r={0.035} h={0.09} at={[w * 0.25, h + 0.045, d * 0.15]} mat={{ color: v.s.accent, roughness: 0.3 }} seg={16} />
    </group>
  );
}

function OfficeChair({ w, d, m }) {
  return (
    <group>
      {[0, 1, 2, 3, 4].map(i => {
        const a = (i / 5) * Math.PI * 2;
        return <group key={i}>
          <Box size={[0.3, 0.025, 0.04]} at={[Math.cos(a) * 0.15, 0.06, Math.sin(a) * 0.15]} rot={[0, -a, 0]} mat={{ color: '#1c1c1e', roughness: 0.5 }} />
          <mesh position={[Math.cos(a) * 0.28, 0.03, Math.sin(a) * 0.28]}><sphereGeometry args={[0.028, 10, 8]} /><meshStandardMaterial color="#111" /></mesh>
        </group>;
      })}
      <Cyl r={0.025} h={0.36} at={[0, 0.24, 0]} mat={{ color: '#c9cbcf', metalness: 0.9, roughness: 0.2 }} seg={12} />
      <Block size={[w * 0.82, 0.08, d * 0.75]} at={[0, 0.46, 0.02]} r={0.035} mat={m.fabric} />
      <Block size={[w * 0.74, 0.58, 0.05]} at={[0, 0.84, -d * 0.32]} rot={[-0.1, 0, 0]} r={0.025} mat={{ color: '#1c1c1e', roughness: 0.9 }} />
      {[-1, 1].map(s => <Box key={s} size={[0.04, 0.03, d * 0.45]} at={[s * w * 0.42, 0.66, 0]} mat={{ color: '#1c1c1e', roughness: 0.5 }} />)}
    </group>
  );
}

// --- kitchen, bathroom, utility -------------------------------------------------------------------
function Fridge({ w, d, h, v }) {
  const finish = v.pick(['steel', 'black', 'white'], 'fridge');
  const body = finish === 'steel' ? { color: '#c7c9cc', roughness: 0.3, metalness: 0.85 } : finish === 'black' ? { color: '#1b1c1e', roughness: 0.25, metalness: 0.5 } : { color: '#f1f1ef', roughness: 0.3 };
  const handle = { color: finish === 'black' ? '#3a3b3e' : '#a5a8ad', roughness: 0.2, metalness: 0.9 };
  const H = Math.min(h, 1.85);
  const french = w > 0.75;
  return (
    <group>
      <Block size={[w, H, d - 0.03]} at={[0, H / 2, -0.015]} r={0.02} mat={body} />
      {french ? <>
        <Box size={[0.004, H * 0.62, 0.004]} at={[0, H * 0.69, d / 2 + 0.001]} mat={{ color: '#111' }} cast={false} />
        <Box size={[w * 0.96, 0.004, 0.004]} at={[0, H * 0.38, d / 2 + 0.001]} mat={{ color: '#111' }} cast={false} />
        {[-1, 1].map(s => <Box key={s} size={[0.018, H * 0.38, 0.03]} at={[s * 0.035, H * 0.69, d / 2 + 0.02]} mat={handle} />)}
        <Box size={[w * 0.5, 0.018, 0.03]} at={[0, H * 0.34, d / 2 + 0.02]} mat={handle} />
        <Box size={[0.1, 0.06, 0.005]} at={[-w * 0.22, H * 0.8, d / 2 + 0.003]} mat={{ color: '#0c0c0c', emissive: '#3aa0ff', emissiveIntensity: 0.4 }} cast={false} />
      </> : <>
        <Box size={[w * 0.96, 0.004, 0.004]} at={[0, H * 0.7, d / 2 + 0.001]} mat={{ color: '#111' }} cast={false} />
        <Box size={[0.018, H * 0.16, 0.03]} at={[w / 2 - 0.06, H * 0.8, d / 2 + 0.02]} mat={handle} />
        <Box size={[0.018, H * 0.35, 0.03]} at={[w / 2 - 0.06, H * 0.48, d / 2 + 0.02]} mat={handle} />
      </>}
    </group>
  );
}

function WC({ w, d }) {
  const china = { color: '#fbfbfa', roughness: 0.1, envMapIntensity: 1.2 };
  return (
    <group>
      <Block size={[w * 0.95, 0.7, 0.16]} at={[0, 0.55, -d / 2 + 0.08]} r={0.04} mat={china} />
      <Box size={[0.17, 0.09, 0.006]} at={[0, 0.78, -d / 2 + 0.163]} mat={{ color: '#d4d4d8', metalness: 0.9, roughness: 0.15 }} />
      <mesh position={[0, 0.2, 0.03]} scale={[w * 0.42, 1, d * 0.42]} castShadow receiveShadow><cylinderGeometry args={[1, 0.75, 0.4, 32]} /><meshStandardMaterial {...china} /></mesh>
      <mesh position={[0, 0.41, 0.04]} scale={[w * 0.45, 1, d * 0.44]} castShadow><cylinderGeometry args={[1, 1, 0.03, 32]} /><meshStandardMaterial {...china} /></mesh>
      <mesh position={[0, 0.43, 0.04]} scale={[w * 0.33, 1, d * 0.31]}><cylinderGeometry args={[1, 1, 0.005, 32]} /><meshStandardMaterial color="#b8d4dc" roughness={0.05} /></mesh>
    </group>
  );
}

function Shower({ w, d, h, v }) {
  const H = Math.min(h, 2.0);
  const glass = { color: '#d7ecf2', roughness: 0.02, metalness: 0.1, transparent: true, opacity: 0.22 };
  const chrome = { color: v.pick(['#d4d4d8', '#1f1f1f', '#b08d57'], 'tap'), roughness: 0.12, metalness: 1 };
  return (
    <group>
      <Block size={[w, 0.05, d]} at={[0, 0.025, 0]} r={0.01} mat={{ color: '#f2f2f0', roughness: 0.25 }} />
      <Cyl r={0.04} h={0.004} at={[w * 0.3, 0.052, d * 0.3]} mat={chrome} seg={16} cast={false} />
      <Box size={[w - 0.02, H - 0.05, 0.008]} at={[0, H / 2 + 0.025, d / 2 - 0.006]} mat={glass} cast={false} />
      <Box size={[0.008, H - 0.05, d - 0.02]} at={[w / 2 - 0.006, H / 2 + 0.025, 0]} mat={glass} cast={false} />
      <Box size={[w, 0.02, 0.02]} at={[0, H, d / 2 - 0.006]} mat={chrome} />
      <Box size={[0.02, H, 0.02]} at={[w / 2 - 0.006, H / 2, d / 2 - 0.006]} mat={chrome} />
      {/* rain head on an arm, a mixer and a hand shower */}
      <Cyl r={0.008} h={0.3} at={[-w * 0.1, H - 0.05, -d / 2 + 0.15]} rot={[Math.PI / 2, 0, 0]} mat={chrome} seg={8} />
      <Cyl r={0.11} h={0.012} at={[-w * 0.1, H - 0.06, -d / 2 + 0.3]} mat={chrome} seg={32} />
      <Cyl r={0.035} h={0.03} at={[-w * 0.1, 1.05, -d / 2 + 0.015]} rot={[Math.PI / 2, 0, 0]} mat={chrome} seg={16} />
      <Box size={[0.02, 0.06, 0.02]} at={[-w * 0.1, 1.09, -d / 2 + 0.035]} mat={chrome} />
      <Box size={[0.03, 0.18, 0.03]} at={[-w * 0.35, 1.2, -d / 2 + 0.03]} mat={chrome} />
    </group>
  );
}

function Basin({ w, d, v }) {
  const china = { color: '#fbfbfa', roughness: 0.1, envMapIntensity: 1.2 };
  const chrome = { color: v.pick(['#d4d4d8', '#1f1f1f', '#b08d57'], 'tap'), roughness: 0.12, metalness: 1 };
  const kind = v.pick(['pedestal', 'wall'], 'basin');
  return (
    <group>
      {kind === 'pedestal' && <Cyl r={0.09} r2={0.11} h={0.75} at={[0, 0.375, -d * 0.1]} mat={china} />}
      {kind === 'wall' && <Box size={[0.04, 0.2, 0.04]} at={[0, 0.65, -d / 2 + 0.03]} mat={chrome} />}
      <mesh position={[0, 0.82, 0.02]} scale={[w * 0.5, 1, d * 0.5]} castShadow><cylinderGeometry args={[1, 0.82, 0.14, 32]} /><meshStandardMaterial {...china} /></mesh>
      <mesh position={[0, 0.89, 0.04]} scale={[w * 0.38, 1, d * 0.36]}><cylinderGeometry args={[1, 1, 0.004, 32]} /><meshStandardMaterial color="#d9e6ea" roughness={0.05} /></mesh>
      <Cyl r={0.013} h={0.2} at={[0, 0.98, -d * 0.38]} mat={chrome} seg={10} />
      <Box size={[0.015, 0.015, 0.11]} at={[0, 1.07, -d * 0.33]} mat={chrome} />
      {/* a mirror above it */}
      {v.f('mirror') > 0.5
        ? <mesh position={[0, 1.5, -d / 2 + 0.01]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[Math.min(0.3, w * 0.55), Math.min(0.3, w * 0.55), 0.015, 40]} /><meshStandardMaterial color="#e3eef5" roughness={0.02} metalness={0.95} /></mesh>
        : <Box size={[Math.min(0.6, w * 1.05), 0.75, 0.015]} at={[0, 1.5, -d / 2 + 0.01]} mat={{ color: '#e3eef5', roughness: 0.02, metalness: 0.95 }} />}
    </group>
  );
}

function WashingMachine({ w, d, h }) {
  const H = Math.min(h, 0.85);
  return (
    <group>
      <Block size={[w, H, d]} at={[0, H / 2, 0]} r={0.02} mat={{ color: '#f4f4f2', roughness: 0.3 }} />
      <Box size={[w * 0.95, 0.1, 0.01]} at={[0, H - 0.07, d / 2 + 0.003]} mat={{ color: '#e5e5e3', roughness: 0.3 }} />
      <Cyl r={0.025} h={0.02} at={[w * 0.28, H - 0.07, d / 2 + 0.012]} rot={[Math.PI / 2, 0, 0]} mat={{ color: '#9ca3af', metalness: 0.8, roughness: 0.2 }} seg={16} />
      <mesh position={[0, H * 0.45, d / 2 + 0.01]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[w * 0.3, 0.025, 12, 40]} /><meshStandardMaterial color="#c9cbcf" metalness={0.85} roughness={0.2} /></mesh>
      <Cyl r={w * 0.28} h={0.01} at={[0, H * 0.45, d / 2 + 0.008]} rot={[Math.PI / 2, 0, 0]} mat={{ color: '#5b7a8c', roughness: 0.05, transparent: true, opacity: 0.7 }} seg={40} />
    </group>
  );
}

// --- outdoor --------------------------------------------------------------------------------------
function OutdoorChair({ w, d, v, m }) {
  const kind = v.roomPick(['rattan', 'teak', 'metal'], 'out');
  const rattan = useSurface('fabric', '#b08a5a', true);
  const frame = kind === 'rattan' ? rattan : kind === 'teak' ? m.wood : { color: '#2a2724', roughness: 0.4, metalness: 0.6 };
  return (
    <group>
      {kind === 'rattan'
        ? <>
          <Block size={[w * 0.95, 0.38, d * 0.9]} at={[0, 0.19, 0]} r={0.08} mat={frame} />
          <Block size={[w * 0.95, 0.45, 0.1]} at={[0, 0.55, -d * 0.4]} rot={[-0.15, 0, 0]} r={0.05} mat={frame} />
        </>
        : <>
          <Legs w={w} d={d} h={0.4} style={kind === 'teak' ? 'square' : 'metal'} wood={m.wood} metal={frame} inset={0.05} />
          {[0, 1, 2, 3].map(i => <Box key={i} size={[w * 0.9, 0.025, d * 0.18]} at={[0, 0.41, -d * 0.33 + i * d * 0.22]} mat={frame} />)}
          {[0, 1, 2].map(i => <Box key={`b${i}`} size={[w * 0.9, 0.06, 0.02]} at={[0, 0.55 + i * 0.12, -d / 2 + 0.05]} rot={[-0.12, 0, 0]} mat={frame} />)}
          {[-1, 1].map(s => <Box key={s} size={[0.035, 0.42, 0.035]} at={[s * (w / 2 - 0.04), 0.62, -d / 2 + 0.05]} mat={frame} />)}
        </>}
      <Block size={[w * 0.8, 0.07, d * 0.7]} at={[0, kind === 'rattan' ? 0.42 : 0.45, 0.04]} r={0.03} mat={m.accent} />
      <Block size={[w * 0.6, 0.3, 0.1]} at={[0, 0.65, -d * 0.28]} rot={[-0.2, 0, 0]} r={0.04} mat={m.fabric2} />
    </group>
  );
}

function OutdoorTable({ w, d, h, v, m }) {
  const H = Math.min(h, 0.6);
  return (
    <group>
      <Cyl r={Math.min(w, d) / 2} h={0.03} at={[0, H - 0.015, 0]} mat={v.roomPick(['teak', 'stone'], 'ot') === 'teak' ? m.wood : { color: '#d8d3ca', roughness: 0.6 }} seg={36} />
      {[0, 1, 2].map(i => <Cyl key={i} r={0.012} h={H} at={[Math.cos(i * 2.1) * w * 0.3, H / 2, Math.sin(i * 2.1) * w * 0.3]} rot={[Math.sin(i * 2.1) * 0.15, 0, -Math.cos(i * 2.1) * 0.15]} mat={{ color: '#2a2724', metalness: 0.6, roughness: 0.4 }} seg={8} />)}
      <Decor at={[0, H, 0]} seed={v.seed} kind="plant" />
    </group>
  );
}

function Planter({ w, d, v }) {
  const pot = v.pick([{ color: '#8f857a', roughness: 0.9 }, { color: '#b0603f', roughness: 0.85 }, { color: '#2f2f31', roughness: 0.6 }, { color: '#e7e1d6', roughness: 0.7 }], 'pot');
  const leaves = useMemo(() => Array.from({ length: Math.round(w * 26) }, (_, i) => ({
    x: (frac(v.seed, `x${i}`) - 0.5) * w * 0.85, z: (frac(v.seed, `z${i}`) - 0.5) * d * 0.7,
    y: 0.5 + frac(v.seed, `y${i}`) * 0.35, s: 0.06 + frac(v.seed, `s${i}`) * 0.07, tall: frac(v.seed, `t${i}`) > 0.7,
    c: ['#3f6b35', '#4f7d3f', '#365e2e', '#5a8a46', '#6f9a52'][i % 5],
  })), [w, d, v.seed]);
  const flowers = v.f('flowers') > 0.5 ? v.pick(['#e3566b', '#f2c14e', '#f5f5f5', '#9b6bc9'], 'flower') : null;
  return (
    <group>
      <Block size={[w, 0.45, d]} at={[0, 0.225, 0]} r={0.02} mat={pot} />
      <Box size={[w - 0.04, 0.02, d - 0.04]} at={[0, 0.455, 0]} mat={{ color: "#3b2a1e", roughness: 1 }} cast={false} />
      {leaves.map((l, i) => (
        <mesh key={i} position={[l.x, l.y, l.z]} scale={l.tall ? [l.s * 0.5, l.s * 3, l.s * 0.5] : [l.s, l.s * 1.3, l.s]} castShadow>
          <icosahedronGeometry args={[1, 1]} /><meshStandardMaterial color={l.c} roughness={0.75} />
        </mesh>
      ))}
      {flowers && leaves.filter((_, i) => i % 4 === 0).map((l, i) => (
        <mesh key={`f${i}`} position={[l.x, l.y + l.s * 1.2, l.z]}><sphereGeometry args={[0.028, 8, 6]} /><meshStandardMaterial color={flowers} roughness={0.6} /></mesh>
      ))}
    </group>
  );
}

function Swing({ w, d, h, v, m }) {
  const H = Math.min(h, 2.1);
  const frame = { color: '#2a2724', roughness: 0.45, metalness: 0.6 };
  return (
    <group>
      {[-1, 1].map(s => <group key={s}>
        <Box size={[0.05, H, 0.05]} at={[s * w * 0.48, H / 2, -d * 0.3]} rot={[0.18, 0, 0]} mat={frame} />
        <Box size={[0.05, H, 0.05]} at={[s * w * 0.48, H / 2, d * 0.3]} rot={[-0.18, 0, 0]} mat={frame} />
      </group>)}
      <Box size={[w, 0.06, 0.06]} at={[0, H - 0.02, 0]} mat={frame} />
      {[-1, 1].map(s => <Cyl key={s} r={0.006} h={H - 0.55} at={[s * w * 0.33, (H + 0.5) / 2, 0]} mat={{ color: '#c9b48a', roughness: 0.9 }} seg={6} />)}
      <Block size={[w * 0.72, 0.05, d * 0.5]} at={[0, 0.48, 0]} r={0.015} mat={m.wood} />
      <Block size={[w * 0.72, 0.3, 0.04]} at={[0, 0.65, -d * 0.24]} rot={[-0.15, 0, 0]} r={0.015} mat={m.wood} />
      <Block size={[w * 0.66, 0.07, d * 0.42]} at={[0, 0.54, 0.01]} r={0.03} mat={m.accent} />
      <Block size={[0.36, 0.3, 0.1]} at={[-w * 0.18, 0.7, -d * 0.14]} rot={[-0.25, 0.15, 0]} r={0.05} mat={m.fabric} />
    </group>
  );
}

// --- the table of models --------------------------------------------------------------------------
const MODELS = {
  furniture_bed: Bed, furniture_bed_queen: Bed, furniture_bed_single: Bed,
  furniture_bedside: Bedside, furniture_dresser: Dresser,
  furniture_wardrobe2: Wardrobe, furniture_wardrobe3: Wardrobe, furniture_wardrobe: Wardrobe,
  furniture_wardrobe_sliding: (p) => <Wardrobe {...p} sliding />,
  furniture_sofa: Sofa, furniture_sofa2: Sofa, furniture_armchair: Armchair,
  furniture_coffee_table: CoffeeTable, furniture_tv_unit: TVUnit, furniture_tv: WallTV,
  furniture_sideboard: Sideboard, furniture_bookshelf: Bookshelf,
  furniture_table: DiningTable, furniture_dining4: DiningTable, furniture_dining8: DiningTable, furniture_dining_round: (p) => <DiningTable {...p} round />,
  furniture_chair: DiningChair, furniture_desk: Desk, furniture_office_chair: OfficeChair,
  furniture_fridge: Fridge, furniture_fridge_single: Fridge, furniture_wc: WC, furniture_shower: Shower,
  furniture_basin: Basin, furniture_washing_machine: WashingMachine,
  furniture_outdoor_chair: OutdoorChair, furniture_outdoor_table: OutdoorTable, furniture_planter: Planter, furniture_swing: Swing,
};
export const DETAILED_TYPES = new Set(Object.keys(MODELS));

/** A placed piece drawn in detail, in its room's scheme. `roomSeed` is the id of the room it stands in. */
export function DetailedFurniture({ el, item, roomSeed }) {
  const Model = MODELS[el.type];
  const v = useVariant(el, roomSeed);
  const m = useMats(v.s);
  if (!Model) return null;
  // a low table in front of a sofa is drawn as a coffee table, whatever it was placed as
  const w = (el.width || (item?.w || 1) * 20) * 0.05;
  const d = (el.height || (item?.d || 0.6) * 20) * 0.05;
  const h = el.h3d || item?.h || 0.8;
  const rad = ((el.angle || 0) * Math.PI) / 180;
  const cx = (el.left || 0) * 0.05 + (w / 2) * Math.cos(rad);
  const cz = (el.top || 0) * 0.05 + (w / 2) * Math.sin(rad);
  const Draw = el.type === 'furniture_table' && Math.min(w, d) < 0.75 && Math.max(w, d) < 1.3 ? CoffeeTable : Model;
  return (
    <group position={[cx, 0, cz]} rotation={[0, -rad, 0]}>
      <Draw w={w} d={d} h={h} v={v} m={m} />
    </group>
  );
}
