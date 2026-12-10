import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, RefreshCw, X, AlertTriangle, BedDouble, Bath, Layers, Maximize2 } from 'lucide-react';
import { PlanDrawing } from './PlanDrawing';
import { formatArea } from '../utils/units';

/*
 * Layout choices: one brief drawn as several different houses at once, side by side, so the owner
 * picks the plan they like instead of taking the first one. Each card says what sets it apart: its
 * size, its rooms, how the house sits on the ground. The ones not picked are kept as options to
 * compare later in the studio.
 */
const U = 20;
const OUTDOOR = new Set(['patio', 'balcony', 'terrace', 'deck']);
const COUNT = 3;

/** What a plan is, in numbers and one phrase about its shape. */
function layoutFacts(elements) {
  const rooms = (elements || []).filter(e => e.type === 'room');
  const inside = rooms.filter(r => !OUTDOOR.has(r.kind) && r.kind !== 'parking');
  const floors = new Set(inside.map(r => r.floor || 1));
  const ground = inside.filter(r => (r.floor || 1) === Math.min(...floors));
  const area = inside.reduce((s, r) => s + (r.width / U) * (r.height / U), 0);
  const beds = inside.filter(r => r.kind === 'master_bedroom' || r.kind === 'bedroom').length;
  const baths = inside.filter(r => r.kind === 'bathroom').length;
  let shape = '';
  if (ground.length) {
    const x0 = Math.min(...ground.map(r => r.left)), x1 = Math.max(...ground.map(r => r.left + r.width));
    const y0 = Math.min(...ground.map(r => r.top - r.height / 2)), y1 = Math.max(...ground.map(r => r.top + r.height / 2));
    const fill = ground.reduce((s, r) => s + r.width * r.height, 0) / ((x1 - x0) * (y1 - y0));
    const aspect = Math.max(x1 - x0, y1 - y0) / Math.max(1, Math.min(x1 - x0, y1 - y0));
    shape = fill > 0.9 ? (aspect > 1.5 ? 'Long, simple block' : 'Compact block')
      : fill > 0.72 ? (aspect > 1.6 ? 'Linear with a notch' : 'L-shaped')
      : aspect > 1.8 ? 'Long, rambling wings' : 'Wings round the living room';
  }
  const named = inside.filter(r => !['master_bedroom', 'bedroom', 'bathroom', 'hallway', 'closet', 'living', 'dining', 'kitchen'].includes(r.kind))
    .map(r => r.name).filter(Boolean);
  return { area, beds, baths, floors: floors.size, shape, named: [...new Set(named)] };
}

/** A key for "the same plan": rooms by kind and rounded place, so a repeat is not shown twice. */
function sameKey(elements) {
  return (elements || []).filter(e => e.type === 'room')
    .map(r => `${r.kind}:${Math.round(r.left / 40)}:${Math.round(r.top / 40)}:${r.floor || 1}`).sort().join('|');
}

export default function LayoutChoices({ request, onPick, onClose }) {
  const [cards, setCards] = useState(() => Array.from({ length: COUNT }, () => ({ status: 'drawing' })));
  const [picked, setPicked] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  const seen = useRef(new Set());

  useEffect(() => {
    let alive = true;
    const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';
    seen.current = new Set();
    // one after another: each plan is a few seconds of work on the server, and the first shows sooner
    (async () => {
      for (let i = 0; i < COUNT && alive; i++) {
        let card = { status: 'failed', message: "Couldn't draw this one." };
        for (let attempt = 0; attempt < 3 && alive; attempt++) {
          try {
            const res = await fetch(`${API_URL}/api/ai/generate-plan`, {
              method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.elements?.length) throw new Error(typeof data.detail === 'string' ? data.detail : `the server answered ${res.status}`);
            const key = sameKey(data.elements);
            if (seen.current.has(key) && attempt < 2) continue;      // the same house again: draw another
            seen.current.add(key);
            card = { status: 'ready', data, facts: layoutFacts(data.elements) };
            break;
          } catch (err) {
            card = { status: 'failed', message: err.message };
          }
        }
        if (!alive) return;
        setCards(cs => cs.map((c, j) => (j === i ? card : c)));
        if (card.status === 'ready') setPicked(p => p ?? i);
      }
    })();
    return () => { alive = false; };
  }, [request, round]);

  const ready = cards.filter(c => c.status === 'ready').length;
  const drawing = cards.some(c => c.status === 'drawing');
  const choose = async () => {
    if (picked == null || cards[picked]?.status !== 'ready') return;
    setSaving(true);
    setError('');
    try {
      const all = cards.map((c, i) => ({ name: `Layout ${String.fromCharCode(65 + i)}`, elements: c.data?.elements, ok: c.status === 'ready' }))
        .filter(c => c.ok).map(({ name, elements }) => ({ name, elements }));
      await onPick(cards[picked].data, all);
    } catch (err) {
      setError(err.message || "Couldn't save the project.");
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Choose a layout">
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-zinc-900 px-8 py-6">
          <div>
            <p className="label-caps text-indigo-400">Your brief, three ways</p>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight text-white">Choose a layout</h2>
            <p className="mt-1 max-w-2xl text-sm text-zinc-400">
              Each one is a different house built from the same brief. Pick the one to work on; the others are kept as options you can compare in the studio.
            </p>
          </div>
          <button type="button" onClick={onClose} disabled={saving} className="rounded-full p-2 text-zinc-400 hover:bg-zinc-900 hover:text-white" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid flex-1 gap-4 overflow-y-auto p-6 md:grid-cols-3">
          {cards.map((c, i) => {
            const on = picked === i && c.status === 'ready';
            return (
              <button key={i} type="button" disabled={c.status !== 'ready' || saving} onClick={() => setPicked(i)}
                className={`group relative flex flex-col overflow-hidden rounded-2xl border-2 text-left transition-all ${
                  on ? 'border-indigo-500 bg-zinc-900 shadow-lg shadow-indigo-500/10' : 'border-zinc-800 bg-black hover:border-zinc-600'
                } ${c.status !== 'ready' ? 'cursor-default' : ''}`}>
                <div className="flex items-center justify-between px-4 pt-4">
                  <span className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-500">Layout {String.fromCharCode(65 + i)}</span>
                  {on && <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-500 text-white"><Check className="h-4 w-4" /></span>}
                </div>
                <div className="relative mx-4 mt-3 aspect-[4/3] overflow-hidden rounded-xl bg-zinc-950 ring-1 ring-zinc-900">
                  {c.status === 'ready' && (
                    <div className="absolute inset-0 p-2">
                      <PlanDrawing elements={c.data.elements.filter(e => (e.floor || 1) === 1)} animate labels={false} />
                    </div>
                  )}
                  {c.status === 'drawing' && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-zinc-500">
                      <Loader2 className="h-6 w-6 animate-spin" />
                      <span className="text-xs">Drawing layout {String.fromCharCode(65 + i)}…</span>
                    </div>
                  )}
                  {c.status === 'failed' && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-zinc-500">
                      <AlertTriangle className="h-5 w-5 text-amber-400" />
                      <span className="text-xs">{c.message}</span>
                    </div>
                  )}
                </div>
                <div className="flex flex-1 flex-col gap-2 p-4">
                  {c.status === 'ready' ? (
                    <>
                      <p className="text-base font-medium text-white">{c.facts.shape || 'Layout'}</p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-400">
                        <span className="flex items-center gap-1.5"><Maximize2 className="h-3.5 w-3.5" />{formatArea(c.facts.area)}</span>
                        <span className="flex items-center gap-1.5"><BedDouble className="h-3.5 w-3.5" />{c.facts.beds} bed</span>
                        <span className="flex items-center gap-1.5"><Bath className="h-3.5 w-3.5" />{c.facts.baths} bath</span>
                        {c.facts.floors > 1 && <span className="flex items-center gap-1.5"><Layers className="h-3.5 w-3.5" />{c.facts.floors} floors</span>}
                      </div>
                      {c.facts.named.length > 0 && (
                        <p className="text-xs text-zinc-500">Also: {c.facts.named.slice(0, 5).join(', ')}{c.facts.named.length > 5 ? '…' : ''}</p>
                      )}
                      {(c.data.notes || []).length > 0 && (
                        <p className="mt-auto text-[11px] leading-relaxed text-amber-200/80">{c.data.notes[0]}</p>
                      )}
                    </>
                  ) : <div className="h-14 animate-pulse rounded-lg bg-zinc-900/60" />}
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-900 px-8 py-5">
          <div className="text-xs text-zinc-500">
            {drawing ? `${ready} of ${COUNT} ready…` : ready ? `${ready} layouts drawn from your brief.` : 'No layout could be drawn. Try again, or change the brief.'}
            {error && <span className="ml-3 text-red-300">{error}</span>}
          </div>
          <div className="flex gap-3">
            <button type="button" onClick={() => {
              setCards(Array.from({ length: COUNT }, () => ({ status: 'drawing' })));
              setPicked(null);
              setRound(r => r + 1);
            }} disabled={drawing || saving} className="btn-secondary flex items-center gap-2">
              <RefreshCw className="h-4 w-4" /> Three more
            </button>
            <button type="button" onClick={choose} disabled={picked == null || cards[picked]?.status !== 'ready' || saving} className="btn-primary flex items-center gap-2">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              {saving ? 'Opening the studio…' : `Use layout ${picked == null ? '' : String.fromCharCode(65 + picked)}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
