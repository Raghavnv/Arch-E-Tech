import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowDown, Plus, Minus } from 'lucide-react';
import EngineLoop from './EngineLoop';

/*
 * The front page. Warm charcoal and bone with one terracotta accent, set in Inter. The hero shows the
 * product itself, a floor plan drawing itself in, rather than a stock photo; the drawing-sheet details
 * (dimension lines, the title-block footer) are used once each, where they mean something.
 */

const RENDER_PHOTO = 'https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=1400&q=80';

// what it does, in three plain groups instead of one long list
const GROUPS = [
  { title: 'Design', items: [
    ['A plan from a sentence', 'One to three floors, patios, balconies and terraces, fitted to your plot and its facing.'],
    ['Change it by asking', '"Make the master bedroom bigger and add a balcony." Every edit can be undone.'],
    ['3D, walkthrough and AR', 'Paint, furnish and walk through it, or see it life-size through your phone.'],
    ['Photo Render', 'Every room as a photograph, empty first, then furnished the way you describe.'],
  ] },
  { title: 'Check', items: [
    ['Your city\'s rules', 'Setbacks, coverage, FAR and height for twelve cities, and the National Building Code.'],
    ['Vastu, daylight and comfort', 'Each rule explained, with what to move if a room falls short.'],
    ['Safety and the future', 'Earthquake and wind, accessibility, and what a floor added later would take.'],
    ['Furniture that fits', 'Room to open the wardrobe and walk round the bed, checked as you drag.'],
  ] },
  { title: 'Build', items: [
    ['Cost, loan and quotes', 'A live estimate at Indian rates, your EMI, and a contractor\'s quote checked line by line.'],
    ['Drawings to build from', 'An A3 plan set, site plan, elevations and schedules, and a CAD file.'],
    ['Solar and rainwater', 'Panels sized to your roof and bills, with the PM Surya Ghar subsidy.'],
    ['Share and approve', 'A link the family reads in English, Hindi, Kannada or Tamil, and votes on.'],
  ] },
];

const PROMPTS = [
  '3 BHK on a 30×40 plot, east facing, with Vastu',
  'Two floors, open kitchen, a balcony off the master bedroom',
  '2 bedroom house in 1,100 sq ft with a study and a patio',
  'Duplex for a family of five, parking in front, terrace garden',
];

const FAQ = [
  { q: 'Do I need CAD experience?', a: 'No. Describe the home in plain words and a full plan is drawn for you. Change it by dragging, or by typing what you want. There is a finished demo house to look around first.' },
  { q: 'How accurate are the plans and costs?', a: 'Plans are drawn to scale with real wall thicknesses and door widths, and rooms are sized to the National Building Code minimums. Costs use typical Indian rates for materials and labour. Treat both as a strong start to refine with your architect and contractor.' },
  { q: 'Can I submit the drawings for approval?', a: 'The drawing set (plans, site plan, elevations, section, schedules) is a complete first draft. A licensed architect or engineer has to check, complete and sign drawings before they go to your city.' },
  { q: 'Which cities do the rules cover?', a: 'Typical limits for Bengaluru, Chennai, Hyderabad, Mumbai, Pune, Ahmedabad, Kolkata, Delhi, Jaipur, Kochi, Chandigarh and Guwahati, and the National Building Code elsewhere. They vary by zone and road width, so confirm with your local authority.' },
  { q: 'Can my family see it without an account?', a: 'Yes. Share a link: they can see the plan, comment on rooms, vote between options and approve, in English, Hindi, Kannada or Tamil.' },
  { q: 'What happens to my photos?', a: 'Photos you use to match finishes or scan a material are read in your browser and not uploaded. Projects, renders and saved photos are stored with your account.' },
];

// a dimension line with end ticks and a centred label; draws itself in on load
function Dim({ x1, y1, x2, y2, label, vertical = false, delay = 0 }) {
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  return (
    <g className="text-stone-500" style={{ animationDelay: `${delay}s` }}>
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="currentColor" strokeWidth="1" pathLength="1" className="draw-in" style={{ animationDelay: `${delay}s` }} />
      {vertical ? (
        <>
          <line x1={x1 - 5} y1={y1} x2={x1 + 5} y2={y1} stroke="currentColor" />
          <line x1={x2 - 5} y1={y2} x2={x2 + 5} y2={y2} stroke="currentColor" />
          <text x={mx - 8} y={my} fill="currentColor" fontSize="11" fontFamily="'JetBrains Mono', monospace" textAnchor="middle" transform={`rotate(-90 ${mx - 8} ${my})`}>{label}</text>
        </>
      ) : (
        <>
          <line x1={x1} y1={y1 - 5} x2={x1} y2={y1 + 5} stroke="currentColor" />
          <line x1={x2} y1={y2 - 5} x2={x2} y2={y2 + 5} stroke="currentColor" />
          <text x={mx} y={my - 7} fill="currentColor" fontSize="11" fontFamily="'JetBrains Mono', monospace" textAnchor="middle">{label}</text>
        </>
      )}
    </g>
  );
}

// the hero: a ground-floor plan in fine lines that draws itself in, walls first, then doors,
// windows, furniture and names. Plan units: 1 = 2.5 cm (40 per metre), 14.6 x 10.2 m.
const PLAN = {
  outer: 'M20 20 H604 V428 H20 Z',
  walls: ['M300 20 V150', 'M300 210 V250', 'M300 150 H440', 'M440 20 V196', 'M440 236 V250',
    'M20 250 H140', 'M180 250 H254', 'M290 250 H350', 'M390 250 H604', 'M230 250 V428', 'M330 250 V428'],
  doors: [[440, 196, 40, 'v', 1], [140, 250, 40, 'h', 1], [254, 250, 36, 'h', 1], [350, 250, 40, 'h', 1], [92, 428, 48, 'h', -1]],
  windows: [[80, 20, 120, 'h'], [340, 20, 70, 'h'], [480, 20, 90, 'h'], [604, 60, 120, 'v'], [604, 300, 100, 'v'], [20, 80, 110, 'v'], [20, 300, 90, 'v'], [420, 428, 120, 'h']],
  rooms: [['Living', '20.1 m²', 150, 132], ['Kitchen', '7.3 m²', 370, 82], ['Dining', '5.4 m²', 370, 196], ['Bedroom', '13.8 m²', 522, 132],
    ['Bedroom', '11.8 m²', 125, 336], ['Bath', '4.7 m²', 280, 336], ['Master bedroom', '18.3 m²', 467, 300]],
};
function PlanSketch() {
  const line = (d, i, w, delay, color = '#e7e2d9') => (
    <path key={`${d}-${i}`} d={d} fill="none" stroke={color} strokeWidth={w} strokeLinecap="square" pathLength="1" className="draw-in" style={{ animationDelay: `${delay}s` }} />
  );
  return (
    <svg viewBox="0 0 624 448" className="h-auto w-full" role="img" aria-label="A ground-floor plan with a living room, kitchen, dining, three bedrooms and a bath">
      {/* furniture, faint */}
      <g stroke="#58524b" strokeWidth="1" fill="none" className="rise-in" style={{ animationDelay: '1.9s' }}>
        <rect x="60" y="190" width="150" height="40" rx="6" /><rect x="90" y="120" width="80" height="44" rx="3" />
        <path d="M306 26 H434 M306 26 V100" strokeWidth="18" stroke="#2a2724" /><circle cx="344" cy="48" r="8" /><circle cx="370" cy="48" r="8" />
        <rect x="340" y="176" width="60" height="40" rx="3" />
        <rect x="474" y="26" width="96" height="110" rx="4" /><rect x="474" y="26" width="96" height="22" rx="4" />
        <rect x="70" y="256" width="80" height="100" rx="4" /><rect x="420" y="256" width="110" height="120" rx="4" /><rect x="420" y="256" width="110" height="24" rx="4" />
        <rect x="550" y="256" width="48" height="90" />
        <ellipse cx="300" cy="400" rx="12" ry="16" /><rect x="236" y="256" width="50" height="40" rx="3" />
      </g>
      {line(PLAN.outer, 0, 5, 0.3)}
      {PLAN.walls.map((d, i) => line(d, i, 2.5, 0.7 + i * 0.05))}
      {/* windows: a glazing line in the wall */}
      {PLAN.windows.map(([x, y, l, o], i) => (
        <g key={`w${i}`} className="rise-in" style={{ animationDelay: `${1.3 + i * 0.04}s` }}>
          {o === 'h'
            ? <><rect x={x} y={y - 4} width={l} height="8" fill="#0f0e0d" /><line x1={x} y1={y} x2={x + l} y2={y} stroke="#a8a29a" strokeWidth="1" /></>
            : <><rect x={x - 4} y={y} width="8" height={l} fill="#0f0e0d" /><line x1={x} y1={y} x2={x} y2={y + l} stroke="#a8a29a" strokeWidth="1" /></>}
        </g>
      ))}
      {/* doors: a leaf and its swing */}
      {PLAN.doors.map(([x, y, l, o, s], i) => {
        const front = i === PLAN.doors.length - 1;
        const d = o === 'h'
          ? `M${x} ${y} L${x} ${y + s * l} A${l} ${l} 0 0 ${s > 0 ? 0 : 1} ${x + l} ${y}`
          : `M${x} ${y} L${x - l} ${y} A${l} ${l} 0 0 0 ${x} ${y + l}`;
        return <g key={`d${i}`}>
          {o === 'h' ? <rect x={x} y={y - 4} width={l} height="8" fill="#0f0e0d" /> : <rect x={x - 4} y={y} width="8" height={l} fill="#0f0e0d" />}
          {line(d, i, 1, 1.5 + i * 0.08, front ? '#c8794a' : '#7b746b')}
        </g>;
      })}
      {/* names and areas */}
      {PLAN.rooms.map(([n, a, x, y], i) => (
        <g key={`${n}${i}`} className="rise-in" style={{ animationDelay: `${2.1 + i * 0.06}s` }} textAnchor="middle" fontFamily="Inter, sans-serif">
          <text x={x} y={y} fontSize="12.5" fill="#d3cdc3">{n}</text>
          <text x={x} y={y + 16} fontSize="10.5" fill="#7b746b">{a}</text>
        </g>
      ))}
      {/* north */}
      <g className="rise-in" style={{ animationDelay: '2.5s' }} transform="translate(586 404)">
        <circle r="11" fill="none" stroke="#58524b" /><path d="M0 -8 L4 5 L0 2 L-4 5 Z" fill="#a8a29a" />
      </g>
    </svg>
  );
}

// a prompt being typed, one example brief after another, so the hero shows what the product does
function TypedPrompt() {
  const [i, setI] = useState(0);
  const [n, setN] = useState(0);
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const text = PROMPTS[i];
  useEffect(() => {
    if (reduce) return undefined;
    const t = n < text.length ? setTimeout(() => setN(n + 1), 38) : setTimeout(() => { setN(0); setI((i + 1) % PROMPTS.length); }, 2600);
    return () => clearTimeout(t);
  }, [n, i, text, reduce]);
  return (
    <span className="text-stone-100">
      {reduce ? text : text.slice(0, n)}<span className="caret ml-0.5 inline-block h-[1.05em] w-[2px] translate-y-[3px] bg-[#c8794a]" aria-hidden="true" />
    </span>
  );
}

function Hero() {
  return (
    <header className="relative mx-auto grid max-w-7xl grid-cols-1 items-center gap-16 px-6 pt-36 pb-28 lg:grid-cols-[1.05fr_1fr] lg:pt-44">
      <div>
        <p className="rise-in inline-flex items-center gap-2 text-[13px] text-stone-400">
          <span className="h-1.5 w-1.5 rounded-full bg-[#c8794a]" /> A home design studio, made for building in India
        </p>
        <h1 className="rise-in mt-6 text-5xl font-semibold leading-[1.04] tracking-[-0.035em] text-stone-100 sm:text-6xl" style={{ animationDelay: '.08s' }}>
          Design your home before the first brick.
        </h1>
        <p className="rise-in mt-7 max-w-[35rem] text-[17px] leading-relaxed text-stone-400" style={{ animationDelay: '.16s' }}>
          Say what you want in a sentence. You get a plan drawn to scale, the house in 3D, what it will cost, and a photo of every room.
        </p>

        {/* the brief, as you would type it */}
        <Link to="/auth" className="rise-in group mt-10 flex max-w-xl items-center gap-3 rounded-xl border border-stone-700 bg-[#171513] p-2 pl-5 shadow-[0_20px_60px_-30px_rgba(0,0,0,0.9)] transition-colors hover:border-stone-500" style={{ animationDelay: '.24s' }}
          aria-label="Start designing">
          <span className="min-w-0 flex-1 truncate py-2 text-[15px]"><TypedPrompt /></span>
          <span className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-[#e7e2d9] px-4 py-2.5 text-sm font-semibold text-[#141312] transition-colors group-hover:bg-white">
            Draw it <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </span>
        </Link>
        <div className="rise-in mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] text-stone-500" style={{ animationDelay: '.32s' }}>
          <a href="#engine" className="inline-flex items-center gap-1.5 text-stone-300 underline decoration-stone-600 underline-offset-4 transition-colors hover:text-white hover:decoration-stone-300">
            See how it works <ArrowDown className="h-3.5 w-3.5" />
          </a>
          <span>No drawing skills needed · a first plan in about ten seconds</span>
        </div>
      </div>

      {/* the plan, drawn to its real size */}
      <figure className="rise-in relative lg:pl-6" style={{ animationDelay: '.2s' }}>
        <svg className="pointer-events-none absolute -top-8 left-0 h-8 w-full overflow-visible lg:left-6 lg:w-[calc(100%-1.5rem)]" preserveAspectRatio="none" viewBox="0 0 600 30" aria-hidden="true">
          <Dim x1={8} y1={20} x2={592} y2={20} label="14.60 m" delay={0.4} />
        </svg>
        <PlanSketch />
        <figcaption className="mt-4 flex items-center justify-between border-t border-stone-800 pt-3 text-[13px] text-stone-500">
          <span><span className="text-stone-300">Courtyard House</span> · ground floor, drawn from a one-line brief</span>
          <span className="hidden tabular-nums sm:inline">1 : 100</span>
        </figcaption>
      </figure>
    </header>
  );
}

function SectionHead({ kicker, title, children, center = false }) {
  return (
    <div className={`mb-14 ${center ? 'mx-auto max-w-2xl text-center' : 'max-w-3xl'}`}>
      <p className="text-[13px] text-stone-500">{kicker}</p>
      <h2 className="mt-3 text-3xl font-semibold tracking-[-0.025em] text-stone-100 sm:text-4xl">{title}</h2>
      {children && <p className={`mt-5 max-w-xl text-[16px] leading-relaxed text-stone-400 ${center ? 'mx-auto' : ''}`}>{children}</p>}
    </div>
  );
}

// a line drawing of the room on the left, the photograph on the right, with a handle between them
function SketchToPhoto() {
  const [pos, setPos] = useState(50);
  const ref = useRef(null);
  const move = (x) => {
    const r = ref.current.getBoundingClientRect();
    setPos(Math.max(3, Math.min(97, ((x - r.left) / r.width) * 100)));
  };
  return (
    <div
      ref={ref}
      className="relative aspect-[16/10] w-full cursor-ew-resize touch-none select-none overflow-hidden rounded-lg"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); move(e.clientX); }}
      onPointerMove={(e) => { if (e.buttons) move(e.clientX); }}
      role="slider" aria-label="Compare the line drawing with the photograph" aria-valuenow={Math.round(pos)} aria-valuemin={0} aria-valuemax={100} tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'ArrowLeft') setPos(p => Math.max(3, p - 4)); if (e.key === 'ArrowRight') setPos(p => Math.min(97, p + 4)); }}
    >
      <svg className="absolute h-0 w-0" aria-hidden="true">
        <filter id="pencil">
          <feColorMatrix type="saturate" values="0" />
          <feConvolveMatrix order="3" kernelMatrix="-1 -1 -1 -1 8 -1 -1 -1 -1" preserveAlpha="true" />
          <feComponentTransfer>
            <feFuncR type="linear" slope="-3.2" intercept="1" /><feFuncG type="linear" slope="-3.2" intercept="1" /><feFuncB type="linear" slope="-3.2" intercept="1" />
          </feComponentTransfer>
        </filter>
      </svg>
      <img src={RENDER_PHOTO} alt="Furnished living room with a leather sofa, plants and gallery wall" className="absolute inset-0 h-full w-full object-cover" draggable={false} />
      <div className="absolute inset-0 bg-[#ecebe6]" style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}>
        <img src={RENDER_PHOTO} alt="" className="absolute inset-0 h-full w-full object-cover opacity-90 mix-blend-multiply" style={{ filter: 'url(#pencil)' }} draggable={false} />
      </div>
      <div className="absolute inset-y-0 w-px bg-[#e7e2d9]" style={{ left: `${pos}%` }}>
        <div className="absolute left-1/2 top-1/2 flex h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-stone-400 bg-[#0f0e0d] font-mono text-[11px] text-stone-200">⇆</div>
      </div>
      <span className="absolute left-3 top-3 rounded bg-[#0f0e0d]/75 px-2 py-1 text-[12px] text-stone-200">Drawing</span>
      <span className="absolute right-3 top-3 rounded bg-[#0f0e0d]/75 px-2 py-1 text-[12px] text-stone-200">Photograph</span>
    </div>
  );
}

export default function LandingPage() {
  const [openFaq, setOpenFaq] = useState(0);

  return (
    <div className="relative min-h-screen bg-[#0f0e0d] font-sans text-stone-300 selection:bg-[#c8794a] selection:text-white">
      

      <nav className="fixed top-0 z-50 w-full border-b border-stone-800/60 bg-[#0f0e0d]/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <a href="#top" className="flex items-center gap-3" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
            {/* monogram: a room with a door swing */}
            <svg viewBox="0 0 28 28" className="h-7 w-7" aria-hidden="true">
              <rect x="1.5" y="1.5" width="25" height="25" fill="none" stroke="#e7e2d9" strokeWidth="1.5" />
              <path d="M1.5 26.5 V14 A12.5 12.5 0 0 1 14 26.5" fill="none" stroke="#c8794a" strokeWidth="1.5" />
            </svg>
            <span className="text-[15px] font-semibold tracking-tight text-stone-100">Arch-E-Tech</span>
          </a>
          <div className="hidden items-center gap-9 text-[14px] text-stone-400 md:flex">
            <a href="#engine" className="transition-colors hover:text-stone-100">How it works</a>
            <a href="#index" className="transition-colors hover:text-stone-100">Features</a>
            <a href="#renders" className="transition-colors hover:text-stone-100">Photo Render</a>
            <a href="#faq" className="transition-colors hover:text-stone-100">FAQ</a>
          </div>
          <div className="flex items-center gap-5">
            <Link to="/auth" className="hidden text-[14px] text-stone-400 transition-colors hover:text-stone-100 sm:block">Log in</Link>
            <Link to="/auth" className="rounded-lg bg-[#e7e2d9] px-4 py-2 text-[13px] font-semibold text-[#141312] transition-colors hover:bg-white">Start designing</Link>
          </div>
        </div>
      </nav>

      <Hero />

      <main className="relative mx-auto max-w-7xl px-6">
        <section id="engine" className="scroll-mt-28 border-t border-stone-800/70 py-24">
          <SectionHead kicker="How it works" title="One sentence in. A buildable plan out.">
            Your brief becomes a list of rooms, then a plan drawn to scale, then a 3D house with its cost, without you redrawing anything.
          </SectionHead>
          <EngineLoop />
        </section>

        <section id="index" className="scroll-mt-28 border-t border-stone-800/70 py-24">
          <SectionHead kicker="Everything in one place" title="From the first sentence to the last brick.">
            Design the house, check it against the rules, price it and get it built, all in one studio.
          </SectionHead>
          <div className="grid gap-px overflow-hidden rounded-xl border border-stone-800 bg-stone-800 md:grid-cols-3">
            {GROUPS.map((g, gi) => (
              <div key={g.title} className="bg-[#0f0e0d] p-7 sm:p-8">
                <div className="flex items-baseline justify-between">
                  <h3 className="text-lg font-semibold text-stone-100">{g.title}</h3>
                  <span className="text-[13px] text-stone-600">0{gi + 1}</span>
                </div>
                <ul className="mt-7 space-y-6">
                  {g.items.map(([t, d]) => (
                    <li key={t}>
                      <p className="text-[15px] font-medium text-stone-100">{t}</p>
                      <p className="mt-1 text-[14px] leading-relaxed text-stone-400">{d}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <section id="renders" className="scroll-mt-28 border-t border-stone-800/70 py-24">
          <div className="grid gap-12 lg:grid-cols-[minmax(0,340px)_1fr] lg:gap-16">
            <div>
              <SectionHead kicker="Photo Render" title="From line drawing to photograph.">
                Each room is photographed empty first, in one house style, then furnished the way you describe. Drag the photo to compare.
              </SectionHead>
              <ol className="-mt-4 space-y-5 text-[14px]">
                {[['Pick a house style', 'Modern, Japandi, Scandinavian, industrial and more.'],
                  ['Photograph the empty room', 'Every room matches: the same floors, walls and light.'],
                  ['Describe the furniture', 'Your words decide what goes in and how it looks.'],
                  ['Keep the ones you like', 'Saved photos stay in your gallery to rename or remake.']].map(([t, d], i) => (
                  <li key={t} className="grid grid-cols-[28px_1fr] gap-2">
                    <span className="text-[13px] tabular-nums text-[#d4895d]">0{i + 1}</span>
                    <span><span className="block text-stone-100">{t}</span><span className="text-stone-500">{d}</span></span>
                  </li>
                ))}
              </ol>
            </div>
            <div className="lg:pt-24"><SketchToPhoto /></div>
          </div>
        </section>

        <section id="faq" className="scroll-mt-28 border-t border-stone-800/70 py-24">
          <div className="grid gap-10 lg:grid-cols-[minmax(0,340px)_1fr] lg:gap-16">
            <SectionHead kicker="FAQ" title="Questions, answered." />
            <ul className="border-t border-stone-800">
              {FAQ.map((f, i) => {
                const open = openFaq === i;
                return (
                  <li key={f.q} className="border-b border-stone-800">
                    <button onClick={() => setOpenFaq(open ? null : i)} className="flex w-full items-center justify-between gap-6 py-5 text-left" aria-expanded={open}>
                      <span className={`text-[17px] transition-colors ${open ? 'text-white' : 'text-stone-200'}`}>{f.q}</span>
                      {open ? <Minus className="h-4 w-4 shrink-0 text-[#d4895d]" /> : <Plus className="h-4 w-4 shrink-0 text-stone-500" />}
                    </button>
                    <div className={`grid transition-all duration-300 ${open ? 'grid-rows-[1fr] pb-5 opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
                      <p className="overflow-hidden max-w-2xl text-[15px] leading-relaxed text-stone-400">{f.a}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        <section className="border-t border-stone-800/70 py-28">
          <div className="grid items-end gap-10 lg:grid-cols-[1.3fr_1fr]">
            <h2 className="text-4xl font-semibold leading-[1.08] tracking-[-0.03em] text-stone-100 sm:text-5xl">
              Start with a sentence.
            </h2>
            <div className="lg:pb-3">
              <p className="max-w-sm text-[16px] leading-relaxed text-stone-400">Your first plan takes about ten seconds. Try the finished demo house first, or type your own brief.</p>
              <Link to="/auth" className="group mt-7 inline-flex items-center gap-2 rounded-lg bg-[#e7e2d9] px-6 py-3.5 text-sm font-semibold text-[#141312] transition-colors hover:bg-white">
                Start designing <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* footer as a drawing title block: the one place sheet numbers belong */}
      <footer className="border-t border-stone-800">
        <div className="mx-auto grid max-w-7xl grid-cols-2 font-mono text-[10px] text-stone-500 sm:grid-cols-5">
          {[['STUDIO', 'Arch-E-Tech'], ['PROJECT', 'Your next home'], ['SCALE', '1 : 100'], ['SHEET', 'A-000'], ['YEAR', String(new Date().getFullYear())]].map(([k, v], i) => (
            <div key={k} className={`px-6 py-5 ${i ? 'sm:border-l' : ''} ${i % 2 ? 'border-l sm:border-l' : ''} ${i > 1 ? 'border-t sm:border-t-0' : ''} border-stone-800`}>
              <div className="tracking-[0.2em] text-stone-600">{k}</div>
              <div className="mt-1 text-stone-300">{v}</div>
            </div>
          ))}
        </div>
      </footer>
    </div>
  );
}
