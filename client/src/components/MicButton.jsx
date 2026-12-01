import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';

/*
 * Speak instead of typing: the browser's own speech recognition (Chrome, Edge, Safari) turns what you
 * say into text, shown live as you talk. onText(text) gets the words heard so far, added after
 * whatever was already in the box; click again (or pause) to stop. Hidden where the browser has none.
 */
const Recognition = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

export default function MicButton({ value = '', onText, className = '', size = 'sm' }) {
  const [on, setOn] = useState(false);
  const [error, setError] = useState('');
  const rec = useRef(null);
  const base = useRef('');
  useEffect(() => () => rec.current?.abort(), []);
  if (!Recognition) return null;

  const start = () => {
    setError('');
    const r = new Recognition();
    r.lang = navigator.language?.startsWith('en') ? navigator.language : 'en-IN';
    r.interimResults = true;
    r.continuous = true;
    base.current = value.trim() ? `${value.trim()} ` : '';
    r.onresult = (e) => {
      let said = '';
      for (let i = 0; i < e.results.length; i++) said += e.results[i][0].transcript;
      onText(`${base.current}${said.trim()}`);
    };
    r.onerror = (e) => {
      setError(e.error === 'not-allowed' ? 'Allow the microphone to speak a prompt.' : e.error === 'no-speech' ? 'Didn’t hear anything. Try again.' : 'Voice input stopped.');
      setOn(false);
    };
    r.onend = () => setOn(false);
    rec.current = r;
    r.start();
    setOn(true);
  };
  const stop = () => { rec.current?.stop(); setOn(false); };
  const px = size === 'lg' ? 'h-9 w-9' : 'h-7 w-7';

  return (
    <span className={`relative inline-flex ${className}`}>
      <button type="button" onClick={on ? stop : start} title={on ? 'Stop listening' : 'Speak instead of typing'} aria-pressed={on}
        className={`flex ${px} items-center justify-center rounded-full transition-colors ${on ? 'animate-pulse bg-rose-500 text-white' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700 hover:text-white'}`}>
        {on ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
      </button>
      {on && <span className="pointer-events-none absolute right-full top-1/2 mr-2 -translate-y-1/2 whitespace-nowrap rounded bg-rose-500/90 px-2 py-0.5 text-[10px] text-white">Listening…</span>}
      {error && !on && <span className="pointer-events-none absolute right-0 top-full mt-1 whitespace-nowrap rounded bg-zinc-900 px-2 py-0.5 text-[10px] text-amber-200">{error}</span>}
    </span>
  );
}
