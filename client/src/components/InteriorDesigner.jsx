import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CircleDashed, Eye, Info, Loader2, PenLine, Sparkles, X, XCircle } from 'lucide-react';
import MicButton from './MicButton';
import { applyClientOps, editCatalog } from '../utils/editOps';

/*
 * AI Interior Designer: describe the whole interior in your own words — a style, a palette, which
 * wall gets the accent, curtain fabric, floors "everywhere except the bathrooms", furniture and its
 * upholstery, what you don't want — and every room is designed to it. The answer comes back as a
 * checklist of the brief's requirements, each one marked done, done in part (with why) or not
 * possible (with why), so nothing asked for is silently dropped. Undo takes the whole design back.
 */
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}`, 'Content-Type': 'application/json' });

const EXAMPLES = [
  {
    title: 'Calm Japandi family home',
    text: 'Warm Japandi throughout. Light oak floors everywhere except the bathrooms, which get terrazzo. '
      + 'The master bedroom in sage green with a walnut slatted wall behind the bed, sheer white curtains and pendant lights. '
      + 'Black window frames. Lots of plants in the living room and two leather armchairs. No rugs in the bedrooms.',
  },
  {
    title: 'Modern Indian, rich and warm',
    text: 'Modern Indian style. Teak floors in the living and dining rooms with a cove ceiling and a chandelier over the dining table. '
      + 'Terracotta accent wall behind the TV. Kota stone in the kitchen with white subway tiles. '
      + 'Mustard linen curtains in the living room. The bedrooms in warm white with a cane armchair each.',
  },
  {
    title: 'Dark, moody and luxurious',
    text: 'The living room feels luxurious: charcoal walls, black marble floor, a crystal chandelier and a deep green velvet sofa. '
      + 'Book-matched marble wall behind the TV. Upstairs the floors are walnut. '
      + 'The master bedroom gets a navy feature wall behind the bed, a tray ceiling and bronze window frames.',
  },
];
const STYLE_WORDS = ['Japandi', 'Scandinavian', 'Modern minimal', 'Luxury', 'Modern Indian', 'Industrial', 'Tropical'];
const DETAIL_HINTS = [
  'an accent wall behind the bed', 'oak floors everywhere except the bathrooms', 'sheer linen curtains',
  'black window frames', 'a cove ceiling with spotlights', 'a green velvet sofa', 'no rugs', 'lots of plants',
];
const STATUS = {
  done: { icon: Check, cls: 'text-emerald-300 bg-emerald-500/15', label: 'Done' },
  partial: { icon: CircleDashed, cls: 'text-amber-200 bg-amber-500/15', label: 'In part' },
  skipped: { icon: XCircle, cls: 'text-rose-200 bg-rose-500/15', label: 'Not done' },
  noted: { icon: Info, cls: 'text-zinc-300 bg-zinc-700/40', label: 'Noted' },
};

export default function InteriorDesigner({ elements, floor = 1, onApply, onExterior, onSee, onClose }) {
  const [brief, setBrief] = useState(() => localStorage.getItem('interior_brief') || '');
  const [furnish, setFurnish] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [base, setBase] = useState(null);       // the house before the first design, so "design again" starts over
  const catalog = useMemo(() => editCatalog(), []);
  const box = useRef(null);
  const rooms = useMemo(() => elements.filter(e => e.type === 'room' && e.name).sort((a, b) => (a.floor || 1) - (b.floor || 1)), [elements]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);
  useEffect(() => { localStorage.setItem('interior_brief', brief); }, [brief]);

  const insert = (words) => {
    const sep = !brief.trim() ? '' : /[.!?]\s*$/.test(brief.trim()) ? ' ' : '. ';
    setBrief(b => `${b.trim()}${sep}${words}`);
    setResult(null);
    setTimeout(() => box.current?.focus(), 0);
  };

  const design = async () => {
    if (!brief.trim() || busy) return;
    setBusy(true); setError(''); setResult(null);
    const from = base || elements;
    try {
      const res = await fetch(`${API_URL}/api/ai/interior-design`, {
        method: 'POST', headers: auth(),
        body: JSON.stringify({ brief, elements: from, floor, catalog, furnish_empty: furnish }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || `The designer couldn't answer (${res.status}).`);
      if (data.changed > 0) {
        const { elements: next, exterior } = applyClientOps(data.elements, data.client_ops);
        onApply(next);
        setBase(from);
        if (exterior) onExterior?.(exterior);
      }
      setResult(data);
    } catch (e) {
      setError(e.message === 'Failed to fetch' ? "Can't reach the server. It may be waking up; try again in a few seconds." : e.message);
    } finally {
      setBusy(false);
    }
  };

  const counts = result ? result.requirements.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] || 0) + 1 }), {}) : {};

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="flex max-h-[92vh] w-[min(1040px,100%)] flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl" role="dialog" aria-label="AI Interior Designer">
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-3">
          <div>
            <h3 className="font-display flex items-center gap-2 text-base font-semibold text-white"><Sparkles className="h-4 w-4 text-indigo-400" /> AI Interior Designer</h3>
            <p className="text-[11px] text-zinc-500">Describe the interior in your own words. Every detail is read, and each one is reported back.</p>
          </div>
          <button onClick={onClose} disabled={busy} className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-white disabled:opacity-40" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>

        <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[minmax(0,1fr)_22rem] md:overflow-hidden">
          {/* the brief */}
          <div className="flex min-h-0 flex-col gap-3 p-5 md:overflow-y-auto custom-scrollbar">
            <div className="relative">
              <textarea
                ref={box}
                value={brief}
                onChange={e => { setBrief(e.target.value); setResult(null); }}
                onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); design(); } e.stopPropagation(); }}
                rows={9}
                maxLength={6000}
                placeholder={'e.g. Warm Japandi throughout. Light oak floors everywhere except the bathrooms. The master bedroom in sage green with a walnut slatted wall behind the bed and sheer linen curtains. No rugs.'}
                className="w-full resize-y rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 pr-12 text-[13px] leading-relaxed text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
              />
              <MicButton value={brief} onText={(t) => { setBrief(t); setResult(null); }} className="absolute bottom-3 right-3" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
              <label className="flex cursor-pointer items-center gap-2">
                <input type="checkbox" checked={furnish} onChange={e => setFurnish(e.target.checked)} className="accent-indigo-500" />
                Furnish empty rooms first
              </label>
              <span>{brief.length.toLocaleString()} / 6,000 · ⌘/Ctrl + Enter to design</span>
            </div>

            <div>
              <p className="label-caps mb-1.5">STYLE</p>
              <div className="flex flex-wrap gap-1.5">
                {STYLE_WORDS.map(s => <button key={s} onClick={() => insert(`${s} style throughout.`)} className="chip">{s}</button>)}
              </div>
            </div>
            {rooms.length > 0 && (
              <div>
                <p className="label-caps mb-1.5">ROOMS IN THIS HOUSE</p>
                <div className="flex flex-wrap gap-1.5">
                  {rooms.map(r => (
                    <button key={r.id} onClick={() => insert(`The ${r.name.toLowerCase()}:`)} className="chip" title={`Start a sentence about the ${r.name}`}>
                      {r.name}{(r.floor || 1) !== 1 ? <span className="ml-1 text-zinc-500">{r.floor === -1 ? 'B' : `F${r.floor - 1}`}</span> : null}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div>
              <p className="label-caps mb-1.5">DETAILS IT UNDERSTANDS</p>
              <div className="flex flex-wrap gap-1.5">
                {DETAIL_HINTS.map(d => <button key={d} onClick={() => insert(`${d[0].toUpperCase()}${d.slice(1)}.`)} className="chip">{d}</button>)}
              </div>
            </div>
            <div>
              <p className="label-caps mb-1.5">START FROM AN EXAMPLE</p>
              <div className="grid gap-2 sm:grid-cols-3">
                {EXAMPLES.map(x => (
                  <button key={x.title} onClick={() => { setBrief(x.text); setResult(null); }}
                    className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 text-left transition hover:border-zinc-600">
                    <p className="text-xs font-semibold text-white">{x.title}</p>
                    <p className="mt-1 line-clamp-3 text-[10.5px] leading-snug text-zinc-500">{x.text}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* what happened */}
          <div className="flex min-h-0 flex-col border-t border-zinc-800 bg-zinc-900/40 md:border-l md:border-t-0">
            <div className="flex-1 space-y-2 overflow-y-auto p-4 custom-scrollbar">
              {!result && !busy && !error && (
                <div className="flex h-full flex-col items-center justify-center gap-2 px-4 py-10 text-center">
                  <PenLine className="h-6 w-6 text-zinc-600" />
                  <p className="text-xs text-zinc-400">Your brief becomes a checklist here.</p>
                  <p className="text-[11px] leading-relaxed text-zinc-600">Name rooms, colours and their shades, materials, which wall gets the accent, fabrics, what goes where — and what you don't want.</p>
                </div>
              )}
              {busy && (
                <div className="flex h-full flex-col items-center justify-center gap-3 py-10 text-center">
                  <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
                  <p className="text-xs text-zinc-400">Reading every detail of your brief…</p>
                </div>
              )}
              {error && <p className="rounded-lg bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</p>}
              {result && (
                <>
                  <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3">
                    <p className="text-xs leading-relaxed text-zinc-200">{result.summary}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {['done', 'partial', 'skipped'].filter(k => counts[k]).map(k => (
                        <span key={k} className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${STATUS[k].cls}`}>{counts[k]} {STATUS[k].label.toLowerCase()}</span>
                      ))}
                      {result.changed > 0 && <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] text-zinc-400">⌘Z undoes it all</span>}
                    </div>
                  </div>
                  {result.requirements.map((r, i) => {
                    const S = STATUS[r.status] || STATUS.noted;
                    const lines = r.done?.length ? r.done : r.understood.filter(u => u !== 'noted');
                    return (
                      <div key={i} className="rounded-xl border border-zinc-800 bg-zinc-950/40 p-3">
                        <div className="flex items-start gap-2">
                          <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${S.cls}`} title={S.label}><S.icon className="h-3 w-3" /></span>
                          <p className="text-xs font-medium leading-snug text-white">“{r.text}”</p>
                        </div>
                        {lines.length > 0 && (
                          <ul className="mt-1.5 space-y-0.5 pl-7">
                            {lines.map((u, j) => <li key={j} className="text-[11px] leading-snug text-zinc-400">{u}</li>)}
                          </ul>
                        )}
                        {r.notes.map((n, j) => <p key={j} className="mt-1 pl-7 text-[11px] leading-snug text-amber-200/80">{n}</p>)}
                      </div>
                    );
                  })}
                </>
              )}
            </div>
            <div className="flex items-center gap-2 border-t border-zinc-800 p-3">
              {result?.changed > 0 && onSee && (
                <button onClick={onSee} className="btn-secondary flex items-center gap-1.5 px-3 py-2 text-xs"><Eye className="h-3.5 w-3.5" /> See it in 3D</button>
              )}
              <button onClick={design} disabled={!brief.trim() || busy}
                className="btn-primary ml-auto flex items-center gap-1.5 px-4 py-2 text-xs disabled:opacity-40">
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                {result ? 'Design again' : 'Design the interior'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
