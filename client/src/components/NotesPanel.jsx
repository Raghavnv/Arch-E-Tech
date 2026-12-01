import { useEffect, useRef, useState } from 'react';
import { StickyNote, Check, Loader2 } from 'lucide-react';
import { Panel } from './StudioTools';

/*
 * The project's notes: client wishes, site details, anything to remember. Saved on their own a moment
 * after you stop typing (and when the panel closes), and shown on the Overview's title card.
 */
export default function NotesPanel({ projectId, apiUrl, notes, onChange, onClose }) {
  const [text, setText] = useState(notes || '');
  const [state, setState] = useState('saved');     // 'saved' | 'typing' | 'saving' | 'error'
  const latest = useRef(text);
  const timer = useRef(null);

  const save = async (value) => {
    if (!projectId) return;
    setState('saving');
    try {
      const res = await fetch(`${apiUrl}/api/projects/${projectId}/notes`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` },
        body: JSON.stringify({ notes: value }), keepalive: true,
      });
      if (!res.ok) throw new Error();
      onChange?.(value);
      setState(latest.current === value ? 'saved' : 'typing');
    } catch { setState('error'); }
  };

  useEffect(() => () => {
    clearTimeout(timer.current);
    if (latest.current !== (notes || '')) save(latest.current);      // closing never loses the last words
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (v) => {
    setText(v); latest.current = v; setState('typing');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => save(v), 900);
  };

  return (
    <Panel icon={StickyNote} title="Project notes" onClose={onClose}>
      <p className="mb-2 text-[11px] leading-snug text-zinc-500">Client wishes, site details, things to remember. Shown on the Overview.</p>
      <textarea value={text} onChange={(e) => edit(e.target.value)} onKeyDown={(e) => e.stopPropagation()} rows={10} maxLength={5000} autoFocus
        placeholder={'e.g.\n• Parents visit often: keep a ground-floor bedroom\n• Budget ceiling ₹60 L\n• Borewell on the north-east corner'}
        className="w-full resize-y rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm leading-relaxed text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none" />
      <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-zinc-500">
        {!projectId ? 'Save the project first to keep notes.'
          : state === 'saving' ? <><Loader2 className="h-3 w-3 animate-spin" /> Saving…</>
          : state === 'typing' ? 'Typing…'
          : state === 'error' ? <span className="text-amber-300">Not saved: check the connection, then type again.</span>
          : <><Check className="h-3 w-3 text-emerald-400" /> Saved</>}
        <span className="ml-auto">{text.length}/5000</span>
      </p>
    </Panel>
  );
}
