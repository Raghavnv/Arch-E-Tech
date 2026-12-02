/*
 * What goes in a basement: how many cars (down a ramp, or a car lift on a short plot) and which rooms.
 * Used on the new-project form and in the Studio's basement panel.
 */
export const BASEMENT_USES = { theatre: 'Home theatre', gym: 'Gym', games: 'Games room', store: 'Store', office: 'Home office', laundry: 'Laundry' };
export const DEFAULT_BASEMENT = { on: false, cars: 1, uses: ['store'], ramp: 'short' };

export default function BasementOptions({ value: b, onChange, toggle = true }) {
  const set = (patch) => onChange({ ...b, ...patch });
  return (
    <div>
      {toggle && (
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-zinc-300">
          <input type="checkbox" checked={b.on} onChange={(e) => set({ on: e.target.checked })} className="accent-indigo-500" />
          Add a basement
        </label>
      )}
      {(b.on || !toggle) && (
        <div className={toggle ? 'mt-3' : ''}>
          <p className="text-xs text-zinc-400">Cars parked below</p>
          <div className="mt-1.5 flex gap-1.5">
            {[0, 1, 2, 3, 4].map(n => (
              <button key={n} type="button" onClick={() => set({ cars: n })}
                className={`h-8 w-10 rounded-lg border text-sm ${b.cars === n ? 'border-indigo-500 bg-indigo-500/15 text-white' : 'border-zinc-800 text-zinc-300 hover:border-zinc-600'}`}>{n}</button>
            ))}
          </div>
          {b.cars > 0 && (
            <>
              <p className="mt-3 text-xs text-zinc-400">Ramp</p>
              <div className="mt-1.5 flex gap-1.5">
                {[['short', 'At the front'], ['long', 'Beside the house']].map(([id, label]) => (
                  <button key={id} type="button" onClick={() => set({ ramp: id })}
                    className={`rounded-lg border px-3 py-1.5 text-xs ${(b.ramp || 'short') === id ? 'border-indigo-500 bg-indigo-500/15 text-white' : 'border-zinc-800 text-zinc-300 hover:border-zinc-600'}`}>{label}</button>
                ))}
              </div>
            </>
          )}
          <p className="mt-3 text-xs text-zinc-400">Rooms</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {Object.entries(BASEMENT_USES).map(([id, label]) => {
              const on = b.uses.includes(id);
              return (
                <button key={id} type="button" onClick={() => set({ uses: on ? b.uses.filter(u => u !== id) : [...b.uses, id] })}
                  className={`rounded-full border px-2.5 py-1 text-xs ${on ? 'border-indigo-500 bg-indigo-500/15 text-white' : 'border-zinc-800 text-zinc-400 hover:border-zinc-600'}`}>{label}</button>
              );
            })}
          </div>
          <p className="mt-3 text-[11px] text-zinc-500">
            {b.cars ? ((b.ramp || 'short') === 'short' ? 'Straight down from the gate on the front-door side to a garage door just under the front of the house (about 6.5 m in the yard: the ground floor is raised 1 m, with steps up to the door).' : 'A gentler ramp (about 15 m) down a strip beside the house.') + ' A car lift if the plot is too short.' : 'A stair down from the house; a pump and electrical room is always added.'}
          </p>
        </div>
      )}
    </div>
  );
}
