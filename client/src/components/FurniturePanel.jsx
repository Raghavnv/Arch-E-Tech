import { useMemo, useState } from 'react';
import { Sofa, Loader2, Check, AlertTriangle, Wand2, RefreshCw, Shuffle } from 'lucide-react';
import { Panel } from './StudioTools';
import { furnitureProblems, clearanceProblems, footprint, fixFurniture } from '../utils/furnitureCheck';

/*
 * Furniture: furnish a plan that has none (an imported or hand-drawn one) and check that every piece
 * can really be used: nothing through a wall, in a doorway or hung on nothing, room to open a wardrobe,
 * stand at a counter or get into bed. Problem pieces are outlined on the plan (see Canvas2D's flags).
 */
const isFurniture = (e) => e.type?.startsWith('furniture_');

/** Every problem on one floor, each with the box to outline on the plan. */
export function furnitureFlags(elements, floor) {
  const here = elements.filter(e => (e.floor || 1) === floor);
  const byId = new Map(here.map(e => [e.id, e]));
  const placed = furnitureProblems(here).map(p => {
    const e = byId.get(p.id);
    const name = (e?.type || '').replace('furniture_', '').replace(/_/g, ' ');
    return { ...p, kind: 'placement', box: e ? footprint(e) : null, problem: `${name[0]?.toUpperCase() || ''}${name.slice(1)}: ${p.problem}` };
  });
  return [...placed, ...clearanceProblems(here).map(p => ({ ...p, kind: 'clearance' }))];
}

export default function FurniturePanel({ elements, floor, apiUrl, onApply, onClose }) {
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const here = useMemo(() => elements.filter(e => (e.floor || 1) === floor), [elements, floor]);
  const flags = useMemo(() => furnitureFlags(elements, floor), [elements, floor]);
  const rooms = here.filter(e => e.type === 'room' && e.kind !== 'hallway');
  const pieces = here.filter(isFurniture).length;

  const furnish = async (refurnish) => {
    setBusy(refurnish ? 'all' : 'empty'); setError(''); setNote('');
    try {
      const res = await fetch(`${apiUrl}/api/ai/furnish-plan`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ elements, floor, refurnish }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.detail || `The server answered ${res.status}.`);
      if (!d.pieces) { setNote(refurnish ? 'No room had space for furniture.' : 'Every room already has furniture. Use "Refurnish every room" to start again.'); return; }
      onApply(d.elements);
      const n = Object.keys(d.furnished).length;
      setNote(`Placed ${d.pieces} piece${d.pieces === 1 ? '' : 's'} in ${n} room${n === 1 ? '' : 's'}.`);
    } catch (e) {
      setError(e.message === 'Failed to fetch' ? 'Could not reach the server. If it was asleep, try again in a few seconds.' : e.message);
    } finally { setBusy(''); }
  };

  const fixHung = () => {
    const r = fixFurniture(elements);
    onApply(r.elements);
    setNote(`Moved ${r.moved} piece${r.moved === 1 ? '' : 's'} onto a wall${r.removed ? `, took out ${r.removed} with no wall free` : ''}.`);
  };
  const hung = flags.some(f => f.problem.includes('hung'));

  // a new colour scheme and new details for the furniture in every room on this floor (seen in 3D)
  const shuffle = () => {
    const ids = new Set(rooms.map(r => r.id));
    onApply(elements.map(e => (ids.has(e.id) ? { ...e, scheme: 1 + Math.floor(Math.random() * 1e6) } : e)));
    setError('');
    setNote(`New furniture styles for ${rooms.length} room${rooms.length === 1 ? '' : 's'}. See them in the 3D view; shuffle again for another look.`);
  };

  return (
    <Panel icon={Sofa} title="Furniture" onClose={onClose}>
      <p className="mb-3 text-[11px] leading-snug text-zinc-500">
        Furnishes each room for what it is (bed and wardrobes in a bedroom, counter and fridge in a kitchen), against the right walls,
        clear of doors and windows, with room left to walk round and use every piece.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button onClick={() => furnish(false)} disabled={!!busy || !rooms.length}
          className="flex items-center justify-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-400 disabled:opacity-40">
          {busy === 'empty' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />} Furnish empty rooms
        </button>
        <button onClick={() => furnish(true)} disabled={!!busy || !rooms.length}
          className="flex items-center justify-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-900 disabled:opacity-40">
          {busy === 'all' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Refurnish every room
        </button>
      </div>
      <button onClick={shuffle} disabled={!pieces}
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-zinc-700 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-900 disabled:opacity-40">
        <Shuffle className="h-3.5 w-3.5" /> Shuffle furniture styles
      </button>
      {note && <p className="mt-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">{note}</p>}
      {error && <p className="mt-2 rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</p>}

      <p className="label-caps mt-4 mb-1.5">Check: {pieces} piece{pieces === 1 ? '' : 's'} on this floor</p>
      {!pieces && <p className="text-xs text-zinc-500">No furniture yet.</p>}
      {pieces > 0 && !flags.length && (
        <p className="flex items-center gap-2 rounded-lg border border-zinc-800 px-3 py-2 text-xs text-emerald-200">
          <Check className="h-3.5 w-3.5" /> Every piece fits and can be used.
        </p>
      )}
      {flags.length > 0 && (
        <>
          <p className="mb-2 text-[11px] text-zinc-400">
            <span className="text-amber-300">{flags.length} to look at</span>, outlined in red on the plan. Drag a piece to fix it; the list updates as you go.
          </p>
          <ul className="space-y-1.5">
            {flags.map((f, i) => (
              <li key={`${f.id}-${i}`} className="flex gap-2.5 rounded-lg border border-zinc-800 px-3 py-2">
                <AlertTriangle className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${f.kind === 'placement' ? 'text-rose-300' : 'text-amber-300'}`} />
                <p className="text-xs text-zinc-200">{f.problem}</p>
              </li>
            ))}
          </ul>
          {hung && <button onClick={fixHung} className="mt-2 text-xs text-indigo-300 hover:text-indigo-200">Move wall-hung pieces onto a real wall</button>}
        </>
      )}
    </Panel>
  );
}
