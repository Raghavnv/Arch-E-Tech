import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Info } from 'lucide-react';

/*
 * The app's own pop-ups, in place of the browser's alert / confirm / prompt boxes.
 *   await showAlert('Saved.')                       → resolves when closed
 *   if (await showConfirm('Delete it?', { danger: true })) …
 *   const text = await showPrompt('Image URL', 'https://…')   → the text, or null if cancelled
 * <DialogHost /> is mounted once in App.
 */

let push = null;
const queue = [];

function open(opts) {
  return new Promise((resolve) => {
    const d = { ...opts, resolve };
    if (push) push(d); else queue.push(d);
  });
}

export const showAlert = (message, opts = {}) => open({ kind: 'alert', message, ...opts });
export const showConfirm = (message, opts = {}) => open({ kind: 'confirm', message, ...opts });
export const showPrompt = (message, defaultValue = '', opts = {}) => open({ kind: 'prompt', message, defaultValue, ...opts });

export function DialogHost() {
  const [stack, setStack] = useState([]);
  const [value, setValue] = useState('');
  const inputRef = useRef(null);
  const okRef = useRef(null);
  const d = stack[0];

  useEffect(() => {
    push = (x) => setStack((s) => [...s, x]);
    if (queue.length) setStack((s) => [...s, ...queue.splice(0)]);
    return () => { push = null; };
  }, []);

  useEffect(() => {
    if (!d) return;
    setValue(d.defaultValue ?? '');
    const id = setTimeout(() => (d.kind === 'prompt' ? inputRef.current?.select() : okRef.current?.focus()), 0);
    return () => clearTimeout(id);
  }, [d]);

  const close = (result) => {
    d.resolve(result);
    setStack((s) => s.slice(1));
  };
  const ok = () => close(d.kind === 'prompt' ? value : true);
  const cancel = () => close(d.kind === 'prompt' ? null : d.kind === 'confirm' ? false : undefined);

  useEffect(() => {
    if (!d) return;
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  if (!d) return null;
  const danger = d.danger;
  const Icon = danger || d.error ? AlertTriangle : Info;
  const title = d.title || (d.kind === 'confirm' ? 'Are you sure?' : d.kind === 'prompt' ? 'Enter a value' : d.error ? 'Something went wrong' : 'Notice');

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in duration-150"
      onMouseDown={(e) => { if (e.target === e.currentTarget) cancel(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="app-dialog-title"
        className="w-full max-w-sm rounded-xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl shadow-black/50">
        <div className="flex gap-3">
          <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${danger || d.error ? 'bg-rose-500/10 text-rose-400' : 'bg-indigo-500/10 text-indigo-400'}`}>
            <Icon className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="app-dialog-title" className="text-sm font-semibold text-zinc-100">{title}</h2>
            <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-zinc-400">{d.message}</p>
            {d.kind === 'prompt' && (
              <input ref={inputRef} value={value} onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') ok(); }}
                className="mt-3 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-indigo-500" />
            )}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          {d.kind !== 'alert' && (
            <button type="button" onClick={cancel} className="rounded-md border border-zinc-700 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800">
              {d.cancelLabel || 'Cancel'}
            </button>
          )}
          <button ref={okRef} type="button" onClick={ok}
            className={`rounded-md px-3.5 py-2 text-xs font-semibold ${danger ? 'bg-rose-500 text-white hover:bg-rose-400' : 'bg-zinc-200 text-zinc-950 hover:bg-white'}`}>
            {d.okLabel || (d.kind === 'alert' ? 'OK' : danger ? 'Delete' : 'Continue')}
          </button>
        </div>
      </div>
    </div>
  );
}
