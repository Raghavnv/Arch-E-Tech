import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { X, Play, Pause, ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import Canvas3D from './Canvas3D';
import Mark from './Mark';
import { formatArea, formatSize, currencySymbol, currencyCode, CURRENCY } from '../utils/units';
import { computeCosts } from '../utils/costs';
import { registerMaterials } from '../utils/materialScan';
import { PlanDrawing } from './PlanDrawing';

export { PlanDrawing };

/*
 * Overview: a full-screen presentation of a finished house that plays on its own: the title card,
 * every floor plan drawn in, the 3D model turning, a tour of the rooms, the photo renders and the
 * cost takeoff. Arrow keys / space / Esc work; the bar at the top shows where you are.
 */

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';
const PX = 20;   // canvas units per metre
const KIND_LABEL = {
  living: 'Living room', lounge: 'Lounge', dining: 'Dining room', kitchen: 'Kitchen', master_bedroom: 'Master bedroom',
  bedroom: 'Bedroom', bathroom: 'Bathroom', study: 'Study', utility: 'Utility', closet: 'Walk-in closet', balcony: 'Balcony', patio: 'Patio', terrace: 'Terrace', deck: 'Deck',
};
const OPEN = new Set(['living', 'dining', 'lounge']);
const floorName = (f) => (f === 1 ? 'Ground floor' : `Floor ${f}`);
const money = (v) => `${currencySymbol()}${Math.round(v).toLocaleString(CURRENCY[currencyCode()].locale)}`;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// ---------------------------------------------------------------------------------------------
// A floor plan drawn as linework, walls drawing themselves in
// ---------------------------------------------------------------------------------------------
// ---------------------------------------------------------------------------------------------
// Slides
// ---------------------------------------------------------------------------------------------
function SheetLabel({ sheet, title }) {
  return (
    <div className="rise-in">
      <p className="font-mono text-[11px] tracking-[0.25em] text-zinc-500">{sheet}</p>
      <h2 className="mt-2 text-3xl font-semibold tracking-[-0.025em] text-zinc-100 sm:text-4xl">{title}</h2>
    </div>
  );
}

function IntroSlide({ project, stats }) {
  return (
    <div className="flex h-full flex-col items-center justify-center text-center">
      <div className="rise-in"><Mark className="h-12 w-12" /></div>
      <p className="rise-in mt-8 font-mono text-[11px] tracking-[0.3em] text-zinc-500" style={{ animationDelay: '.1s' }}>PROJECT OVERVIEW</p>
      <h1 className="rise-in mt-4 max-w-3xl text-5xl font-semibold tracking-[-0.035em] text-zinc-100 sm:text-7xl" style={{ animationDelay: '.2s' }}>{project.name || 'Untitled home'}</h1>
      <dl className="rise-in mt-12 grid grid-cols-2 border border-zinc-800 sm:grid-cols-4" style={{ animationDelay: '.45s' }}>
        {stats.map(([k, v], i) => (
          <div key={k} className={`px-6 py-4 text-left ${i ? 'border-l' : ''} ${i === 2 ? 'border-l-0 border-t sm:border-l sm:border-t-0' : ''} ${i === 3 ? 'border-t sm:border-t-0' : ''} border-zinc-800`}>
            <dt className="font-mono text-[10px] tracking-[0.2em] text-zinc-500">{k}</dt>
            <dd className="mt-1 text-lg text-zinc-100">{v}</dd>
          </div>
        ))}
      </dl>
      {project.notes && (
        <div className="rise-in mt-8 max-w-2xl rounded-xl border border-zinc-800 bg-zinc-900/50 px-6 py-4 text-left" style={{ animationDelay: '.6s' }}>
          <p className="font-mono text-[10px] tracking-[0.2em] text-zinc-500">NOTES</p>
          <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-zinc-300">{project.notes}</p>
        </div>
      )}
    </div>
  );
}

function PlanSlide({ floor, elements, floors }) {
  const rooms = elements.filter(e => e.type === 'room');
  const area = rooms.reduce((s, r) => s + (r.area || 0), 0);
  return (
    <div className="grid h-full grid-rows-[auto_1fr] gap-6">
      <div className="flex items-end justify-between">
        <SheetLabel sheet={`A-10${floor} · FLOOR PLAN`} title={floors > 1 ? floorName(floor) : 'Floor plan'} />
        <p className="rise-in font-mono text-xs text-zinc-400" style={{ animationDelay: '.3s' }}>{rooms.length} rooms · {formatArea(area)}</p>
      </div>
      <div className="min-h-0 border border-zinc-800 bg-[#121110] p-6"><PlanDrawing elements={elements} /></div>
    </div>
  );
}

function ModelSlide({ elements, t }) {
  return (
    <div className="grid h-full grid-rows-[auto_1fr] gap-6">
      <div className="flex items-end justify-between">
        <SheetLabel sheet="A-201 · 3D MODEL" title="The house in three dimensions" />
        <p className="rise-in font-mono text-xs text-zinc-400" style={{ animationDelay: '.3s' }}>{t < 0.5 ? 'Without the roof' : 'With the roof on'}</p>
      </div>
      <div className="relative min-h-0 overflow-hidden border border-zinc-800">
        {/* a lighter picture than the Studio's High setting, and daylight the whole way: switching to a night sky
            mid-slide made laptops drop the 3D view */}
        <Canvas3D elements={elements} timeOfDay={t < 0.5 ? 15 : 17} roofStyle={t < 0.5 ? 'none' : 'pitched'} autoRotate fixedQuality="balanced" />
      </div>
    </div>
  );
}

function RoomsSlide({ elements, rooms, renders, t }) {
  const i = Math.min(rooms.length - 1, Math.floor(t * rooms.length));
  const room = rooms[i];
  const floorEls = elements.filter(e => (e.floor || 1) === (room.floor || 1));
  const shot = renders[room.id];
  const windows = elements.filter(e => e.type === 'window' && (e.floor || 1) === (room.floor || 1)
    && e.left >= room.left - 8 && e.left <= room.left + room.width + 8 && e.top >= room.top - room.height / 2 - 8 && e.top <= room.top + room.height / 2 + 8).length;
  return (
    <div className="grid h-full grid-rows-[auto_1fr] gap-6">
      <div className="flex items-end justify-between">
        <SheetLabel sheet="A-300 · ROOMS" title="Room by room" />
        <p className="font-mono text-xs text-zinc-400">{String(i + 1).padStart(2, '0')} / {String(rooms.length).padStart(2, '0')}</p>
      </div>
      <div className="grid min-h-0 gap-6 lg:grid-cols-[1.3fr_1fr]">
        <div className="min-h-0 border border-zinc-800 bg-[#121110] p-6"><PlanDrawing elements={floorEls} highlight={room.id} animate={false} /></div>
        <div key={room.id} className="flex min-h-0 flex-col justify-center gap-5">
          <div className="rise-in">
            <p className="font-mono text-[11px] tracking-[0.25em] text-indigo-300">{(KIND_LABEL[room.kind] || room.kind).toUpperCase()} · {floorName(room.floor || 1).toUpperCase()}</p>
            <h3 className="mt-2 text-4xl font-semibold tracking-[-0.03em] text-zinc-100">{room.name}</h3>
          </div>
          <dl className="rise-in grid grid-cols-3 border border-zinc-800" style={{ animationDelay: '.1s' }}>
            {[['AREA', formatArea(room.area)], ['SIZE', formatSize(room.width / PX, room.height / PX)], ['WINDOWS', String(windows)]].map(([k, v], j) => (
              <div key={k} className={`px-4 py-3 ${j ? 'border-l border-zinc-800' : ''}`}>
                <dt className="font-mono text-[10px] tracking-[0.2em] text-zinc-500">{k}</dt>
                <dd className="mt-1 text-sm text-zinc-100">{v}</dd>
              </div>
            ))}
          </dl>
          {(shot?.furnished_image || shot?.empty_image) && (
            <img src={shot.furnished_image || shot.empty_image} alt={room.name} className="rise-in aspect-[4/3] w-full border border-zinc-800 object-cover" style={{ animationDelay: '.2s' }} />
          )}
        </div>
      </div>
    </div>
  );
}

function RendersSlide({ shots, t }) {
  const i = Math.min(shots.length - 1, Math.floor(t * shots.length));
  const shot = shots[i];
  const local = (t * shots.length) % 1;                      // within this room: empty, then furnished
  const showFurnished = shot.furnished_image && (!shot.empty_image || local > 0.45);
  return (
    <div className="grid h-full grid-rows-[auto_1fr] gap-6">
      <div className="flex items-end justify-between">
        <SheetLabel sheet="A-301 · PHOTO RENDER" title={shot.room_name || 'Renders'} />
        <p className="font-mono text-xs text-zinc-400">{showFurnished ? 'FURNISHED' : 'EMPTY ROOM'} · {String(i + 1).padStart(2, '0')} / {String(shots.length).padStart(2, '0')}</p>
      </div>
      <div className="relative min-h-0 overflow-hidden border border-zinc-800 bg-[#121110]">
        {shot.empty_image && <img src={shot.empty_image} alt="" className="absolute inset-0 h-full w-full object-contain" />}
        {shot.furnished_image && (
          <img src={shot.furnished_image} alt={shot.room_name} className="absolute inset-0 h-full w-full object-contain transition-opacity duration-[1400ms] ease-in-out" style={{ opacity: showFurnished ? 1 : 0 }} />
        )}
      </div>
    </div>
  );
}

function CostSlide({ costs, area, t }) {
  const k = ease(Math.min(1, t * 1.6));
  const max = Math.max(1, ...costs.breakdown.map(b => b.cost));
  const sqft = area * 10.7639;
  return (
    <div className="grid h-full grid-rows-[auto_1fr] gap-6">
      <SheetLabel sheet="A-401 · COST TAKEOFF" title="What it could cost to build" />
      <div className="grid min-h-0 gap-10 lg:grid-cols-[1fr_1.4fr]">
        <div className="flex flex-col justify-center">
          <p className="font-mono text-[11px] tracking-[0.25em] text-zinc-500">ESTIMATED TOTAL</p>
          <p className="mt-3 text-5xl font-semibold tabular-nums tracking-[-0.03em] text-zinc-100 sm:text-6xl [text-shadow:0_0_40px_rgba(200,121,74,0.25)]">{money(costs.total * k)}</p>
          {sqft > 0 && <p className="mt-3 font-mono text-sm text-zinc-400">≈ {money(costs.total / sqft)} per sq ft over {formatArea(area)}</p>}
          <p className="mt-6 max-w-sm text-xs leading-relaxed text-zinc-500">A first estimate from wall lengths, openings and fittings in the plan; local rates and finishes will move it.</p>
        </div>
        <ul className="flex min-h-0 flex-col justify-center gap-3 overflow-hidden">
          {costs.breakdown.map((b, i) => (
            <li key={b.key} className="grid grid-cols-[140px_1fr_110px] items-center gap-4 text-sm">
              <span className="truncate text-zinc-300">{b.label} <span className="font-mono text-[11px] text-zinc-500">{b.qty}</span></span>
              <span className="h-2 overflow-hidden rounded-full bg-zinc-900">
                <span className="block h-full rounded-full bg-indigo-500/80 shadow-[0_0_12px_rgba(200,121,74,0.45)]"
                  style={{ width: `${(b.cost / max) * 100 * ease(Math.min(1, Math.max(0, t * 1.8 - i * 0.06)))}%` }} />
              </span>
              <span className="text-right font-mono tabular-nums text-zinc-200">{money(b.cost * k)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function OutroSlide({ project, projectId }) {
  return (
    <div className="flex h-full flex-col items-center justify-center text-center">
      <p className="rise-in font-mono text-[11px] tracking-[0.3em] text-zinc-500">END OF OVERVIEW</p>
      <h2 className="rise-in mt-4 text-4xl font-semibold tracking-[-0.03em] text-zinc-100 sm:text-6xl" style={{ animationDelay: '.1s' }}>{project.name || 'Your home'}</h2>
      <div className="rise-in mt-10 flex flex-wrap justify-center gap-3" style={{ animationDelay: '.25s' }}>
        <Link to={`/studio?projectId=${projectId}`} className="rounded-sm bg-zinc-200 px-5 py-3 text-sm font-semibold text-zinc-950 hover:bg-white">Back to the Studio</Link>
        <Link to={`/render-studio?projectId=${projectId}`} className="rounded-sm border border-zinc-700 px-5 py-3 text-sm text-zinc-200 hover:bg-zinc-900">Open Photo Render</Link>
      </div>
    </div>
  );
}

// one slide that fails shows a short note and the show carries on, instead of the whole page erroring
class SlideBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error) { console.error('Overview slide failed:', error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="flex h-full items-center justify-center text-sm text-zinc-500">This slide couldn't be shown. Press → to carry on.</div>;
  }
}

// ---------------------------------------------------------------------------------------------
export default function Overview() {
  const [params] = useSearchParams();
  const projectId = params.get('projectId');
  const navigate = useNavigate();
  const [project, setProject] = useState(null);
  const [renders, setRenders] = useState([]);
  const [error, setError] = useState(null);
  const [index, setIndex] = useState(0);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(true);
  const tRef = useRef(0);

  useEffect(() => {
    const headers = { Authorization: `Bearer ${localStorage.getItem('token')}` };
    Promise.all([
      fetch(`${API_URL}/api/projects/${projectId}`, { headers }).then(r => {
        if (r.status === 401) { navigate('/auth'); throw new Error('Please sign in again.'); }
        if (!r.ok) throw new Error("This project couldn't be loaded.");
        return r.json();
      }),
      fetch(`${API_URL}/api/projects/${projectId}/renders`, { headers }).then(r => (r.ok ? r.json() : [])).catch(() => []),
    ]).then(async ([p, list]) => { await registerMaterials(p.materials); setProject(p); setRenders(list); }).catch(e => setError(e.message));
  }, [projectId, navigate]);

  const elements = useMemo(() => (project?.elements_data || []).filter(e => e && typeof e === 'object' && typeof e.type === 'string'), [project]);
  const floors = useMemo(() => [...new Set(elements.map(e => e.floor || 1))].sort((a, b) => a - b), [elements]);
  const rooms = useMemo(() => elements.filter(e => e.type === 'room')
    .sort((a, b) => (a.floor || 1) - (b.floor || 1) || (OPEN.has(b.kind) - OPEN.has(a.kind))), [elements]);
  const renderByRoom = useMemo(() => Object.fromEntries(renders.map(r => [r.room_key, r])), [renders]);
  const shots = useMemo(() => {
    const names = Object.fromEntries(rooms.map(r => [r.id, r.name]));
    return renders.filter(r => !r.room_key.startsWith('__') && (r.furnished_image || r.empty_image))
      .map(r => ({ ...r, room_name: names[r.room_key] || r.room_name }));
  }, [renders, rooms]);
  const costs = useMemo(() => computeCosts(elements), [elements]);
  const area = rooms.reduce((s, r) => s + (r.area || 0), 0);

  // the running order, with how long each slide stays up
  const slides = useMemo(() => {
    if (!project) return [];
    const list = [{ id: 'intro', ms: 5000 }];
    floors.forEach(f => list.push({ id: `plan-${f}`, floor: f, ms: 6500 }));
    list.push({ id: 'model', ms: 14000 });
    if (rooms.length) list.push({ id: 'rooms', ms: Math.min(30000, Math.max(7000, rooms.length * 2600)) });
    if (shots.length) list.push({ id: 'renders', ms: Math.min(40000, Math.max(7000, shots.length * 5000)) });
    list.push({ id: 'costs', ms: 10000 });
    list.push({ id: 'outro', ms: 0 });
    return list;
  }, [project, floors, rooms.length, shots.length]);

  const go = useCallback((n) => {
    setIndex(i => Math.max(0, Math.min(slides.length - 1, typeof n === 'function' ? n(i) : n)));
    tRef.current = 0;
    setT(0);
  }, [slides.length]);

  // the clock: advances the current slide and moves on when it ends
  useEffect(() => {
    if (!slides.length) return;
    let raf, last = performance.now();
    const tick = (now) => {
      raf = requestAnimationFrame(tick);
      const dt = now - last; last = now;
      const slide = slides[index];
      if (!playing || !slide?.ms) return;
      tRef.current = Math.min(1, tRef.current + dt / slide.ms);
      setT(tRef.current);
      if (tRef.current >= 1 && index < slides.length - 1) go(index + 1);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [slides, index, playing, go]);

  useEffect(() => {
    const key = (e) => {
      if (e.key === 'ArrowRight') go(i => i + 1);
      else if (e.key === 'ArrowLeft') go(i => i - 1);
      else if (e.key === ' ') { e.preventDefault(); setPlaying(p => !p); }
      else if (e.key === 'Escape') navigate(`/studio?projectId=${projectId}`);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [go, navigate, projectId]);

  if (error) {
    return <div className="flex h-screen flex-col items-center justify-center gap-3 bg-zinc-950 text-zinc-300"><p>{error}</p><Link to="/dashboard" className="text-sm underline">Back to your projects</Link></div>;
  }
  if (!project) {
    return <div className="flex h-screen items-center justify-center gap-2 bg-zinc-950 text-sm text-zinc-500"><Loader2 className="h-4 w-4 animate-spin" /> Preparing the overview…</div>;
  }

  const slide = slides[index];
  const stats = [
    ['FLOOR AREA', formatArea(area)],
    ['FLOORS', String(floors.length)],
    ['ROOMS', String(rooms.length)],
    ['EST. COST', money(costs.total)],
  ];

  let body = null;
  if (slide.id === 'intro') body = <IntroSlide project={project} stats={stats} />;
  else if (slide.id.startsWith('plan-')) body = <PlanSlide floor={slide.floor} floors={floors.length} elements={elements.filter(e => (e.floor || 1) === slide.floor)} />;
  else if (slide.id === 'model') body = <ModelSlide elements={elements} t={t} />;
  else if (slide.id === 'rooms') body = <RoomsSlide elements={elements} rooms={rooms} renders={renderByRoom} t={t} />;
  else if (slide.id === 'renders') body = <RendersSlide shots={shots} t={t} />;
  else if (slide.id === 'costs') body = <CostSlide costs={costs} area={area} t={t} />;
  else body = <OutroSlide project={project} projectId={projectId} />;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-zinc-950 text-zinc-300">
      {/* a faint warm glow behind the sheet */}
      <div className="pointer-events-none absolute left-1/2 top-0 h-[420px] w-[900px] -translate-x-1/2 rounded-full bg-indigo-500/[0.06] blur-[120px]" />

      {/* progress: one segment per slide, filling as it plays */}
      <div className="relative z-10 flex gap-1.5 px-6 pt-5">
        {slides.map((s, i) => (
          <button key={s.id} onClick={() => go(i)} className="h-1 flex-1 overflow-hidden rounded-full bg-zinc-800" aria-label={`Go to slide ${i + 1}`}>
            <span className="block h-full bg-zinc-200" style={{ width: i < index ? '100%' : i === index ? `${(s.ms ? t : 1) * 100}%` : '0%' }} />
          </button>
        ))}
      </div>

      <div className="relative z-10 flex items-center justify-between px-6 py-4">
        <div className="flex items-center gap-3">
          <Mark className="h-6 w-6" />
          <span className="text-sm font-medium text-zinc-200">{project.name}</span>
          <span className="font-mono text-[11px] text-zinc-500">OVERVIEW</span>
        </div>
        <div className="flex items-center gap-1">
          <button onClick={() => go(i => i - 1)} className="rounded-md p-2 text-zinc-400 hover:bg-zinc-900 hover:text-white" aria-label="Previous"><ChevronLeft className="h-4 w-4" /></button>
          <button onClick={() => setPlaying(p => !p)} className="rounded-md p-2 text-zinc-400 hover:bg-zinc-900 hover:text-white" aria-label={playing ? 'Pause' : 'Play'}>
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
          <button onClick={() => go(i => i + 1)} className="rounded-md p-2 text-zinc-400 hover:bg-zinc-900 hover:text-white" aria-label="Next"><ChevronRight className="h-4 w-4" /></button>
          <button onClick={() => navigate(`/studio?projectId=${projectId}`)} className="ml-2 rounded-md p-2 text-zinc-400 hover:bg-zinc-900 hover:text-white" aria-label="Close overview"><X className="h-4 w-4" /></button>
        </div>
      </div>

      <main key={slide.id} className="relative z-10 min-h-0 flex-1 px-6 pb-8 sm:px-12"><SlideBoundary>{body}</SlideBoundary></main>
    </div>
  );
}
