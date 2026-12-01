import { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import InfoTip from './InfoTip';
import { CATALOG, CATEGORIES } from '../utils/furnitureCatalog';
import { formatSize } from '../utils/units';

/*
 * The Studio's furniture library: every catalogue piece, by category, with a search box that matches
 * names, categories and the rooms a piece suits ("sofa", "bath", "kids", "balcony"). A click drops the
 * piece in the middle of the view (Canvas2D's add-furniture event).
 */
const ROOM_WORDS = { master_bedroom: 'master bedroom', bedroom: 'bedroom', living: 'living room', lounge: 'lounge', dining: 'dining',
  kitchen: 'kitchen', bathroom: 'bathroom toilet', study: 'study office', utility: 'utility laundry', balcony: 'balcony', patio: 'patio garden' };

export function searchCatalog(query, cat = 'all') {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const pool = CATALOG.filter(it => it.type !== 'furniture_car').filter(it => cat === 'all' || it.cat === cat);
  if (!words.length) return pool;
  // what a piece is called comes first ("bed" finds beds); the rooms it suits only when nothing is called that
  const named = (it) => `${it.name} ${it.type.replace('furniture_', '').replace(/_/g, ' ')}`.toLowerCase();
  const byName = pool.filter(it => words.every(w => named(it).includes(w)));
  if (byName.length) return byName;
  const all = (it) => `${named(it)} ${it.cat} ${(CATEGORIES.find(([c]) => c === it.cat)?.[1] || '')} ${(it.rooms || []).map(r => ROOM_WORDS[r] || r).join(' ')}`.toLowerCase();
  return pool.filter(it => words.every(w => all(it).includes(w)));
}

export default function FurniturePicker({ onClose }) {
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState('all');
  const shown = useMemo(() => searchCatalog(query, query ? 'all' : cat), [query, cat]);
  return (
    <div className="absolute top-24 left-6 z-20 flex max-h-[min(560px,calc(100%-8rem))] w-80 flex-col rounded-2xl border border-zinc-800 bg-zinc-950/95 shadow-2xl backdrop-blur-xl">
      <div className="border-b border-zinc-800 p-4 pb-3">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-bold text-white">Furniture <InfoTip id="furniture" /></h3>
          <button onClick={onClose} className="text-zinc-500 hover:text-white" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        <label className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 focus-within:border-indigo-500">
          <Search className="h-3.5 w-3.5 text-zinc-500" />
          <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.stopPropagation()}
            placeholder={`Search ${CATALOG.length} pieces: sofa, bed, bath…`} className="w-full bg-transparent text-xs text-white placeholder:text-zinc-600 focus:outline-none" />
          {query && <button onClick={() => setQuery('')} className="text-zinc-500 hover:text-white" aria-label="Clear search"><X className="h-3 w-3" /></button>}
        </label>
        {!query && (
          <div className="mt-2 flex flex-wrap gap-1">
            {[['all', 'All'], ...CATEGORIES].map(([id, label]) => (
              <button key={id} onClick={() => setCat(id)}
                className={`rounded-full px-2 py-0.5 text-[10px] ${cat === id ? 'bg-zinc-100 text-zinc-950' : 'border border-zinc-800 text-zinc-400 hover:text-zinc-200'}`}>{label}</button>
            ))}
          </div>
        )}
      </div>
      <p className="px-4 pt-2 text-[10px] text-zinc-500">Click to place it in the middle of the view, then drag it into position.</p>
      <ul className="flex-1 space-y-1 overflow-y-auto p-2 custom-scrollbar">
        {shown.map(it => (
          <li key={it.type}>
            <button onClick={() => window.dispatchEvent(new CustomEvent('add-furniture', { detail: it.type }))}
              className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-zinc-900">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-indigo-500/30 bg-indigo-950 text-[8px] font-bold uppercase text-indigo-300">
                {(CATEGORIES.find(([c]) => c === it.cat)?.[1] || it.cat).slice(0, 5)}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-xs font-medium text-white">{it.name}</span>
                <span className="text-[10px] text-zinc-500">{formatSize(it.w, it.d)}</span>
              </span>
            </button>
          </li>
        ))}
        {!shown.length && <li className="p-3 text-xs text-zinc-500">Nothing matches “{query}”.</li>}
      </ul>
    </div>
  );
}
