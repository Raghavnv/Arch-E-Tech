import { useMemo, useState } from 'react';
import { X, Trees, Shuffle, Download, Check, AlertTriangle, Info, Loader2, Save } from 'lucide-react';
import { design, DEFAULTS, CLIMATES, ZONE_NAMES, STYLES, SOILS, WATER, NEEDS } from '../utils/landscape';
import { lakh, rupees } from '../utils/loan';

/*
 * Garden & landscape: the land round the house designed from the plot, the climate, the soil, the
 * water, the household and the budget. The plan, the plants, the cost, the water through the year and
 * the upkeep all follow the choices on the left; "Another layout" draws a different arrangement.
 * The choices are saved with the project's site.
 */
const COLOURS = {
  drive: '#6b6b73', path: '#b8aa94', paving: '#9d958a', utility: '#8f8a83', seating: '#c79a6b', pit: '#3b82f6',
  raingarden: '#2f6f8f', lawn: '#4f8a3c', dry: '#c9b48c', bed: '#3f6b35', screen: '#2c5a2a', kitchen: '#7a5a2c',
  play: '#d9a54a', tulsi: '#e3b341', feature: '#38bdf8',
};
const LEGEND = [['lawn', 'Lawn'], ['bed', 'Beds'], ['screen', 'Hedge / screen'], ['dry', 'Gravel garden'], ['kitchen', 'Vegetables'], ['play', 'Play'],
  ['seating', 'Sit-out'], ['drive', 'Parking'], ['path', 'Path'], ['utility', 'Drying yard'], ['raingarden', 'Rain garden'], ['pit', 'Recharge pit']];
const MONTHS = 'JFMAMJJASOND'.split('');
const sel = 'mt-1 w-full rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-white focus:border-indigo-500 focus:outline-none';

function Choice({ label, value, onChange, options }) {
  return (
    <label className="block text-[11px] text-zinc-400">{label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className={sel}>
        {Object.entries(options).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
    </label>
  );
}

function Plan({ r }) {
  const pad = 1.2, road = 2.2;
  const vw = r.W + pad * 2, vh = r.D + pad + road + 0.6;
  const n = r.north;
  return (
    <svg viewBox={`${-pad} ${-pad} ${vw} ${vh}`} className="h-full w-full" role="img" aria-label="Garden plan">
      <rect x={0} y={0} width={r.W} height={r.D} fill="#e9e3d6" stroke="#57534e" strokeWidth={0.08} />
      {r.zones.map((z, i) => (
        <g key={i}>
          <rect x={z.x} y={z.y} width={z.w} height={z.h} fill={COLOURS[z.kind] || '#999'} opacity={z.kind === 'lawn' ? 0.75 : 0.85}
            rx={['bed', 'screen', 'raingarden', 'dry'].includes(z.kind) ? 0.2 : 0.05}>
            <title>{z.label}{z.plants ? `: ${z.plants.join(', ')}` : ''}</title>
          </rect>
          {z.kind === 'drive' && z.w >= 2.5 && z.h >= 5 && Array.from({ length: Math.floor(z.w / 2.7) }).map((_, k) => (
            <rect key={k} x={z.x + k * 2.7 + 0.45} y={z.y + z.h - 4.9} width={1.8} height={4.4} rx={0.4} fill="none" stroke="#f4f4f5" strokeWidth={0.06} strokeDasharray="0.2 0.15" />
          ))}
          {z.kind === 'kitchen' && Array.from({ length: Math.max(1, Math.floor(Math.max(z.w, z.h) / 1.3)) }).map((_, k) => (
            z.w >= z.h
              ? <rect key={k} x={z.x + 0.15 + k * 1.3} y={z.y + 0.15} width={1.0} height={z.h - 0.3} fill="#5b4a2b" stroke="#a3824f" strokeWidth={0.04} />
              : <rect key={k} x={z.x + 0.15} y={z.y + 0.15 + k * 1.3} width={z.w - 0.3} height={1.0} fill="#5b4a2b" stroke="#a3824f" strokeWidth={0.04} />
          ))}
          {z.w * z.h >= 6 && !['bed', 'screen', 'paving'].includes(z.kind) && (
            <text x={z.x + z.w / 2} y={z.y + z.h / 2} fontSize={0.42} textAnchor="middle" dominantBaseline="middle" fill="#fff" style={{ paintOrder: 'stroke' }} stroke="rgba(0,0,0,0.35)" strokeWidth={0.06}>
              {{ lawn: 'Lawn', dry: 'Gravel', kitchen: 'Veg', play: 'Play', seating: 'Sit-out', drive: 'Parking', utility: 'Drying', raingarden: 'Rain garden', path: '' }[z.kind] ?? ''}
            </text>
          )}
        </g>
      ))}
      {r.house.map((b, i) => (
        <g key={`h${i}`}>
          <rect x={b.x0} y={b.y0} width={b.x1 - b.x0} height={b.y1 - b.y0} fill={b.kind === 'patio' || b.kind === 'deck' ? '#a8a29e' : '#d6d3d1'} stroke="#44403c" strokeWidth={0.06} />
          {(b.x1 - b.x0) > 2.2 && <text x={(b.x0 + b.x1) / 2} y={(b.y0 + b.y1) / 2} fontSize={0.34} textAnchor="middle" dominantBaseline="middle" fill="#44403c">{(b.name || '').replace(/^\S+ (?=Living|Kitchen|Bed)/, '')}</text>}
        </g>
      ))}
      <circle cx={r.door[0]} cy={r.door[1]} r={0.22} fill="#f97316"><title>Front door</title></circle>
      {r.trees.map((t, i) => (
        <g key={`t${i}`}>
          <circle cx={t.x} cy={t.y} r={t.c / 2} fill={t.size === 'P' ? '#65a30d' : '#166534'} opacity={0.42} stroke="#14532d" strokeWidth={0.05} />
          <circle cx={t.x} cy={t.y} r={0.18} fill="#422006" />
          <text x={t.x} y={t.y - 0.3} fontSize={0.42} textAnchor="middle" fill="#052e16" fontWeight="600">{i + 1}</text>
          <title>{`${i + 1}. ${t.name}: ${t.h} m tall, ${t.c} m across (${t.where})`}</title>
        </g>
      ))}
      {/* the front boundary, the gate and the road */}
      <rect x={r.gate.x} y={r.D - 0.12} width={r.gate.w} height={0.24} fill="#f59e0b" />
      {r.wicket && <rect x={r.wicket.x} y={r.D - 0.12} width={r.wicket.w} height={0.24} fill="#f59e0b" />}
      <rect x={-pad} y={r.D + 0.6} width={vw} height={road} fill="#3f3f46" />
      <text x={r.W / 2} y={r.D + 0.6 + road / 2} fontSize={0.6} textAnchor="middle" dominantBaseline="middle" fill="#e4e4e7">Road</text>
      <g transform={`translate(${r.W - 0.2} ${-0.1})`}>
        <line x1={0} y1={0} x2={n[0] * 0.9} y2={n[1] * 0.9} stroke="#18181b" strokeWidth={0.1} />
        <text x={n[0] * 1.25} y={n[1] * 1.25} fontSize={0.5} textAnchor="middle" dominantBaseline="middle" fontWeight="700" fill="#18181b">N</text>
      </g>
    </svg>
  );
}

export default function LandscapePanel({ elements, site, onSave, onClose }) {
  const saved = site?.landscape || {};
  const [o, setO] = useState(() => ({
    ...DEFAULTS, city: CLIMATES[site?.city] ? site.city : DEFAULTS.city, vastu: !!site?.vastu,
    ...(site?.building || site?.basement?.access ? { cars: 0, bikes: site?.building ? 0 : 2 } : {}),     // flats park in the stilt, a basement house below
    ...saved, needs: { ...DEFAULTS.needs, ...(saved.needs || {}) }, seed: saved.seed || Math.floor(Math.random() * 1e6),
  }));
  const [tab, setTab] = useState('plants');
  const [saving, setSaving] = useState('');
  const set = (patch) => setO(prev => ({ ...prev, ...patch }));
  const need = (k, v) => setO(prev => ({ ...prev, needs: { ...prev.needs, [k]: v } }));
  const r = useMemo(() => design(elements, site, o), [elements, site, o]);

  const save = async () => {
    setSaving('…');
    try { await onSave(o); setSaving('Saved'); setTimeout(() => setSaving(''), 1500); } catch (e) { setSaving(e.message); }
  };
  const csv = () => {
    if (r.error) return;
    const esc = (v) => `"${String(v).replace(/"/g, '""')}"`;
    const rows = [['Item', 'Quantity', 'Unit', 'Rate (Rs)', 'Cost (Rs)'], ...r.cost.items.map(i => [i.name, i.qty, i.unit, i.rate, i.cost]), ['Total', '', '', '', r.cost.total], [],
      ['Plant', 'Number', 'Height (m)', 'Spread (m)', 'Water', 'Where'], ...r.plants.map(p => [p.name, p.qty, p.h, p.c, ['', 'low', 'medium', 'high'][p.water], p.where])];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.map(x => x.map(esc).join(',')).join('\n')], { type: 'text/csv' }));
    a.download = 'garden_plan.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm" onKeyDown={(e) => e.stopPropagation()}>
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b border-zinc-800 px-5 py-3">
          <h2 className="font-display flex items-center gap-2 text-base font-semibold text-white"><Trees className="h-4 w-4 text-indigo-400" /> Garden & landscape</h2>
          <div className="flex items-center gap-2">
            <button onClick={() => set({ seed: Math.floor(Math.random() * 1e6) })} className="btn-secondary px-3 py-1.5 text-xs"><Shuffle className="h-3.5 w-3.5" /> Another layout</button>
            <button onClick={csv} disabled={!!r.error} className="btn-secondary px-3 py-1.5 text-xs"><Download className="h-3.5 w-3.5" /> List</button>
            {onSave && <button onClick={save} className="btn-primary px-3 py-1.5 text-xs">{saving === '…' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : saving === 'Saved' ? <Check className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />} {saving && saving !== '…' ? saving : 'Save'}</button>}
            <button onClick={onClose} className="rounded p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-white" aria-label="Close"><X className="h-4 w-4" /></button>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 overflow-y-auto custom-scrollbar lg:grid-cols-[16rem_1fr] lg:overflow-hidden">
          {/* the choices */}
          <div className="space-y-3 border-b border-zinc-800 p-4 lg:overflow-y-auto lg:border-b-0 lg:border-r custom-scrollbar">
            <p className="label-caps">Place</p>
            <div className="grid grid-cols-2 gap-2">
              <Choice label="City" value={o.city} onChange={(v) => set({ city: v, zone: null })} options={Object.fromEntries(Object.keys(CLIMATES).map(c => [c, c]))} />
              <Choice label="Climate" value={o.zone || ''} onChange={(v) => set({ zone: v || null })} options={{ '': `As ${o.city}`, ...ZONE_NAMES }} />
              <label className="text-[11px] text-zinc-400">Plot width (m)
                <input type="number" min="4" step="0.5" value={o.plotW ?? r.W ?? ''} onChange={(e) => set({ plotW: Number(e.target.value) || null })} className={sel} />
              </label>
              <label className="text-[11px] text-zinc-400">Plot depth (m)
                <input type="number" min="4" step="0.5" value={o.plotD ?? r.D ?? ''} onChange={(e) => set({ plotD: Number(e.target.value) || null })} className={sel} />
              </label>
            </div>
            {!r.error && (
              <label className="block text-[11px] text-zinc-400">Front garden depth: {(o.frontYard ?? (r.D - Math.max(...r.house.map(b => b.y1)))).toFixed(1)} m
                <input type="range" min="0" max={Math.max(0.5, r.D - (Math.max(...r.house.map(b => b.y1)) - Math.min(...r.house.map(b => b.y0))))} step="0.25"
                  value={o.frontYard ?? (r.D - Math.max(...r.house.map(b => b.y1)))} onChange={(e) => set({ frontYard: Number(e.target.value) })} className="mt-1 w-full accent-emerald-500" />
              </label>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Choice label="Soil" value={o.soil} onChange={(v) => set({ soil: v })} options={SOILS} />
              <Choice label="Water" value={o.water} onChange={(v) => set({ water: v })} options={WATER} />
              <Choice label="Ground slopes" value={o.slope} onChange={(v) => set({ slope: v })} options={{ flat: 'Flat', road: 'To the road', back: 'To the back', left: 'To the left', right: 'To the right' }} />
              <Choice label="Style" value={o.style} onChange={(v) => set({ style: v })} options={STYLES} />
              <Choice label="Upkeep" value={o.upkeep} onChange={(v) => set({ upkeep: v })} options={{ low: 'Low', medium: 'Some', high: 'Keen gardener' }} />
              <Choice label="Budget" value={o.budget} onChange={(v) => set({ budget: v })} options={{ basic: 'Basic', mid: 'Mid', premium: 'Premium' }} />
              <Choice label="Cars" value={String(o.cars)} onChange={(v) => set({ cars: Number(v) })} options={{ 0: 'None', 1: '1', 2: '2', 3: '3' }} />
              <Choice label="Two-wheelers" value={String(o.bikes)} onChange={(v) => set({ bikes: Number(v) })} options={{ 0: 'None', 1: '1', 2: '2', 3: '3', 4: '4' }} />
            </div>
            <p className="label-caps pt-1">The site</p>
            <div className="flex flex-wrap gap-1.5">
              {[['flood', 'Floods / waterlogs'], ['powerLines', 'Power lines on the road'], ['corner', 'Corner plot'], ['vastu', 'Vastu'], ['septic', 'Septic tank at the back'], ['wall', 'Build a compound wall']].map(([k, l]) => (
                <button key={k} type="button" onClick={() => set({ [k]: !o[k] })} className={`chip ${o[k] ? 'chip-on' : ''}`}>{l}</button>
              ))}
            </div>
            <p className="label-caps pt-1">What the garden is for</p>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(NEEDS).map(([k, l]) => (
                <button key={k} type="button" onClick={() => need(k, !o.needs[k])} className={`chip ${o.needs[k] ? 'chip-on' : ''}`}>{l}</button>
              ))}
            </div>
          </div>

          {/* the result */}
          <div className="flex min-h-0 flex-col lg:overflow-y-auto custom-scrollbar">
            {r.error ? (
              <p className="m-5 flex items-start gap-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-100"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {r.error}</p>
            ) : (
              <>
                <div className="grid gap-4 p-4 md:grid-cols-[1fr_15rem]">
                  <div className="aspect-square max-h-[52vh] w-full rounded-xl border border-zinc-800 bg-zinc-100 p-2"><Plan r={r} /></div>
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2">
                      {[['Cost', lakh(r.cost.total)], ['Trees', r.summary.trees], ['Green', `${r.summary.green} m²`], ['Soaks rain', `${r.summary.permeable} %`],
                        ['Water, peak', `${r.water.peakDay} L/day`], ['Upkeep', `${r.upkeep.hours} h/week`]].map(([l, v]) => (
                        <div key={l} className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-2.5 py-2">
                          <p className="text-[10px] text-zinc-500">{l}</p><p className="text-sm font-semibold text-zinc-100">{v}</p>
                        </div>
                      ))}
                    </div>
                    <p className="text-[11px] text-zinc-500">{r.climate.name} climate, about {r.climate.rain} mm of rain a year{r.climate.coastal ? ', coastal' : ''}.</p>
                    <div className="flex flex-wrap gap-x-2.5 gap-y-1">
                      {LEGEND.filter(([k]) => r.zones.some(z => z.kind === k)).map(([k, l]) => (
                        <span key={k} className="flex items-center gap-1 text-[10px] text-zinc-400"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOURS[k] }} />{l}</span>
                      ))}
                      <span className="flex items-center gap-1 text-[10px] text-zinc-400"><span className="h-2.5 w-2.5 rounded-full bg-green-800" />Trees</span>
                      <span className="flex items-center gap-1 text-[10px] text-zinc-400"><span className="h-2.5 w-2.5 rounded-full bg-orange-500" />Door</span>
                    </div>
                  </div>
                </div>

                <div className="border-t border-zinc-800 px-4 pt-3">
                  <div className="flex gap-1">
                    {[['plants', 'Plants'], ['cost', 'Cost'], ['water', 'Water'], ['upkeep', 'Upkeep'], ['checks', `Checks & notes (${r.checks.length + r.notes.length})`]].map(([k, l]) => (
                      <button key={k} onClick={() => setTab(k)} className={`chip ${tab === k ? 'chip-on' : ''}`}>{l}</button>
                    ))}
                  </div>
                </div>
                <div className="p-4 pt-3">
                  {tab === 'plants' && (
                    <>
                      {r.lawnGrass && <p className="mb-2 text-[11px] text-zinc-400">Lawn: {r.lawnGrass}.</p>}
                      <ol className="mb-3 grid gap-1 text-[11px] text-zinc-300 sm:grid-cols-2">
                        {r.trees.map((t, i) => <li key={i}><span className="font-semibold text-emerald-300">{i + 1}.</span> {t.name} <span className="text-zinc-500">· {t.h} m · {t.where} of the plot</span></li>)}
                      </ol>
                      <table className="w-full text-xs">
                        <thead><tr className="text-left text-[10px] text-zinc-500"><th className="py-1 font-normal">Plant</th><th className="font-normal">No.</th><th className="font-normal">Size</th><th className="font-normal">Water</th><th className="font-normal">Where</th></tr></thead>
                        <tbody>
                          {r.plants.map(p => (
                            <tr key={p.id} className="border-t border-zinc-800/70 align-top">
                              <td className="py-1.5 pr-2 text-zinc-200">{p.name}{p.native && <span className="ml-1 text-[9px] text-emerald-400">native</span>}{p.note && <span className="block text-[10px] text-zinc-500">{p.note}</span>}</td>
                              <td className="pr-2 text-zinc-300">{p.qty}</td>
                              <td className="pr-2 text-zinc-400">{p.h} m</td>
                              <td className="pr-2 text-zinc-400">{['', 'Low', 'Medium', 'High'][p.water]}</td>
                              <td className="text-[11px] text-zinc-500">{p.where}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  )}
                  {tab === 'cost' && (
                    <table className="w-full text-xs">
                      <tbody>
                        {r.cost.items.map(i => (
                          <tr key={i.name} className="border-t border-zinc-800/70">
                            <td className="py-1.5 pr-2 text-zinc-200">{i.name}</td>
                            <td className="pr-2 text-zinc-400">{i.qty} {i.unit}</td>
                            <td className="pr-2 text-zinc-500">@ {rupees(i.rate)}</td>
                            <td className="text-right text-zinc-200">{rupees(i.cost)}</td>
                          </tr>
                        ))}
                        <tr className="border-t border-zinc-700"><td className="py-2 font-semibold text-white">Total</td><td /><td /><td className="text-right font-semibold text-white">{rupees(r.cost.total)}</td></tr>
                      </tbody>
                    </table>
                  )}
                  {tab === 'water' && (
                    <>
                      <div className="flex h-28 items-end gap-1">
                        {r.water.monthly.map((l, m) => (
                          <div key={m} className="flex flex-1 flex-col items-center justify-end gap-1">
                            <span className="text-[9px] text-zinc-500">{l ? Math.round(l) : ''}</span>
                            <div className="w-full rounded-t bg-sky-500/70" style={{ height: `${(l / Math.max(1, ...r.water.monthly)) * 80}px` }} />
                            <span className="text-[10px] text-zinc-500">{MONTHS[m]}</span>
                          </div>
                        ))}
                      </div>
                      <p className="mt-2 text-[11px] text-zinc-400">Litres a day to water, month by month (none in the rains). About {Math.round(r.water.yearL / 1000)} kL a year; the roof collects about {Math.round(r.water.harvestL / 1000)} kL of rain.</p>
                    </>
                  )}
                  {tab === 'upkeep' && (
                    <>
                      <p className="mb-2 text-[11px] text-zinc-400">About {r.upkeep.hours} hours a week.</p>
                      <ul className="space-y-1">
                        {r.upkeep.calendar.map((c, i) => <li key={i} className="flex gap-2 text-xs"><span className="w-9 shrink-0 font-semibold text-zinc-300">{c.month}</span><span className="text-zinc-400">{c.task}</span></li>)}
                      </ul>
                    </>
                  )}
                  {tab === 'checks' && (
                    <ul className="space-y-1.5">
                      {r.checks.map((c, i) => (
                        <li key={i} className="flex gap-2 rounded-lg border border-zinc-800 px-3 py-2 text-xs">
                          {c.status === 'pass' ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" /> : <AlertTriangle className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${c.status === 'fail' ? 'text-rose-300' : 'text-amber-300'}`} />}
                          <span><span className="font-medium text-zinc-100">{c.name}.</span> <span className="text-zinc-400">{c.detail}</span></span>
                        </li>
                      ))}
                      {r.notes.map((n, i) => (
                        <li key={`n${i}`} className="flex gap-2 px-1 py-1 text-[11px] text-zinc-400">
                          {n.kind === 'warn' ? <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-300" /> : <Info className="mt-0.5 h-3 w-3 shrink-0 text-sky-300" />}{n.text}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-3 text-[10px] text-zinc-600">Typical rates and plant sizes for planning; check with a local nursery and landscaper.</p>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
