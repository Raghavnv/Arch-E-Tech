import { useEffect, useState } from 'react';
import * as THREE from 'three';

/*
 * Photo-real surfaces for the 3D views: Poly Haven texture sets (CC0, in public/textures/<id>/, a
 * colour map, a normal map for the bumps and a roughness map for the shine). Each set is loaded once,
 * the first time anything uses it, and shared; every surface gets its own copy repeated to its real
 * size, so planks and tiles come out at true scale. Until a set has loaded, callers keep drawing what
 * they drew before (the procedural textures), so nothing flashes black.
 */
const BASE = `${import.meta.env.BASE_URL || '/'}textures/`;

// metres one repeat of the texture covers
export const PBR_SETS = {
  wood_floor: 2.0, herringbone_parquet: 1.8, marble_01: 2.4, marble_tiles: 1.2, large_floor_tiles_02: 1.6,
  terrazzo_tiles: 1.2, terracotta_floor_tiles: 1.2, white_plaster_02: 2.0, rough_linen: 0.5, brown_leather: 0.7,
  oak_veneer_01: 0.9, walnut_veneer: 0.9, brushed_concrete: 2.5, granite_tile: 1.2,
  white_stucco: 2.5, clay_roof_tiles_02: 2.0, grey_roof_tiles: 2.0, leafy_grass: 3.0, interlocking_concrete_pavers: 1.5, stone_pavers: 2.0,
};

const loader = new THREE.TextureLoader();
const sets = new Map();          // id -> Promise<{ map, normalMap, roughnessMap }>

function loadSet(id) {
  if (!sets.has(id)) {
    const one = (name, srgb) => new Promise((resolve) => {
      loader.load(`${BASE}${id}/${name}.jpg`, (t) => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 8;
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        resolve(t);
      }, undefined, () => resolve(null));
    });
    sets.set(id, Promise.all([one('diff', true), one('nor', false), one('rough', false)])
      .then(([map, normalMap, roughnessMap]) => (map ? { map, normalMap, roughnessMap } : null)));
  }
  return sets.get(id);
}

const loaded = new Map();        // id -> the set, once it is in
export function preloadPBR(ids = Object.keys(PBR_SETS)) {
  ids.forEach(id => loadSet(id).then(s => { if (s) loaded.set(id, s); }));
}

/** Copies of a set's maps repeated over a w x d metre surface (a plane's UVs span 0..1). */
function sized(set, id, w, d, rotate = 0) {
  const tile = PBR_SETS[id] || 1;
  const out = {};
  for (const k of ['map', 'normalMap', 'roughnessMap']) {
    if (!set[k]) continue;
    const t = set[k].clone();
    t.repeat.set(Math.max(0.05, w / tile), Math.max(0.05, d / tile));
    if (rotate) { t.center.set(0.5, 0.5); t.rotation = rotate; }
    t.needsUpdate = true;
    out[k] = t;
  }
  return out;
}

/**
 * Material maps for a w x d metre surface in texture set `id`, or null while it loads (draw the old
 * look meanwhile). The copies are disposed when the surface goes.
 */
export function usePBR(id, w = 1, d = 1, rotate = 0) {
  const [set, setSet] = useState(() => (id ? loaded.get(id) || null : null));
  useEffect(() => {
    if (!id) { setSet(null); return undefined; }
    let live = true;
    loadSet(id).then(s => { if (s) loaded.set(id, s); if (live) setSet(s); });
    return () => { live = false; };
  }, [id]);
  const [maps, setMaps] = useState(null);
  useEffect(() => {
    if (!set) { setMaps(null); return undefined; }
    const m = sized(set, id, w, d, rotate);
    setMaps(m);
    return () => Object.values(m).forEach(t => t.dispose());
  }, [set, id, w, d, rotate]);
  return maps;
}

// ---------------------------------------------------------------------------------------------
// Which set each floor uses: a chosen finish (room.flooring), else the room kind's usual floor.
// `tint` multiplies the photo's colour (walnut from oak, beige marble from white).
// ---------------------------------------------------------------------------------------------
export const FINISH_PBR = {
  oak: ['wood_floor', '#ffffff'], walnut: ['wood_floor', '#7d5d49'], greyoak: ['wood_floor', '#d2cbc3'],
  teak: ['wood_floor', '#e0a878'], woodtile: ['wood_floor', '#e9cfae'],
  herringbone: ['herringbone_parquet', '#ffffff'], chevron: ['herringbone_parquet', '#80604c'],
  marble_white: ['marble_01', '#ffffff'], marble_beige: ['marble_01', '#ecdcc0'],
  granite: ['granite_tile', '#ffffff'], kota: ['granite_tile', '#9fb2ad'], terrazzo: ['terrazzo_tiles', '#ffffff'],
  concrete: ['brushed_concrete', '#ffffff'], vitrified: ['large_floor_tiles_02', '#ffffff'],
  vitrified_grey: ['large_floor_tiles_02', '#c9c7c3'], terracotta: ['terracotta_floor_tiles', '#ffffff'],
};

export const KIND_PBR = {
  living: ['wood_floor', '#ffffff'], dining: ['wood_floor', '#ffffff'], lounge: ['wood_floor', '#ffffff'], hallway: ['wood_floor', '#ffffff'],
  master_bedroom: ['wood_floor', '#f3e2cc'], bedroom: ['wood_floor', '#f3e2cc'], study: ['wood_floor', '#d8b894'], closet: ['wood_floor', '#d8b894'],
  kitchen: ['large_floor_tiles_02', '#ffffff'], utility: ['large_floor_tiles_02', '#ffffff'], lobby: ['large_floor_tiles_02', '#f0ede8'],
  staircase: ['large_floor_tiles_02', '#f0ede8'], bathroom: ['marble_tiles', '#ffffff'],
  balcony: ['terracotta_floor_tiles', '#ffffff'], patio: ['terracotta_floor_tiles', '#ffffff'], terrace: ['terracotta_floor_tiles', '#f2e6da'],
  deck: ['wood_floor', '#a98064'], parking: ['brushed_concrete', '#ffffff'], lift: ['brushed_concrete', '#cfcfcf'],
};

/** [set id, tint] for a room's floor, or null to keep the procedural one (patterns with no photo set). */
export function floorPBR(room) {
  if (room.flooring) return FINISH_PBR[room.flooring] || null;
  return KIND_PBR[room.kind] || KIND_PBR.living;
}

const shared = new Map();        // `${id}:${rx}:${ry}` -> sized maps, used by many surfaces and never disposed
/** One shared copy of a set at a fixed repeat, for surfaces drawn many times (painted walls). */
export function useSharedPBR(id, rx = 2, ry = 2) {
  const key = `${id}:${rx}:${ry}`;
  const [maps, setMaps] = useState(() => shared.get(key) || null);
  useEffect(() => {
    if (maps) return undefined;
    let live = true;
    loadSet(id).then(s => {
      if (!s) return;
      if (!shared.has(key)) {
        const tile = PBR_SETS[id] || 1;
        shared.set(key, sized(s, id, rx * tile, ry * tile));
      }
      if (live) setMaps(shared.get(key));
    });
    return () => { live = false; };
  }, [key, id, rx, ry, maps]);
  return maps;
}
