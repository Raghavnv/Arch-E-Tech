import { useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';

// what each feature does, shown behind its (i) before people use it
export const FEATURE_INFO = {
  detect: {
    title: 'Auto Detect',
    what: 'Turns every closed set of walls into a labelled room.',
    how: 'Draw walls, then open it.',
  },
  snap: {
    title: 'Smart Snap',
    what: 'Wall ends, doors and windows click into place.',
    how: 'Click to toggle.',
  },
  layout: {
    title: 'AI Layout',
    what: 'A full floor plan from one sentence.',
    how: 'Replaces the plan · Ctrl+Z undoes.',
  },
  edit: {
    title: 'AI Edit',
    what: 'Change the plan by typing what you want.',
    how: 'Try “widen the kitchen door”.',
  },
  rooms: {
    title: 'Rooms',
    what: 'Rename rooms and set their type.',
    how: 'Names show everywhere.',
  },
  concept: {
    title: 'Concept Viz',
    what: 'An AI picture of the whole house.',
    how: 'Pick a view and a style.',
  },
  render: {
    title: 'Photo Render',
    what: 'Every room as a realistic photo, empty then furnished.',
    how: 'One style across the house.',
  },
  budget: {
    title: 'Budget Advisor',
    what: 'Set a budget and see where to save.',
    how: 'Tick cuts to see the new total.',
  },
  overview: {
    title: 'Overview',
    what: 'A self-playing presentation of the house.',
    how: 'Space pauses · arrows step · Esc exits.',
  },
  roof: {
    title: 'Roof & lights',
    what: 'Add a roof and warm room lights.',
    how: 'Brightest in the evening.',
  },
  railing: {
    title: 'Railing',
    what: 'Draw a railing along a balcony or terrace.',
    how: 'Press R, then drag along the edge.',
  },
  floors: {
    title: 'Floors',
    what: 'Draw each floor; 3D stacks them.',
    how: 'Pick the floor to edit.',
  },
  walkthrough: {
    title: 'Walkthrough',
    what: 'Walk the house at eye level.',
    how: 'WASD to move · Esc to stop.',
  },
  immersive: {
    title: 'Immersive View',
    what: 'The finished house in a real setting.',
    how: 'Pick a place and weather.',
  },
  furniture: {
    title: 'Furniture',
    what: 'Real-size furniture and fittings.',
    how: 'Click to place, drag to move.',
  },
  painter: {
    title: 'Material Painter',
    what: 'Paint walls with brick, wood, stone and more.',
    how: 'Pick a finish, click a wall.',
  },
};

/** A small (i) that explains a feature on hover or click. */
export default function InfoTip({ id, align = 'left', className = '' }) {
  const info = FEATURE_INFO[id];
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  if (!info) return null;
  return (
    <span
      ref={ref}
      // callers may pin it absolutely (e.g. a tile's corner); otherwise it anchors its own popover
      className={`${/\babsolute\b/.test(className) ? '' : 'relative'} inline-flex ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={`About ${info.title}`}
        onClick={(e) => { e.stopPropagation(); setOpen(o => !o); }}
        className="flex h-4 w-4 items-center justify-center rounded-full text-zinc-500 hover:text-zinc-200 focus:text-zinc-200 focus:outline-none"
      >
        <Info className="h-3.5 w-3.5" />
      </button>
      {open && (
        <span
          role="tooltip"
          className={`absolute top-full z-[60] mt-2 w-56 rounded-xl border border-zinc-700 bg-zinc-900 p-3 text-left shadow-2xl ${align === 'right' ? 'right-0' : align === 'center' ? 'left-1/2 -translate-x-1/2' : 'left-0'}`}
        >
          <span className="block text-xs font-semibold text-white">{info.title}</span>
          <span className="mt-1 block text-[11px] leading-snug text-zinc-300">{info.what}</span>
          <span className="mt-1.5 block text-[11px] leading-snug text-zinc-500">{info.how}</span>
        </span>
      )}
    </span>
  );
}
