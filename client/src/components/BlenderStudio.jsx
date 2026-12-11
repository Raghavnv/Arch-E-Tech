import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Camera, Clapperboard, Download, Film, Image as ImageIcon, Loader2, Moon, Orbit, RefreshCw, Sparkles, Sun,
  Sunrise, Trash2, X, Zap,
} from 'lucide-react';
import { blenderPayload, estimateSeconds, formatDuration } from '../utils/blenderPayload';

/*
 * Blender Studio: the house built in Blender (free, open source) and rendered with path tracing:
 * photographs of the outside, every room and the house at dusk, a storyboard of the walkthrough,
 * the walkthrough and orbit films, and a .blend file to keep designing in.
 *
 * Renders run on the server when it has Blender, or on a render computer (the owner's machine running
 * backend/blender/render_worker.py) when the server hands its jobs on; otherwise (and always, if wanted)
 * the package downloads with one-click render scripts for the owner's own computer.
 */
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem('token')}` });

const OUTPUTS = [
  { id: 'exterior', icon: Camera, label: 'Outside photos', desc: 'The front at eye level, and an aerial view' },
  { id: 'dusk', icon: Moon, label: 'Dusk photo', desc: 'The front at blue hour, every light on' },
  { id: 'rooms', icon: ImageIcon, label: 'Room photos', desc: 'A photographer’s corner view of each room' },
  { id: 'storyboard', icon: Clapperboard, label: 'Walkthrough storyboard', desc: '8 frames along the walk, in seconds' },
  { id: 'walk', icon: Film, label: 'Walkthrough film', desc: 'From the street, through the door, round the rooms' },
  { id: 'orbit', icon: Orbit, label: 'Orbit film', desc: 'A slow circle round the outside' },
  { id: 'blend', icon: Box, label: 'Blender file', desc: 'The scene, to keep designing in Blender' },
];

function Toggle({ on, onClick, icon: Icon, label, desc }) {
  return (
    <button onClick={onClick} aria-pressed={on}
      className={`group flex items-start gap-3 rounded-xl border p-3 text-left transition-all ${on
        ? 'border-indigo-400/60 bg-indigo-500/10 shadow-[0_0_0_1px_rgba(200,121,74,0.15)]' : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-600'}`}>
      <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${on ? 'bg-indigo-500 text-white' : 'bg-zinc-800 text-zinc-400 group-hover:text-zinc-200'}`}>
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold text-zinc-100">{label}</span>
        <span className="mt-0.5 block text-[11px] leading-snug text-zinc-400">{desc}</span>
      </span>
    </button>
  );
}

function Segmented({ value, onChange, options }) {
  return (
    <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900/60 p-0.5">
      {options.map(([id, label, Icon]) => (
        <button key={id} onClick={() => onChange(id)}
          className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs transition-colors ${value === id ? 'bg-zinc-100 font-semibold text-zinc-950' : 'text-zinc-400 hover:text-zinc-100'}`}>
          {Icon && <Icon className="h-3.5 w-3.5" />}{label}
        </button>
      ))}
    </div>
  );
}

function JobCard({ job, onOpen, onCancel, onDelete }) {
  const running = job.status === 'running' || job.status === 'queued';
  const stills = job.files.filter(f => f.kind === 'still');
  const board = job.files.filter(f => f.kind === 'storyboard');
  const films = job.files.filter(f => f.file.endsWith('.mp4'));
  const blend = job.files.find(f => f.kind === 'blend');
  const when = new Date((job.created || 0) * 1000);
  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900/40 p-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-zinc-100">
            {job.quality === 'final' ? 'Final' : 'Preview'} render · {job.time === 'day' ? 'midday' : 'golden hour'}
          </div>
          <div className="text-[11px] text-zinc-500">{when.toLocaleString()}</div>
        </div>
        {running && <button onClick={onCancel} className="btn-secondary !px-3 !py-1.5 text-xs">Stop</button>}
        {!running && <button onClick={onDelete} title="Delete this render" className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"><Trash2 className="h-4 w-4" /></button>}
      </div>
      {running && (
        <div className="mt-3">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span className="flex items-center gap-1.5"><Loader2 className="h-3 w-3 animate-spin" />
              {job.status === 'queued' ? (job.queue_position > 1 ? `Waiting: ${job.queue_position - 1} ahead` : (job.current || 'Starting Blender…')) : (job.current || 'Building the house in Blender…')}</span>
            <span className="tabular-nums">{job.percent}%</span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-zinc-800">
            <div className="h-full rounded-full bg-gradient-to-r from-indigo-600 to-indigo-300 transition-all duration-700" style={{ width: `${Math.max(3, job.percent)}%` }} />
          </div>
        </div>
      )}
      {job.status === 'failed' && <p className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{job.error}{job.detail ? ` (${job.detail})` : ''}</p>}
      {job.status === 'cancelled' && <p className="mt-3 text-xs text-zinc-500">Stopped.</p>}
      {stills.length > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {stills.map(f => (
            <button key={f.file} onClick={() => onOpen(f)} className="group relative overflow-hidden rounded-lg border border-zinc-800">
              <img src={`${API_URL}${f.url}`} alt={f.label} loading="lazy" className="aspect-video w-full object-cover transition-transform duration-500 group-hover:scale-105" />
              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2 pb-1.5 pt-5 text-left text-[11px] font-medium text-white">{f.label}</span>
            </button>
          ))}
        </div>
      )}
      {board.length > 0 && (
        <div className="mt-3">
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Walkthrough storyboard</div>
          <div className="grid grid-cols-4 gap-1.5">
            {board.map(f => (
              <button key={f.file} onClick={() => onOpen(f)} className="overflow-hidden rounded-md border border-zinc-800">
                <img src={`${API_URL}${f.url}`} alt={f.label} loading="lazy" className="aspect-video w-full object-cover" />
              </button>
            ))}
          </div>
        </div>
      )}
      {films.map(f => (
        <div key={f.file} className="mt-3">
          <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">{f.label}</div>
          <video src={`${API_URL}${f.url}`} controls playsInline preload="metadata" className="w-full rounded-lg border border-zinc-800 bg-black" />
        </div>
      ))}
      {blend && (
        <a href={`${API_URL}${blend.url}`} className="mt-3 inline-flex items-center gap-2 text-xs text-indigo-300 hover:text-indigo-200">
          <Download className="h-3.5 w-3.5" /> house.blend
        </a>
      )}
    </div>
  );
}

export default function BlenderStudio({ projectId, projectName, elements, facade, site, materials, onClose }) {
  const rooms = useMemo(() => elements.filter(e => e.type === 'room' && e.kind !== 'ramp'), [elements]);
  const [status, setStatus] = useState(null);
  const [outputs, setOutputs] = useState(['exterior', 'dusk', 'rooms', 'storyboard']);
  const [quality, setQuality] = useState('preview');
  const [time, setTime] = useState('golden');
  const [film, setFilm] = useState('short');
  const [jobs, setJobs] = useState([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);
  const poll = useRef(null);

  const payload = useCallback(() => blenderPayload({ elements, name: projectName, facade, site, materials }), [elements, projectName, facade, site, materials]);

  const loadJobs = useCallback(async () => {
    if (!projectId) return [];
    const r = await fetch(`${API_URL}/api/projects/${projectId}/blender/jobs`, { headers: auth() }).catch(() => null);
    const list = r?.ok ? await r.json() : [];
    setJobs(list);
    return list;
  }, [projectId]);

  useEffect(() => {
    fetch(`${API_URL}/api/blender/status`).then(r => (r.ok ? r.json() : null)).then(s => setStatus(s || { unreachable: true })).catch(() => setStatus({ unreachable: true }));
    loadJobs();
  }, [loadJobs]);

  // follow running jobs
  useEffect(() => {
    const live = jobs.some(j => j.status === 'running' || j.status === 'queued');
    clearTimeout(poll.current);
    if (live) poll.current = setTimeout(loadJobs, 2000);
    return () => clearTimeout(poll.current);
  }, [jobs, loadJobs]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') (open ? setOpen(null) : onClose()); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const toggle = (id) => setOutputs(o => (o.includes(id) ? o.filter(x => x !== id) : [...o, id]));
  const est = estimateSeconds({ outputs, rooms: rooms.length, quality, film });

  const render = async () => {
    setBusy('render'); setError('');
    try {
      const r = await fetch(`${API_URL}/api/projects/${projectId}/blender/jobs`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...auth() },
        body: JSON.stringify({ ...payload(), outputs, quality, time, film }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.detail || 'The render could not start.');
      await loadJobs();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const download = async () => {
    setBusy('package'); setError('');
    try {
      const r = await fetch(`${API_URL}/api/projects/${projectId}/blender/package`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...auth() }, body: JSON.stringify(payload()),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || 'The package could not be made.');
      const blob = await r.blob();
      const name = (r.headers.get('content-disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'house-blender.zip';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const stop = async (job) => {
    await fetch(`${API_URL}/api/blender/jobs/${job.id}`, { method: 'DELETE', headers: auth() }).catch(() => null);
    loadJobs();
  };

  const server = status?.server_render || status?.remote;
  const worker = status?.worker;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-md sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="flex max-h-[94vh] w-[min(1080px,100%)] flex-col overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950 shadow-[0_40px_120px_-20px_rgba(0,0,0,0.8)]">
        {/* header */}
        <div className="relative overflow-hidden border-b border-zinc-800 px-6 py-5">
          <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-indigo-500/20 blur-3xl" />
          <div className="relative flex items-start gap-4">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-400 to-indigo-700 text-white shadow-lg shadow-indigo-900/40">
              <Sparkles className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="font-display text-xl font-semibold tracking-tight text-white">Blender Studio</h2>
              <p className="mt-0.5 text-[13px] text-zinc-400">
                Your house built in Blender and path traced: real sunlight and sky, soft shadows, glass, timber and stone,
                foliage leaf by leaf. Photographs, a walkthrough and an orbit film, and a .blend file to keep designing.
              </p>
            </div>
            <button onClick={onClose} className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-800 hover:text-white" aria-label="Close"><X className="h-5 w-5" /></button>
          </div>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[400px_1fr] lg:overflow-hidden">
          {/* settings */}
          <div className="space-y-5 border-zinc-800 p-6 lg:overflow-y-auto lg:border-r">
            <section>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">What to make</h3>
              <div className="grid gap-2">
                {OUTPUTS.map(o => <Toggle key={o.id} on={outputs.includes(o.id)} onClick={() => toggle(o.id)} {...o} />)}
              </div>
            </section>
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-zinc-300">Quality</span>
                <Segmented value={quality} onChange={setQuality} options={[['preview', 'Preview', Zap], ['final', 'Final', Sparkles]]} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-zinc-300">Light</span>
                <Segmented value={time} onChange={setTime} options={[['golden', 'Golden hour', Sunrise], ['day', 'Midday', Sun]]} />
              </div>
              {(outputs.includes('walk') || outputs.includes('orbit')) && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-zinc-300">Films</span>
                  <Segmented value={film} onChange={setFilm} options={[['short', 'First 45 s'], ['full', 'The whole tour']]} />
                </div>
              )}
              <p className="text-[11px] leading-relaxed text-zinc-500">
                {quality === 'final' ? '1920 × 1080, 384 samples a pixel: for brochures and print.' : '1280 × 720 stills, 960 × 540 films: quick to check.'}
                {' '}Rendering takes {formatDuration(est)} on a graphics card.
              </p>
            </section>
            {error && <p className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}
            <div className="space-y-2">
              <button onClick={render} disabled={!server || !projectId || !outputs.length || busy === 'render' || !rooms.length}
                className="btn-primary flex w-full items-center justify-center gap-2 !py-3 disabled:opacity-40">
                {busy === 'render' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                Render now
              </button>
              <button onClick={download} disabled={!projectId || busy === 'package' || !rooms.length}
                className="btn-secondary flex w-full items-center justify-center gap-2 !py-2.5 disabled:opacity-40">
                {busy === 'package' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                Download for Blender
              </button>
              <p className="text-[11px] leading-relaxed text-zinc-500">
                {status == null ? 'Checking for Blender…'
                  : status.unreachable ? 'Couldn\'t reach the server to check for Blender. Try again in a moment, or use the download.'
                  : status.remote ? (worker?.online
                    ? `Renders on your render computer${worker.name ? ` (${worker.name})` : ''} with Blender ${worker.version || ''}. The download renders on any computer with Blender.`
                    : 'Renders on your render computer, which is offline right now: renders wait here until it is back. Start it with render_worker.py (see the README).')
                  : server ? `Renders on this server with Blender ${status.version}. The download renders on your own computer: install Blender (free, blender.org) and double-click render.command or render.bat.`
                    : 'This server has no Blender, so render on your own computer: install Blender (free, blender.org), unzip the download and double-click render.command (Mac) or render.bat (Windows).'}
              </p>
            </div>
          </div>

          {/* renders */}
          <div className="min-h-[320px] space-y-4 p-6 lg:overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Renders</h3>
              <button onClick={loadJobs} className="flex items-center gap-1.5 text-[11px] text-zinc-500 hover:text-zinc-200"><RefreshCw className="h-3 w-3" /> Refresh</button>
            </div>
            {jobs.length === 0 && (
              <div className="flex h-64 flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 text-center">
                <Sparkles className="h-6 w-6 text-zinc-600" />
                <p className="mt-3 max-w-xs text-sm text-zinc-400">Choose what to make and render. Photos appear here as each one finishes.</p>
              </div>
            )}
            {jobs.map(j => <JobCard key={j.id} job={j} onOpen={setOpen} onCancel={() => stop(j)} onDelete={() => stop(j)} />)}
          </div>
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-black/90 p-6" onMouseDown={() => setOpen(null)}>
          <img src={`${API_URL}${open.url}`} alt={open.label} className="max-h-[82vh] max-w-full rounded-xl shadow-2xl" onMouseDown={e => e.stopPropagation()} />
          <div className="mt-4 flex items-center gap-4 text-sm text-zinc-300">
            <span>{open.label}</span>
            <a href={`${API_URL}${open.url}`} download={open.file} onMouseDown={e => e.stopPropagation()} className="inline-flex items-center gap-1.5 text-indigo-300 hover:text-indigo-200"><Download className="h-4 w-4" /> Download</a>
          </div>
        </div>
      )}
    </div>
  );
}
