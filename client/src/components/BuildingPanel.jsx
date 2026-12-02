import { useState } from 'react';
import { Building2, Check, Wand2, X as XIcon } from 'lucide-react';
import { Panel } from './StudioTools';
import { showConfirm } from './AppDialog';

/*
 * The block of flats in numbers: every flat with its carpet area, and the building against the
 * city's limits (floor area ratio, height, floors, parking, lift, stairs).
 */
const FIXABLE = ['Floor area ratio', 'Height', 'Floors', 'Parking'];

export default function BuildingPanel({ building: b, notes = [], changes = [], onFix, onClose }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  if (!b) return null;
  const failing = b.checks.filter(c => FIXABLE.includes(c.name) && c.status !== 'pass');
  const fix = async () => {
    if (!(await showConfirm('Changes you made to the plan will be replaced.', { title: 'Redraw the building to meet the rules?', okLabel: 'Redraw' }))) return;
    setBusy(true); setErr('');
    try { await onFix(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const types = b.flats.reduce((m, f) => ({ ...m, [f.type]: (m[f.type] || 0) + 1 }), {});
  return (
    <Panel icon={Building2} title="The building" onClose={onClose} wide>
      <div className="grid grid-cols-3 gap-2">
        {[['Flats', b.flats_total, Object.entries(types).map(([t, n]) => `${n} × ${t}`).join(', ')],
          ['Storeys', `${b.stilt ? 'Stilt + ' : ''}${b.floors}`, `${b.height_m} m tall`],
          ['Built-up', `${Math.round(b.built_up_m2)} m²`, `${Math.round(b.carpet_m2)} m² carpet (${Math.round(b.efficiency * 100)} %)`],
          ['Floor area ratio', b.far_used, b.far_allowed ? `${b.far_allowed} allowed` : 'no FAR limit'],
          ['Parking', b.parking_bays, `${b.parking_needed} needed`],
          ['Lift', b.lift ? 'Yes' : 'No', `${b.flats_per_floor} flat${b.flats_per_floor > 1 ? 's' : ''} a floor`]].map(([l, v, s]) => (
          <div key={l} className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-2.5 py-2">
            <p className="text-[10px] text-zinc-500">{l}</p>
            <p className="text-sm font-semibold text-zinc-100">{v}</p>
            <p className="text-[10px] text-zinc-500">{s}</p>
          </div>
        ))}
      </div>

      <p className="label-caps mt-4 mb-1.5">Rules ({b.authority})</p>
      <ul className="space-y-1">
        {b.checks.map(c => (
          <li key={c.name} className="flex gap-2 rounded-lg border border-zinc-800 px-3 py-1.5 text-xs">
            {c.status === 'pass' ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" /> : <XIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />}
            <span><span className="text-zinc-100">{c.name}.</span> <span className="text-zinc-400">{c.detail}</span></span>
          </li>
        ))}
      </ul>
      {failing.length > 0 && onFix && (
        <button type="button" onClick={fix} disabled={busy}
          className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50">
          <Wand2 className="h-3.5 w-3.5" />{busy ? 'Redrawing…' : `Fix ${failing.map(c => c.name.toLowerCase()).join(', ')}`}
        </button>
      )}
      {err && <p className="mt-2 text-[11px] text-rose-300">{err}</p>}
      {changes.length > 0 && <p className="mt-2 rounded-lg bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-100">{changes.join(' ')}</p>}
      {notes.map((n, i) => <p key={i} className="mt-2 rounded-lg bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">{n}</p>)}

      <p className="label-caps mt-4 mb-1.5">Flats</p>
      <table className="w-full text-xs">
        <thead><tr className="text-left text-[10px] text-zinc-500"><th className="py-1 font-normal">Flat</th><th className="font-normal">Type</th><th className="font-normal">Floor</th><th className="text-right font-normal">Carpet area</th></tr></thead>
        <tbody>
          {b.flats.map(f => (
            <tr key={f.flat} className="border-t border-zinc-800/70">
              <td className="py-1 text-zinc-200">{f.flat}</td><td className="text-zinc-300">{f.type}</td>
              <td className="text-zinc-400">{f.floor === 1 ? 'Ground' : f.floor}</td>
              <td className="text-right text-zinc-300">{f.carpet_m2} m² <span className="text-zinc-500">({Math.round(f.carpet_m2 * 10.764)} sq ft)</span></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-[10px] text-zinc-600">Typical rules for planning; the city's approved plan decides.</p>
    </Panel>
  );
}
