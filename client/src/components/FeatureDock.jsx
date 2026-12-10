import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ChevronDown, PanelRightClose, PanelRightOpen, Search, X } from 'lucide-react';
import InfoTip from './InfoTip';

/*
 * The Studio's right sidebar. At the top, the few things worth doing next with this plan, as big
 * cards (they change as the house moves on: draw it, style it, show it off). Below, every other
 * feature in a handful of named groups that open one at a time, each with a count, so the panel
 * never shows 40 icons at once. Search finds anything. Closed, it is a slim rail of icons.
 */

// the groups, in order, and which features go in each (anything unlisted joins the last one)
export const DOCK_GROUPS = [
  ['Style & interiors', ['brief', 'style', 'photo', 'scan', 'fitted', 'designer', 'facade', 'garden']],
  ['See it', ['blender', 'walk', 'render', 'immersive', 'video', 'overview', 'ar']],
  ['Plan & build', ['notes', 'plotmap', 'import', 'compare', 'basement', 'building', 'services', 'future']],
  ['Check', ['furniture', 'rules', 'comfort', 'solar', 'access', 'quake', 'vastu']],
  ['Cost & money', ['cost', 'budget', 'loan', 'quote', 'materials', 'trades', 'shop', 'tracker']],
  ['Share & export', ['share', 'brochure', 'sheet', 'dxf', 'finishes', 'pdf']],
];

// what to suggest at each stage of a plan
const NEXT = {
  empty: ['import', 'plotmap'],
  plan: ['brief', 'style', 'walk'],
  styled: ['blender', 'render', 'walk'],
};

/** Items regrouped for the dock, and the next-step cards for this stage ('empty' | 'plan' | 'styled'). */
export function arrangeDock(items, stage) {
  const byId = new Map(items.map(it => [it.id, it]));
  const used = new Set();
  const groups = DOCK_GROUPS.map(([title, ids]) => ({
    title,
    items: ids.map(id => byId.get(id)).filter(Boolean).map(it => { used.add(it.id); return it; }),
  }));
  const rest = items.filter(it => !used.has(it.id));
  if (rest.length) groups[groups.length - 1].items.push(...rest);
  const next = (NEXT[stage] || []).map(id => byId.get(id)).filter(it => it && !it.disabled);
  return { groups: groups.filter(g => g.items.length), next };
}

function Row({ item, run }) {
  return (
    <div className="group relative">
      <button onClick={() => run(item)} disabled={item.disabled} aria-pressed={!!item.active}
        className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${item.active ? 'bg-indigo-500/15' : 'hover:bg-zinc-900'}`}>
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${item.active ? 'bg-indigo-500/25 text-indigo-200' : 'bg-zinc-900 text-zinc-400 group-hover:text-white'}`}>
          <item.icon className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs text-zinc-200">{item.label}</span>
          {item.desc && <span className="block truncate text-[10px] text-zinc-500">{item.desc}</span>}
        </span>
      </button>
      {item.info && <InfoTip id={item.info} align="right" className="absolute right-2 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100" />}
    </div>
  );
}

function NextCard({ item, run, first }) {
  return (
    <button onClick={() => run(item)}
      className={`group flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-all ${first
        ? 'border-indigo-500/40 bg-gradient-to-br from-indigo-500/20 via-indigo-500/5 to-transparent hover:border-indigo-400/70'
        : 'border-zinc-800 bg-zinc-900/50 hover:border-zinc-600 hover:bg-zinc-900'}`}>
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${first ? 'bg-indigo-500 text-white shadow-lg shadow-indigo-500/30' : 'bg-zinc-800 text-zinc-200'}`}>
        <item.icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="font-display block text-[13px] font-semibold text-white">{item.label}</span>
        <span className="mt-0.5 block text-[11px] leading-snug text-zinc-400">{item.desc}</span>
      </span>
      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-zinc-600 transition-transform group-hover:translate-x-0.5 group-hover:text-zinc-300" />
    </button>
  );
}

const STORE = 'studio_dock_groups';

export default function FeatureDock({ open, setOpen, groups, next = [] }) {
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(() => { try { return JSON.parse(localStorage.getItem(STORE)) || []; } catch { return []; } });
  useEffect(() => { try { localStorage.setItem(STORE, JSON.stringify(shown)); } catch { /* private mode */ } }, [shown]);
  const all = useMemo(() => groups.flatMap(g => g.items), [groups]);
  const q = query.trim().toLowerCase();
  const hits = q ? all.filter(it => `${it.label} ${it.desc || ''}`.toLowerCase().includes(q)) : null;
  const run = (item) => { if (!item.disabled) item.onClick(); };
  const toggle = (title) => setShown(s => (s.includes(title) ? s.filter(t => t !== title) : [...s, title]));

  if (!open) {
    return (
      <aside className="z-10 flex w-12 shrink-0 flex-col items-center border-l border-zinc-800 bg-zinc-950">
        <div className="flex h-16 w-full shrink-0 items-center justify-center border-b border-zinc-800 bg-black/50">
          <button onClick={() => setOpen(true)} title="Show all features" aria-label="Show all features" className="rounded p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-white">
            <PanelRightOpen className="h-4 w-4" />
          </button>
        </div>
        <div className="flex w-full flex-1 flex-col items-center gap-0.5 overflow-y-auto py-2 custom-scrollbar">
          {next.map(it => (
            <button key={`n-${it.id}`} onClick={() => run(it)} title={`${it.label}: ${it.desc || ''}`}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/25">
              <it.icon className="h-4 w-4" />
            </button>
          ))}
          {groups.map(g => (
            <div key={g.title} className="flex w-full flex-col items-center gap-0.5">
              <span className="my-1.5 h-px w-6 bg-zinc-800" />
              {g.items.map(it => (
                <button key={it.id} onClick={() => run(it)} disabled={it.disabled} title={`${it.label}${it.desc ? `: ${it.desc}` : ''}`}
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded transition-colors disabled:opacity-30 ${it.active ? 'bg-indigo-500/15 text-indigo-200' : 'text-zinc-500 hover:bg-zinc-900 hover:text-white'}`}>
                  <it.icon className="h-4 w-4" />
                </button>
              ))}
            </div>
          ))}
        </div>
      </aside>
    );
  }

  return (
    <aside className="z-10 flex w-72 shrink-0 flex-col border-l border-zinc-800 bg-zinc-950">
      <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-zinc-800 bg-black/50 px-4 backdrop-blur-sm">
        <label className="flex flex-1 items-center gap-2 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 focus-within:border-zinc-600">
          <Search className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${all.length} features`}
            className="w-full bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none" />
          {query && <button onClick={() => setQuery('')} aria-label="Clear search" className="text-zinc-500 hover:text-white"><X className="h-3 w-3" /></button>}
        </label>
        <button onClick={() => setOpen(false)} title="Hide this panel" aria-label="Hide this panel" className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-white">
          <PanelRightClose className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar">
        {hits ? (
          <div className="space-y-0.5 p-3">
            {hits.map(it => <Row key={it.id} item={it} run={run} />)}
            {!hits.length && <p className="px-2 py-3 text-xs text-zinc-500">No feature matches “{query}”. Try a plainer word, like “cost” or “3D”.</p>}
          </div>
        ) : (
          <>
            {next.length > 0 && (
              <section className="space-y-2 px-3 pb-4 pt-4">
                <h3 className="label-caps px-1">Next step</h3>
                {next.map(it => <NextCard key={it.id} item={it} run={run} />)}
              </section>
            )}
            <div className="border-t border-zinc-800/70 px-3 py-2">
              {groups.map(g => {
                const on = shown.includes(g.title);
                const active = g.items.some(it => it.active);
                return (
                  <section key={g.title}>
                    <button onClick={() => toggle(g.title)} aria-expanded={on}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-2.5 text-left hover:bg-zinc-900">
                      <span className="flex-1 text-xs font-semibold text-zinc-200">{g.title}</span>
                      {active && !on && <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />}
                      <span className="rounded-full bg-zinc-900 px-1.5 py-0.5 text-[10px] tabular-nums text-zinc-500">{g.items.length}</span>
                      <ChevronDown className={`h-3.5 w-3.5 text-zinc-500 transition-transform ${on ? 'rotate-180' : ''}`} />
                    </button>
                    {on && <div className="space-y-0.5 pb-2 pl-1">{g.items.map(it => <Row key={it.id} item={it} run={run} />)}</div>}
                  </section>
                );
              })}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
