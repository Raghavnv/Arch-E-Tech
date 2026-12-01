import { useMemo } from 'react';
import * as THREE from 'three';
import { RoundedBox } from '@react-three/drei';
import { partsOf } from '../utils/furnitureCatalog';
import { useSharedPBR } from '../utils/pbr';

/*
 * Furniture in 3D that reads as furniture: rounded edges and cushions instead of hard boxes, and
 * real surfaces (oak and walnut veneer, linen and leather weave, granite and marble tops) from the
 * photographed texture sets. Every piece still takes its size from the plan and its colours from the
 * catalogue or the room's style, so recolouring keeps working.
 */

// --- surfaces ------------------------------------------------------------------------------------
const FABRICS = new Set(['#5b6b94', '#7d8bb0', '#d6cfc2', '#6d7ca6', '#64748b', '#e2e8f0', '#a16207', '#b45309', '#d97706', '#f4f4f2', '#f8fafc']);

/** What a catalogue colour is made of: 'wood' (light oak or dark walnut), 'fabric', 'metal', 'glass' or 'paint'. */
export function surfaceOf(hex = '#888888') {
  const h = hex.toLowerCase();
  if (FABRICS.has(h)) return 'fabric';
  const c = new THREE.Color(h);
  const hsl = {};
  c.getHSL(hsl);
  if (hsl.h >= 0.03 && hsl.h <= 0.12 && hsl.s > 0.25 && hsl.l > 0.1 && hsl.l < 0.72) return hsl.l > 0.42 ? 'oak' : 'walnut';
  if (h === '#cbd5e1' || h === '#d4d4d8' || h === '#94a3b8') return 'metal';
  return 'paint';
}

/** Material props for a surface kind in a colour (a style's recolour wins over the wood photo). */
export function useSurface(kind, color, recoloured = false) {
  const oak = useSharedPBR('oak_veneer_01', 1, 1);
  const walnut = useSharedPBR('walnut_veneer', 1, 1);
  const linen = useSharedPBR('rough_linen', 3, 3);
  const leather = useSharedPBR('brown_leather', 2, 2);
  return useMemo(() => {
    if ((kind === 'oak' || kind === 'walnut') && !recoloured) {
      const set = kind === 'oak' ? oak : walnut;
      return set ? { ...set, color: '#ffffff', roughness: 0.9, envMapIntensity: 0.6 } : { color, roughness: 0.6 };
    }
    if (kind === 'oak' || kind === 'walnut') return { color, roughness: 0.55, normalMap: (kind === 'oak' ? oak : walnut)?.normalMap, normalScale: new THREE.Vector2(0.4, 0.4) };
    if (kind === 'fabric') return { color, roughness: 1, normalMap: linen?.normalMap, roughnessMap: linen?.roughnessMap, normalScale: new THREE.Vector2(0.9, 0.9), envMapIntensity: 0.4 };
    if (kind === 'leather') return { color, roughness: 0.7, normalMap: leather?.normalMap, roughnessMap: leather?.roughnessMap, normalScale: new THREE.Vector2(0.6, 0.6) };
    if (kind === 'metal') return { color, roughness: 0.25, metalness: 0.9 };
    if (kind === 'glass') return { color, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.35 };
    return { color, roughness: 0.45, envMapIntensity: 0.7 };            // lacquer, laminate, ceramic
  }, [kind, color, recoloured, oak, walnut, linen, leather]);
}

/** A rounded block. `r` is the corner radius in metres (kept inside the block's size). */
export function Block({ size: [w, h, d], at = [0, 0, 0], r = 0.02, rot, mat, cast = true }) {
  const radius = Math.max(0.001, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
  return (
    <RoundedBox args={[Math.max(0.005, w), Math.max(0.005, h), Math.max(0.005, d)]} radius={radius} smoothness={3}
      position={at} rotation={rot} castShadow={cast} receiveShadow>
      <meshStandardMaterial {...mat} />
    </RoundedBox>
  );
}

export function Leg({ at, h, r = 0.025, mat, taper = 0.7 }) {
  return (
    <mesh position={[at[0], h / 2, at[1]]} castShadow>
      <cylinderGeometry args={[r * taper, r, h, 12]} />
      <meshStandardMaterial {...mat} />
    </mesh>
  );
}

// --- the built-in pieces -----------------------------------------------------------------------------
function Bed({ w, d }) {
  const frame = useSurface('walnut', '#5b3a29');
  const sheet = useSurface('fabric', '#f3f1ec');
  const duvet = useSurface('fabric', '#8796ab');
  const head = useSurface('fabric', '#6e6458');
  const pillow = useSurface('fabric', '#fbfaf7');
  return (
    <group>
      <Block size={[w, 0.28, d]} at={[0, 0.2, 0]} r={0.03} mat={frame} />
      {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z], i) => <Leg key={i} at={[x * (w / 2 - 0.08), z * (d / 2 - 0.08)]} h={0.08} r={0.03} mat={frame} />)}
      <Block size={[w * 0.95, 0.24, d * 0.95]} at={[0, 0.46, 0.01]} r={0.07} mat={sheet} />
      {/* duvet folded back a little at the head */}
      <Block size={[w * 0.98, 0.07, d * 0.66]} at={[0, 0.6, d * 0.15]} r={0.035} mat={duvet} />
      <Block size={[w * 0.99, 0.05, 0.22]} at={[0, 0.615, -d * 0.2]} r={0.025} mat={duvet} />
      {/* upholstered headboard */}
      <Block size={[w * 1.04, 1.05, 0.1]} at={[0, 0.62, -d / 2 + 0.02]} r={0.04} mat={head} />
      {[-1, 1].map(s => (
        <Block key={s} size={[Math.min(0.7, w * 0.42), 0.13, 0.44]} at={[s * w * 0.23, 0.64, -d * 0.34]} rot={[-0.22, 0, 0]} r={0.05} mat={pillow} />
      ))}
    </group>
  );
}

function Sofa({ w, d }) {
  const body = useSurface('fabric', '#59627a');
  const cushion = useSurface('fabric', '#6b7690');
  const legs = useSurface('walnut', '#3b2a1f');
  const throwPillow = useSurface('fabric', '#c79a57');
  const arm = Math.min(0.2, w * 0.09);
  const n = w > 2.2 ? 3 : 2;
  const cw = (w - arm * 2) / n;
  return (
    <group>
      <Block size={[w, 0.26, d * 0.92]} at={[0, 0.25, 0.01]} r={0.04} mat={body} />
      <Block size={[w, 0.55, d * 0.22]} at={[0, 0.62, -d * 0.36]} r={0.06} mat={body} />
      {[-1, 1].map(s => <Block key={s} size={[arm, 0.36, d * 0.92]} at={[s * (w / 2 - arm / 2), 0.48, 0.01]} r={0.07} mat={body} />)}
      {Array.from({ length: n }).map((_, i) => {
        const x = -w / 2 + arm + cw * (i + 0.5);
        return (
          <group key={i}>
            <Block size={[cw - 0.02, 0.16, d * 0.62]} at={[x, 0.46, d * 0.08]} r={0.06} mat={cushion} />
            <Block size={[cw - 0.04, 0.42, 0.18]} at={[x, 0.7, -d * 0.2]} rot={[-0.16, 0, 0]} r={0.08} mat={cushion} />
          </group>
        );
      })}
      {[-1, 1].map(s => <Block key={`p${s}`} size={[0.4, 0.38, 0.13]} at={[s * (w / 2 - arm - 0.28), 0.72, -d * 0.08]} rot={[-0.25, s * 0.25, 0]} r={0.06} mat={throwPillow} />)}
      {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z], i) => <Leg key={i} at={[x * (w / 2 - 0.08), z * (d * 0.4)]} h={0.12} r={0.022} mat={legs} />)}
    </group>
  );
}

function Table({ w, d }) {
  const top = useSurface('oak', '#b98a5b');
  const legs = useSurface('walnut', '#3b2a1f');
  const low = Math.min(w, d) < 0.75 && Math.max(w, d) < 1.3;          // a coffee table in front of a sofa
  const h = low ? 0.42 : 0.75;
  return (
    <group>
      <Block size={[w, 0.045, d]} at={[0, h - 0.022, 0]} r={0.012} mat={top} />
      <Block size={[w * 0.86, 0.06, d * 0.82]} at={[0, h - 0.075, 0]} r={0.006} mat={legs} />
      {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z], i) => <Leg key={i} at={[x * (w / 2 - 0.07), z * (d / 2 - 0.07)]} h={h - 0.05} r={0.03} mat={legs} />)}
    </group>
  );
}

function Armchair({ w, d }) {
  const body = useSurface('fabric', '#2f6574');
  const seat = useSurface('fabric', '#4a8fa3');
  const legs = useSurface('oak', '#b98a5b');
  return (
    <group>
      <Block size={[w, 0.22, d * 0.9]} at={[0, 0.28, 0]} r={0.05} mat={body} />
      <Block size={[w * 0.72, 0.14, d * 0.7]} at={[0, 0.44, d * 0.05]} r={0.06} mat={seat} />
      <Block size={[w, 0.5, d * 0.16]} at={[0, 0.62, -d * 0.38]} rot={[-0.12, 0, 0]} r={0.06} mat={body} />
      {[-1, 1].map(s => <Block key={s} size={[w * 0.14, 0.26, d * 0.86]} at={[s * (w / 2 - w * 0.07), 0.48, 0]} r={0.06} mat={body} />)}
      {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z], i) => <Leg key={i} at={[x * (w / 2 - 0.07), z * (d * 0.38)]} h={0.17} r={0.022} mat={legs} />)}
    </group>
  );
}

function Bathtub({ w, d }) {
  const enamel = { color: '#fbfbfa', roughness: 0.12, envMapIntensity: 1.2 };
  const water = { color: '#a9cfe0', roughness: 0.02, metalness: 0.1, transparent: true, opacity: 0.75 };
  const chrome = { color: '#d4d4d8', roughness: 0.1, metalness: 1 };
  return (
    <group>
      <Block size={[w, 0.56, d]} at={[0, 0.28, 0]} r={0.08} mat={enamel} />
      <Block size={[w - 0.16, 0.02, d - 0.16]} at={[0, 0.5, 0]} r={0.008} mat={water} cast={false} />
      <mesh position={[-w * 0.42, 0.7, 0]} castShadow><cylinderGeometry args={[0.016, 0.02, 0.26, 12]} /><meshStandardMaterial {...chrome} /></mesh>
      <mesh position={[-w * 0.38, 0.82, 0]} rotation={[0, 0, Math.PI / 2]} castShadow><cylinderGeometry args={[0.013, 0.013, 0.12, 12]} /><meshStandardMaterial {...chrome} /></mesh>
    </group>
  );
}

function Vanity({ w, d }) {
  const cab = useSurface('walnut', '#6b5d52');
  const stone = { color: '#efedea', roughness: 0.18, envMapIntensity: 1 };
  const chrome = { color: '#d4d4d8', roughness: 0.1, metalness: 1 };
  return (
    <group>
      <Block size={[w, 0.6, d]} at={[0, 0.46, 0]} r={0.01} mat={cab} />
      <mesh position={[0, 0.46, d / 2 + 0.002]}><boxGeometry args={[0.004, 0.56, 0.004]} /><meshStandardMaterial color="#2b211b" /></mesh>
      <Block size={[w * 1.02, 0.04, d * 1.02]} at={[0, 0.78, 0]} r={0.008} mat={stone} />
      <mesh position={[0, 0.83, d * 0.05]} castShadow><cylinderGeometry args={[Math.min(w, d) * 0.3, Math.min(w, d) * 0.22, 0.1, 32]} /><meshStandardMaterial color="#ffffff" roughness={0.08} /></mesh>
      <mesh position={[0, 0.92, -d * 0.32]} castShadow><cylinderGeometry args={[0.014, 0.016, 0.22, 12]} /><meshStandardMaterial {...chrome} /></mesh>
      <Block size={[w * 0.8, 0.75, 0.025]} at={[0, 1.4, -d / 2 + 0.015]} r={0.01} mat={{ color: '#e3eef5', roughness: 0.02, metalness: 0.95 }} cast={false} />
    </group>
  );
}

function Kitchen({ w, d, fittings = 'both' }) {
  const fronts = useSurface('paint', '#e9e4dc');
  const granite = useSharedPBR('granite_tile', 2, 1);
  const top = granite ? { ...granite, color: '#ffffff', roughness: 0.8, envMapIntensity: 1 } : { color: '#44403c', roughness: 0.25 };
  const steel = { color: '#c9cbcf', roughness: 0.25, metalness: 0.95 };
  const long = w >= d;
  const run = long ? w : d, deep = long ? d : w;
  const doors = Math.max(1, Math.round(run / 0.6));
  return (
    <group rotation={[0, long ? 0 : Math.PI / 2, 0]}>
      <Block size={[run, 0.1, deep * 0.9]} at={[0, 0.05, -deep * 0.04]} r={0.005} mat={{ color: '#2b2b2b', roughness: 0.8 }} />
      <Block size={[run, 0.76, deep]} at={[0, 0.48, 0]} r={0.008} mat={fronts} />
      {/* door joints and handles */}
      {Array.from({ length: doors - 1 }).map((_, i) => (
        <mesh key={i} position={[-run / 2 + (run / doors) * (i + 1), 0.48, deep / 2 + 0.002]}><boxGeometry args={[0.004, 0.72, 0.004]} /><meshStandardMaterial color="#9b958c" /></mesh>
      ))}
      {Array.from({ length: doors }).map((_, i) => (
        <mesh key={`h${i}`} position={[-run / 2 + (run / doors) * (i + 0.5), 0.8, deep / 2 + 0.015]} castShadow><boxGeometry args={[0.16, 0.012, 0.02]} /><meshStandardMaterial {...steel} /></mesh>
      ))}
      <Block size={[run * 1.01, 0.04, deep * 1.03]} at={[0, 0.88, 0]} r={0.006} mat={top} />
      {/* one kitchen has one sink and one hob: a second run or an island is plain worktop */}
      {(fittings === 'both' || fittings === 'sink') && <>
        <Block size={[Math.min(0.7, run * 0.25), 0.01, deep * 0.6]} at={[run * 0.22, 0.903, 0]} r={0.004} mat={steel} cast={false} />
        <Block size={[Math.min(0.6, run * 0.21), 0.012, deep * 0.48]} at={[run * 0.22, 0.906, 0]} r={0.03} mat={{ color: '#5d6066', roughness: 0.35, metalness: 0.9 }} cast={false} />
        <mesh position={[run * 0.22, 1.05, -deep * 0.38]} castShadow><cylinderGeometry args={[0.014, 0.016, 0.3, 10]} /><meshStandardMaterial {...steel} /></mesh>
      </>}
      {(fittings === 'both' || fittings === 'hob') && <>
        <Block size={[Math.min(0.75, run * 0.27), 0.012, deep * 0.62]} at={[-run * 0.22, 0.905, 0]} r={0.004} mat={{ color: '#111214', roughness: 0.08, envMapIntensity: 1.2 }} cast={false} />
        {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z], i) => (
          <mesh key={`b${i}`} position={[-run * 0.22 + x * Math.min(0.17, run * 0.06), 0.915, z * deep * 0.15]}><torusGeometry args={[0.055, 0.008, 6, 20]} /><meshStandardMaterial color="#3a3a3a" roughness={0.4} /></mesh>
        ))}
      </>}
    </group>
  );
}

function Plant({ w, d }) {
  const r = Math.min(w, d) / 2;
  const leaves = useMemo(() => Array.from({ length: 30 }, (_, i) => {
    const a = i * 2.39996, ring = 0.2 + ((i * 7) % 10) / 14;
    return { pos: [Math.cos(a) * r * ring, 0.5 + ((i * 5) % 9) * 0.07 + (1 - ring) * 0.15, Math.sin(a) * r * ring], s: 0.09 + (i % 4) * 0.025, c: ['#3f6b35', '#4f7d3f', '#365e2e', '#5a8a46'][i % 4] };
  }), [r]);
  return (
    <group>
      <mesh position={[0, 0.2, 0]} castShadow receiveShadow><cylinderGeometry args={[r * 0.75, r * 0.55, 0.4, 24]} /><meshStandardMaterial color="#b0603f" roughness={0.85} /></mesh>
      <mesh position={[0, 0.39, 0]}><cylinderGeometry args={[r * 0.72, r * 0.72, 0.02, 24]} /><meshStandardMaterial color="#3b2a1e" roughness={1} /></mesh>
      {leaves.map((l, i) => (
        <mesh key={i} position={l.pos} scale={[l.s, l.s * 1.5, l.s]} castShadow><icosahedronGeometry args={[1, 1]} /><meshStandardMaterial color={l.c} roughness={0.75} /></mesh>
      ))}
    </group>
  );
}

const BUILTIN = { furniture_bed: Bed, furniture_sofa: Sofa, furniture_table: Table, furniture_armchair: Armchair,
  furniture_bathtub: Bathtub, furniture_vanity: Vanity, furniture_kitchen: Kitchen, furniture_plant: Plant };

/** A placed built-in piece (one of the seven originals), or null for any other type. */
export function BuiltinFurniture({ el, fittings }) {
  const Piece = BUILTIN[el.type];
  if (!Piece) return null;
  const w = (el.width || 80) * 0.05, d = (el.height || 50) * 0.05;
  const rad = ((el.angle || 0) * Math.PI) / 180;
  const cx = (el.left || 0) * 0.05 + (w / 2) * Math.cos(rad);
  const cz = (el.top || 0) * 0.05 + (w / 2) * Math.sin(rad);
  return (
    <group position={[cx, 0, cz]} rotation={[0, -rad, 0]}>
      <Piece w={w} d={d} fittings={fittings} />
    </group>
  );
}

// --- every catalogue piece ----------------------------------------------------------------------
function Part({ p, color, recoloured, gloss }) {
  const kind = p.glass ? 'glass' : surfaceOf(color);
  const mat = useSurface(kind, color, recoloured);
  const m = gloss != null ? { ...mat, roughness: gloss } : mat;
  if (p.s === 'c') {
    if (p.axis === 'z') {
      return <mesh position={[p.cx, p.y0 + p.sh / 2, p.cz]} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[Math.min(p.sw, p.sh) / 2, Math.min(p.sw, p.sh) / 2, Math.max(0.01, p.sd), 28]} /><meshStandardMaterial {...m} /></mesh>;
    }
    const r = Math.max(0.005, Math.min(p.sw, p.sd) / 2);
    return <mesh position={[p.cx, p.y0 + p.sh / 2, p.cz]} castShadow receiveShadow>
      <cylinderGeometry args={[r, r, Math.max(0.005, p.sh), 28]} /><meshStandardMaterial {...m} /></mesh>;
  }
  // soft things get round corners, hard things a slight bevel
  const soft = kind === 'fabric' || kind === 'leather';
  const small = Math.min(p.sw, p.sh, p.sd);
  return <Block size={[p.sw, p.sh, p.sd]} at={[p.cx, p.y0 + p.sh / 2, p.cz]} r={soft ? small * 0.35 : Math.min(0.012, small * 0.15)} mat={m} cast={!p.glass} />;
}

/** Any catalogue piece from its parts, at the element's real size, with real surfaces. */
export function CatalogPiece({ el, item }) {
  const w = (el.width || item.w * 20) * 0.05;
  const d = (el.height || item.d * 20) * 0.05;
  const h = el.h3d || item.h;
  const rad = ((el.angle || 0) * Math.PI) / 180;
  const cx = (el.left || 0) * 0.05 + (w / 2) * Math.cos(rad);
  const cz = (el.top || 0) * 0.05 + (w / 2) * Math.sin(rad);
  return (
    <group position={[cx, 0, cz]} rotation={[0, -rad, 0]}>
      {partsOf(item, w, d, h).map((p, i) => {
        const own = el.colors?.[i] || (el.color && i === 0 ? el.color : null);
        return <Part key={i} p={p} color={own || p.c} recoloured={!!own} gloss={el.gloss?.[i]} />;
      })}
    </group>
  );
}
