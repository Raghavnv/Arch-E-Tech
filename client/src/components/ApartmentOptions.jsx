import { useEffect, useState } from 'react';
import { isImperial } from '../utils/units';

/*
 * The new-project form for a block of flats: the plot, the city (its setbacks, FAR and height rules),
 * floors, stilt parking and the flats on each floor. The server says which flat types fit the plot,
 * so only those can be picked.
 */
export const CITIES = ['Typical (NBC)', 'Bengaluru', 'Chennai', 'Hyderabad', 'Mumbai', 'Pune', 'Delhi', 'Jaipur', 'Kochi', 'Chandigarh'];
export const DEFAULT_BUILDING = { width: '', depth: '', facing: 'S', city: 'Bengaluru', floors: 4, stilt: true, perFloor: 2, types: ['2BHK', '2BHK', '2BHK', '2BHK'], vary: false, floorTypes: {} };
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';
const field = 'mt-1 w-full rounded-lg border border-zinc-800 bg-black px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none';

/** The request body for /api/ai/generate-building. */
export function buildingRequest(b) {
  const m = (v) => (isImperial() ? Number(v) * 0.3048 : Number(v));
  return {
    plot_width_m: m(b.width), plot_depth_m: m(b.depth), facing: b.facing, city: b.city,
    floors: b.floors, stilt: b.stilt, flat_types: b.types.slice(0, b.perFloor),
    ...(b.vary ? { floor_types: floorMix(b) } : {}),
  };
}

/** The flats on each floor of flats, bottom first: the typical mix unless a floor was changed. */
export function floorMix(b) {
  return Array.from({ length: b.floors }, (_, f) => {
    const own = b.floorTypes?.[f];
    return b.types.slice(0, b.perFloor).map((t, i) => own?.[i] || t);
  });
}

export default function ApartmentOptions({ value: b, onChange }) {
  const imperial = isImperial();
  const [fits, setFits] = useState(null);           // {1: [types], 2: [...], ...} for this plot
  const set = (patch) => onChange({ ...b, ...patch });
  const given = Number(b.width) > 0 && Number(b.depth) > 0;

  useEffect(() => {
    if (!given) { setFits(null); return undefined; }
    const t = setTimeout(() => {
      fetch(`${API_URL}/api/ai/building-options`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(buildingRequest(b)) })
        .then(r => (r.ok ? r.json() : null)).then(d => setFits(d?.options || null)).catch(() => setFits(null));
    }, 350);
    return () => clearTimeout(t);
  }, [b.width, b.depth, b.city, b.floors, b.stilt]); // eslint-disable-line react-hooks/exhaustive-deps

  // keep the picks to what fits
  useEffect(() => {
    if (!fits) return;
    const okN = [1, 2, 3, 4].filter(n => fits[n]?.length);
    if (!okN.length) return;
    const n = okN.includes(b.perFloor) ? b.perFloor : okN[okN.length - 1];
    const types = b.types.map(t => (fits[n].includes(t) ? t : fits[n][fits[n].length - 1]));
    if (n !== b.perFloor || types.some((t, i) => t !== b.types[i])) set({ perFloor: n, types });
  }, [fits]); // eslint-disable-line react-hooks/exhaustive-deps

  const nothing = fits && ![1, 2, 3, 4].some(n => fits[n]?.length);
  const slotName = (i) => ({ 1: ['The flat'], 2: ['Left', 'Right'], 3: ['Front', 'Back left', 'Back right'], 4: ['Front left', 'Front right', 'Back left', 'Back right'] })[b.perFloor][i];

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
        <p className="text-sm font-medium text-zinc-300">Plot</p>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <label className="text-xs text-zinc-400">Frontage ({imperial ? 'ft' : 'm'})
            <input type="number" min="0" value={b.width} onChange={(e) => set({ width: e.target.value })} placeholder={imperial ? '60' : '18'} className={field} />
          </label>
          <label className="text-xs text-zinc-400">Depth ({imperial ? 'ft' : 'm'})
            <input type="number" min="0" value={b.depth} onChange={(e) => set({ depth: e.target.value })} placeholder={imperial ? '80' : '24'} className={field} />
          </label>
          <label className="text-xs text-zinc-400">Road on the
            <select value={b.facing} onChange={(e) => set({ facing: e.target.value })} className={field}>
              <option value="N">North</option><option value="E">East</option><option value="S">South</option><option value="W">West</option>
            </select>
          </label>
          <label className="text-xs text-zinc-400">City rules
            <select value={b.city} onChange={(e) => set({ city: e.target.value })} className={field}>
              {CITIES.map(c => <option key={c}>{c}</option>)}
            </select>
          </label>
        </div>
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-xs text-zinc-400">Floors of flats
            <select value={b.floors} onChange={(e) => set({ floors: Number(e.target.value) })} className={field}>
              {[1, 2, 3, 4, 5, 6, 7, 8].map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label className="flex cursor-pointer items-center gap-2 pb-2 text-sm text-zinc-300">
            <input type="checkbox" checked={b.stilt} onChange={(e) => set({ stilt: e.target.checked })} className="accent-indigo-500" />
            Stilt parking on the ground floor
          </label>
        </div>
        <p className="mt-4 text-xs text-zinc-400">Flats on each floor</p>
        <div className="mt-1.5 flex gap-1.5">
          {[1, 2, 3, 4].map(n => {
            const ok = !fits || fits[n]?.length;
            return (
              <button key={n} type="button" disabled={!ok} onClick={() => set({ perFloor: n })}
                title={ok ? '' : "Doesn't fit this plot"}
                className={`h-9 w-11 rounded-lg border text-sm ${b.perFloor === n ? 'border-indigo-500 bg-indigo-500/15 text-white' : 'border-zinc-800 text-zinc-300 hover:border-zinc-600'} disabled:cursor-not-allowed disabled:opacity-30`}>{n}</button>
            );
          })}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {Array.from({ length: b.perFloor }).map((_, i) => (
            <label key={i} className="text-xs text-zinc-400">{slotName(i)}
              <select value={b.types[i]} onChange={(e) => { const types = [...b.types]; types[i] = e.target.value; set({ types }); }} className={field}>
                {['1BHK', '2BHK', '3BHK'].map(t => <option key={t} value={t} disabled={!!fits && !fits[b.perFloor]?.includes(t)}>{t.replace('BHK', ' BHK')}</option>)}
              </select>
            </label>
          ))}
        </div>
        {b.floors > 1 && (
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
            <input type="checkbox" checked={!!b.vary} onChange={(e) => set({ vary: e.target.checked })} className="accent-indigo-500" />
            Different flats on some floors
          </label>
        )}
        {b.vary && b.floors > 1 && (
          <div className="mt-2 space-y-1.5">
            {floorMix(b).map((mix, f) => (
              <div key={f} className="flex flex-wrap items-center gap-1.5">
                <span className="w-16 text-[11px] text-zinc-500">{f === b.floors - 1 ? 'Top' : `Floor ${f + 1}`}</span>
                {mix.map((t, i) => (
                  <select key={i} value={t} aria-label={`Floor ${f + 1}, ${slotName(i)}`}
                    onChange={(e) => { const own = [...mix]; own[i] = e.target.value; set({ floorTypes: { ...b.floorTypes, [f]: own } }); }}
                    className="rounded-md border border-zinc-800 bg-black px-2 py-1 text-xs text-white focus:border-indigo-500 focus:outline-none">
                    {['1BHK', '2BHK', '3BHK'].map(o => <option key={o} value={o} disabled={!!fits && !fits[b.perFloor]?.includes(o)}>{o.replace('BHK', ' BHK')}</option>)}
                  </select>
                ))}
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-[11px] text-zinc-500">
          {!given ? 'Enter the plot to see what fits.' : nothing ? 'No flats fit this plot after setbacks. Try a bigger plot.' : 'Stairs and a lift (from ground + 3) are added at the lobby. Each flat is drawn new every time.'}
        </p>
      </div>
    </div>
  );
}
