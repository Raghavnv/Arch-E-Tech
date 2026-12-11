import { useState, useEffect, useRef, useMemo, useCallback, createContext, useContext } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, Grid, PointerLockControls, Html, Sky } from '@react-three/drei';
import SafeEnvironment from './SafeEnvironment';
import * as SunCalc from 'suncalc';
import { Eye, Layers, Compass, Maximize2, X } from 'lucide-react';
import { useWallMaterial } from '../utils/wallTexture';
import { formatArea } from '../utils/units';
import { catalogItem, partsOf } from '../utils/furnitureCatalog';
import { footprint, slabPieces, outline, roofRects } from '../utils/roofShape';
import { RoomCeiling, RoomLight } from './Ceilings';
import { FLOOR_BY_ID, floorTexture3D } from '../utils/floorFinishes';
import { panelLayout, PANEL_SIZE } from '../utils/solar';
import Garden3D from './Garden3D';
import { BuiltinFurniture, CatalogPiece } from './Furniture3D';
import { DetailedFurniture, DETAILED_TYPES } from './FurnitureModels';
import { kitchenFittings } from '../utils/kitchenFittings';
import StillRender from './StillRender';
const BUILTIN_TYPES = { furniture_bed: 1, furniture_sofa: 1, furniture_table: 1, furniture_armchair: 1, furniture_bathtub: 1, furniture_vanity: 1, furniture_kitchen: 1, furniture_plant: 1 };
import PostFX from './PostFX';
import { usePBR, useSharedPBR, floorPBR, preloadPBR } from '../utils/pbr';

const SCALE = 0.05; // 1 unit in 2D (px) = 0.05m in 3D (e.g. 100px = 5m)
const WALL_HEIGHT = 3.0; // 3 meters
const DOOR_HEIGHT = 2.2;
const WINDOW_SILL_HEIGHT = 0.9;
const WINDOW_HEADER_HEIGHT = 2.2;
const PLAYER_HEIGHT = 1.7;
const FLOOR_TO_FLOOR = 3.2;   // storey height: 3.0 m walls + 0.2 m slab
const GARAGE_HEIGHT = 2.5;    // a basement garage door's opening
// floor 1 is the ground; the basement is floor -1, one storey below it
const levelY = (level) => (level > 0 ? level - 1 : level) * FLOOR_TO_FLOOR;
const RAIL_HEIGHT = 1.05;
const PLAYER_RADIUS = 0.45;

// =================================================================
// 1. SMART WALL & OPENINGS SEGMENTATION
// =================================================================

/**
 * Computes wall segments with physical openings (doors/windows cutouts).
 * Returns solid wall segments (with headers/sills) and physical door/window frames.
 */
function useProcessedArchitecture(elements) {
  return useMemo(() => processArchitecture(elements), [elements]);
}

function processArchitecture(elements) {
  return (() => {
    const walls = elements.filter(el => el && el.type === 'wall');
    const doors = elements.filter(el => el && el.type === 'door');
    const windows = elements.filter(el => el && el.type === 'window');
    const furniture = elements.filter(el => el && el.type && el.type.startsWith('furniture_'));
    // the top floor's stairs only mark where the flight arrives: they cut the slab, nothing is built
    const stairs = elements.filter(el => el && el.type === 'stairs' && !el.arrival);
    const stairHoles = elements.filter(el => el && el.type === 'stairs');
    const railings = elements.filter(el => el && el.type === 'railing');

    // Calculate overall bounding box for Foundation and Roof
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;

    const wallData = walls.map((w, index) => {
      const length = (w.width || 100) * SCALE;
      const depth = Math.max((w.height || 8) * SCALE, 0.2);
      const angle = w.angle || 0;
      const rad = (angle * Math.PI) / 180;
      
      const x0 = (w.left || 0) * SCALE;
      const z0 = (w.top || 0) * SCALE;
      const ux = Math.cos(rad);
      const uz = Math.sin(rad);
      const nx = -uz;
      const nz = ux;
      
      const x1 = x0 + length * ux;
      const z1 = z0 + length * uz;

      minX = Math.min(minX, x0, x1);
      maxX = Math.max(maxX, x0, x1);
      minZ = Math.min(minZ, z0, z1);
      maxZ = Math.max(maxZ, z0, z1);

      return {
        id: w.id || `wall_${index}`,
        raw: w,
        length,
        depth,
        angle,
        rad,
        x0, z0,
        x1, z1,
        ux, uz,
        nx, nz,
        material: w.material,
        isColor: w.isColor,
        sides: w.sides || null,
        openings: []
      };
    });

    const claimedOpenings = new Set();

    // Associate doors and windows with the closest collinear wall
    wallData.forEach(wall => {
      [...doors, ...windows].forEach(op => {
        if (claimedOpenings.has(op.id)) return;

        const opLen = (op.width || 60) * SCALE;
        const opRad = ((op.angle || 0) * Math.PI) / 180;
        const opX = (op.left || 0) * SCALE + (opLen / 2) * Math.cos(opRad);
        const opZ = (op.top || 0) * SCALE + (opLen / 2) * Math.sin(opRad);

        // Vector from wall start to opening center
        const vx = opX - wall.x0;
        const vz = opZ - wall.z0;

        // Projection along wall direction
        const s = vx * wall.ux + vz * wall.uz;
        // Perpendicular distance to wall line
        const perpDist = Math.abs(vx * wall.nx + vz * wall.nz);

        // Check angle alignment (within 30 deg or 180 +/- 30 deg)
        let angleDiff = Math.abs(((op.angle || 0) - wall.angle) % 180);
        if (angleDiff > 90) angleDiff = 180 - angleDiff;

        if (perpDist < 0.8 && s >= 0 && s <= wall.length && angleDiff < 35) {
          claimedOpenings.add(op.id);
          const halfW = opLen / 2;
          const start = Math.max(0, s - halfW);
          const end = Math.min(wall.length, s + halfW);
          if (end - start > 0.1) {
            wall.openings.push({
              id: op.id,
              type: op.type,
              start,
              end,
              center: s,
              width: end - start,
              raw: op
            });
          }
        }
      });

      // Sort openings from wall start to end
      wall.openings.sort((a, b) => a.start - b.start);
    });

    // Unclaimed openings (standalone doors/windows not directly placed on a wall)
    const standaloneOpenings = [...doors, ...windows].filter(op => !claimedOpenings.has(op.id));

    // Collision line segments for Walkthrough Player (doors are open passages!)
    const collisionSegments = [];

    wallData.forEach(wall => {
      let currentPos = 0;
      // only doorways are gaps: you can't walk out through a window
      wall.openings.filter(op => op.type === 'door').forEach(op => {
        if (op.start > currentPos + 0.1) {
          // Solid wall segment
          const s0 = currentPos;
          const s1 = op.start;
          collisionSegments.push({
            x0: wall.x0 + s0 * wall.ux,
            z0: wall.z0 + s0 * wall.uz,
            x1: wall.x0 + s1 * wall.ux,
            z1: wall.z0 + s1 * wall.uz,
            depth: wall.depth
          });
        }
        currentPos = Math.max(currentPos, op.end);
      });

      if (currentPos < wall.length - 0.1) {
        collisionSegments.push({
          x0: wall.x0 + currentPos * wall.ux,
          z0: wall.z0 + currentPos * wall.uz,
          x1: wall.x0 + wall.length * wall.ux,
          z1: wall.z0 + wall.length * wall.uz,
          depth: wall.depth
        });
      }
    });

    // railings stop the walkthrough too
    railings.forEach(r => {
      const a = ((r.angle || 0) * Math.PI) / 180, L = (r.width || 0) * SCALE;
      const x0 = (r.left || 0) * SCALE, z0 = (r.top || 0) * SCALE;
      collisionSegments.push({ x0, z0, x1: x0 + L * Math.cos(a), z1: z0 + L * Math.sin(a), depth: 0.1 });
    });

    // Bounding dimensions for slab/roof
    const hasBounds = isFinite(minX) && isFinite(maxX);
    const bounds = hasBounds ? {
      minX, maxX, minZ, maxZ,
      width: Math.max(maxX - minX, 10),
      depth: Math.max(maxZ - minZ, 10),
      centerX: (minX + maxX) / 2,
      centerZ: (minZ + maxZ) / 2
    } : {
      minX: -10, maxX: 10, minZ: -10, maxZ: 10,
      width: 20, depth: 20,
      centerX: 0, centerZ: 0
    };

    return {
      wallData,
      standaloneOpenings,
      furniture,
      stairs,
      stairHoles,
      railings,
      collisionSegments,
      bounds
    };
  })();
}

// =================================================================
// 2. TEXTURE & MATERIAL LOADER HELPER
// =================================================================

/**
 * Renders a <meshStandardMaterial> from the props object returned by useWallMaterial.
 * This ensures each mesh gets its own material instance.
 */
const TILE_PER_M = 1;          // face finishes get their texture per metre; UVs are in metres

function WallMaterial({ matProps, grain = 'stucco' }) {
  const { key, ...props } = matProps;
  // painted walls get real plaster bumps, so light rakes across them: a sand-faced render on the wall
  // body (what the outside of the house shows), smooth trowelled plaster where a room's paint goes
  const fine = useSharedPBR('white_plaster_02', 0.5, 0.5);
  const stucco = useSharedPBR('white_stucco', 2, 1);
  const set = grain === 'fine' ? fine : stucco;
  if (!props.map && set?.normalMap) {
    return <meshStandardMaterial key={`${key}-${grain}`} {...props} normalMap={set.normalMap} roughnessMap={set.roughnessMap}
      normalScale={grain === 'fine' ? [0.25, 0.25] : [0.45, 0.45]} roughness={1} />;
  }
  return <meshStandardMaterial key={key} {...props} />;
}

// =================================================================
// 3. ARCHITECTURAL WALL WITH REAL DOOR/WINDOW OPENINGS
// =================================================================

// whether the scene is lit by day: at night the glass glows with the rooms' lights behind it
const DayContext = createContext(true);
/** The front elevation's choices (roof colour, railings …) for the parts of the house that use them. */
export const FacadeContext = createContext(null);
// doors can be hidden (walking through, everything in view); their openings stay
const DoorsContext = createContext(true);
// the picture quality: 'high' | 'balanced' | 'fast' (plain furniture, no effects)
const QualityContext = createContext('high');

function WindowGlass({ w, h }) {
  const isDay = useContext(DayContext);
  return (
    <mesh>
      <boxGeometry args={[w, h, 0.02]} />
      <meshPhysicalMaterial color={isDay ? '#a9c4d4' : '#ffd9a8'} emissive={isDay ? '#000000' : '#ffbf73'} emissiveIntensity={isDay ? 0 : 0.9}
        roughness={0.04} metalness={0.15} transparent opacity={isDay ? 0.55 : 0.85} envMapIntensity={1.2} />
    </mesh>
  );
}

export const WINDOW_FRAMES = {
  black: { name: 'Black aluminium', color: '#2a2724', mat: { color: '#2a2724', roughness: 0.4, metalness: 0.6 } },
  white: { name: 'White UPVC', color: '#f1f1ef', mat: { color: '#f1f1ef', roughness: 0.5, metalness: 0.05 } },
  wood: { name: 'Teak wood', color: '#7a4b2a', mat: { color: '#7a4b2a', roughness: 0.6, metalness: 0 } },
  bronze: { name: 'Bronze anodised', color: '#6b5236', mat: { color: '#6b5236', roughness: 0.35, metalness: 0.7 } },
  grey: { name: 'Grey aluminium', color: '#7c7f83', mat: { color: '#7c7f83', roughness: 0.35, metalness: 0.6 } },
};
export const WINDOW_TREATMENTS = [
  { id: 'none', name: 'Nothing' }, { id: 'curtains', name: 'Curtains', price: 160 }, { id: 'sheer', name: 'Sheer curtains', price: 110 },
  { id: 'blinds', name: 'Venetian blinds', price: 90 }, { id: 'roman', name: 'Roman blind', price: 120 }, { id: 'roller', name: 'Roller blind', price: 70 },
];

/** A fabric panel with soft vertical folds, w x h, hanging from its top edge at y = 0. */
function FoldedPanel({ w, h, color, opacity = 1, folds = 6 }) {
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(w, h, Math.max(8, folds * 4), 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin((p.getX(i) / w) * Math.PI * 2 * folds) * 0.035);
    g.computeVertexNormals();
    g.translate(0, -h / 2, 0);
    return g;
  }, [w, h, folds]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh geometry={geo} castShadow={opacity === 1}>
      <meshStandardMaterial color={color} roughness={0.95} side={THREE.DoubleSide} transparent={opacity < 1} opacity={opacity} />
    </mesh>
  );
}

/** Curtains or blinds for a window opening `w` wide; local +z points into the room. */
function WindowTreatment({ kind, w, fabric }) {
  const top = WINDOW_HEADER_HEIGHT, sill = WINDOW_SILL_HEIGHT, wh = top - sill;
  if (kind === 'curtains' || kind === 'sheer') {
    const rodY = Math.min(WALL_HEIGHT - 0.12, top + 0.25), len = rodY - 0.03, side = Math.max(0.35, w * 0.32);
    return (
      <group position={[0, 0, 0.06]}>
        <mesh position={[0, rodY + 0.02, 0]} rotation-z={Math.PI / 2}><cylinderGeometry args={[0.012, 0.012, w + 0.7, 8]} /><meshStandardMaterial color="#3a3530" metalness={0.6} roughness={0.4} /></mesh>
        {kind === 'sheer' && <group position={[0, rodY, 0.02]}><FoldedPanel w={w + 0.5} h={len} color="#f7f3ea" opacity={0.42} folds={10} /></group>}
        {[-1, 1].map(s => (
          <group key={s} position={[s * (w / 2 + 0.35 - side / 2), rodY, 0.04]}>
            <FoldedPanel w={side} h={len} color={fabric} folds={4} />
          </group>
        ))}
      </group>
    );
  }
  if (kind === 'blinds') {
    const n = Math.round(wh / 0.06);
    return (
      <group position={[0, 0, 0.03]}>
        {Array.from({ length: n }).map((_, i) => (
          <mesh key={i} position={[0, sill + 0.03 + i * (wh / n), 0]} rotation-x={-0.35}>
            <boxGeometry args={[w - 0.04, 0.004, 0.05]} /><meshStandardMaterial color={fabric} roughness={0.6} />
          </mesh>
        ))}
        <mesh position={[0, top + 0.03, 0]}><boxGeometry args={[w, 0.05, 0.06]} /><meshStandardMaterial color={fabric} roughness={0.6} /></mesh>
      </group>
    );
  }
  if (kind === 'roman') {
    const drop = wh * 0.45, folds = 3;
    return (
      <group position={[0, top + 0.05, 0.04]}>
        <mesh position={[0, -drop / 2, 0]}><boxGeometry args={[w, drop, 0.02]} /><meshStandardMaterial color={fabric} roughness={0.95} /></mesh>
        {Array.from({ length: folds }).map((_, i) => (
          <mesh key={i} position={[0, -drop * ((i + 1) / folds), 0.025]} rotation-z={Math.PI / 2}><cylinderGeometry args={[0.03, 0.03, w, 10]} /><meshStandardMaterial color={fabric} roughness={0.95} /></mesh>
        ))}
      </group>
    );
  }
  if (kind === 'roller') {
    const drop = wh * 0.55;
    return (
      <group position={[0, top + 0.05, 0.035]}>
        <mesh rotation-z={Math.PI / 2}><cylinderGeometry args={[0.035, 0.035, w + 0.04, 12]} /><meshStandardMaterial color="#e6e2da" /></mesh>
        <mesh position={[0, -drop / 2, 0.03]}><planeGeometry args={[w - 0.02, drop]} /><meshStandardMaterial color={fabric} roughness={0.9} side={THREE.DoubleSide} /></mesh>
      </group>
    );
  }
  return null;
}

/** Which face of a wall a click landed on: 'A' faces along the wall's normal (+n), 'B' the other way. */
const faceSide = (e) => {
  const z = e.face?.normal?.z ?? 0;
  return z > 0.5 ? 'A' : z < -0.5 ? 'B' : null;
};

/** A finish laid on one face of a wall over [s0, s1] x [y0, y1] (metres along the wall / up it),
 *  with UVs in metres so a pattern runs on unbroken from one piece of wall to the next. */
function FaceFinish({ wall, side, s0, s1, y0, y1, finish, onPaint }) {
  const matProps = useWallMaterial(finish.material, finish.isColor, TILE_PER_M, TILE_PER_M);
  const { x0, z0, ux, uz, nx, nz, depth, angle, id } = wall;
  const w = s1 - s0, h = y1 - y0;
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      // side B is seen mirrored, so its u runs the other way to keep patterns the right way round
      uv.setXY(i, (side === 'A' ? s0 + u * w : -(s0 + (1 - u) * w)), y0 + v * h);
    }
    uv.needsUpdate = true;
    return g;
  }, [w, h, s0, y0, side]);
  useEffect(() => () => geo.dispose(), [geo]);
  const off = (depth / 2 + (finish.y0 != null || finish.y1 != null ? 0.009 : 0.004)) * (side === 'A' ? 1 : -1);   // a band sits over the paint
  const sc = (s0 + s1) / 2;
  const rotY = -((angle || 0) * Math.PI) / 180 + (side === 'A' ? 0 : Math.PI);
  return (
    <mesh geometry={geo} position={[x0 + sc * ux + nx * off, (y0 + y1) / 2, z0 + sc * uz + nz * off]} rotation={[0, rotY, 0]}
      receiveShadow onClick={(e) => { e.stopPropagation(); if (e.delta <= 4) onPaint?.(id, side); }}>
      <WallMaterial matProps={matProps} grain="fine" />
    </mesh>
  );
}

function ArchitecturalWall({ wall, onPaint, rooms = [] }) {
  const doorsShown = useContext(DoorsContext);
  const { x0, z0, ux, uz, nx, nz, depth, length, angle, openings, id, material, isColor, sides } = wall;
  // +1 when the room is on the +n side of the wall at this point, -1 on the other side, 0 if neither
  const interiorSide = (px, pz) => {
    const inR = (x, z) => rooms.some(q => x > q.x && x < q.x + q.w && z > q.z && z < q.z + q.d);
    if (inR(px + nx * 0.5, pz + nz * 0.5)) return 1;
    if (inR(px - nx * 0.5, pz - nz * 0.5)) return -1;
    return 0;
  };
  // which way is outdoors: +1 / -1 along the wall's normal when only one side is a room, else 0
  const exteriorSide = (px, pz) => {
    const inR = (x, z) => rooms.some(q => x > q.x && x < q.x + q.w && z > q.z && z < q.z + q.d);
    const a = inR(px + nx * 0.5, pz + nz * 0.5), b = inR(px - nx * 0.5, pz - nz * 0.5);
    return a === b ? 0 : (a ? -1 : 1);
  };
  const facadeTrim = useContext(FacadeContext)?.parapet || '#cfc8bd';
  const matProps = useWallMaterial(material, isColor, length, WALL_HEIGHT);
  // finishes on one face only: one, or a list (a wall shared by several rooms, each its own colour)
  const listOf = (v) => (Array.isArray(v) ? v : v ? [v] : []);
  const rotY = -((angle || 0) * Math.PI) / 180;
  // walls meeting at a corner overlap; their tops sit a hair apart so they don't flicker into each other
  const topJit = useMemo(() => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) % 997; return (h % 9) * 0.0012; }, [id]);
  const H = WALL_HEIGHT + topJit;

  // Build segments
  const segments = [];
  const solid = [];             // [s0, s1, y0, y1] of every solid piece of wall, for the face finishes
  let currentPos = 0;

  openings.forEach((op, idx) => {
    // 1. Solid wall segment before the opening
    if (op.start > currentPos + 0.05) {
      const segLen = op.start - currentPos;
      const centerS = currentPos + segLen / 2;
      solid.push([currentPos, op.start, 0, WALL_HEIGHT]);
      segments.push(
        <mesh
          key={`wall-seg-${idx}`}
          position={[x0 + centerS * ux, H / 2, z0 + centerS * uz]}
          rotation={[0, rotY, 0]}
          castShadow
          receiveShadow
          onClick={(e) => { e.stopPropagation(); if (e.delta <= 4) onPaint?.(id, faceSide(e)); }}
        >
          <boxGeometry args={[segLen, H, depth - topJit]} />
          <WallMaterial matProps={matProps} />
        </mesh>
      );
    }

    const opLen = op.end - op.start;
    const opCenterS = op.start + opLen / 2;
    const opCenterX = x0 + opCenterS * ux;
    const opCenterZ = z0 + opCenterS * uz;

    if (op.type === 'door' && op.raw?.garage) {
      solid.push([op.start, op.end, GARAGE_HEIGHT, WALL_HEIGHT]);
      segments.push(
        <mesh key={`garage-lintel-${idx}`} position={[opCenterX, GARAGE_HEIGHT + (WALL_HEIGHT - GARAGE_HEIGHT) / 2, opCenterZ]} rotation={[0, rotY, 0]} castShadow receiveShadow>
          <boxGeometry args={[opLen, WALL_HEIGHT - GARAGE_HEIGHT, depth]} />
          <WallMaterial matProps={matProps} />
        </mesh>,
        doorsShown && <group key={`garage-door-${idx}`} position={[opCenterX, 0, opCenterZ]} rotation={[0, rotY, 0]}>
          <GarageDoor w={opLen} h={GARAGE_HEIGHT} depth={depth} finish={op.raw.finish} />
        </group>,
      );
    } else if (op.type === 'door') {
      // DOORWAY OPENING:
      // A. Lintel/Header above the door (wall material)
      const lintelHeight = WALL_HEIGHT - DOOR_HEIGHT;
      solid.push([op.start, op.end, DOOR_HEIGHT, WALL_HEIGHT]);
      segments.push(
        <mesh
          key={`door-lintel-${idx}`}
          position={[opCenterX, DOOR_HEIGHT + lintelHeight / 2, opCenterZ]}
          rotation={[0, rotY, 0]}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[opLen, lintelHeight, depth]} />
          <WallMaterial matProps={matProps} />
        </mesh>
      );

      // B. Architectural Door Frame (Jambs + Header in dark oak/charcoal)
      const jambWidth = 0.06;
      const frameDepth = depth * 1.1;
      if (doorsShown) segments.push(
        <group key={`door-frame-${idx}`} position={[opCenterX, 0, opCenterZ]} rotation={[0, rotY, 0]}>
          {/* Top jamb */}
          <mesh position={[0, DOOR_HEIGHT, 0]} castShadow>
            <boxGeometry args={[opLen, jambWidth, frameDepth]} />
            <meshStandardMaterial color="#1e1b18" roughness={0.7} />
          </mesh>
          {/* Left jamb */}
          <mesh position={[-opLen / 2 + jambWidth / 2, DOOR_HEIGHT / 2, 0]} castShadow>
            <boxGeometry args={[jambWidth, DOOR_HEIGHT, frameDepth]} />
            <meshStandardMaterial color="#1e1b18" roughness={0.7} />
          </mesh>
          {/* Right jamb */}
          <mesh position={[opLen / 2 - jambWidth / 2, DOOR_HEIGHT / 2, 0]} castShadow>
            <boxGeometry args={[jambWidth, DOOR_HEIGHT, frameDepth]} />
            <meshStandardMaterial color="#1e1b18" roughness={0.7} />
          </mesh>

          {/* C. Door Panel slightly open (30 degree ajar for a welcoming walk-through feel) */}
          <group position={[-opLen / 2 + jambWidth, 0, 0]} rotation={[0, 0.55, 0]}>
            <mesh position={[(opLen - jambWidth * 2) / 2, DOOR_HEIGHT / 2, 0]} castShadow>
              <boxGeometry args={[opLen - jambWidth * 2, DOOR_HEIGHT - 0.02, 0.04]} />
              <DoorLeafMaterial />
            </mesh>
            {/* Elegant metallic handle */}
            <mesh position={[opLen * 0.8, 1.0, 0.04]} castShadow>
              <cylinderGeometry args={[0.015, 0.015, 0.12]} />
              <meshStandardMaterial color="#d4af37" metalness={0.9} roughness={0.2} />
            </mesh>
          </group>
        </group>
      );
    } else if (op.type === 'window') {
      // WINDOW OPENING:
      // A. Bottom Wall Sill (from y=0 to WINDOW_SILL_HEIGHT)
      solid.push([op.start, op.end, 0, WINDOW_SILL_HEIGHT], [op.start, op.end, WINDOW_HEADER_HEIGHT, WALL_HEIGHT]);
      segments.push(
        <mesh
          key={`window-sill-${idx}`}
          position={[opCenterX, WINDOW_SILL_HEIGHT / 2, opCenterZ]}
          rotation={[0, rotY, 0]}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[opLen, WINDOW_SILL_HEIGHT, depth]} />
          <WallMaterial matProps={matProps} />
        </mesh>
      );

      // B. Top Wall Lintel (from WINDOW_HEADER_HEIGHT to WALL_HEIGHT)
      const lintelHeight = WALL_HEIGHT - WINDOW_HEADER_HEIGHT;
      segments.push(
        <mesh
          key={`window-lintel-${idx}`}
          position={[opCenterX, WINDOW_HEADER_HEIGHT + lintelHeight / 2, opCenterZ]}
          rotation={[0, rotY, 0]}
          castShadow
          receiveShadow
        >
          <boxGeometry args={[opLen, lintelHeight, depth]} />
          <WallMaterial matProps={matProps} />
        </mesh>
      );

      // C. Modern Glass Pane & Aluminum Frame
      const windowHeight = WINDOW_HEADER_HEIGHT - WINDOW_SILL_HEIGHT;
      const windowCenterY = WINDOW_SILL_HEIGHT + windowHeight / 2;
      segments.push(
        <group key={`window-glass-frame-${idx}`} position={[opCenterX, windowCenterY, opCenterZ]} rotation={[0, rotY, 0]}>
          {/* Sleek Minimalist Outer Frame */}
          {/* a slim frame round the opening (it used to be a solid box that filled it, so windows looked black) */}
          {[[0, windowHeight / 2 - 0.03, opLen, 0.06], [0, -windowHeight / 2 + 0.03, opLen, 0.06],
            [-opLen / 2 + 0.03, 0, 0.06, windowHeight], [opLen / 2 - 0.03, 0, 0.06, windowHeight],
            [0, 0, 0.04, windowHeight]].map(([fx, fy, fw, fh], k) => (
            <mesh key={k} position={[fx, fy, 0]} castShadow>
              <boxGeometry args={[fw, fh, depth * 0.6]} />
              <meshStandardMaterial {...(WINDOW_FRAMES[op.raw?.frame] || WINDOW_FRAMES.black).mat} />
            </mesh>
          ))}
          <WindowGlass w={opLen - 0.08} h={windowHeight - 0.08} />
        </group>
      );
      // outside walls: a stone sill under the window and a concrete sunshade (chajja) over it, the way
      // houses here are built; inside, a slim sill. A wall between two rooms gets neither.
      const outward = exteriorSide(opCenterX, opCenterZ);
      if (outward) {
        const off = (k) => [opCenterX + nx * outward * k, opCenterZ + nz * outward * k];
        const shade = facadeTrim;
        const [sx, sz] = off(depth / 2 + 0.06), [cx2, cz2] = off(depth / 2 + 0.24), [ix, iz] = off(-(depth / 2 + 0.025));
        segments.push(
          <group key={`window-sill-out-${idx}`} position={[sx, WINDOW_SILL_HEIGHT - 0.03, sz]} rotation={[0, rotY, 0]}>
            <mesh castShadow receiveShadow><boxGeometry args={[opLen + 0.12, 0.05, 0.12 + depth * 0.2]} /><meshStandardMaterial color="#d8d2c6" roughness={0.55} /></mesh>
          </group>,
          <group key={`window-chajja-${idx}`} position={[cx2, WINDOW_HEADER_HEIGHT + 0.12, cz2]} rotation={[0, rotY, 0]}>
            <mesh castShadow receiveShadow><boxGeometry args={[opLen + 0.3, 0.07, 0.48]} /><meshStandardMaterial color={shade} roughness={0.8} /></mesh>
            <mesh position={[0, -0.05, 0]} castShadow><boxGeometry args={[opLen + 0.3, 0.035, 0.03]} /><meshStandardMaterial color={shade} roughness={0.8} /></mesh>
          </group>,
          <group key={`window-sill-in-${idx}`} position={[ix, WINDOW_SILL_HEIGHT - 0.015, iz]} rotation={[0, rotY, 0]}>
            <mesh receiveShadow><boxGeometry args={[opLen + 0.06, 0.03, 0.06]} /><meshStandardMaterial color="#efece6" roughness={0.4} /></mesh>
          </group>,
        );
      }
      // curtains or blinds on the room side of the window
      const treat = op.raw?.treatment;
      const inward = treat && treat !== 'none' ? interiorSide(opCenterX, opCenterZ) : 0;
      if (inward) {
        segments.push(
          <group key={`window-treat-${idx}`} position={[opCenterX + nx * inward * (depth / 2 + 0.07), 0, opCenterZ + nz * inward * (depth / 2 + 0.07)]}
            rotation={[0, rotY + (inward < 0 ? Math.PI : 0), 0]}>
            <WindowTreatment kind={treat} w={opLen} fabric={op.raw?.fabric || '#e9e2d4'} />
          </group>,
        );
      }
    }

    currentPos = Math.max(currentPos, op.end);
  });

  // Final wall segment after the last opening
  if (currentPos < length - 0.05) {
    const segLen = length - currentPos;
    const centerS = currentPos + segLen / 2;
    solid.push([currentPos, length, 0, WALL_HEIGHT]);
    segments.push(
      <mesh
        key="wall-final-seg"
        position={[x0 + centerS * ux, H / 2, z0 + centerS * uz]}
        rotation={[0, rotY, 0]}
        castShadow
        receiveShadow
        onClick={(e) => { e.stopPropagation(); if (e.delta <= 4) onPaint?.(id, faceSide(e)); }}
      >
        <boxGeometry args={[segLen, H, depth - topJit]} />
        <WallMaterial matProps={matProps} />
      </mesh>
    );
  }

  // finishes on one face, over the stretch they were given (the room's length of the wall)
  const faces = [];
  ['A', 'B'].forEach(side => listOf(sides?.[side]).forEach((f, k) => {
    if (!f || !f.material) return;
    const from = Math.max(0, f.from ?? 0), to = Math.min(length, f.to ?? length);
    const fy0 = f.y0 ?? 0, fy1 = f.y1 ?? WALL_HEIGHT;            // a band, e.g. a kitchen backsplash
    solid.forEach(([a, b, py0, py1], i) => {
      const s0 = Math.max(a, from), s1 = Math.min(b, to), y0 = Math.max(py0, fy0), y1 = Math.min(py1, fy1);
      if (s1 - s0 > 0.02 && y1 - y0 > 0.02) faces.push(<FaceFinish key={`${side}-${k}-${i}`} wall={wall} side={side} s0={s0} s1={s1} y0={y0} y1={y1} finish={f} onPaint={onPaint} />);
    });
  }));

  return <group>{segments}{faces}</group>;
}

// =================================================================
// 4. STANDALONE OPENINGS (Not snapped to a wall)
// =================================================================

function StandaloneOpening({ el }) {
  const doorsShown = useContext(DoorsContext);
  if (el.type === 'door' && !doorsShown) return null;
  const length = (el?.width || 60) * SCALE;
  const depth = (el?.height || 8) * SCALE;
  const rotY = -((el?.angle || 0) * Math.PI) / 180;
  const rad = ((el?.angle || 0) * Math.PI) / 180;
  const cx = (el?.left || 0) * SCALE + (length / 2) * Math.cos(rad);
  const cz = (el?.top || 0) * SCALE + (length / 2) * Math.sin(rad);

  if (el.type === 'door') {
    return (
      <group position={[cx, 0, cz]} rotation={[0, rotY, 0]}>
        <mesh position={[0, DOOR_HEIGHT / 2, 0]} castShadow>
          <boxGeometry args={[length, DOOR_HEIGHT, depth * 1.2]} />
          <meshStandardMaterial color="#451a03" roughness={0.8} />
        </mesh>
      </group>
    );
  }

  return (
    <group position={[cx, 1.5, cz]} rotation={[0, rotY, 0]}>
      <mesh castShadow>
        <boxGeometry args={[length, 1.2, depth * 1.2]} />
        <meshPhysicalMaterial transmission={0.8} transparent opacity={0.9} roughness={0.1} color="#93c5fd" />
      </mesh>
    </group>
  );
}

// =================================================================
// 5. PROCEDURAL 3D FURNITURE & FIXTURES
// =================================================================

/** Any catalogue piece, built from its parts (boxes and cylinders) at the element's real size. */
function CatalogFurniture({ el, item }) {
  const w = (el.width || item.w * 20) * 0.05;
  const d = (el.height || item.d * 20) * 0.05;
  const h = el.h3d || item.h;
  const rad = ((el.angle || 0) * Math.PI) / 180;
  const cx = (el.left || 0) * 0.05 + (w / 2) * Math.cos(rad);
  const cz = (el.top || 0) * 0.05 + (w / 2) * Math.sin(rad);
  return (
    <group position={[cx, 0, cz]} rotation={[0, -rad, 0]}>
      {partsOf(item, w, d, h).map((p, i) => {
        const mat = p.glass
          ? <meshStandardMaterial color={el.colors?.[i] || (el.color && i === 0 ? el.color : p.c)} transparent opacity={0.35} roughness={0.05} metalness={0.1} />
          : <meshStandardMaterial color={el.colors?.[i] || (el.color && i === 0 ? el.color : p.c)} roughness={el.gloss?.[i] ?? 0.7} />;
        if (p.s === 'c') {
          const r = Math.max(0.005, Math.min(p.sw, p.sd) / 2);
          if (p.axis === 'z') {        // a disc facing forward (a washing-machine door)
            return <mesh key={i} position={[p.cx, p.y0 + p.sh / 2, p.cz]} rotation={[Math.PI / 2, 0, 0]} castShadow>
              <cylinderGeometry args={[Math.min(p.sw, p.sh) / 2, Math.min(p.sw, p.sh) / 2, Math.max(0.01, p.sd), 24]} />{mat}</mesh>;
          }
          return <mesh key={i} position={[p.cx, p.y0 + p.sh / 2, p.cz]} castShadow receiveShadow>
            <cylinderGeometry args={[r, r, Math.max(0.005, p.sh), 24]} />{mat}</mesh>;
        }
        return <mesh key={i} position={[p.cx, p.y0 + p.sh / 2, p.cz]} castShadow={!p.glass} receiveShadow>
          <boxGeometry args={[Math.max(0.005, p.sw), Math.max(0.005, p.sh), Math.max(0.005, p.sd)]} />{mat}</mesh>;
      })}
    </group>
  );
}

function ProceduralFurniture({ el, roomSeed, fittings }) {
  const catalogue = catalogItem(el?.type);
  // the detailed pieces (rounded, cushioned, real wood and fabric); the plain ones below on Fast
  const fast = useContext(QualityContext) === 'fast';
  if (!fast && DETAILED_TYPES.has(el?.type)) return <DetailedFurniture el={el} item={catalogue} roomSeed={roomSeed} />;
  if (!fast && el?.type in BUILTIN_TYPES) return <BuiltinFurniture el={el} fittings={fittings} />;
  if (catalogue && !catalogue.builtin) return fast ? <CatalogFurniture el={el} item={catalogue} /> : <CatalogPiece el={el} item={catalogue} />;
  const w = (el?.width || 80) * 0.05;
  const d = (el?.height || 50) * 0.05;
  const rotY = -((el?.angle || 0) * Math.PI) / 180;
  const rad = ((el?.angle || 0) * Math.PI) / 180;
  const cx = (el?.left || 0) * 0.05 + (w / 2) * Math.cos(rad);
  const cz = (el?.top || 0) * 0.05 + (w / 2) * Math.sin(rad);

  if (el.type === 'furniture_bed') {
    return (
      <group position={[cx, 0, cz]} rotation={[0, rotY, 0]}>
        <mesh position={[0, 0.15, 0]} castShadow receiveShadow><boxGeometry args={[w, 0.3, d]} /><meshStandardMaterial color="#1e1e24" roughness={0.7} /></mesh>
        <mesh position={[0, 0.45, 0]} castShadow receiveShadow><boxGeometry args={[w * 0.94, 0.3, d * 0.94]} /><meshStandardMaterial color="#f8fafc" roughness={0.9} /></mesh>
        {/* blanket over the foot end, so the bed reads against a pale floor */}
        <mesh position={[0, 0.61, d * 0.16]} castShadow receiveShadow><boxGeometry args={[w * 0.96, 0.04, d * 0.6]} /><meshStandardMaterial color="#64748b" roughness={0.95} /></mesh>
        <mesh position={[0, 0.7, -d * 0.46]} castShadow receiveShadow><boxGeometry args={[w, 0.8, 0.1]} /><meshStandardMaterial color="#2d2d38" roughness={0.8} /></mesh>
        <mesh position={[-w * 0.25, 0.65, -d * 0.32]} rotation={[0.2, 0, 0]} castShadow><boxGeometry args={[w * 0.38, 0.12, d * 0.2]} /><meshStandardMaterial color="#e2e8f0" roughness={0.9} /></mesh>
        <mesh position={[w * 0.25, 0.65, -d * 0.32]} rotation={[0.2, 0, 0]} castShadow><boxGeometry args={[w * 0.38, 0.12, d * 0.2]} /><meshStandardMaterial color="#e2e8f0" roughness={0.9} /></mesh>
      </group>
    );
  }

  if (el.type === 'furniture_sofa') {
    const arm = w * 0.09;
    const n = w > 2.2 ? 3 : 2;
    const cw = (w - arm * 2) / n;
    return (
      <group position={[cx, 0, cz]} rotation={[0, rotY, 0]}>
        <mesh position={[0, 0.2, 0]} castShadow receiveShadow><boxGeometry args={[w, 0.22, d * 0.9]} /><meshStandardMaterial color="#3f4a66" roughness={0.9} /></mesh>
        <mesh position={[0, 0.58, -d * 0.38]} castShadow receiveShadow><boxGeometry args={[w, 0.56, d * 0.2]} /><meshStandardMaterial color="#46537a" roughness={0.9} /></mesh>
        {[-1, 1].map((sx) => (
          <mesh key={sx} position={[sx * (w / 2 - arm / 2), 0.4, 0]} castShadow receiveShadow><boxGeometry args={[arm, 0.42, d * 0.9]} /><meshStandardMaterial color="#46537a" roughness={0.9} /></mesh>
        ))}
        {Array.from({ length: n }).map((_, i) => {
          const x = -w / 2 + arm + cw * (i + 0.5);
          return (
            <group key={i}>
              <mesh position={[x, 0.39, d * 0.07]} castShadow receiveShadow><boxGeometry args={[cw - 0.03, 0.17, d * 0.58]} /><meshStandardMaterial color="#5b6b94" roughness={0.95} /></mesh>
              <mesh position={[x, 0.66, -d * 0.24]} rotation={[-0.18, 0, 0]} castShadow><boxGeometry args={[cw - 0.05, 0.38, d * 0.13]} /><meshStandardMaterial color="#5b6b94" roughness={0.95} /></mesh>
            </group>
          );
        })}
        {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([lx, lz], i) => (
          <mesh key={i} position={[lx * (w / 2 - 0.08), 0.045, lz * (d * 0.4)]}><cylinderGeometry args={[0.03, 0.025, 0.09]} /><meshStandardMaterial color="#1c1917" roughness={0.5} /></mesh>
        ))}
      </group>
    );
  }

  if (el.type === 'furniture_table') {
    return (
      <group position={[cx, 0, cz]} rotation={[0, rotY, 0]}>
        <mesh position={[0, 0.75, 0]} castShadow receiveShadow><boxGeometry args={[w, 0.06, d]} /><meshStandardMaterial color="#92400e" roughness={0.5} /></mesh>
        {([[-w * 0.42, -d * 0.4], [w * 0.42, -d * 0.4], [-w * 0.42, d * 0.4], [w * 0.42, d * 0.4]]).map(([lx, lz], i) => (
          <mesh key={i} position={[lx, 0.36, lz]} castShadow><cylinderGeometry args={[0.03, 0.02, 0.72]} /><meshStandardMaterial color="#18181b" roughness={0.4} metalness={0.7} /></mesh>
        ))}
      </group>
    );
  }

  if (el.type === 'furniture_armchair') {
    return (
      <group position={[cx, 0, cz]} rotation={[0, rotY, 0]}>
        <mesh position={[0, 0.2, 0]} castShadow receiveShadow><boxGeometry args={[w, 0.2, d * 0.92]} /><meshStandardMaterial color="#2f6574" roughness={0.85} /></mesh>
        <mesh position={[0, 0.34, d * 0.04]} castShadow receiveShadow><boxGeometry args={[w * 0.68, 0.14, d * 0.66]} /><meshStandardMaterial color="#4a8fa3" roughness={0.95} /></mesh>
        <mesh position={[0, 0.58, -d * 0.4]} castShadow receiveShadow><boxGeometry args={[w, 0.5, d * 0.16]} /><meshStandardMaterial color="#2f6574" roughness={0.85} /></mesh>
        {[-1, 1].map((sx) => (
          <mesh key={sx} position={[sx * (w / 2 - w * 0.08), 0.38, 0]} castShadow><boxGeometry args={[w * 0.16, 0.3, d * 0.9]} /><meshStandardMaterial color="#2f6574" roughness={0.85} /></mesh>
        ))}
      </group>
    );
  }

  if (el.type === 'furniture_bathtub') {
    return (
      <group position={[cx, 0, cz]} rotation={[0, rotY, 0]}>
        <mesh position={[0, 0.27, 0]} castShadow receiveShadow><boxGeometry args={[w, 0.54, d]} /><meshStandardMaterial color="#f8fafc" roughness={0.15} metalness={0.05} /></mesh>
        <mesh position={[0, 0.55, 0]}><boxGeometry args={[w - 0.14, 0.02, d - 0.14]} /><meshStandardMaterial color="#9ec9e8" roughness={0.05} metalness={0.2} /></mesh>
        <mesh position={[-w * 0.4, 0.68, 0]} castShadow><cylinderGeometry args={[0.018, 0.018, 0.22]} /><meshStandardMaterial color="#cbd5e1" metalness={0.95} roughness={0.12} /></mesh>
        <mesh position={[w * 0.4, 0.56, 0]}><cylinderGeometry args={[0.035, 0.035, 0.015]} /><meshStandardMaterial color="#94a3b8" metalness={0.9} roughness={0.2} /></mesh>
      </group>
    );
  }

  if (el.type === 'furniture_vanity') {
    return (
      <group position={[cx, 0, cz]} rotation={[0, rotY, 0]}>
        <mesh position={[0, 0.38, 0]} castShadow receiveShadow><boxGeometry args={[w, 0.76, d]} /><meshStandardMaterial color="#6b5d52" roughness={0.6} /></mesh>
        <mesh position={[0, 0.78, 0]} castShadow><boxGeometry args={[w * 1.02, 0.04, d * 1.02]} /><meshStandardMaterial color="#e7e5e4" roughness={0.2} /></mesh>
        <mesh position={[0, 0.8, d * 0.06]}><cylinderGeometry args={[Math.min(w, d) * 0.3, Math.min(w, d) * 0.26, 0.04, 28]} /><meshStandardMaterial color="#fafafa" roughness={0.1} /></mesh>
        <mesh position={[0, 0.9, -d * 0.3]} castShadow><cylinderGeometry args={[0.014, 0.014, 0.2]} /><meshStandardMaterial color="#d4d4d8" metalness={0.95} roughness={0.1} /></mesh>
        <mesh position={[0, 1.25, -d * 0.5 - 0.01]}><boxGeometry args={[w * 0.8, 0.7, 0.02]} /><meshStandardMaterial color="#dbeafe" metalness={0.9} roughness={0.05} /></mesh>
      </group>
    );
  }

  if (el.type === 'furniture_kitchen') {
    const long = w >= d;
    const run = long ? w : d;
    const hob = (sign) => [long ? sign * run * 0.22 : 0, 0.945, long ? 0 : sign * run * 0.22];
    return (
      <group position={[cx, 0, cz]} rotation={[0, rotY, 0]}>
        <mesh position={[0, 0.43, 0]} castShadow receiveShadow><boxGeometry args={[w, 0.86, d]} /><meshStandardMaterial color="#e7e2da" roughness={0.55} /></mesh>
        <mesh position={[0, 0.89, 0]} castShadow><boxGeometry args={[w * 1.02, 0.05, d * 1.02]} /><meshStandardMaterial color="#44403c" roughness={0.25} metalness={0.15} /></mesh>
        <mesh position={hob(-1).map((v, i) => (i === 1 ? 0.92 : v))}><boxGeometry args={[long ? Math.min(run * 0.26, 0.9) : d * 0.7, 0.02, long ? d * 0.7 : Math.min(run * 0.26, 0.9)]} /><meshStandardMaterial color="#d4d4d8" metalness={0.9} roughness={0.2} /></mesh>
        {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([ox, oz], i) => {
          const [hx, hy, hz] = hob(1);
          return (
            <mesh key={i} position={[hx + ox * Math.min(w, d) * 0.17, hy, hz + oz * Math.min(w, d) * 0.17]}>
              <cylinderGeometry args={[Math.min(w, d) * 0.1, Math.min(w, d) * 0.1, 0.012, 20]} /><meshStandardMaterial color="#18181b" roughness={0.4} />
            </mesh>
          );
        })}
        <mesh position={[0, 0.5, 0]}><boxGeometry args={[w * 1.003, 0.012, d * 1.003]} /><meshStandardMaterial color="#a8a29e" /></mesh>
      </group>
    );
  }

  return null;
}


// =================================================================
// 5.5 PROCEDURAL ARCHITECTURAL STAIRCASE
// =================================================================

function ProceduralStairs({ el }) {
  const length = Math.max((el.width || 60) * SCALE, 1.2);
  const width = Math.max((el.height || 20) * SCALE, 0.9);
  const angle = el.angle || 0;
  const rotY = -(angle * Math.PI) / 180;
  const startX = (el.left || 0) * SCALE;
  const startZ = (el.top || 0) * SCALE;
  
  // a flight climbs a whole storey, slab and all, so its top step meets the floor above
  const totalHeight = FLOOR_TO_FLOOR;
  const numSteps = 17;
  const stepHeight = totalHeight / numSteps;
  const stepDepth = length / numSteps;

  return (
    <group position={[startX, 0, startZ]} rotation={[0, rotY, 0]}>
      {Array.from({ length: numSteps }).map((_, i) => (
        <group key={i} position={[(i + 0.5) * stepDepth, (i + 0.5) * stepHeight, 0]}>
          {/* Step tread */}
          <mesh castShadow receiveShadow>
            <boxGeometry args={[stepDepth * 1.05, stepHeight, width]} />
            <meshStandardMaterial color="#a8794d" roughness={0.55} metalness={0.02} />
          </mesh>
          {/* Nosing accent */}
          <mesh position={[0, stepHeight * 0.46, 0]}>
            <boxGeometry args={[stepDepth * 1.08, 0.03, width * 1.02]} />
            <meshStandardMaterial color="#e9e4dc" roughness={0.8} />
          </mesh>
        </group>
      ))}
      {/* Handrails */}
      <mesh 
        position={[length / 2, totalHeight / 2 + 0.45, -width / 2]} 
        rotation={[0, 0, Math.atan2(totalHeight, length)]} 
        castShadow
      >
        <boxGeometry args={[Math.sqrt(length * length + totalHeight * totalHeight), 0.05, 0.05]} />
        <meshStandardMaterial color="#2a2724" metalness={0.7} roughness={0.35} />
      </mesh>
      <mesh 
        position={[length / 2, totalHeight / 2 + 0.45, width / 2]} 
        rotation={[0, 0, Math.atan2(totalHeight, length)]} 
        castShadow
      >
        <boxGeometry args={[Math.sqrt(length * length + totalHeight * totalHeight), 0.05, 0.05]} />
        <meshStandardMaterial color="#2a2724" metalness={0.7} roughness={0.35} />
      </mesh>
    </group>
  );
}

// =================================================================
// 6. AUTOMATIC FOUNDATION, INTERIOR SLAB & ROOF/CEILING (Feature B)
// =================================================================

const FLOOR_LOOK = {
  living: ['wood', '#b98a5b'], dining: ['wood', '#b98a5b'], lounge: ['wood', '#b98a5b'],
  master_bedroom: ['wood', '#c9a77c'], bedroom: ['wood', '#c9a77c'], study: ['wood', '#a9825a'],
  kitchen: ['tile', '#d8d4cf'], utility: ['tile', '#d8d4cf'], closet: ['wood', '#a9825f'], bathroom: ['tile', '#b9d3e0'],
  balcony: ['tile', '#a39787'], patio: ['tile', '#a39787'], terrace: ['tile', '#b4a796'], deck: ['wood', '#8a6446'], hallway: ['wood', '#b98a5b'],
  lobby: ['tile', '#cfcac2'], staircase: ['tile', '#c9c3ba'], lift: ['tile', '#8b8b8b'], parking: ['tile', '#9a9893'],
};
const floorTextureCache = {};

function floorTexture(pattern, color) {
  const key = `${pattern}:${color}`;
  if (floorTextureCache[key]) return floorTextureCache[key];
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = color;
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(0,0,0,0.22)';
  g.lineWidth = 2;
  if (pattern === 'wood') {
    for (let y = 0; y < 256; y += 32) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke();
      const off = ((y / 32) % 2) * 96 + 40;
      g.beginPath(); g.moveTo(off, y); g.lineTo(off, y + 32); g.stroke();
      g.fillStyle = `rgba(${(y * 7) % 40},${(y * 3) % 25},0,0.06)`;
      g.fillRect(0, y + 2, 256, 28);
    }
  } else {
    for (let i = 0; i <= 256; i += 64) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke();
      g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  floorTextureCache[key] = tex;
  return tex;
}

function FloorPiece({ p, pattern, color }) {
  const tex = useMemo(() => {
    const t = floorTexture(pattern, color).clone();
    t.needsUpdate = true;
    const tile = pattern === 'wood' ? 1.4 : 1.2;   // metres per texture repeat
    t.repeat.set(p.w / tile, p.d / tile);
    return t;
  }, [pattern, color, p.w, p.d]);
  return (
    <mesh position={[p.x + p.w / 2, 0.025, p.z + p.d / 2]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[p.w, p.d]} />
      <meshStandardMaterial map={tex} roughness={pattern === 'wood' ? 0.55 : 0.25} metalness={0.02} />
    </mesh>
  );
}

/** A room's finished floor; on an upper storey it stops at the stairwell. */
function RoomFloor({ room, holes = [] }) {
  const pieces = cutAll([roomRect(room)], holes);
  const photo = floorPBR(room);
  const old = (p, i) => (room.flooring && FLOOR_BY_ID[room.flooring]
    ? <FinishFloorPiece key={i} p={p} id={room.flooring} />
    : <FloorPiece key={i} p={p} pattern={(FLOOR_LOOK[room.kind] || FLOOR_LOOK.living)[0]} color={(FLOOR_LOOK[room.kind] || FLOOR_LOOK.living)[1]} />);
  if (!photo) return pieces.map(old);
  // planks run along the room's long side
  const along = roomRect(room).w >= roomRect(room).d ? 0 : Math.PI / 2;
  return pieces.map((p, i) => <PhotoFloorPiece key={i} p={p} set={photo[0]} tint={photo[1]} turn={along} fallback={old(p, i)} />);
}

/** A floor in a photographed texture set (colour, bumps, shine), at true scale. */
function PhotoFloorPiece({ p, set, tint, turn, fallback }) {
  const maps = usePBR(set, turn ? p.d : p.w, turn ? p.w : p.d, turn);
  if (!maps) return fallback;
  const shiny = set.includes('marble') || set.includes('large_floor');
  return (
    <mesh position={[p.x + p.w / 2, 0.025, p.z + p.d / 2]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[p.w, p.d]} />
      <meshStandardMaterial {...maps} color={tint} normalScale={[0.8, 0.8]} roughness={shiny ? 0.7 : 1} envMapIntensity={shiny ? 1.1 : 0.7} />
    </mesh>
  );
}

/** A floor in a chosen finish (marble, herringbone, Athangudi tiles …). */
function FinishFloorPiece({ p, id }) {
  const tex = useMemo(() => floorTexture3D(id, p.w, p.d), [id, p.w, p.d]);
  useEffect(() => () => tex.dispose(), [tex]);
  const f = FLOOR_BY_ID[id];
  return (
    <mesh position={[p.x + p.w / 2, 0.025, p.z + p.d / 2]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[p.w, p.d]} />
      <meshStandardMaterial map={tex} roughness={f.rough} metalness={0.02} envMapIntensity={f.rough < 0.2 ? 1.2 : 0.8} />
    </mesh>
  );
}

// =================================================================
// 7. TRUE FIRST-PERSON WALKTHROUGH PLAYER (Feature A)
// =================================================================

// =================================================================
// 8. RAILINGS, STOREYS, CEILING LIGHTS AND ROOF
// =================================================================

function ProceduralRailing({ el }) {
  const kind = useContext(FacadeContext)?.railing || 'glass';
  const metal = kind === 'wood' ? { color: '#6b4528', roughness: 0.6, metalness: 0 } : { color: '#2a2724', metalness: 0.6, roughness: 0.35 };
  const L = Math.max((el.width || 0) * SCALE, 0.2);
  const rotY = -((el.angle || 0) * Math.PI) / 180;
  const posts = Math.max(2, Math.round(L / 1.0) + 1);
  return (
    <group position={[(el.left || 0) * SCALE, 0, (el.top || 0) * SCALE]} rotation={[0, rotY, 0]}>
      {Array.from({ length: posts }).map((_, i) => (
        <mesh key={i} position={[(i / (posts - 1)) * L, RAIL_HEIGHT / 2, 0]} castShadow>
          <boxGeometry args={[0.05, RAIL_HEIGHT, 0.05]} />
          <meshStandardMaterial {...metal} />
        </mesh>
      ))}
      <mesh position={[L / 2, RAIL_HEIGHT, 0]} castShadow>
        <boxGeometry args={[L, 0.06, 0.08]} />
        <meshStandardMaterial {...metal} />
      </mesh>
      <mesh position={[L / 2, RAIL_HEIGHT * 0.5, 0]}>
        <boxGeometry args={[L, 0.03, 0.03]} />
        <meshStandardMaterial {...metal} />
      </mesh>
      {kind === 'glass' && (
        <mesh position={[L / 2, RAIL_HEIGHT * 0.48, 0]}>
          <boxGeometry args={[L, RAIL_HEIGHT * 0.9, 0.015]} />
          <meshPhysicalMaterial color="#cfe3ea" transparent opacity={0.22} roughness={0.05} />
        </mesh>
      )}
      {kind !== 'glass' && Array.from({ length: Math.max(2, Math.round(L / (kind === 'wood' ? 0.15 : 0.12))) }).map((_, i, arr) => (
        <mesh key={`b${i}`} position={[((i + 0.5) / arr.length) * L, RAIL_HEIGHT * 0.5, 0]}>
          <boxGeometry args={[kind === 'wood' ? 0.07 : 0.02, RAIL_HEIGHT * 0.95, kind === 'wood' ? 0.025 : 0.02]} />
          <meshStandardMaterial {...metal} />
        </mesh>
      ))}
    </group>
  );
}

const roomRect = (r) => ({ x: r.left * SCALE, z: (r.top - r.height / 2) * SCALE, w: r.width * SCALE, d: r.height * SCALE });

// a flight's footprint, whichever way it runs from its foot (left, top): 0°, 90°, 180° or 270°
function stairRect(st) {
  const L = (st.width || 0) * SCALE, W = (st.height || 0) * SCALE;
  const x = (st.left || 0) * SCALE, z = (st.top || 0) * SCALE;
  const a = ((st.angle || 0) * Math.PI) / 180, ex = x + L * Math.cos(a), ez = z + L * Math.sin(a);
  return Math.abs(Math.sin(a)) > 0.5
    ? { x: x - W / 2, z: Math.min(z, ez), w: W, d: L }
    : { x: Math.min(x, ex), z: z - W / 2, w: L, d: W };
}

// the opening in the floor above a flight starts this far along it: under the slab there the steps are
// still low (0.9 m up, 2.1 m headroom under a 3.0 m ceiling); matches OPEN_FROM in multi_floor.py
const STAIR_OPEN_FROM = 0.9;

/** The opening a flight needs in the floor above it: all of it but the lowest 0.9 m. */
function voidRect(st) {
  const r = stairRect(st);
  const a = (((st.angle || 0) % 360) + 360) % 360;
  if (a === 0) return { ...r, x: r.x + STAIR_OPEN_FROM, w: r.w - STAIR_OPEN_FROM };
  if (a === 180) return { ...r, w: r.w - STAIR_OPEN_FROM };
  if (a === 90) return { ...r, z: r.z + STAIR_OPEN_FROM, d: r.d - STAIR_OPEN_FROM };
  if (a === 270) return { ...r, d: r.d - STAIR_OPEN_FROM };
  return r;
}

/** Guard rails round the opening a flight comes up through: down both sides and across its low end,
 *  as railing pieces in plan units; the head stays open, where you step off. */
function stairGuards(st) {
  const a = ((st.angle || 0) * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux;
  const L = st.width || 64, W = st.height || 22, o = STAIR_OPEN_FROM / SCALE;
  const at = (s, n) => [(st.left || 0) + ux * s + nx * n, (st.top || 0) + uy * s + ny * n];
  const deg = (st.angle || 0);
  const piece = (id, [x, y], len, angle) => ({ id: `${st.id || 'st'}-${id}`, type: 'railing', left: x, top: y, width: len, height: 4, angle });
  return [
    piece('a', at(o, -W / 2), L - o, deg),
    piece('b', at(o, W / 2), L - o, deg),
    piece('c', at(o, -W / 2), W, deg + 90),
  ];
}

/** A rectangle with a hole cut out, as up to four rectangles. */
function rectMinus(r, h) {
  const ix0 = Math.max(r.x, h.x), iz0 = Math.max(r.z, h.z);
  const ix1 = Math.min(r.x + r.w, h.x + h.w), iz1 = Math.min(r.z + r.d, h.z + h.d);
  if (ix0 >= ix1 || iz0 >= iz1) return [r];
  const out = [];
  if (iz0 > r.z) out.push({ x: r.x, z: r.z, w: r.w, d: iz0 - r.z });
  if (iz1 < r.z + r.d) out.push({ x: r.x, z: iz1, w: r.w, d: r.z + r.d - iz1 });
  if (ix0 > r.x) out.push({ x: r.x, z: iz0, w: ix0 - r.x, d: iz1 - iz0 });
  if (ix1 < r.x + r.w) out.push({ x: ix1, z: iz0, w: r.x + r.w - ix1, d: iz1 - iz0 });
  return out.filter(p => p.w > 0.05 && p.d > 0.05);
}

const cutAll = (rects, holes) => holes.reduce((acc, h) => acc.flatMap(r => rectMinus(r, h)), rects);

/** The floor slab under an upper storey, with the stairwell left open. */
// overlapping boxes with faces in the same plane flicker (z-fighting): each piece is nudged by a hair
const nudge = (i) => (i % 12) * 0.0015;

function StoreySlab({ rooms, holes }) {
  const pieces = cutAll(rooms.map(roomRect), holes);
  // just inside the slab the storey below already draws, so only overhangs show
  return pieces.map((p, i) => (
    <mesh key={i} position={[p.x + p.w / 2, -0.1 + nudge(i), p.z + p.d / 2]} castShadow receiveShadow>
      <boxGeometry args={[p.w + 0.18 - nudge(i), 0.18 - nudge(i), p.d + 0.18 - nudge(i)]} />
      <meshStandardMaterial color="#d6d0c6" roughness={0.85} />
    </mesh>
  ));
}

// outdoor spaces: open to the sky, so no roof, ceiling or slab over them
export const OPEN_AIR = new Set(['balcony', 'patio', 'terrace', 'deck', 'ramp', 'carlift']);
const LIT = new Set(['living', 'dining', 'lounge', 'kitchen', 'master_bedroom', 'bedroom', 'study', 'bathroom', 'utility', 'closet', 'balcony', 'hallway']);

/** A ceiling over every room, in its chosen design, and its light fitting: what makes the house feel lived in.
 *  A plain ceiling on the top floor is drawn only with the roof on (`withCeiling`); a designed one on
 *  any floor, since it hangs under the slab. */
function CeilingsAndLights({ rooms, holes, isDay, withCeiling }) {
  const lit = rooms.filter(r => LIT.has(r.kind) || r.ceiling?.light).slice(0, 18);
  return (
    <group>
      {withCeiling && cutAll(rooms.filter(r => !OPEN_AIR.has(r.kind) && !(r.ceiling?.style && r.ceiling.style !== 'plain')).map(roomRect), holes).map((p, i) => (
        // a hair below the slab over it: their undersides in one plane flickered
        <mesh key={`c-${i}`} position={[p.x + p.w / 2, WALL_HEIGHT + 0.035, p.z + p.d / 2]} receiveShadow>
          <boxGeometry args={[p.w, 0.08, p.d]} />
          <CeilingMaterial color={rooms.find(r => { const q = roomRect(r); return p.x >= q.x - 0.01 && p.z >= q.z - 0.01 && p.x + p.w <= q.x + q.w + 0.01 && p.z + p.d <= q.z + q.d + 0.01; })?.ceiling?.color || '#f3f1ed'} />
        </mesh>
      ))}
      {rooms.filter(r => !OPEN_AIR.has(r.kind) && r.ceiling?.style && r.ceiling.style !== 'plain').map((r, i) => (
        <RoomCeiling key={`d-${r.id || i}`} rect={roomRect(r)} style={r.ceiling.style} color={r.ceiling.color || '#f3f1ed'}
          top={WALL_HEIGHT} day={isDay} holes={holes} />
      ))}
      {lit.map((r, i) => (
        <RoomLight key={`l-${r.id || i}`} rect={roomRect(r)} light={r.ceiling?.light || 'flush'} style={r.ceiling?.style || 'plain'}
          top={WALL_HEIGHT} day={isDay} />
      ))}
    </group>
  );
}

/** A hipped roof over a w × d rectangle (centred, base at y = 0): four slopes up to a ridge along the long side. */
function hipGeometry(w, d, h) {
  const along = w >= d, L = along ? w : d, W = along ? d : w;
  const r = Math.max(0, L / 2 - W / 2);                    // half the ridge length
  const P = (a, b, y) => (along ? [a, y, b] : [b, y, a]);  // (along, across) → (x, y, z)
  const c = [P(-L / 2, -W / 2, 0), P(L / 2, -W / 2, 0), P(L / 2, W / 2, 0), P(-L / 2, W / 2, 0)];
  const r0 = P(-r, 0, h), r1 = P(r, 0, h);
  const tris = [
    [c[0], r0, r1], [c[0], r1, c[1]],      // long slope, -across side
    [c[2], r1, r0], [c[2], r0, c[3]],      // long slope, +across side
    [c[1], r1, c[2]],                      // hip end, +along
    [c[3], r0, c[0]],                      // hip end, -along
    [c[0], c[1], c[2]], [c[0], c[2], c[3]],  // soffit underneath
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(2), 3));
  // texture coordinates in metres on each slope: u along the eave, v up the slope, so tile courses run level
  const uv = [];
  tris.forEach(t => {
    const [a, b, c2] = t.map(p => new THREE.Vector3(...p));
    const n = new THREE.Vector3().crossVectors(b.clone().sub(a), c2.clone().sub(a)).normalize();
    const flat = Math.abs(n.y) > 0.999;
    const u = flat ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(-n.z, 0, n.x).normalize();
    const v = flat ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3().crossVectors(n, u).normalize();
    t.forEach(p => { const q = new THREE.Vector3(...p); uv.push(q.dot(u) / ROOF_TILE_M, q.dot(v) / ROOF_TILE_M); });
  });
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}
const ROOF_TILE_M = 2.0;

/** Real roof tiles: terracotta for warm roof colours, slate-grey otherwise, tinted toward the chosen colour. */
function useRoofMaterial(color) {
  const c = new THREE.Color(color), hsl = {};
  c.getHSL(hsl);
  const clay = hsl.h < 0.12 && hsl.s > 0.25;
  const set = useSharedPBR(clay ? 'clay_roof_tiles_02' : 'grey_roof_tiles', 1, 1);
  const tint = clay ? '#ffffff' : `#${c.clone().lerp(new THREE.Color('#ffffff'), 0.55).getHexString()}`;
  return set ? { ...set, color: tint, roughness: 0.9 } : { color, roughness: 0.75 };
}

function HipRoof({ rect, eave, pitch }) {
  const roofColor = useContext(FacadeContext)?.roof || '#8a4b2c';
  const w = rect.w + eave * 2, d = rect.d + eave * 2;
  const h = Math.min(3.4, (Math.min(w, d) / 2) * pitch);
  const geo = useMemo(() => hipGeometry(w, d, h), [w, d, h]);
  const roofMat = useRoofMaterial(roofColor);
  return (
    <mesh geometry={geo} position={[rect.x + rect.w / 2, 0, rect.z + rect.d / 2]} castShadow receiveShadow>
      <meshStandardMaterial {...roofMat} flatShading side={THREE.DoubleSide} />
    </mesh>
  );
}

/** Rooftop solar panels (facade.solar from Solar & rainwater): tilted rows facing south, on stands. */
function SolarPanels({ rects }) {
  const solar = useContext(FacadeContext)?.solar;
  const spots = useMemo(() => (solar?.panels ? panelLayout(rects, solar.panels, solar.north || 'up') : []), [rects, solar?.panels, solar?.north]);
  if (!spots.length) return null;
  const tilt = (12 * Math.PI) / 180;
  const n = solar.north || 'up';
  const [pl, pw] = PANEL_SIZE;
  return (
    <group>
      {spots.map((p, i) => {
        const rot = p.along === 'x' ? [n === 'down' ? -tilt : tilt, 0, 0] : [0, 0, n === 'right' ? tilt : -tilt];
        return (
          <group key={i} position={[p.x, WALL_HEIGHT + 0.24 + 0.45, p.z]}>
            <mesh rotation={rot} castShadow>
              <boxGeometry args={p.along === 'x' ? [pl, 0.04, pw] : [pw, 0.04, pl]} />
              <meshStandardMaterial color="#1d2738" roughness={0.25} metalness={0.6} />
            </mesh>
            <mesh position={[0, -0.22, 0]}>
              <boxGeometry args={[0.05, 0.45, 0.05]} />
              <meshStandardMaterial color="#9aa0a6" metalness={0.5} roughness={0.5} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

const WALL_OUTSIDE = 0.2;   // walls are 0.4 m thick on the room outline: their outer face is 0.2 m out

/** Roof over the top storey, following the house's own outline: a flat slab with a parapet along
 *  the outer walls, or hipped roofs over the wings, meeting in valleys, with short eaves. */
function Roof({ rooms, style }) {
  const parapet = useContext(FacadeContext)?.parapet || '#cfc8bd';
  const concrete = useSharedPBR('brushed_concrete', 4, 4);
  const stucco = useSharedPBR('white_stucco', 2, 1);
  const rects = useMemo(() => rooms.map(roomRect), [rooms]);
  const fp = useMemo(() => footprint(rects, WALL_OUTSIDE), [rects]);
  const flat = useMemo(() => (style === 'flat' ? { slab: slabPieces(fp), edges: outline(fp) } : null), [fp, style]);
  const wings = useMemo(() => (style === 'pitched' ? roofRects(fp) : []), [fp, style]);
  if (!rooms.length || style === 'none') return null;
  if (flat) {
    const t = 0.12, ph = 0.5;
    return (
      <group>
        {flat.slab.map((p, i) => (
          <mesh key={i} position={[p.x + p.w / 2, WALL_HEIGHT + 0.12, p.z + p.d / 2]} castShadow receiveShadow>
            <boxGeometry args={[p.w, 0.24, p.d]} />
            <meshStandardMaterial {...(concrete || {})} color="#cfc9bf" roughness={0.95} />
          </mesh>
        ))}
        {flat.edges.map(({ a, b, out }, i) => {
          // the parapet stands on the outer face of the wall, inside the footprint
          const horiz = a[1] === b[1];
          const len = horiz ? b[0] - a[0] : b[1] - a[1];
          const x = (a[0] + b[0]) / 2 - out[0] * (t / 2), z = (a[1] + b[1]) / 2 - out[1] * (t / 2);
          return (
            <mesh key={`p-${i}`} position={[x, WALL_HEIGHT + 0.24 + ph / 2, z]} castShadow>
              <boxGeometry args={horiz ? [len, ph, t] : [t, ph, len]} />
              <meshStandardMaterial color={parapet} roughness={0.95} normalMap={stucco?.normalMap} normalScale={[0.6, 0.6]} />
            </mesh>
          );
        })}
        <SolarPanels rects={rects} />
      </group>
    );
  }
  return (
    <group position={[0, WALL_HEIGHT + 0.1, 0]}>{/* above the top-floor ceiling, so its underside never shows inside */}
      {wings.map((r, i) => <HipRoof key={i} rect={r} eave={0.35} pitch={0.55} />)}
    </group>
  );
}

/** In development only: the scene's camera and controls on window, to frame shots while checking the look. */
function DevHandle() {
  const state = useThree();
  useEffect(() => { if (import.meta.env.DEV) window.__three = state; }, [state]);
  return null;
}

/** One storey: everything drawn on that floor, lifted to its height. */
function Storey({ elements, level, isTop, onPaint, roofStyle, isDay, below = [], above = [] }) {
  const { wallData, standaloneOpenings, furniture, stairs, stairHoles, railings } = useProcessedArchitecture(elements);
  const roomRects = useMemo(() => elements.filter(el => el && el.type === 'room' && !OPEN_AIR.has(el.kind)).map(roomRect), [elements]);
  const rooms = useMemo(() => elements.filter(el => el && el.type === 'room'), [elements]);
  // which room each piece stands in: the pieces in one room share a colour scheme, other rooms differ
  const roomOfPiece = useMemo(() => {
    const out = new Map();
    for (const f of furniture) {
      const a = ((f.angle || 0) * Math.PI) / 180;
      const x = (f.left || 0) + ((f.width || 0) / 2) * Math.cos(a), y = (f.top || 0) + ((f.width || 0) / 2) * Math.sin(a);
      const r = rooms.find(q => x > q.left && x < q.left + q.width && y > q.top - q.height / 2 && y < q.top + q.height / 2);
      out.set(f, r ? `${r.id || `${r.left},${r.top}`}${r.scheme ? `#${r.scheme}` : ''}` : undefined);   // a shuffled room keeps its new look
    }
    return out;
  }, [furniture, rooms]);
  // one sink and one hob per kitchen (utils/kitchenFittings)
  const counterFittings = useMemo(() => {
    const byId = kitchenFittings(elements);
    return new Map(furniture.filter(f => byId.has(f.id)).map(f => [f, byId.get(f.id)]));
  }, [elements, furniture]);
  // the slab above this storey is cut where the stairs from here come up
  const holesAbove = useMemo(() => stairs.map(voidRect), [stairs]);
  // the opening in this floor: wherever the stairs from the storey below come up (the arrival copies saved
  // on this floor can be out of date once the flight is moved, so they only count when nothing is below)
  const holesHere = useMemo(() => {
    const fromBelow = below.filter(e => e && e.type === 'stairs' && !e.arrival);
    return (fromBelow.length ? fromBelow : stairHoles.filter(s => s.arrival)).map(voidRect);
  }, [below, stairHoles]);
  // rails round that opening, so nobody steps into it
  const guards = useMemo(() => {
    const fromBelow = (below || []).filter(e => e && e.type === 'stairs' && !e.arrival);
    return (fromBelow.length ? fromBelow : stairHoles.filter(s => s.arrival)).flatMap(stairGuards);
  }, [below, stairHoles]);
  const lightsOn = roofStyle !== 'none' || !isTop;
  // the slab over this storey: under the storey above it's a ceiling; a basement's open roof is paving
  const roofOf = useMemo(() => {
    const pieces = cutAll(rooms.filter(r => !OPEN_AIR.has(r.kind)).map(roomRect), holesAbove);
    if (level >= 1 || !above?.length) return { covered: pieces, exposed: [] };
    const over = above.filter(e => e && e.type === 'room' && e.kind !== 'ramp' && e.kind !== 'carlift').map(roomRect);
    const exposed = cutAll(pieces, over).filter(p => p.w > 0.2 && p.d > 0.2);
    return { covered: cutAll(pieces, exposed), exposed };
  }, [rooms, holesAbove, level, above]);
  return (
    <DayContext.Provider value={isDay}>
    <group position={[0, levelY(level), 0]}>
      {level > 1 && <StoreySlab rooms={rooms} holes={holesHere} />}
      {/* neighbouring rooms' floors overlap a little under the walls: each sits a hair higher so they don't flicker */}
      {rooms.filter(r => r.kind !== 'ramp' && r.kind !== 'carlift').map((room, i) => (
        <group key={room.id || i} position={[0, (i % 8) * 0.0009, 0]}><RoomFloor room={room} holes={holesHere} /></group>
      ))}
      {rooms.filter(r => r.kind === 'ramp').map((r, i) => <CarRamp key={r.id || i} room={r} />)}
      {rooms.filter(r => r.kind === 'carlift').map((r, i) => <CarLift key={r.id || i} room={r} />)}
      {wallData.map(wall => <ArchitecturalWall key={wall.id} wall={wall} onPaint={onPaint} rooms={roomRects} />)}
      <Skirting rooms={rooms} doors={elements.filter(e => e && e.type === 'door')} walls={elements.filter(e => e && e.type === 'wall')} />
      {standaloneOpenings.map((op, i) => <StandaloneOpening key={op.id || i} el={op} />)}
      {furniture.map((item, i) => <ProceduralFurniture key={item.id || i} el={item} roomSeed={roomOfPiece.get(item)} fittings={counterFittings.get(item)} />)}
      {stairs.map((item, i) => <ProceduralStairs key={item.id || i} el={item} />)}
      {railings.map((item, i) => <ProceduralRailing key={item.id || i} el={item} />)}
      {guards.map((item, i) => <ProceduralRailing key={item.id || `g${i}`} el={item} />)}
      {/* lower storeys always have a ceiling (the next floor's slab); the top one when the roof is on */}
      {lightsOn && <CeilingsAndLights rooms={rooms} holes={holesAbove} isDay={isDay} withCeiling={isTop} />}
      {/* a lower floor is roofed by the floor above, and by a terrace slab wherever nothing is built on it */}
      {!isTop && roofOf.covered.map((p, i) => (
        <mesh key={`t-${i}`} position={[p.x + p.w / 2, WALL_HEIGHT + 0.1 + nudge(i) / 2 - (level < 1 ? 0.008 : 0), p.z + p.d / 2]} castShadow receiveShadow>
          <boxGeometry args={[p.w + 0.2 - nudge(i), 0.2 + nudge(i), p.d + 0.2 - nudge(i)]} />
          <CeilingMaterial color="#efece6" />
        </mesh>
      ))}
      {/* a basement's roof where no house stands on it is paving at ground level, not a white ceiling slab;
          a hair above the paving round the house so the two don't flicker */}
      {!isTop && roofOf.exposed.map((p, i) => (
        <mesh key={`x-${i}`} position={[p.x + p.w / 2, WALL_HEIGHT + 0.1 + 0.012, p.z + p.d / 2]} castShadow receiveShadow>
          <boxGeometry args={[p.w + 0.2, 0.2, p.d + 0.2]} />
          <meshStandardMaterial color="#b8ab9a" roughness={0.85} />
        </mesh>
      ))}
      {isTop && <Roof rooms={rooms.filter(r => !OPEN_AIR.has(r.kind))} style={roofStyle} />}
    </group>
    </DayContext.Provider>
  );
}

/** The whole house (every storey, roof and lights) with no ground, sky or camera: for other scenes. */
export function HouseModel({ elements, roofStyle = 'pitched', isDay = true, facade = null }) {
  const levels = useMemo(() => {
    const by = {};
    (elements || []).forEach(el => { if (el && el.type) (by[el.floor || 1] = by[el.floor || 1] || []).push(el); });
    return Object.keys(by).map(Number).sort((a, b) => a - b).map(level => ({ level, elements: by[level] }));
  }, [elements]);
  return (
    <FacadeContext.Provider value={facade}>
      {plinthOf(elements) > 0 && <RaisedPlinth elements={elements || []} holes={[]} raise={plinthOf(elements)} />}
      <group position={[0, plinthOf(elements), 0]}>
      {levels.map(({ level, elements: els }, i) => (
        <Storey key={level} elements={els} level={level} isTop={i === levels.length - 1} roofStyle={roofStyle} isDay={isDay} below={levels[i - 1]?.elements} above={levels[i + 1]?.elements} />
      ))}
      </group>
    </FacadeContext.Provider>
  );
}

export { SCALE as PLAN_SCALE, FLOOR_TO_FLOOR, useProcessedArchitecture };

/** First-person walking: mouse look, WASD, sliding along walls. `start` = { at: [x, z], look: [x, z] }
 *  places the walker; `groundAt(x, z)` gives the floor height to stand on (steps, a plinth). */
export function FirstPersonPlayer({ collisionSegments, collisionAt, bounds, initialPosition, onLockChange, start, groundAt, dragLook = false }) {
  const { camera, gl } = useThree();
  const controlsRef = useRef(null);
  const [_isLocked, setIsLocked] = useState(false);

  // Keyboard input states
  const keys = useRef({
    forward: false,
    backward: false,
    left: false,
    right: false,
    sprint: false
  });

  const velocity = useRef(new THREE.Vector3());
  const bobTimer = useRef(0);
  const floorY = useRef(start && groundAt ? groundAt(start.at[0], start.at[1], 0) : 0);
  useEffect(() => { if (import.meta.env.DEV) window.__setFloorY = (y) => { floorY.current = y; }; }, []);   // tests teleport the walker

  // place the walker once, when the walkthrough starts: re-running this whenever the parent re-rendered
  // (a new bounds object each time) is what kept snapping people back to the start after a few steps
  const spawned = useRef(false);
  useEffect(() => {
    if (spawned.current) return;
    spawned.current = true;
    if (start) {
      camera.position.set(start.at[0], PLAYER_HEIGHT + (groundAt ? groundAt(start.at[0], start.at[1], 0) : 0), start.at[1]);
      camera.lookAt(start.look[0], camera.position.y - 0.2, start.look[1]);
    } else if (initialPosition) {
      camera.position.set(initialPosition[0], PLAYER_HEIGHT, initialPosition[1]);
    } else {
      camera.position.set(bounds.centerX, PLAYER_HEIGHT, bounds.maxZ + 3);
      camera.lookAt(bounds.centerX, PLAYER_HEIGHT, bounds.centerZ);
    }
  }, [initialPosition, bounds, camera, start, groundAt]);

  // Handle keyboard events
  useEffect(() => {
    const handleKeyDown = (e) => {
      switch (e.code) {
        case 'KeyW':
        case 'ArrowUp':
          keys.current.forward = true;
          break;
        case 'KeyS':
        case 'ArrowDown':
          keys.current.backward = true;
          break;
        case 'KeyA':
        case 'ArrowLeft':
          keys.current.left = true;
          break;
        case 'KeyD':
        case 'ArrowRight':
          keys.current.right = true;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          keys.current.sprint = true;
          break;
      }
    };

    const handleKeyUp = (e) => {
      switch (e.code) {
        case 'KeyW':
        case 'ArrowUp':
          keys.current.forward = false;
          break;
        case 'KeyS':
        case 'ArrowDown':
          keys.current.backward = false;
          break;
        case 'KeyA':
        case 'ArrowLeft':
          keys.current.left = false;
          break;
        case 'KeyD':
        case 'ArrowRight':
          keys.current.right = false;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          keys.current.sprint = false;
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, []);

  // without a captured mouse (a trackpad, a touch screen, a browser that refuses): drag to look around
  useEffect(() => {
    if (!dragLook) return;
    const el = gl.domElement;
    const euler = new THREE.Euler(0, 0, 0, 'YXZ');
    let last = null;
    const down = (e) => { if (!controlsRef.current?.isLocked) last = [e.clientX, e.clientY]; };
    const move = (e) => {
      if (!last || controlsRef.current?.isLocked) return;
      euler.setFromQuaternion(camera.quaternion);
      euler.y -= (e.clientX - last[0]) * 0.004;
      euler.x = Math.max(-1.4, Math.min(1.4, euler.x - (e.clientY - last[1]) * 0.004));
      camera.quaternion.setFromEuler(euler);
      last = [e.clientX, e.clientY];
    };
    const up = () => { last = null; };
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => { el.removeEventListener('pointerdown', down); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  }, [dragLook, gl, camera]);

  // Frame physics loop: WASD Movement + Wall Sliding Collisions
  useFrame((_, delta) => {
    if (!controlsRef.current?.isLocked && !dragLook) return;

    // Cap delta to prevent huge jumps on tab switch
    const dt = Math.min(delta, 0.1);
    const speed = keys.current.sprint ? 5.8 : 3.0; // m/s
    const damping = Math.exp(-10 * dt);

    // Compute camera forward & right in the horizontal XZ plane
    const forward = new THREE.Vector3();
    camera.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();

    const right = new THREE.Vector3();
    right.crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();

    const moveDir = new THREE.Vector3(0, 0, 0);
    if (keys.current.forward) moveDir.add(forward);
    if (keys.current.backward) moveDir.sub(forward);
    if (keys.current.right) moveDir.add(right);
    if (keys.current.left) moveDir.sub(right);

    if (moveDir.lengthSq() > 0.001) {
      moveDir.normalize();
      velocity.current.x += moveDir.x * speed * 25 * dt;
      velocity.current.z += moveDir.z * speed * 25 * dt;
      bobTimer.current += dt * (keys.current.sprint ? 16 : 10);
    } else {
      bobTimer.current = 0;
    }

    // Apply damping
    velocity.current.x *= damping;
    velocity.current.z *= damping;

    // move in short steps, so a slow frame can't carry you through a wall
    const walls = collisionAt ? collisionAt(floorY.current) : collisionSegments;
    const mx = velocity.current.x * dt, mz = velocity.current.z * dt;
    const steps = Math.max(1, Math.ceil(Math.hypot(mx, mz) / 0.12));
    let nextX = camera.position.x, nextZ = camera.position.z;
    for (let k = 0; k < steps; k++) {
      nextX += mx / steps;
      nextZ += mz / steps;
      // push out of every solid wall segment (doorways are open, so you walk through them)
      for (const seg of walls) {
        const vx = seg.x1 - seg.x0, vz = seg.z1 - seg.z0;
        const segLenSq = vx * vx + vz * vz;
        if (segLenSq < 0.001) continue;
        const t = Math.max(0, Math.min(1, ((nextX - seg.x0) * vx + (nextZ - seg.z0) * vz) / segLenSq));
        const dx = nextX - (seg.x0 + t * vx), dz = nextZ - (seg.z0 + t * vz);
        const dist = Math.sqrt(dx * dx + dz * dz);
        const minDist = PLAYER_RADIUS + (seg.depth || 0.2) / 2;
        if (dist < minDist && dist > 0.0001) {
          nextX += (dx / dist) * (minDist - dist);
          nextZ += (dz / dist) * (minDist - dist);
        }
      }
    }

    camera.position.x = nextX;
    camera.position.z = nextZ;

    // Subtle natural head bob
    const bobOffset = Math.sin(bobTimer.current) * (keys.current.sprint ? 0.04 : 0.02);
    if (groundAt) {
      // ease up and down steps rather than jumping
      floorY.current += (groundAt(nextX, nextZ, floorY.current) - floorY.current) * Math.min(1, dt * 12);
    }
    camera.position.y = PLAYER_HEIGHT + floorY.current + bobOffset;
  });

  return (
    <>
      <PointerLockControls
        ref={controlsRef}
        onLock={() => {
          setIsLocked(true);
          onLockChange?.(true);
        }}
        onUnlock={() => {
          setIsLocked(false);
          onLockChange?.(false);
        }}
      />
    </>
  );
}

// =================================================================
// 8. MAIN EXPORTED CANVAS 3D COMPONENT
// =================================================================

/** Room names over the model: a small label at each room's centre, on its own storey. */
function RoomLabels({ levels }) {
  return levels.flatMap(({ level, elements: els }) => els.filter(e => e.type === 'room' && e.kind !== 'hallway' && e.name).map((r, i) => {
    const q = roomRect(r);
    return (
      <Html key={`${level}-${r.id || i}`} position={[q.x + q.w / 2, (levels.length > 1 ? levelY(level) : 0) + 1.1, q.z + q.d / 2]}
        center distanceFactor={14} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
        <div className="whitespace-nowrap rounded-md bg-black/70 px-2 py-0.5 text-center text-[11px] font-semibold uppercase tracking-wide text-white shadow">
          {r.name}
          {r.area ? <div className="text-[9px] font-normal normal-case tracking-normal text-zinc-300">{formatArea(r.area, { short: true })}</div> : null}
        </div>
      </Html>
    );
  }));
}

/** Copies the walker's position and heading out of the 3D scene for the mini-map. */
function PoseProbe({ out }) {
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera }) => {
    camera.getWorldDirection(v);
    out.current = { x: camera.position.x, z: camera.position.z, y: camera.position.y - PLAYER_HEIGHT, yaw: Math.atan2(v.x, v.z) };
  });
  return null;
}

/** A small plan in the corner during the walkthrough: the rooms, the room you are in, and you. */
/** Tells the page which storey the walker is on (for the minimap), a few times a second. */
function LevelWatch({ walk, pose, onLevel }) {
  useEffect(() => {
    if (!walk) return undefined;
    const t = setInterval(() => onLevel(walk.levelAt(pose.current?.y ?? 0)), 250);
    return () => clearInterval(t);
  }, [walk, pose, onLevel]);
  return null;
}

/*
 * The walkthrough's model of the whole house. groundAt(x, z, y) is the floor under you: a step of a
 * flight (when you are already on it, or at its foot or head), the ramp down to the basement, or the
 * storey nearest your feet; collisionAt(y) is the walls of that storey plus railings round each flight
 * and the stair openings, so you go up and down the stairs rather than through them.
 */
function walkModel(levels, raise = 0) {
  const multi = levels.length > 1;
  const base = (lv) => (multi ? levelY(lv) : 0) + raise;
  const order = levels.map(l => l.level);
  const above = (lv) => order[order.indexOf(lv) + 1];
  const flights = [];
  const segs = new Map(levels.map(l => [l.level, [...processArchitecture(l.elements).collisionSegments]]));
  const rooms = new Map(levels.map(l => [l.level, l.elements.filter(e => e.type === 'room').map(r => ({ r, q: roomRect(r) }))]));
  const ramps = [];
  for (const { level, elements } of levels) {
    for (const st of elements.filter(e => e.type === 'stairs' && !e.arrival)) {
      const a = ((st.angle || 0) * Math.PI) / 180, ux = Math.cos(a), uz = Math.sin(a);
      const L = Math.max((st.width || 60) * SCALE, 1.2), W = Math.max((st.height || 20) * SCALE, 0.9);
      const x0 = (st.left || 0) * SCALE, z0 = (st.top || 0) * SCALE, nx = -uz, nz = ux;
      const up = above(level);
      const f = { x0, z0, ux, uz, nx, nz, L, W, from: base(level), to: up != null ? base(up) : base(level) + FLOOR_TO_FLOOR, level, up };
      flights.push(f);
      // rails down both sides; the storey below is closed at the head (under the slab), the one above at the foot (the opening)
      const side = (s0, s1, o) => ({ x0: x0 + ux * s0 + nx * o, z0: z0 + uz * s0 + nz * o, x1: x0 + ux * s1 + nx * o, z1: z0 + uz * s1 + nz * o, depth: 0.08 });
      // below, the first half metre is open (step on from the side); above, the last metre (step off onto the landing)
      const rails = (a0, a1) => [side(a0, a1, -W / 2 - 0.05), side(a0, a1, W / 2 + 0.05)];
      const end = (s0) => ({ x0: x0 + ux * s0 + nx * (-W / 2), z0: z0 + uz * s0 + nz * (-W / 2), x1: x0 + ux * s0 + nx * (W / 2), z1: z0 + uz * s0 + nz * (W / 2), depth: 0.08 });
      segs.get(level)?.push(...rails(0.5, L), end(L + 0.1));
      // above: the opening's sides and its low end (the drawn guard rails); the head stays open
      if (up != null) segs.get(up)?.push(...rails(STAIR_OPEN_FROM, L), end(STAIR_OPEN_FROM - 0.1));
    }
    for (const r of elements.filter(e => e.type === 'room' && e.kind === 'ramp')) {
      const q = roomRect(r);
      const [sx, sy] = r.slope || [0, -1];
      const alongZ = Math.abs(sy) >= Math.abs(sx);
      const L = alongZ ? q.d : q.w, drop = r.drop_m || FLOOR_TO_FLOOR, landing = Math.min(r.landing_m ?? 1, L / 3);
      const n = Math.hypot(sx, sy) || 1;
      // on a raised plinth the ramp starts at the ground, `raise` below the house floor
      const rr = r.plinth_m || 0;
      ramps.push({ q, cx: q.x + q.w / 2, cz: q.z + q.d / 2, sx: sx / n, sz: sy / n, L, drop: drop - rr, landing, top: base(level) - rr });
      // its retaining walls, both at the top and down in the basement
      const w = alongZ ? [[q.x, q.z, q.x, q.z + q.d], [q.x + q.w, q.z, q.x + q.w, q.z + q.d]] : [[q.x, q.z, q.x + q.w, q.z], [q.x, q.z + q.d, q.x + q.w, q.z + q.d]];
      const walls = w.map(([a, b, c, d]) => ({ x0: a, z0: b, x1: c, z1: d, depth: 0.22 }));
      // a front ramp's last metre is under the house: no wall there at ground level, only below
      const cut = r.under_house ? (r.cover_m || 1.2) : 0;
      const upper = cut ? walls.map(s => {
        const ux = s.x1 - s.x0, uz = s.z1 - s.z0, len = Math.hypot(ux, uz) || 1;
        const downhillAtEnd = (ux * sx + uz * sy) > 0;     // the far end is the low end
        const k = cut / len;
        return downhillAtEnd ? { ...s, x1: s.x1 - ux * k, z1: s.z1 - uz * k } : { ...s, x0: s.x0 + ux * k, z0: s.z0 + uz * k };
      }) : walls;
      segs.get(level)?.push(...upper);
      if (segs.has(-1)) segs.get(-1).push(...walls);
    }
  }
  const levelAt = (y) => order.reduce((best, lv) => (Math.abs(base(lv) - y) < Math.abs(base(best) - y) ? lv : best), order.includes(1) ? 1 : order[0]);
  const groundAt = (x, z, y = 0) => {
    for (const f of flights) {
      const s0 = (x - f.x0) * f.ux + (z - f.z0) * f.uz, o = (x - f.x0) * f.nx + (z - f.z0) * f.nz;
      if (Math.abs(o) > f.W / 2 + 0.1 || s0 < -0.25 || s0 > f.L + 0.25) continue;
      const h = f.from + (f.to - f.from) * Math.max(0, Math.min(1, s0 / f.L));
      if (Math.abs(h - y) < 0.8) return h;                         // on the flight, or stepping onto it
    }
    for (const rp of ramps) {
      if (x < rp.q.x || x > rp.q.x + rp.q.w || z < rp.q.z || z > rp.q.z + rp.q.d) continue;
      const u = (x - rp.cx) * rp.sx + (z - rp.cz) * rp.sz;         // metres downhill from the middle
      const h = rp.top - rp.drop * Math.max(0, Math.min(1, (u + rp.L / 2 - rp.landing) / (rp.L - rp.landing)));
      if (Math.abs(h - y) < 0.8) return h;
    }
    // the storey nearest your feet; off the edge of an upper floor you stay at its height (rails and
    // walls keep you in), outdoors at ground level
    const lv = levelAt(y);
    if (raise && (lv === 1 || !multi)) {
      // outside the house the ground is the plinth's height below the floor: up the steps to go in
      const indoors = (rooms.get(order.includes(1) ? 1 : lv) || []).some(o => x >= o.q.x - 0.1 && x <= o.q.x + o.q.w + 0.1 && z >= o.q.z - 0.1 && z <= o.q.z + o.q.d + 0.1
        && o.r.kind !== 'ramp' && o.r.kind !== 'carlift');
      return indoors ? base(lv) : base(lv) - raise;
    }
    if (lv === 1 || !multi) return base(lv);
    const inside = (rooms.get(lv) || []).some(o => x >= o.q.x - 0.3 && x <= o.q.x + o.q.w + 0.3 && z >= o.q.z - 0.3 && z <= o.q.z + o.q.d + 0.3);
    return inside ? base(lv) : base(order.includes(1) ? 1 : lv);
  };
  const collisionAt = (y) => segs.get(levelAt(y + 0.4)) || [];
  return { groundAt, collisionAt, levelAt };
}

function MiniMap({ rooms, pose, floorName = '' }) {
  const ref = useRef(null);
  const [here, setHere] = useState('');
  useEffect(() => {
    if (!rooms.length) return undefined;
    const rs = rooms.map(r => ({ r, q: roomRect(r) }));
    const x0 = Math.min(...rs.map(o => o.q.x)), z0 = Math.min(...rs.map(o => o.q.z));
    const x1 = Math.max(...rs.map(o => o.q.x + o.q.w)), z1 = Math.max(...rs.map(o => o.q.z + o.q.d));
    const W = 180, H = 180, pad = 8, k = Math.min((W - 2 * pad) / (x1 - x0), (H - 2 * pad) / (z1 - z0));
    const ox = (W - (x1 - x0) * k) / 2, oz = (H - (z1 - z0) * k) / 2;
    let raf, last = '';
    const draw = () => {
      const cv = ref.current;
      if (cv) {
        const g = cv.getContext('2d');
        const dpr = window.devicePixelRatio || 1;
        if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, W, H);
        const p = pose.current;
        const inRoom = rs.find(o => p.x >= o.q.x && p.x <= o.q.x + o.q.w && p.z >= o.q.z && p.z <= o.q.z + o.q.d);
        rs.forEach(o => {
          g.fillStyle = o === inRoom ? 'rgba(234,128,64,0.45)' : o.r.kind === 'hallway' ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.11)';
          g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 1;
          g.fillRect(ox + (o.q.x - x0) * k, oz + (o.q.z - z0) * k, o.q.w * k, o.q.d * k);
          g.strokeRect(ox + (o.q.x - x0) * k, oz + (o.q.z - z0) * k, o.q.w * k, o.q.d * k);
        });
        const px = ox + (p.x - x0) * k, pz = oz + (p.z - z0) * k;
        g.save(); g.translate(px, pz); g.rotate(-p.yaw + Math.PI);
        g.fillStyle = 'rgba(255,255,255,0.18)';
        g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 26, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5); g.closePath(); g.fill();
        g.fillStyle = '#fb923c'; g.beginPath(); g.arc(0, 0, 4, 0, Math.PI * 2); g.fill();
        g.restore();
        const name = inRoom ? inRoom.r.name || '' : 'Outside';
        if (name !== last) { last = name; setHere(name); }
      }
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [rooms, pose]);
  return (
    <div className="pointer-events-none absolute left-4 top-20 z-30 rounded-xl border border-white/10 bg-black/60 p-2 backdrop-blur-md">
      <canvas ref={ref} style={{ width: 180, height: 180 }} />
      <p className="mt-1 text-center text-[11px] font-semibold text-white">{here}</p>
      {floorName && <p className="text-center text-[10px] text-white/60">{floorName}</p>}
    </div>
  );
}

export default function Canvas3D({
  elements = [],
  timeOfDay = 12,
  onPaint,
  walkthroughMode = false,
  roofStyle = 'none',          // 'none' | 'flat' | 'pitched'
  facade = null,               // the front elevation: roof colour, railings
  autoRotate = false,          // the camera circles the house on its own (Overview)
  garden = null,               // the saved garden design (utils/landscape design()), drawn round the house
  onToggleWalkthrough,
  onToggleCeiling,
  fixedQuality = null,         // a set picture quality that isn't saved as the person's choice (Overview)
}) {
  // walking is done on one storey; looking at the house can stack every floor
  const levels = useMemo(() => {
    const by = {};
    elements.forEach(el => { if (el) (by[el.floor || 1] = by[el.floor || 1] || []).push(el); });
    return Object.keys(by).map(Number).sort((a, b) => a - b).map(level => ({ level, elements: by[level] }));
  }, [elements]);
  const { collisionSegments, bounds } = useProcessedArchitecture(elements.filter(e => (e?.floor || 1) >= 1));
  // the walk covers the whole house: every storey's walls, the stairs between them and the ramp down
  const walk = useMemo(() => (walkthroughMode ? walkModel(levels, plinthOf(elements)) : null), [walkthroughMode, levels, elements]);
  const [walkLevel, setWalkLevel] = useState(1);
  useEffect(() => { if (import.meta.env.DEV) window.__walk = walk; }, [walk]);
  const height = levels.length ? levels[levels.length - 1].level * FLOOR_TO_FLOOR : FLOOR_TO_FLOOR;
  const [isPointerLocked, setIsPointerLocked] = useState(false);
  const [showLabels, setShowLabels] = useState(() => { try { return localStorage.getItem('studio_3d_labels') !== '0'; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem('studio_3d_labels', showLabels ? '1' : '0'); } catch { /* private mode */ } }, [showLabels]);
  const pose = useRef({ x: 0, z: 0, yaw: 0 });
  const [showGarden, setShowGarden] = useState(true);
  // a 1 m paved walk round the ground floor's outline (grass beyond it)
  const apronPieces = useMemo(() => {
    const gr = (levels.find(l => l.level >= 1)?.elements || []).filter(e => e?.type === 'room').map(roomRect);
    return gr.length ? slabPieces(footprint(gr, 1.2)) : [];
  }, [levels]);
  // the plinth: a stone band along the foot of the outside walls
  const plinthEdges = useMemo(() => {
    const gr = (levels.find(l => l.level >= 1)?.elements || []).filter(e => e?.type === 'room' && !OPEN_AIR.has(e.kind)).map(roomRect);
    return gr.length ? outline(footprint(gr, WALL_OUTSIDE + 0.03)) : [];
  }, [levels]);
  const [doorsOn, setDoorsOn] = useState(true);
  // how much the picture is worked: High (soft contact shadows, glow, film tone), Balanced, Fast (old laptops, phones)
  const [quality, setQuality] = useState(() => { if (fixedQuality) return fixedQuality; try { return localStorage.getItem('studio_3d_quality') || 'high'; } catch { return 'high'; } });
  useEffect(() => { if (fixedQuality) return; try { localStorage.setItem('studio_3d_quality', quality); } catch { /* private mode */ } }, [quality, fixedQuality]);
  // if the graphics card drops the 3D view (too much at once on a laptop), start it again a moment later
  // at a lighter quality instead of crashing the page
  const [glLost, setGlLost] = useState(false);
  const [glKey, setGlKey] = useState(0);
  const watchContext = useCallback(({ gl }) => {
    gl.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      setGlLost(true);
      setQuality(q => (q === 'high' ? 'balanced' : 'fast'));
      setTimeout(() => { setGlKey(k => k + 1); setGlLost(false); }, 800);
    }, { once: true });
  }, []);
  useEffect(() => { preloadPBR(); }, []);
  // a high-quality still of this view, path traced: { p: progress 0..1 } while it runs, then the image
  const [still, setStill] = useState(null);
  const [stillImage, setStillImage] = useState(null);
  const [stillError, setStillError] = useState('');
  // H hides and shows the doors (handy while walking, when the pointer is locked)
  useEffect(() => {
    const key = (e) => { if (e.code === 'KeyH' && !/input|textarea|select/i.test(e.target?.tagName || '')) setDoorsOn(v => !v); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  // the ground is open where a ramp goes down to the basement
  const rampHoles = useMemo(() => elements.filter(e => e && e.type === 'room' && e.kind === 'ramp' && (e.floor || 1) === 1).map(roomRect), [elements]);
  // a house over a basement with a front ramp stands on a raised plinth
  const raise = useMemo(() => plinthOf(elements), [elements]);
  // the ground, paving and foundation are open over the basement stair as well as the ramp
  const groundHoles = useMemo(() => [...rampHoles,
    ...elements.filter(e => e && e.type === 'stairs' && !e.arrival && (e.floor || 1) < 1).map(stairRect)], [elements, rampHoles]);
  const gardenOn = !!garden && !garden.error && showGarden;

  // Sun calculation using SunCalc
  const date = new Date();
  const hours = Math.floor(timeOfDay);
  const minutes = Math.floor((timeOfDay - hours) * 60);
  date.setHours(hours, minutes, 0, 0);
  const sunPos = SunCalc.getPosition(date, 12.9716, 77.5946);

  const sunDistance = 60;
  const sunX = sunDistance * Math.cos(sunPos.altitude) * Math.sin(sunPos.azimuth);
  const sunY = Math.max(sunDistance * Math.sin(sunPos.altitude), 2);
  const sunZ = sunDistance * Math.cos(sunPos.altitude) * Math.cos(sunPos.azimuth);
  const isDay = sunPos.altitude > 0;
  // the sun aims at the middle of the house, and its shadow covers the whole house (three.js's default
  // shadow camera is only 10 m across, which left most of a house without shadows)
  const span = Math.max(bounds.width, bounds.depth) / 2 + 6;
  const sunTarget = useMemo(() => new THREE.Object3D(), []);
  const bg = isDay ? '#0f0e0d' : '#030712';

  return (
    <div className="absolute inset-0 bg-zinc-950 select-none overflow-hidden" id="studio-3d-viewport">
      {glLost && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-zinc-950/90 text-sm text-zinc-400">
          The 3D view is reloading…
        </div>
      )}
      <Canvas
        key={glKey}
        dpr={quality === 'fast' ? [1, 1.25] : [1, 2]}
        gl={{ antialias: true, reversedDepthBuffer: true, toneMapping: THREE.NeutralToneMapping, toneMappingExposure: isDay ? 1.0 : 0.85 }}
        camera={{
          // the orbit camera stands back in proportion to the house, so small and large plans both fill the view
          position: walkthroughMode ? [bounds.centerX, PLAYER_HEIGHT, bounds.maxZ + 4]
            : [bounds.centerX, Math.max(bounds.width, bounds.depth) * 0.7 + 4 + height, bounds.centerZ + Math.max(bounds.width, bounds.depth) * 0.7 + 4 + height],
          fov: walkthroughMode ? 80 : 45,
          // a nearer far plane and a less tiny near one: more depth precision, so floors and walls stop flickering
          near: 0.15,
          far: 600,
        }}
        shadows="percentage"
        onCreated={watchContext}
      >
        <color attach="background" args={[bg]} />
        {isDay && !still && <Sky sunPosition={[sunX, sunY, sunZ]} distance={4500} turbidity={5} rayleigh={1.1} mieCoefficient={0.004} mieDirectionalG={0.82} />}
        <fog attach="fog" args={[isDay ? '#c6d2dc' : bg, span * 5, span * 16]} />
        {quality !== 'fast' && <Ground holes={groundHoles} center={[bounds.centerX, bounds.centerZ]} />}

        {/* sky and ground bounce, then the sun with shadows sized to the house */}
        <hemisphereLight args={[isDay ? '#dfe8f5' : '#22304f', isDay ? '#6b5a48' : '#0b0b10', isDay ? 0.55 : 0.12]} />
        <ambientLight intensity={isDay ? 0.16 : 0.06} />
        <primitive object={sunTarget} position={[bounds.centerX, 0, bounds.centerZ]} />
        <directionalLight
          position={[bounds.centerX + sunX, sunY, bounds.centerZ + sunZ]}
          target={sunTarget}
          intensity={isDay ? 2.1 : 0.08}
          color={isDay ? '#fff4e2' : '#9fb3d9'}
          castShadow
          shadow-mapSize={quality === 'high' ? [4096, 4096] : [2048, 2048]}
          shadow-camera-left={-span}
          shadow-camera-right={span}
          shadow-camera-top={span}
          shadow-camera-bottom={-span}
          shadow-camera-near={1}
          shadow-camera-far={160}
          shadow-bias={-0.0002}
          shadow-normalBias={0.025}
        />
        <SafeEnvironment preset={isDay ? "city" : "night"} environmentIntensity={isDay ? 0.55 : 0.3} />

        {/* Ground grid */}
        {!still && quality === 'fast' && <Grid
          infiniteGrid
          fadeDistance={120}
          sectionColor="#27272a"
          cellColor="#18181b"
          sectionSize={2}
          cellSize={0.5}
        />}

        {gardenOn && <Garden3D garden={garden} holes={groundHoles} />}

        {/* foundation under the whole house */}
        {!gardenOn && (quality === 'fast'
          ? cutAll([{ x: bounds.centerX - (bounds.width + 5) / 2, z: bounds.centerZ - (bounds.depth + 5) / 2, w: bounds.width + 5, d: bounds.depth + 5 }], groundHoles).map((p, i) => (
            <mesh key={i} position={[p.x + p.w / 2, -0.1, p.z + p.d / 2]} receiveShadow><boxGeometry args={[p.w, 0.2, p.d]} /><meshStandardMaterial color="#2a2724" roughness={0.9} /></mesh>))
          : cutAll(apronPieces, groundHoles).map((p, i) => <Apron key={i} p={p} />))}
        {quality !== 'fast' && <Plinth edges={plinthEdges} height={Math.max(0.45, raise)} doors={(levels.find(l => l.level >= 1)?.elements || []).filter(e => e?.type === 'door')} />}

        <FacadeContext.Provider value={facade}>
        <DoorsContext.Provider value={doorsOn}>
        <QualityContext.Provider value={quality}>
        {/* every storey at its height; lights inside, the roof on the top one */}
        {raise > 0 && <RaisedPlinth elements={elements} holes={groundHoles} raise={raise} />}
        <group position={[0, raise, 0]}>
        {levels.map(({ level, elements: els }, i) => (
          <Storey
            key={level}
            elements={els}
            level={levels.length > 1 ? level : 1}
            isTop={i === levels.length - 1}
            onPaint={onPaint}
            roofStyle={roofStyle}
            isDay={isDay}
            below={levels[i - 1]?.elements}
            above={levels[i + 1]?.elements}
          />
        ))}
        </group>
        </QualityContext.Provider>
        </DoorsContext.Provider>
        </FacadeContext.Provider>

        {/* room names floating over each room, when looking at the model */}
        {!walkthroughMode && showLabels && !still && <group position={[0, raise, 0]}><RoomLabels levels={levels} /></group>}
        {walkthroughMode && <PoseProbe out={pose} />}

        {/* Controls: First-Person Walkthrough (Feature A) vs Orbit Mode */}
        {walkthroughMode ? (
          <FirstPersonPlayer
            collisionSegments={collisionSegments}
            collisionAt={walk?.collisionAt}
            groundAt={walk?.groundAt}
            bounds={bounds}
            dragLook                          // a trackpad, or a browser that refuses to capture the mouse, can still look and walk
            onLockChange={setIsPointerLocked}
          />
        ) : (
          <OrbitControls
            makeDefault
            enabled={!still}
            target={[bounds.centerX, Math.min(height / 2, 4), bounds.centerZ]}
            maxPolarAngle={Math.PI / 2 + 0.05}
            autoRotate={autoRotate}
            autoRotateSpeed={0.8}
            minDistance={2}
            maxDistance={180}
            dampingFactor={0.05}
          />
        )}
        {import.meta.env.DEV && <DevHandle />}
        {still && <StillRender finishNow={!!still.finish} onProgress={(p) => setStill(s => (s ? { ...s, p } : s))}
          onDone={(url) => { setStill(null); setStillImage(url); }}
          onFail={(e) => { console.error('Still render failed', e); setStill(null); setStillError('This graphics card could not render the still. Try Photo Render instead.'); }} />}
        {!still && <PostFX quality={quality} night={!isDay} />}
      </Canvas>

      {walkthroughMode && <LevelWatch walk={walk} pose={pose} onLevel={setWalkLevel} />}
      {walkthroughMode && <MiniMap key={walkLevel} rooms={(levels.find(l => l.level === walkLevel) || levels.find(l => l.level >= 1) || levels[0])?.elements.filter(e => e.type === 'room') || []}
        pose={pose} floorName={levels.length > 1 ? (walkLevel === -1 ? 'Basement' : walkLevel === 1 ? 'Ground floor' : `Floor ${walkLevel}`) : ''} />}
      {!walkthroughMode && (
        <button onClick={() => setShowLabels(v => !v)}
          className={`absolute bottom-20 left-4 z-20 rounded-full border px-3 py-1.5 text-[11px] backdrop-blur-md ${showLabels ? 'border-zinc-600 bg-zinc-900/80 text-zinc-100' : 'border-zinc-800 bg-zinc-950/70 text-zinc-500'}`}>
          {showLabels ? 'Room names on' : 'Room names off'}
        </button>
      )}
      {!walkthroughMode && (
        <button onClick={() => { setStillError(''); setStill({ p: 0 }); }} disabled={!!still}
          title="A near-photographic picture of this view: light bouncing round the rooms. About half a minute."
          className="absolute bottom-44 left-4 z-20 rounded-full border border-indigo-400/40 bg-indigo-500/15 px-3 py-1.5 text-[11px] text-indigo-100 backdrop-blur-md hover:bg-indigo-500/25 disabled:opacity-60">
          {still ? `Rendering… ${Math.round(still.p * 100)} %` : 'High-quality still'}
        </button>
      )}
      {still && (
        <button onClick={() => setStill(s => (s ? { ...s, finish: true } : s))}
          className="absolute bottom-56 left-4 z-20 rounded-full border border-zinc-600 bg-zinc-900/80 px-3 py-1.5 text-[11px] text-zinc-100 backdrop-blur-md">
          Finish now
        </button>
      )}
      {still && (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-30 h-1 bg-zinc-900">
          <div className="h-full bg-indigo-400 transition-[width]" style={{ width: `${Math.round(still.p * 100)}%` }} />
        </div>
      )}
      {stillError && <p className="absolute bottom-56 left-4 z-20 max-w-xs rounded-lg bg-rose-500/15 px-3 py-2 text-[11px] text-rose-100">{stillError}</p>}
      {stillImage && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm">
          <div className="flex max-h-full max-w-full flex-col items-center gap-3">
            <img src={stillImage} alt="High-quality still of the house" className="max-h-[75vh] max-w-full rounded-xl border border-zinc-700 shadow-2xl" />
            <div className="flex gap-2">
              <a href={stillImage} download="house-still.png" className="rounded-full bg-white px-4 py-2 text-xs font-medium text-black hover:bg-zinc-200">Download PNG</a>
              <button onClick={() => setStillImage(null)} className="rounded-full border border-zinc-700 px-4 py-2 text-xs text-zinc-200 hover:bg-zinc-800">Close</button>
            </div>
          </div>
        </div>
      )}
      <button onClick={() => setQuality(q => ({ high: 'balanced', balanced: 'fast', fast: 'high' }[q] || 'high'))}
        title="Picture quality: High looks best; Fast keeps older laptops and phones smooth"
        className={`absolute z-20 rounded-full border border-zinc-600 bg-zinc-900/80 px-3 py-1.5 text-[11px] text-zinc-100 backdrop-blur-md ${walkthroughMode ? 'top-14 right-4' : 'bottom-36 left-4'}`}>
        Quality: {{ high: 'High', balanced: 'Balanced', fast: 'Fast' }[quality]}
      </button>
      <button onClick={() => setDoorsOn(v => !v)} title="Hide the doors to see through every doorway (H)"
        className={`absolute z-20 rounded-full border px-3 py-1.5 text-[11px] backdrop-blur-md ${walkthroughMode ? 'top-4 right-4' : 'bottom-28 left-4'} ${doorsOn ? 'border-zinc-600 bg-zinc-900/80 text-zinc-100' : 'border-zinc-800 bg-zinc-950/70 text-zinc-500'}`}>
        {doorsOn ? 'Doors on' : 'Doors off'} <span className="text-zinc-500">· H</span>
      </button>
      {!walkthroughMode && garden && !garden.error && (
        <button onClick={() => setShowGarden(v => !v)}
          className={`absolute bottom-20 left-36 z-20 rounded-full border px-3 py-1.5 text-[11px] backdrop-blur-md ${showGarden ? 'border-zinc-600 bg-zinc-900/80 text-zinc-100' : 'border-zinc-800 bg-zinc-950/70 text-zinc-500'}`}>
          {showGarden ? 'Garden on' : 'Garden off'}
        </button>
      )}

      {/* ============================================================= */}
      {/* HUD OVERLAYS & CONTROLS FOR WALKTHROUGH MODE (Feature A)      */}
      {/* ============================================================= */}
      {walkthroughMode && (
        <>
          {/* Center Crosshair Reticle */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20">
            <div className="relative w-4 h-4 flex items-center justify-center">
              <div className="w-1 h-1 bg-white/80 rounded-full shadow-[0_0_6px_rgba(255,255,255,0.8)]"></div>
              <div className="absolute w-3 h-0.5 bg-white/40"></div>
              <div className="absolute h-3 w-0.5 bg-white/40"></div>
            </div>
          </div>

          {/* Dynamic Click-to-Lock Overlay */}
          <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-30 pointer-events-none flex flex-col items-center gap-2">
            {!isPointerLocked ? (
              <div className="px-5 py-2.5 rounded-full bg-zinc-950/95 backdrop-blur-md border border-emerald-500/70 text-xs font-medium text-zinc-100 shadow-[0_0_25px_rgba(16,185,129,0.3)] flex items-center gap-3 animate-pulse">
                <div className="flex items-center gap-1.5 text-emerald-400 font-bold">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping"></span>
                  <span>CLICK CANVAS TO ENTER FIRST-PERSON</span>
                </div>
                <span className="text-zinc-600">|</span>
                <span className="text-zinc-300">Lock mouse & walk with <b className="text-white">WASD</b></span>
              </div>
            ) : (
              <div className="px-5 py-2.5 rounded-full bg-zinc-950/85 backdrop-blur-md border border-zinc-700/80 text-xs font-medium text-zinc-200 shadow-2xl flex items-center gap-3">
                <div className="flex items-center gap-1.5 text-emerald-400 font-semibold">
                  <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                  <span>WALKTHROUGH ACTIVE</span>
                </div>
                <span className="text-zinc-600">|</span>
                <span className="text-zinc-300">Mouse look • <b className="text-white">W A S D</b> walk • <b className="text-white">SHIFT</b> sprint • <b className="text-white">H</b> doors • <b className="text-white">ESC</b> unlock</span>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// =================================================================
// BASEMENT: the garage door, the ramp down and the car lift
// =================================================================
const GARAGE_FINISHES = {
  charcoal: { panel: '#52565d', groove: '#1f2023', metal: 0.45, rough: 0.4 },
  wood: { panel: '#7a4f2e', groove: '#3b2616', metal: 0, rough: 0.7 },
  white: { panel: '#e7e5e1', groove: '#a9a6a0', metal: 0.2, rough: 0.5 },
};

/** A sectional garage door, closed: five ribbed panels in a slim frame, a glazed top row, a light above. */
function GarageDoor({ w, h, depth, finish = 'charcoal' }) {
  const f = GARAGE_FINISHES[finish] || GARAGE_FINISHES.charcoal;
  const n = 5, frame = 0.07, ph = (h - frame) / n, pw = w - 2 * frame;
  return (
    <group>
      {/* frame */}
      {[[-w / 2 + frame / 2, h / 2, frame, h], [w / 2 - frame / 2, h / 2, frame, h], [0, h - frame / 2, w, frame]].map(([x, y, fw, fh], i) => (
        <mesh key={i} position={[x, y, 0]} castShadow>
          <boxGeometry args={[fw, fh, depth * 1.15]} />
          <meshStandardMaterial color="#141414" roughness={0.6} metalness={0.4} />
        </mesh>
      ))}
      {/* the panels, with a shadow groove between each and a rib along the middle */}
      {Array.from({ length: n }).map((_, i) => {
        const y = ph * (i + 0.5);
        const top = i === n - 1;
        return (
          <group key={i} position={[0, y, 0]}>
            <mesh castShadow receiveShadow>
              <boxGeometry args={[pw, ph - 0.025, 0.06]} />
              <meshStandardMaterial color={f.panel} roughness={f.rough} metalness={f.metal} />
            </mesh>
            <mesh position={[0, -ph / 2 + 0.006, 0]}>
              <boxGeometry args={[pw, 0.012, 0.07]} />
              <meshStandardMaterial color={f.groove} roughness={0.9} />
            </mesh>
            {!top && [-1, 1].map(side => (
              <mesh key={side} position={[0, 0, side * 0.032]}>
                <boxGeometry args={[pw * 0.96, 0.018, 0.006]} />
                <meshStandardMaterial color={f.groove} roughness={0.8} />
              </mesh>
            ))}
            {top && Array.from({ length: 4 }).map((__, k) => [-1, 1].map(side => (
              <mesh key={`${k}${side}`} position={[-pw / 2 + pw * (k + 0.5) / 4, 0, side * 0.032]}>
                <boxGeometry args={[pw / 4 - 0.12, ph * 0.5, 0.008]} />
                <meshPhysicalMaterial color="#9fb6c8" roughness={0.08} metalness={0.1} transmission={0.2} opacity={0.85} transparent />
              </mesh>
            )))}
          </group>
        );
      })}
      {/* handle and a light over the door, both faces */}
      {[-1, 1].map(side => (
        <group key={side}>
          <mesh position={[0, 0.45, side * 0.05]}>
            <boxGeometry args={[0.32, 0.03, 0.03]} />
            <meshStandardMaterial color="#c9c9c9" metalness={0.9} roughness={0.25} />
          </mesh>
          <mesh position={[0, h + 0.18, side * (depth / 2 + 0.05)]}>
            <boxGeometry args={[0.5, 0.06, 0.08]} />
            <meshStandardMaterial color="#fff3d6" emissive="#ffe3a3" emissiveIntensity={1.2} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** The ramp down to the basement: a level landing inside the gate, a ribbed concrete slope, retaining
 *  walls with a low parapet each side and a drain across the bottom. Drawn on the ground floor. */
function CarRamp({ room }) {
  const r = roomRect(room);
  const [sx, sy] = room.slope || [0, -1];
  const alongZ = Math.abs(sy) >= Math.abs(sx);
  const L = alongZ ? r.d : r.w, across = alongZ ? r.w : r.d;
  const wallT = 0.22, W = across - 2 * wallT;
  // on a raised plinth the ground is `raise` below the house floor: the ramp starts there and drops the rest
  const raise = room.plinth_m || 0;
  const drop = (room.drop_m || FLOOR_TO_FLOOR) - raise, landing = Math.min(room.landing_m ?? 1, L / 3);
  const Ls = L - landing, len = Math.hypot(Ls, drop), theta = Math.atan2(drop, Ls);
  const yaw = Math.atan2(-sx, -sy);
  const ribs = Math.floor(len / 0.35);
  const isDay = useContext(DayContext);
  // covered from where the slope is 2.4 m down (a car's headroom under a 0.24 m slab) to the bottom
  // a front ramp's last metre or so runs in under the house (room.cover_m); otherwise covered from where
  // a car has headroom under a slab
  const under = !!room.under_house;
  const coverFrom = under ? Math.max(landing, L - (room.cover_m || 1.2)) : landing + Math.min(1, 2.4 / drop) * Ls;
  const openL = under ? coverFrom : L;                   // the part out in the yard, with parapets
  const lampCount = Math.max(2, Math.round(Ls / 2.5));
  return (
    <group position={[r.x + r.w / 2, -raise, r.z + r.d / 2]} rotation={[0, yaw, 0]}>
      {/* landing */}
      <mesh position={[0, -0.1, L / 2 - landing / 2]} receiveShadow>
        <boxGeometry args={[W, 0.2, landing]} />
        <meshStandardMaterial color="#8d8a84" roughness={0.95} />
      </mesh>
      {/* the slope, with anti-skid ribs */}
      <group position={[0, -drop / 2, -L / 2 + Ls / 2]} rotation={[-theta, 0, 0]}>
        <mesh position={[0, -0.12, 0]} receiveShadow castShadow>
          <boxGeometry args={[W, 0.24, len]} />
          <meshStandardMaterial color="#8a8780" roughness={0.95} />
        </mesh>
        {Array.from({ length: ribs }).map((_, i) => (
          <mesh key={i} position={[0, 0.01, -len / 2 + (i + 0.5) * (len / ribs)]}>
            <boxGeometry args={[W * 0.94, 0.02, 0.06]} />
            <meshStandardMaterial color="#6f6c66" roughness={1} />
          </mesh>
        ))}
        {/* yellow edge lines */}
        {[-1, 1].map(side => (
          <mesh key={side} position={[side * (W / 2 - 0.12), 0.012, 0]}>
            <boxGeometry args={[0.1, 0.02, len]} />
            <meshStandardMaterial color="#e0b429" roughness={0.7} />
          </mesh>
        ))}
      </group>
      {/* the drain at the bottom */}
      <mesh position={[0, -drop + 0.01, -L / 2 + 0.2]}>
        <boxGeometry args={[W, 0.03, 0.3]} />
        <meshStandardMaterial color="#2a2a2a" metalness={0.6} roughness={0.5} />
      </mesh>
      {/* the lower end runs under the house: a covered slab over it from where a car has headroom, lit in
          its soffit, to the garage door at the bottom */}
      {coverFrom < L && (
        <group position={[0, raise, -L / 2 + (L - coverFrom) / 2]}>
          <mesh position={[0, -0.12, 0]} castShadow receiveShadow>
            <boxGeometry args={[across + 0.1, 0.24, L - coverFrom]} />
            <meshStandardMaterial color="#d6d0c6" roughness={0.85} />
          </mesh>
          {/* a band along the front edge of the cover */}
          <mesh position={[0, -0.32, (L - coverFrom) / 2 - 0.1]}>
            <boxGeometry args={[across + 0.1, 0.18, 0.2]} />
            <meshStandardMaterial color="#9c968c" roughness={0.8} />
          </mesh>
          {Array.from({ length: Math.max(1, Math.round((L - coverFrom) / 2.4)) }).map((_, i, arr) => (
            <mesh key={i} position={[0, -0.25, -(L - coverFrom) / 2 + ((i + 0.5) / arr.length) * (L - coverFrom)]}>
              <boxGeometry args={[0.9, 0.02, 0.12]} />
              <meshStandardMaterial color="#fff6e0" emissive="#ffe2a8" emissiveIntensity={isDay ? 0.6 : 2.2} />
            </mesh>
          ))}
          <pointLight position={[0, -0.6, 0]} intensity={isDay ? 0.6 : 4} distance={L - coverFrom + 3} decay={1.6} color="#ffe2b0" />
        </group>
      )}
      {/* wall lights down both sides, just above the slope */}
      {Array.from({ length: lampCount }).map((_, i) => {
        const u = landing + ((i + 0.5) / lampCount) * Ls;                    // metres from the top
        const y = -drop * Math.max(0, (u - landing) / Ls) + 1.1;
        return [-1, 1].map(side => (
          <mesh key={`${i}${side}`} position={[side * (W / 2 - 0.02), y, L / 2 - u]}>
            <boxGeometry args={[0.04, 0.08, 0.22]} />
            <meshStandardMaterial color="#fff6e0" emissive="#ffd99a" emissiveIntensity={isDay ? 0.5 : 2.4} />
          </mesh>
        ));
      })}
      {!isDay && <pointLight position={[0, -drop / 2 + 1.2, -L / 2 + Ls / 2]} intensity={3} distance={Ls} decay={1.4} color="#ffd9a0" />}
      {/* the gate at the road: two pillars with lamps and a sliding steel gate across the drive */}
      {room.gate !== false && (
        <group position={[0, 0, L / 2]}>
          {[-1, 1].map(side => (
            <group key={side} position={[side * (across / 2 + 0.05), 0, 0]}>
              <mesh position={[0, 0.85, 0]} castShadow>
                <boxGeometry args={[0.4, 1.7, 0.4]} />
                <meshStandardMaterial color="#9c968c" roughness={0.85} />
              </mesh>
              <mesh position={[0, 1.78, 0]}>
                <boxGeometry args={[0.24, 0.16, 0.24]} />
                <meshStandardMaterial color="#fff3d6" emissive="#ffdca0" emissiveIntensity={isDay ? 0.4 : 2.6} />
              </mesh>
            </group>
          ))}
          <group position={[0, 0, 0.05]}>
            <mesh position={[0, 1.45, 0]} castShadow><boxGeometry args={[W, 0.06, 0.05]} /><meshStandardMaterial color="#2a2724" metalness={0.6} roughness={0.4} /></mesh>
            <mesh position={[0, 0.12, 0]} castShadow><boxGeometry args={[W, 0.06, 0.05]} /><meshStandardMaterial color="#2a2724" metalness={0.6} roughness={0.4} /></mesh>
            {Array.from({ length: Math.round(W / 0.14) }).map((_, i, arr) => (
              <mesh key={i} position={[-W / 2 + ((i + 0.5) / arr.length) * W, 0.78, 0]} castShadow>
                <boxGeometry args={[0.025, 1.3, 0.025]} />
                <meshStandardMaterial color="#2a2724" metalness={0.6} roughness={0.4} />
              </mesh>
            ))}
          </group>
          {!isDay && <pointLight position={[0, 2.2, 0.6]} intensity={2} distance={7} decay={1.6} color="#ffdca0" />}
        </group>
      )}
      {/* retaining walls, 0.9 m above the ground at the top as a parapet with a coping */}
      {[-1, 1].map(side => (
        <group key={side} position={[side * (W / 2 + wallT / 2), 0, 0]}>
          {/* below ground the whole length; the parapet above ground only where it is out in the yard */}
          <mesh position={[0, -drop / 2, 0]} castShadow receiveShadow>
            <boxGeometry args={[wallT, drop, L]} />
            <meshStandardMaterial color="#c9c3b8" roughness={0.9} />
          </mesh>
          <mesh position={[0, 0.45, L / 2 - openL / 2]} castShadow receiveShadow>
            <boxGeometry args={[wallT, 0.9, openL]} />
            <meshStandardMaterial color="#c9c3b8" roughness={0.9} />
          </mesh>
          <mesh position={[0, 0.93, L / 2 - openL / 2]} castShadow>
            <boxGeometry args={[wallT + 0.06, 0.06, openL]} />
            <meshStandardMaterial color="#9c968c" roughness={0.8} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** A hydraulic car lift by the gate: a chequer-plate platform flush with the drive, hazard edges, guide posts. */
function CarLift({ room }) {
  const r = roomRect(room);
  return (
    <group position={[r.x + r.w / 2, 0, r.z + r.d / 2]}>
      <mesh position={[0, -0.04, 0]} receiveShadow castShadow>
        <boxGeometry args={[r.w - 0.3, 0.08, r.d - 0.3]} />
        <meshStandardMaterial color="#8e9399" metalness={0.75} roughness={0.35} />
      </mesh>
      {[[0, -(r.d - 0.3) / 2, r.w - 0.3, 0.12], [0, (r.d - 0.3) / 2, r.w - 0.3, 0.12], [-(r.w - 0.3) / 2, 0, 0.12, r.d - 0.3], [(r.w - 0.3) / 2, 0, 0.12, r.d - 0.3]].map(([x, z, w, d], i) => (
        <mesh key={i} position={[x, 0.005, z]}>
          <boxGeometry args={[w, 0.02, d]} />
          <meshStandardMaterial color={i % 2 ? '#e0b429' : '#d9a91f'} roughness={0.6} />
        </mesh>
      ))}
      {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b], i) => (
        <mesh key={i} position={[a * (r.w / 2 - 0.1), 0.45, b * (r.d / 2 - 0.1)]} castShadow>
          <boxGeometry args={[0.12, 0.9, 0.12]} />
          <meshStandardMaterial color="#e0b429" roughness={0.5} metalness={0.3} />
        </mesh>
      ))}
    </group>
  );
}


// =================================================================
// GROUND: grass to the horizon round the house, paving round its plinth
// =================================================================
/** Grass round the house (a ramp's hole left open), out far enough to meet the haze. */
function Ground({ holes = [], center = [0, 0] }) {
  const size = 240;
  const pieces = useMemo(() => cutAll([{ x: center[0] - size / 2, z: center[1] - size / 2, w: size, d: size }], holes), [holes, center]);
  return pieces.map((p, i) => <GrassPiece key={i} p={p} />);
}

function GrassPiece({ p }) {
  const maps = usePBR('leafy_grass', p.w, p.d);
  return (
    <mesh position={[p.x + p.w / 2, -0.035, p.z + p.d / 2]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
      <planeGeometry args={[p.w, p.d]} />
      {maps ? <meshStandardMaterial {...maps} color="#b9c9a0" roughness={1} envMapIntensity={0.4} /> : <meshStandardMaterial color="#5f7a45" roughness={1} />}
    </mesh>
  );
}

/** The paved apron round the plinth. */
function Apron({ p }) {
  const maps = usePBR('stone_pavers', p.w, p.d);
  return (
    <mesh position={[p.x + p.w / 2, -0.1, p.z + p.d / 2]} receiveShadow>
      <boxGeometry args={[p.w, 0.2, p.d]} />
      {maps ? <meshStandardMaterial {...maps} color="#f2efe9" roughness={1} /> : <meshStandardMaterial color="#8d877e" roughness={0.9} />}
    </mesh>
  );
}


/** A door leaf in real walnut veneer, grain running up the door. */
function DoorLeafMaterial() {
  const veneer = useSharedPBR('walnut_veneer', 1, 2.4);
  return veneer ? <meshStandardMaterial {...veneer} color="#d9c2ad" roughness={0.8} /> : <meshStandardMaterial color="#3e2723" roughness={0.6} />;
}

/** Skirting boards round every room's walls, broken at the doorways: the detail that makes a room read as built. */
function Skirting({ rooms, doors, walls = [] }) {
  const pieces = useMemo(() => {
    const out = [];
    const H = 0.1, T = 0.015, inset = 0.2 + T / 2;             // walls are 0.4 m: their face is 0.2 m off the line
    const gaps = doors.map(d => {
      const a = ((d.angle || 0) * Math.PI) / 180, L = (d.width || 0) * SCALE;
      const x0 = (d.left || 0) * SCALE, z0 = (d.top || 0) * SCALE;
      return { x0: Math.min(x0, x0 + L * Math.cos(a)), x1: Math.max(x0, x0 + L * Math.cos(a)), z0: Math.min(z0, z0 + L * Math.sin(a)), z1: Math.max(z0, z0 + L * Math.sin(a)) };
    });
    rooms.forEach(r => {
      if (OPEN_AIR.has(r.kind) || ['parking', 'staircase', 'lift', 'hallway', 'ramp', 'carlift'].includes(r.kind)) return;
      const q = roomRect(r);
      const sides = [
        { h: true, c: q.z, lo: q.x, hi: q.x + q.w, n: 1 }, { h: true, c: q.z + q.d, lo: q.x, hi: q.x + q.w, n: -1 },
        { h: false, c: q.x, lo: q.z, hi: q.z + q.d, n: 1 }, { h: false, c: q.x + q.w, lo: q.z, hi: q.z + q.d, n: -1 },
      ];
      // a skirting runs only where there is a wall: an open-plan edge (living into dining) has none
      const lines = walls.map(w => {
        const a = ((w.angle || 0) * Math.PI) / 180, L = (w.width || 0) * SCALE;
        const x0 = (w.left || 0) * SCALE, z0 = (w.top || 0) * SCALE, x1 = x0 + L * Math.cos(a), z1 = z0 + L * Math.sin(a);
        const half = ((w.height || 8) * SCALE) / 2;          // the wall's own thickness, halved
        return Math.abs(Math.sin(a)) < 0.5 ? { h: true, c: z0, half, lo: Math.min(x0, x1), hi: Math.max(x0, x1) } : { h: false, c: x0, half, lo: Math.min(z0, z1), hi: Math.max(z0, z1) };
      });
      sides.forEach(sd => {
        // the wall along this side: its line can sit on the room's edge (a drawn plan) or up to half a wall
        // outside it (a read plan, whose rooms stop at the wall's face); the skirting goes on the wall's face
        const runs = lines.filter(l => l.h === sd.h && (l.c - sd.c) * sd.n <= 0.05 && (sd.c - l.c) * sd.n <= l.half + 0.3)
          .map(l => [Math.max(sd.lo + inset, l.lo), Math.min(sd.hi - inset, l.hi), l.c + sd.n * (l.half + T / 2)]).filter(([a, b]) => b - a > 0.1);
        runs.forEach(([lo0, hi0, face]) => {
        const cuts = gaps.filter(g => (sd.h ? Math.abs((g.z0 + g.z1) / 2 - sd.c) < 0.3 && g.x1 - g.x0 > 0.2 : Math.abs((g.x0 + g.x1) / 2 - sd.c) < 0.3 && g.z1 - g.z0 > 0.2))
          .map(g => (sd.h ? [g.x0 - 0.05, g.x1 + 0.05] : [g.z0 - 0.05, g.z1 + 0.05])).sort((a, b) => a[0] - b[0]);
        let at = lo0;
        for (const [a, b] of [...cuts, [hi0, hi0]]) {
          const e = Math.min(a, hi0);
          if (e - at > 0.1) {
            const mid = (at + e) / 2, len = e - at, off = face;
            out.push(sd.h ? { x: mid, z: off, w: len, d: T } : { x: off, z: mid, w: T, d: len });
          }
          at = Math.max(at, b);
        }
        });
      });
    });
    return out;
  }, [rooms, doors, walls]);
  return pieces.map((p, i) => (
    <mesh key={i} position={[p.x, 0.05 + 0.025, p.z]} receiveShadow>
      <boxGeometry args={[p.w, 0.1, p.d]} />
      <meshStandardMaterial color="#f1eee8" roughness={0.45} />
    </mesh>
  ));
}


/** A plastered ceiling: off-white with the faint texture of a trowelled finish. */
function CeilingMaterial({ color = '#f3f1ed' }) {
  const fine = useSharedPBR('white_plaster_02', 1.5, 1.5);
  return <meshStandardMaterial color={color} roughness={0.95} normalMap={fine?.normalMap} normalScale={[0.2, 0.2]} />;
}


/** A 0.45 m plinth band round the base of the house, standing just proud of the render, open at doorways. */
/** How high a house stands on a raised plinth (over a basement with a front ramp), metres; 0 if not. */
function plinthOf(elements) {
  return Math.max(0, ...(elements || []).filter(e => e && e.type === 'room' && e.kind === 'ramp' && e.plinth_m).map(e => e.plinth_m));
}

/** The raised plinth: solid under the ground floor (open over the ramp and the basement stair). Every
 *  outside door gets a landing and a flight of steps down to the ground, with handrails; a flight that
 *  would run into the ramp turns to run along the wall instead. A patio or sit-out raised with the house
 *  gets a railing round its open edges and its own steps down to the garden. */
const OUTDOOR_AT_GROUND = new Set(['patio', 'terrace', 'deck', 'balcony']);
const boxHit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.z < b.z + b.d && a.z + a.d > b.z;

function RaisedPlinth({ elements, holes, raise }) {
  // the basement's roof where no house stands on it: a raised paved terrace at floor level
  const podium = useMemo(() => {
    const base = (elements || []).filter(e => e && e.type === 'room' && (e.floor || 1) < 1).map(roomRect);
    const over = (elements || []).filter(e => e && e.type === 'room' && (e.floor || 1) === 1 && e.kind !== 'ramp' && e.kind !== 'carlift').map(roomRect);
    return cutAll(base, [...over, ...holes]).filter(p => p.w > 0.3 && p.d > 0.3);
  }, [elements, holes]);
  const concrete = useSharedPBR('brushed_concrete', 2, 0.4);
  const ground = useMemo(() => (elements || []).filter(e => e && (e.floor || 1) === 1), [elements]);
  const rooms = useMemo(() => ground.filter(e => e.type === 'room' && e.kind !== 'ramp' && e.kind !== 'carlift'), [ground]);
  const mass = useMemo(() => cutAll(rooms.map(roomRect), holes), [rooms, holes]);
  const n = Math.max(3, Math.round(raise / 0.17)), rise = raise / n, tread = 0.3, run = n * tread;
  const plan = useMemo(() => {
    const keepOut = [...holes, ...ground.filter(e => e.kind === 'ramp' || e.kind === 'carlift').map(roomRect)];
    const inside = (x, z, set = rooms) => set.some(r => { const q = roomRect(r); return x > q.x && x < q.x + q.w && z > q.z && z < q.z + q.d; });
    // a flight from (x, z) going out along (ox, oz), `w` wide: its footprint on the ground
    const foot = (x, z, ox, oz, w, len) => {
      const ax = x + ox * len, az = z + oz * len, nx = -oz, nz = ox;
      const xs = [x + nx * w / 2, x - nx * w / 2, ax + nx * w / 2, ax - nx * w / 2], zs = [z + nz * w / 2, z - nz * w / 2, az + nz * w / 2, az - nz * w / 2];
      return { x: Math.min(...xs), z: Math.min(...zs), w: Math.max(...xs) - Math.min(...xs), d: Math.max(...zs) - Math.min(...zs) };
    };
    const clear = (b) => !keepOut.some(h => boxHit(b, h)) && !rooms.some(r => boxHit(b, roomRect(r)))
      && !podium.some(q => boxHit(b, { x: q.x + 0.05, z: q.z + 0.05, w: q.w - 0.1, d: q.d - 0.1 }));
    const flights = [];
    const addFlight = (mx, mz, ox, oz, w, landing, force = true) => {
      // straight out first; else turned along the wall, to whichever side is free
      const sx = mx + ox * landing, sz = mz + oz * landing;
      if (clear(foot(sx, sz, ox, oz, w, run))) { flights.push({ x: mx, z: mz, ox, oz, w, landing, turn: 0 }); return true; }
      for (const sgn of [1, -1]) {
        const tx = -oz * sgn, tz = ox * sgn;            // along the wall
        const cx = mx + ox * (landing - w / 2) + tx * (w / 2), cz = mz + oz * (landing - w / 2) + tz * (w / 2);
        if (clear(foot(cx, cz, tx, tz, w, run))) { flights.push({ x: mx, z: mz, ox, oz, w, landing, turn: sgn }); return true; }
      }
      if (force) flights.push({ x: mx, z: mz, ox, oz, w, landing, turn: 0 });   // nothing better: straight out
      return force;
    };
    const indoor = rooms.filter(r => !OUTDOOR_AT_GROUND.has(r.kind));
    for (const d of ground.filter(e => e.type === 'door' && !e.garage)) {
      const a = ((d.angle || 0) * Math.PI) / 180, L = (d.width || 0) * SCALE;
      const x0 = (d.left || 0) * SCALE, z0 = (d.top || 0) * SCALE;
      const mx = x0 + (L / 2) * Math.cos(a), mz = z0 + (L / 2) * Math.sin(a);
      const nx = -Math.sin(a), nz = Math.cos(a);
      const pIn = inside(mx + nx * 0.6, mz + nz * 0.6), qIn = inside(mx - nx * 0.6, mz - nz * 0.6);
      if (pIn === qIn) continue;                         // an inside door, or one onto a raised patio
      const ox = pIn ? -nx : nx, oz = pIn ? -nz : nz;
      // out onto the raised terrace, level: no steps (looked for anywhere in the 1.5 m in front of the door,
      // with a little slack, so a terrace that starts just past the wall isn't missed and given buried steps)
      const onPodium = [0.3, 0.6, 0.9, 1.2, 1.5].some(t => {
        const ex = mx + ox * t, ez = mz + oz * t;
        return podium.some(q => ex > q.x - 0.25 && ex < q.x + q.w + 0.25 && ez > q.z - 0.25 && ez < q.z + q.d + 0.25);
      });
      if (onPodium) continue;
      addFlight(mx + ox * 0.12, mz + oz * 0.12, ox, oz, Math.max(1.2, L + 0.4), 1.2);
    }
    // raised outdoor spaces: railings on their open edges, a gap and a flight down in the longest one
    const rails = [];
    const decks = [...rooms.filter(r => OUTDOOR_AT_GROUND.has(r.kind)).map(r => ({ q: roomRect(r), r })), ...podium.map(q => ({ q, r: null }))];
    const onDeck = (x, z, self) => rooms.some(o => o !== self.r && inside(x, z, [o])) || podium.some(q => q !== self.q && x > q.x && x < q.x + q.w && z > q.z && z < q.z + q.d);
    const bigPodium = podium.reduce((m, q) => (!m || q.w * q.d > m.w * m.d ? q : m), null);
    for (const dk of decks) {
      const q = dk.q;
      // each side, walked every 25 cm: only the stretches with a drop beyond them get a railing (a side
      // that is partly against the house or another piece of the terrace used to be railed all along,
      // leaving rails standing across the middle of the terrace)
      const sides = [];
      for (const sd of [
        { a: [q.x, q.z], b: [q.x + q.w, q.z], o: [0, -1] }, { a: [q.x, q.z + q.d], b: [q.x + q.w, q.z + q.d], o: [0, 1] },
        { a: [q.x, q.z], b: [q.x, q.z + q.d], o: [-1, 0] }, { a: [q.x + q.w, q.z], b: [q.x + q.w, q.z + q.d], o: [1, 0] },
      ]) {
        const len = Math.hypot(sd.b[0] - sd.a[0], sd.b[1] - sd.a[1]);
        const ux = (sd.b[0] - sd.a[0]) / len, uz = (sd.b[1] - sd.a[1]) / len, step = 0.25, n = Math.max(1, Math.round(len / step));
        let start = null;
        for (let i = 0; i <= n; i++) {
          const t = Math.min(len, (i + 0.5) * (len / n));
          const open = i < n && !onDeck(sd.a[0] + ux * t + sd.o[0] * 0.3, sd.a[1] + uz * t + sd.o[1] * 0.3, dk);
          if (open && start === null) start = i * (len / n);
          if (!open && start !== null) {
            const end = i * (len / n);
            if (end - start > 0.4) sides.push({ a: [sd.a[0] + ux * start, sd.a[1] + uz * start], b: [sd.a[0] + ux * end, sd.a[1] + uz * end], o: sd.o });
            start = null;
          }
        }
      }
      const lenOf = (sd) => Math.hypot(sd.b[0] - sd.a[0], sd.b[1] - sd.a[1]);
      let down = null;                                  // one flight off the terrace, from its biggest piece
      if (dk.r || dk.q === bigPodium) {
        for (const sd of [...sides].sort((p, q2) => lenOf(q2) - lenOf(p))) {
          const len = lenOf(sd);
          if (len <= 2.0) break;
          const ux = (sd.b[0] - sd.a[0]) / len, uz = (sd.b[1] - sd.a[1]) / len;
          if (addFlight(sd.a[0] + ux * len / 2, sd.a[1] + uz * len / 2, sd.o[0], sd.o[1], 1.4, 0, false)) { down = sd; break; }
        }
      }
      for (const sd of sides) {
        const len = lenOf(sd);
        if (sd === down) {
          const gap = 1.4, mid = len / 2, ux = (sd.b[0] - sd.a[0]) / len, uz = (sd.b[1] - sd.a[1]) / len;
          rails.push({ a: sd.a, b: [sd.a[0] + ux * (mid - gap / 2), sd.a[1] + uz * (mid - gap / 2)] });
          rails.push({ a: [sd.a[0] + ux * (mid + gap / 2), sd.a[1] + uz * (mid + gap / 2)], b: sd.b });
        } else {
          rails.push({ a: sd.a, b: sd.b });
        }
      }
    }
    return { flights, rails };
  }, [ground, rooms, holes, run, podium]);
  const mat = concrete ? <meshStandardMaterial {...concrete} color="#d8d3cb" roughness={1} /> : <meshStandardMaterial color="#c9c3b8" roughness={0.9} />;
  const metal = <meshStandardMaterial color="#2a2724" metalness={0.6} roughness={0.35} />;
  const Flight = ({ f }) => {
    const yaw = Math.atan2(f.ox, f.oz);
    const steps = (
      <>
        {Array.from({ length: n }).map((_, k) => (
          <mesh key={k} position={[0, (n - k) * rise / 2, (k + 0.5) * tread]} castShadow receiveShadow>
            <boxGeometry args={[f.w, (n - k) * rise, tread]} />
            {mat}
          </mesh>
        ))}
        {raise >= 0.6 && [-1, 1].map(sd => (
          <group key={sd} position={[sd * (f.w / 2 - 0.05), 0, 0]}>
            <mesh position={[0, raise / 2 + 0.45, run / 2]} rotation={[Math.atan2(raise, run), 0, 0]} castShadow>
              <boxGeometry args={[0.05, 0.05, Math.hypot(run, raise)]} />{metal}
            </mesh>
            {[0, run].map(zz => (
              <mesh key={zz} position={[0, (zz === 0 ? raise : 0) + 0.45, zz]} castShadow><boxGeometry args={[0.05, 0.9, 0.05]} />{metal}</mesh>
            ))}
          </group>
        ))}
      </>
    );
    return (
      <group position={[f.x, 0, f.z]} rotation={[0, yaw, 0]}>
        {f.landing > 0 && (
          <mesh position={[0, raise / 2, f.landing / 2]} castShadow receiveShadow>
            <boxGeometry args={[f.w + (f.turn ? f.w : 0), raise, f.landing]} />{mat}
          </mesh>
        )}
        {f.turn === 0
          ? <group position={[0, 0, f.landing]}>{steps}</group>
          : <group position={[f.turn * (f.w / 2), 0, f.landing - f.w / 2]} rotation={[0, f.turn * Math.PI / 2, 0]}>{steps}</group>}
      </group>
    );
  };
  return (
    <group>
      {mass.map((p, i) => (
        <mesh key={i} position={[p.x + p.w / 2, (raise - 0.03) / 2, p.z + p.d / 2]} castShadow receiveShadow>
          <boxGeometry args={[p.w + 0.18, raise - 0.03, p.d + 0.18]} />
          {mat}
        </mesh>
      ))}
      {plan.flights.map((f, i) => <Flight key={`f${i}`} f={f} />)}
      {plan.rails.map((r, i) => {
        const len = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]);
        if (len < 0.2) return null;
        const yaw = -Math.atan2(r.b[1] - r.a[1], r.b[0] - r.a[0]);
        const posts = Math.max(2, Math.round(len) + 1);
        return (
          <group key={`r${i}`} position={[r.a[0], raise, r.a[1]]} rotation={[0, yaw, 0]}>
            <mesh position={[len / 2, 0.95, 0]} castShadow><boxGeometry args={[len, 0.05, 0.06]} />{metal}</mesh>
            <mesh position={[len / 2, 0.5, 0]}><boxGeometry args={[len, 0.9, 0.015]} /><meshPhysicalMaterial color="#cfe3ea" transparent opacity={0.22} roughness={0.05} /></mesh>
            {Array.from({ length: posts }).map((_, k) => (
              <mesh key={k} position={[(k / (posts - 1)) * len, 0.475, 0]} castShadow><boxGeometry args={[0.05, 0.95, 0.05]} />{metal}</mesh>
            ))}
          </group>
        );
      })}
    </group>
  );
}

function Plinth({ edges, doors = [], height = 0.45 }) {
  const concrete = useSharedPBR('brushed_concrete', 2, 0.4);
  const pieces = useMemo(() => {
    const spans = doors.map(d => {
      const a = ((d.angle || 0) * Math.PI) / 180, L = (d.width || 0) * SCALE, x = (d.left || 0) * SCALE, z = (d.top || 0) * SCALE;
      return { h: Math.abs(Math.sin(a)) < 0.5, x0: Math.min(x, x + L * Math.cos(a)), x1: Math.max(x, x + L * Math.cos(a)), z0: Math.min(z, z + L * Math.sin(a)), z1: Math.max(z, z + L * Math.sin(a)) };
    });
    const out = [];
    edges.forEach(({ a, b, out: o }) => {
      const horiz = a[1] === b[1];
      const lo = horiz ? Math.min(a[0], b[0]) : Math.min(a[1], b[1]), hi = horiz ? Math.max(a[0], b[0]) : Math.max(a[1], b[1]);
      const line = horiz ? a[1] : a[0];
      const cuts = spans.filter(sp => sp.h === horiz && Math.abs((horiz ? (sp.z0 + sp.z1) / 2 : (sp.x0 + sp.x1) / 2) - line) < 0.45)
        .map(sp => (horiz ? [sp.x0 - 0.05, sp.x1 + 0.05] : [sp.z0 - 0.05, sp.z1 + 0.05])).sort((p, q) => p[0] - q[0]);
      let at = lo - 0.03;
      for (const [c0, c1] of [...cuts, [hi + 0.03, hi + 0.03]]) {
        if (c0 - at > 0.05) out.push({ horiz, line, o, from: at, to: Math.min(c0, hi + 0.03) });
        at = Math.max(at, c1);
      }
    });
    return out;
  }, [edges, doors]);
  const t = 0.06;
  return pieces.map((p, i) => {
    const len = p.to - p.from, mid = (p.from + p.to) / 2;
    const x = p.horiz ? mid : p.line - p.o[0] * (t / 2), z = p.horiz ? p.line - p.o[1] * (t / 2) : mid;
    return (
      <mesh key={i} position={[x, height / 2, z]} castShadow receiveShadow>
        <boxGeometry args={p.horiz ? [len, height, t] : [t, height, len]} />
        {concrete ? <meshStandardMaterial {...concrete} color="#d8d3cb" roughness={1} /> : <meshStandardMaterial color="#b9b3aa" roughness={0.9} />}
      </mesh>
    );
  });
}
