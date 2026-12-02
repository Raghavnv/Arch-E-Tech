import { useState } from 'react';
import { ArrowDownToLine, Check, Loader2, Trash2, X as XIcon } from 'lucide-react';
import { Panel } from './StudioTools';
import BasementOptions, { DEFAULT_BASEMENT } from './BasementOptions';
import { showConfirm } from './AppDialog';

/*
 * The basement: add one under the house (or redraw it), and see how cars get down, what is below
 * and what it needs (ventilation, tanking, the city's rules).
 */
const money = (n) => `₹${(n / 100000).toFixed(n >= 1e7 ? 0 : 1)} lakh`;

export default function BasementPanel({ report: r, notes = [], has, onApply, onRemove, onClose }) {
  const [opts, setOpts] = useState({ ...DEFAULT_BASEMENT, on: true, cars: r?.cars ?? 1, uses: r ? usesOf(r) : ['store'], ramp: r?.ramp || 'short' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const run = async (fn) => { setBusy(true); setErr(''); try { await fn(); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  return (
    <Panel icon={ArrowDownToLine} title="Basement" onClose={onClose} wide>
      {has && r && (
        <>
          <div className="grid grid-cols-3 gap-2">
            {[['Cars', r.access ? `${r.bays}` : '0', r.access === 'front' ? `down a 1:${r.slope} ramp at the front` : r.access === 'ramp' ? `down a 1:${r.slope} ramp` : r.access === 'lift' ? 'on a car lift' : 'no car access'],
              ['Area', `${Math.round(r.area_m2)} m²`, `${r.depth_m} m below the road`],
              ['Cost', money(r.cost_inr), 'dig, walls, tanking' + (r.access === 'lift' ? ', lift' : '')]].map(([l, v, s]) => (
              <div key={l} className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-2.5 py-2">
                <p className="text-[10px] text-zinc-500">{l}</p>
                <p className="text-sm font-semibold text-zinc-100">{v}</p>
                <p className="text-[10px] text-zinc-500">{s}</p>
              </div>
            ))}
          </div>
          <ul className="mt-3 space-y-1">
            {r.checks.map(c => (
              <li key={c.name} className="flex gap-2 rounded-lg border border-zinc-800 px-3 py-1.5 text-xs">
                {c.status === 'pass' ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" /> : c.status === 'fail' ? <XIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" /> : <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-amber-300" />}
                <span><span className="text-zinc-100">{c.name}.</span> <span className="text-zinc-400">{c.detail}</span></span>
              </li>
            ))}
          </ul>
          {notes.map((n, i) => <p key={i} className="mt-2 rounded-lg bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">{n}</p>)}
          <p className="label-caps mt-4 mb-1.5">Redraw it</p>
        </>
      )}
      {!has && <p className="mb-3 text-xs text-zinc-400">A basement under the ground floor: parking, a stair up into the house and the rooms you pick. It shows as "Basement" on the floor list.</p>}
      <BasementOptions value={opts} onChange={setOpts} toggle={false} />
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy} onClick={() => run(() => onApply(opts))}
          className="btn-primary flex flex-1 items-center justify-center gap-2 px-3 py-2 text-xs">
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowDownToLine className="h-3.5 w-3.5" />}{has ? 'Redraw the basement' : 'Add a basement'}
        </button>
        {has && (
          <button type="button" disabled={busy} onClick={async () => { if (await showConfirm('The basement, its ramp and its stair will be removed.', { title: 'Remove the basement?', danger: true, okLabel: 'Remove' })) run(onRemove); }}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-800 px-3 py-2 text-xs text-zinc-300 hover:border-rose-500/60 hover:text-rose-200">
            <Trash2 className="h-3.5 w-3.5" /> Remove
          </button>
        )}
      </div>
      {has && <p className="mt-2 text-[10px] text-zinc-500">Redrawing replaces what you changed on the basement floor.</p>}
      {err && <p className="mt-2 text-[11px] text-rose-300">{err}</p>}
    </Panel>
  );
}

const NAMES = { theatre: 'Home theatre', gym: 'Gym', games: 'Games room', store: 'Store', office: 'Home office', laundry: 'Laundry' };
function usesOf(r) {
  const out = Object.entries(NAMES).filter(([, n]) => (r.rooms || []).some(x => x.toLowerCase().includes(n.toLowerCase()))).map(([id]) => id);
  return out.length ? out : ['store'];
}
