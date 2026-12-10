import OutdoorOptions, { promptWithFloors } from './OutdoorOptions';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ImportPlanModal from './ImportPlanModal';
import MicButton from './MicButton';
import ApartmentOptions, { DEFAULT_BUILDING, buildingRequest } from './ApartmentOptions';
import BasementOptions, { DEFAULT_BASEMENT } from './BasementOptions';
import LayoutChoices from './LayoutChoices';
import { isImperial } from '../utils/units';
import { ArrowLeft, ArrowRight, LayoutTemplate, ScanLine, MessageSquare, FileImage, Building2 } from 'lucide-react';

export default function NewProject() {
  const navigate = useNavigate();
  const [step] = useState(1);
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [choices, setChoices] = useState(null);       // the generate request, while its layouts are shown
  // the plot is optional: frontage (along the road) x depth, which side the road is on, and Vastu
  const [plot, setPlot] = useState({ width: '', depth: '', facing: 'N', vastu: false });
  const [building, setBuilding] = useState(DEFAULT_BUILDING);
  const [outdoor, setOutdoor] = useState({ patio: false, balcony: false, terrace: false });
  const [basement, setBasement] = useState(DEFAULT_BASEMENT);
  const imperial = isImperial();
  const toMetres = (v) => (imperial ? Number(v) * 0.3048 : Number(v));
  const plotGiven = Number(plot.width) > 0 && Number(plot.depth) > 0;
  const [config, setConfig] = useState({
    name: '',
    locality: '',
    floors: 1,
    initMode: 'generative',
    prompt: '',
    features: {
      textToLayout: false,
      aiDetection: true,
      canvasEditor: true,
      snapping: true,
      extrusion: true,
      solar: false,
      clashDetection: false,
      costEstimation: false,
      compliance: false,
      conceptViz: false,
      pdfReports: false
    }
  });

  return (
    <div className="min-h-screen bg-transparent text-zinc-100 flex items-center justify-center p-6 font-sans">
      <div className="max-w-4xl w-full">
        <button 
          type="button"
          onClick={() => navigate('/dashboard')}
          className="flex items-center gap-2 text-zinc-400 hover:text-white transition-colors mb-8 text-sm font-medium"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Dashboard
        </button>

        <div className="bg-zinc-950 border border-zinc-800 rounded-3xl p-10 shadow-2xl">
          <div className="mb-10">
            <p className="label-caps text-indigo-400">New project</p>
            <h2 className="font-display mt-2 text-3xl font-semibold text-white mb-2">
              Start a new home
            </h2>
            <p className="text-zinc-400 text-sm">
              Name it, then begin from a written brief, a plan you already have, or a blank sheet.
            </p>
          </div>

          {step === 1 && (
            <div className="space-y-8 max-w-xl mx-auto">
              <div>
                <label className="block text-sm font-medium text-zinc-300 mb-2">Project Name</label>
                <input 
                  type="text" 
                  autoFocus
                  placeholder="e.g. The Sharma residence"
                  className="w-full bg-black border border-zinc-800 rounded-xl px-4 py-4 text-white focus:outline-none focus:border-white focus:ring-1 focus:ring-white transition-all placeholder:text-zinc-600"
                  value={config.name}
                  onChange={(e) => setConfig({ ...config, name: e.target.value })}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-zinc-300 mb-2">Location <span className="font-normal text-zinc-500">(optional)</span></label>
                <input 
                  type="text" 
                  placeholder="e.g. Whitefield, Bengaluru"
                  className="w-full bg-black border border-zinc-800 rounded-xl px-4 py-4 text-white focus:outline-none focus:border-white focus:ring-1 focus:ring-white transition-all placeholder:text-zinc-600"
                  value={config.locality || ''}
                  onChange={(e) => setConfig({ ...config, locality: e.target.value })}
                />
                <p className="text-xs text-zinc-500 mt-2">Kept with the project, for you and anyone you share it with.</p>
              </div>

              <div>
                <label className="block text-sm font-medium text-zinc-300 mb-2">Floors</label>
                <div className="flex items-center gap-4">
                  <input 
                    type="range" 
                    min="1" 
                    max="3" 
                    value={config.floors || 1}
                    onChange={(e) => setConfig({ ...config, floors: parseInt(e.target.value) })}
                    className="flex-1 accent-white"
                  />
                  <div className="w-12 h-12 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center font-bold text-white text-lg">
                    {config.floors || 1}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-zinc-300 mb-3">Start from</label>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {/* Option 1: Start from Scratch */}
                  <div 
                    onClick={() => setConfig({ ...config, initMode: 'scratch' })}
                    className={`p-5 rounded-2xl border-2 cursor-pointer transition-all flex flex-col items-center justify-center text-center gap-3 ${
                      config.initMode === 'scratch' 
                        ? 'border-white bg-zinc-900' 
                        : 'border-zinc-800 bg-black hover:border-zinc-700'
                    }`}
                  >
                    <div className={`p-3 rounded-full ${config.initMode === 'scratch' ? 'bg-white text-black' : 'bg-zinc-900 text-zinc-400'}`}>
                      <LayoutTemplate className="w-6 h-6" />
                    </div>
                    <div>
                      <h4 className={`font-semibold mb-1 ${config.initMode === 'scratch' ? 'text-white' : 'text-zinc-300'}`}>Blank sheet</h4>
                      <p className="text-xs text-zinc-500">Draw it yourself.</p>
                    </div>
                  </div>

                  {/* Option 2: AI Generative */}
                  <div 
                    onClick={() => setConfig({ ...config, initMode: 'generative' })}
                    className={`p-5 rounded-2xl border-2 cursor-pointer transition-all flex flex-col items-center justify-center text-center gap-3 ${
                      config.initMode === 'generative' 
                        ? 'border-indigo-500 bg-indigo-500/10' 
                        : 'border-zinc-800 bg-black hover:border-zinc-700'
                    }`}
                  >
                    <div className={`p-3 rounded-full ${config.initMode === 'generative' ? 'bg-indigo-500 text-white' : 'bg-zinc-900 text-zinc-400'}`}>
                      <MessageSquare className="w-6 h-6" />
                    </div>
                    <div>
                      <h4 className={`font-semibold mb-1 ${config.initMode === 'generative' ? 'text-white' : 'text-zinc-300'}`}>Your brief</h4>
                      <p className="text-xs text-zinc-500">Three layouts from your words.</p>
                    </div>
                  </div>

                  {/* Option 3: AI Upload */}
                  <div 
                    onClick={() => setConfig({ ...config, initMode: 'upload' })}
                    className={`p-5 rounded-2xl border-2 cursor-pointer transition-all flex flex-col items-center justify-center text-center gap-3 ${
                      config.initMode === 'upload' 
                        ? 'border-emerald-500 bg-emerald-500/10' 
                        : 'border-zinc-800 bg-black hover:border-zinc-700'
                    }`}
                  >
                    <div className={`p-3 rounded-full ${config.initMode === 'upload' ? 'bg-emerald-500 text-white' : 'bg-zinc-900 text-zinc-400'}`}>
                      <ScanLine className="w-6 h-6" />
                    </div>
                    <div>
                      <h4 className={`font-semibold mb-1 ${config.initMode === 'upload' ? 'text-white' : 'text-zinc-300'}`}>Trace a plan</h4>
                      <p className="text-xs text-zinc-500">From a photo or PDF.</p>
                    </div>
                  </div>
                  {/* Option 4: a block of flats */}
                  <div
                    onClick={() => setConfig({ ...config, initMode: 'building' })}
                    className={`p-5 rounded-2xl border-2 cursor-pointer transition-all flex flex-col items-center justify-center text-center gap-3 ${
                      config.initMode === 'building'
                        ? 'border-amber-500 bg-amber-500/10'
                        : 'border-zinc-800 bg-black hover:border-zinc-700'
                    }`}
                  >
                    <div className={`p-3 rounded-full ${config.initMode === 'building' ? 'bg-amber-500 text-white' : 'bg-zinc-900 text-zinc-400'}`}>
                      <Building2 className="w-6 h-6" />
                    </div>
                    <div>
                      <h4 className={`font-semibold mb-1 ${config.initMode === 'building' ? 'text-white' : 'text-zinc-300'}`}>Apartments</h4>
                      <p className="text-xs text-zinc-500">A block of flats.</p>
                    </div>
                  </div>
                </div>
              </div>

              {config.initMode === 'building' && (
                <div className="animate-in fade-in slide-in-from-top-4 duration-300">
                  <ApartmentOptions value={building} onChange={setBuilding} />
                </div>
              )}

              {config.initMode === 'generative' && (
                <div className="animate-in fade-in slide-in-from-top-4 duration-300">
                  <label className="block text-sm font-medium text-zinc-300 mb-1">Your brief</label>
                  <p className="mb-2 text-xs text-zinc-500">Write everything that matters: the rooms and who they are for, sizes, attached baths, a study, gym or library, the plot and Vastu. Every detail is read.</p>
                  <div className="relative">
                  <textarea 
                    placeholder="e.g. A 3 bedroom home, about 1800 sq ft, every bedroom with an attached bath, an open kitchen, a study and a pooja room, 30x40 plot, east facing… (or press the mic and say it)"
                    className="w-full bg-black border border-zinc-800 rounded-xl px-4 py-4 pr-14 text-white focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all placeholder:text-zinc-600 h-28 resize-none"
                    value={config.prompt || ''}
                    onChange={(e) => setConfig({ ...config, prompt: e.target.value })}
                  />
                  <MicButton size="lg" value={config.prompt || ''} onText={(t) => setConfig(c => ({ ...c, prompt: t }))} className="absolute bottom-3 right-3" />
                  </div>
                  <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
                    <OutdoorOptions value={outdoor} onChange={setOutdoor} withFloors={false} floors={config.floors || 1} onFloors={(n) => setConfig({ ...config, floors: n })} />
                  </div>
                  <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
                    <BasementOptions value={basement} onChange={setBasement} />
                  </div>
                  <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
                    <p className="text-sm font-medium text-zinc-300">Plot <span className="font-normal text-zinc-500">(optional)</span></p>
                    <p className="mt-0.5 text-xs text-zinc-500">The house is fitted inside the plot after setbacks, with the front door on the road side.
                      You can also write it in the prompt, e.g. "30x40 plot, east facing, vastu".</p>
                    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <label className="text-xs text-zinc-400">Frontage ({imperial ? 'ft' : 'm'})
                        <input type="number" min="0" value={plot.width} onChange={(e) => setPlot({ ...plot, width: e.target.value })}
                          placeholder={imperial ? '30' : '9'} className="mt-1 w-full rounded-lg border border-zinc-800 bg-black px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none" />
                      </label>
                      <label className="text-xs text-zinc-400">Depth ({imperial ? 'ft' : 'm'})
                        <input type="number" min="0" value={plot.depth} onChange={(e) => setPlot({ ...plot, depth: e.target.value })}
                          placeholder={imperial ? '40' : '12'} className="mt-1 w-full rounded-lg border border-zinc-800 bg-black px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none" />
                      </label>
                      <label className="text-xs text-zinc-400">Road on the
                        <select value={plot.facing} onChange={(e) => setPlot({ ...plot, facing: e.target.value })}
                          className="mt-1 w-full rounded-lg border border-zinc-800 bg-black px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none">
                          <option value="N">North</option><option value="E">East</option>
                          <option value="S">South</option><option value="W">West</option>
                        </select>
                      </label>
                      <label className="flex cursor-pointer items-end gap-2 pb-2 text-sm text-zinc-300">
                        <input type="checkbox" checked={plot.vastu} onChange={(e) => setPlot({ ...plot, vastu: e.target.checked })} className="accent-indigo-500" />
                        Follow Vastu
                      </label>
                    </div>
                  </div>
                </div>
              )}

              {config.initMode === 'upload' && (
                <div className="animate-in fade-in slide-in-from-top-4 duration-300">
                  <button type="button" onClick={() => setImportOpen(true)} className="w-full border-2 border-dashed border-zinc-800 hover:border-zinc-600 bg-zinc-900/50 rounded-xl p-8 flex flex-col items-center justify-center cursor-pointer transition-colors text-center">
                    <FileImage className="w-8 h-8 text-zinc-500 mb-3" />
                    <p className="text-sm font-medium text-zinc-300">Have a floor plan? Upload it to trace it.</p>
                    <p className="text-xs text-zinc-500 mt-1">PNG, JPEG, WebP or PDF up to 15 MB</p>
                  </button>
                </div>
              )}

              <div className="pt-4 border-t border-zinc-900 mt-4">
                <button 
                  disabled={isGenerating || !config.name.trim() || (config.initMode === 'building' && !(Number(building.width) > 0 && Number(building.depth) > 0))}
                  onClick={async () => {
                    if (config.initMode === 'upload') { setImportOpen(true); return; }
                    setIsGenerating(true);
                    setError('');
                    let initialElements = [];
                    let site = null;
                    const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';
                    const token = localStorage.getItem('token');
                    
                    if (config.initMode === 'building') {
                      try {
                        const res = await fetch(`${API_URL}/api/ai/generate-building`, {
                          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(buildingRequest(building)),
                        });
                        const data = await res.json().catch(() => ({}));
                        if (!res.ok || !data.elements) throw new Error(typeof data.detail === 'string' ? data.detail : `the server answered ${res.status}`);
                        initialElements = data.elements;
                        site = { ...data.site, building: data.building, notes: data.notes || [], request: buildingRequest(building) };
                      } catch (err) {
                        setError(`Couldn't design the building: ${err.message}`);
                        setIsGenerating(false);
                        return;
                      }
                    }
                    if (config.initMode === 'generative') {
                      // the brief drawn three ways, to choose from (LayoutChoices below)
                      setChoices({
                        prompt: promptWithFloors(config.prompt || 'Default modern house', Math.min(3, config.floors || 1)),
                        outdoor,
                        ...(basement.on ? { basement: { cars: basement.cars, uses: basement.uses, ramp: basement.ramp || 'short' } } : {}),
                        ...(plotGiven ? { plot_width_m: toMetres(plot.width), plot_depth_m: toMetres(plot.depth), facing: plot.facing } : {}),
                        ...(plot.vastu ? { vastu: true } : {}),
                      });
                      setIsGenerating(false);
                      return;
                    }


                    // Create the project in the DB
                    try {
                      const createRes = await fetch(`${API_URL}/api/projects`, {
                        method: 'POST',
                        headers: { 
                          'Authorization': `Bearer ${token}`,
                          'Content-Type': 'application/json' 
                        },
                        body: JSON.stringify({
                          name: config.name || "Untitled Project",
                          elements_data: initialElements,
                          site: config.locality?.trim() ? { ...(site || {}), locality: config.locality.trim() } : site,
                        })
                      });
                      if (createRes.status === 401) {
                        localStorage.removeItem('token');
                        navigate('/auth');
                        return;
                      }
                      if (!createRes.ok) throw new Error(`server answered ${createRes.status}`);
                      const newProject = await createRes.json();
                      navigate(`/studio?projectId=${newProject.id}`);
                    } catch (err) {
                      // never drop into an unsaved canvas silently: say so and let them retry
                      console.error("Failed to create project in DB", err);
                      setError(`Couldn't save the new project (${err.message}). Please try again.`);
                      setIsGenerating(false);
                    }
                  }}
                  className={`w-full py-4 rounded-xl font-medium transition-all flex items-center justify-center gap-2 ${
                    isGenerating || !config.name.trim() ? 'bg-zinc-800 text-zinc-500 cursor-not-allowed' : 'bg-white text-black hover:bg-zinc-200'
                  }`}
                >
                  {isGenerating ? (
                    <>
                      <div className="w-4 h-4 border-2 border-zinc-400 border-t-white rounded-full animate-spin"></div>
                      Drawing layouts…
                    </>
                  ) : (
                    <>{config.initMode === 'upload' ? 'Upload a plan' : config.initMode === 'generative' ? 'Draw three layouts' : 'Open the studio'} <ArrowRight className="w-4 h-4" /></>
                  )}
                </button>
                {error && <p className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-200">{error}</p>}
              </div>

            </div>
          )}
        </div>
      </div>
      {choices && <LayoutChoices request={choices} onClose={() => setChoices(null)}
        onPick={async (data, layouts) => {
          const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';
          const headers = { Authorization: `Bearer ${localStorage.getItem('token')}`, 'Content-Type': 'application/json' };
          let site = null;
          if (data.site || data.vastu || data.notes) site = { ...(data.site || {}), notes: data.notes || [], vastu_score: data.vastu?.score ?? null };
          if (data.basement) site = { ...(site || {}), basement: data.basement };
          if (config.locality?.trim()) site = { ...(site || {}), locality: config.locality.trim() };
          const res = await fetch(`${API_URL}/api/projects`, {
            method: 'POST', headers, body: JSON.stringify({ name: config.name || 'Untitled Project', elements_data: data.elements, site }),
          });
          if (res.status === 401) { localStorage.removeItem('token'); navigate('/auth'); return; }
          if (!res.ok) throw new Error(`Couldn't save the new project (the server answered ${res.status}).`);
          const project = await res.json();
          // every layout drawn is kept as an option, so Compare options can put them side by side later
          if (layouts.length > 1) {
            for (const l of layouts) {
              await fetch(`${API_URL}/api/projects/${project.id}/options`, { method: 'POST', headers, body: JSON.stringify(l) }).catch(() => null);
            }
          }
          navigate(`/studio?projectId=${project.id}`);
        }} />}
      {importOpen && <ImportPlanModal onClose={() => setImportOpen(false)} mode="new"
        onAccept={async ({ elements, name }) => {
          const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';
          const res = await fetch(`${API_URL}/api/projects`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${localStorage.getItem('token')}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: config.name.trim() || name, elements_data: elements }),
          });
          if (res.status === 401) { localStorage.removeItem('token'); navigate('/auth'); throw new Error('Log in again.'); }
          if (!res.ok) throw new Error(`Couldn't create the project (the server answered ${res.status}).`);
          return (await res.json()).id;
        }}
        onFinished={(projectId) => navigate(`/studio?projectId=${projectId}`)} />}
    </div>
  );
}
