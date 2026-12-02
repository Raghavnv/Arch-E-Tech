import { useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { 
  Menu, MousePointer2, Box, Home, PenTool, LayoutTemplate, 
  Settings, Save, FileText, ChevronRight, Calculator, CheckCircle, 
  AlertTriangle, X, Maximize, Moon, StickyNote, MessageSquare, Layers, Sun, Eye, Image as ImageIcon, Sparkles, Download, ScanLine, Magnet, Wand2, Grip, Play, Wallet, Trees, PanelLeftClose, PanelLeftOpen, FileUp, Compass, Ruler, PenLine, ShieldCheck, Share2, Zap, Sofa, HardHat, Clapperboard, Smartphone, Palette, ChefHat, ClipboardList, ListChecks, Landmark, Columns3, ImagePlus, ShoppingBag, SunMedium, FileSearch, MapPin, BookOpen, Accessibility, Activity, Hammer, ArrowUpFromLine, Building2,
  ArrowDownToLine,
} from 'lucide-react';
import Canvas2D from './Canvas2D';
import { showAlert } from './AppDialog';
import Canvas3D from './Canvas3D';
import { AutoDetectPanel, AiLayoutPanel, ConceptVizPanel, EditPanel, RoomsPanel, BudgetPanel, VastuPanel, RulesPanel, SharePanel, ServicesPanel, MaterialsPanel, ComfortPanel, LoanPanel } from './StudioTools';
import FeatureDock, { arrangeDock } from './FeatureDock';
import FinishesPanel from './FinishesPanel';
import { PLAIN_WALL } from '../utils/textureLibrary';
import VideoTour from './VideoTour';
import DesignStyleModal from './DesignStyleModal';
import FittedModal from './FittedModal';
import FacadeModal from './FacadeModal';
import CompareOptions from './CompareOptions';
import PhotoMatch from './PhotoMatch';
import LandscapePanel from './LandscapePanel';
import BuildingPanel from './BuildingPanel';
import BasementPanel from './BasementPanel';
import { fixFurniture } from '../utils/furnitureCheck';
import { design } from '../utils/landscape';
import MaterialScan from './MaterialScan';
import ShoppingList from './ShoppingList';
import SolarRain from './SolarRain';
import QuoteCheck from './QuoteCheck';
import PlotMap from './PlotMap';
import StudioTour, { tourDone } from './StudioTour';
import TradeLists from './TradeLists';
import { AccessPanel, QuakePanel, FutureFloorPanel } from './HouseChecks';
import FurniturePanel, { furnitureFlags } from './FurniturePanel';
import FurniturePicker from './FurniturePicker';
import NotesPanel from './NotesPanel';
import { frontOf } from '../utils/facade';
import { applyFacade, DEFAULT_FACADE } from '../utils/facade';
import { setSideRange } from '../utils/designStyles';
import ImportPlanModal from './ImportPlanModal';
import InfoTip from './InfoTip';
import Mark from './Mark';
import { measurement, currencySymbol, currencyCode, CURRENCY, formatArea } from '../utils/units';
import { computeCosts } from '../utils/costs';
import { registerMaterials } from '../utils/materialScan';


// saved plans can contain empty or broken entries (older versions, interrupted saves); one of them used to
// crash the whole Studio on open, so only real elements get through
const cleanElements = (list) => (Array.isArray(list) ? list : [])
  .filter(el => el && typeof el === 'object' && typeof el.type === 'string')
  // zero-length walls, doors and windows are invisible leftovers of a click without a drag
  .filter(el => !['wall', 'door', 'window'].includes(el.type) || Number(el.width) > 1);
// ...and a TV or picture hung where there is no wall (an open-plan edge, a window) goes onto a real one
const tidyElements = (list) => fixFurniture(cleanElements(list)).elements;

// what makes two versions of a plan different for undo: geometry, materials and room labels
const planSignature = (list) => JSON.stringify((list || []).map(el => [
  el.id, el.type, Math.round(el.left), Math.round(el.top), Math.round(el.width), Math.round(el.height),
  Math.round(el.angle || 0), el.material || null, el.kind || null, el.name || null,
  el.sides || null, el.ceiling || null, el.flooring || null, el.frame || null, el.treatment || null, el.fabric || null, el.colors || null,
]));

export default function Studio() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const projectId = searchParams.get('projectId');
  const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';

  const [drawingMode, setDrawingMode] = useState(null);
  const [activeTab, setActiveTab] = useState('2D');
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const [showFurnitureCatalog, setShowFurnitureCatalog] = useState(false);
  // ?tool=concept (from a saved photo's "New version") opens that tool straight away
  const [toolPanel, setToolPanel] = useState(() => searchParams.get('tool'));   // 'detect' | 'layout' | 'edit' | 'rooms' | 'concept'
  const [selectedEls, setSelectedEls] = useState([]);
  const pref = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v === '1'; } catch { return d; } };
  const [leftOpen, setLeftOpen] = useState(() => pref('studio_left_open', true));
  const [dockOpen, setDockOpen] = useState(() => pref('studio_dock_open', true));
  const [importOpen, setImportOpen] = useState(false);
  const [videoOpen, setVideoOpen] = useState(false);
  const [styleOpen, setStyleOpen] = useState(false);
  const [fittedOpen, setFittedOpen] = useState(false);
  const [exporting, setExporting] = useState(null);       // 'sheet' | 'dxf' while an export runs
  useEffect(() => {
    try { localStorage.setItem('studio_left_open', leftOpen ? '1' : '0'); localStorage.setItem('studio_dock_open', dockOpen ? '1' : '0'); } catch { /* private mode */ }
    // the 2D canvas sizes itself on window resize; the panel moving changes its room
    const t = setTimeout(() => window.dispatchEvent(new Event('resize')), 220);
    return () => clearTimeout(t);
  }, [leftOpen, dockOpen]);
  const [projectName, setProjectName] = useState('');
  const [projectFacade, setProjectFacade] = useState(null);   // the front elevation
  const [facadeOpen, setFacadeOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [gardenOpen, setGardenOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  // the first-run tour: the first time the Studio opens, and whenever the demo house opens (?tour=1)
  const [tourOpen, setTourOpen] = useState(() => searchParams.get('tour') === '1' || !tourDone());
  const [projectMaterials, setProjectMaterials] = useState([]);   // materials scanned from photos
  const [projectNotes, setProjectNotes] = useState('');
  const [projectSite, setProjectSite] = useState(null);   // the plot, when the project has one   // what is selected on the 2D plan, for "edit this"
  const [smartSnap, setSmartSnap] = useState(() => localStorage.getItem('pref_smart_snap') === '1');
  const toggleSmartSnap = () => setSmartSnap(on => {
    try { localStorage.setItem('pref_smart_snap', on ? '0' : '1'); } catch { /* private mode */ }
    return !on;
  });
  // the tools work on the 2D plan, so opening one switches there and closes the furniture list
  const openTool = (name) => {
    setActiveTab('2D');
    setShowFurnitureCatalog(false);
    setToolPanel(t => (t === name ? null : name));
  };
  const [activeFloor, setActiveFloor] = useState(1);
  const [stacked, setStacked] = useState(true);          // 3D: every floor stacked into one house
  const [roofStyle, setRoofStyle] = useState('none');    // none, flat or pitched
  const [canvasElements, setCanvasElements] = useState([]);
  // the 2D plan edits one floor at a time; the other floors are left as they are
  const floorOf = (el) => el.floor || 1;
  // the same array while nothing changed, so the 2D and 3D views don't treat every re-render as a new plan
  const floorElements = useMemo(() => canvasElements.filter(el => floorOf(el) === activeFloor), [canvasElements, activeFloor]);
  // the Furniture panel outlines its problems on the plan while it is open
  const furnitureFlagsOnPlan = useMemo(() => (toolPanel === 'furniture' ? furnitureFlags(canvasElements, activeFloor) : null), [toolPanel, canvasElements, activeFloor]);
  const usedFloors = Math.max(1, ...canvasElements.map(floorOf));
  const setFloorElements = (next) => setCanvasElements(prev => {
    const mine = prev.filter(el => floorOf(el) === activeFloor);
    const list = typeof next === 'function' ? next(mine) : next;
    return [...prev.filter(el => floorOf(el) !== activeFloor), ...list.map(el => ({ ...el, floor: activeFloor }))];
  });
  const [timeOfDay, setTimeOfDay] = useState(12);
  const dayTimeRef = useRef(12);       // the daytime hour to go back to after Night
  // the saved garden, redrawn round the current plan, for the 3D view
  const garden3D = useMemo(() => (projectSite?.landscape ? design(canvasElements, projectSite, projectSite.landscape) : null), [canvasElements, projectSite]);
  // the plot and the project's extras (garden, basement, building) live on the project's site
  const saveSite = async (site) => {
    setProjectSite(site);
    if (!projectId) return;
    const res = await fetch(`${API_URL}/api/projects/${projectId}/site`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: JSON.stringify({ site }) });
    if (!res.ok) throw new Error(`Couldn't save (${res.status}).`);
  };
  // where the plan is, for the features panel's next-step cards
  const dockStage = !canvasElements.some(e => e.type === 'room') ? 'empty'
    : canvasElements.some(e => e.type === 'room' && (e.flooring || e.ceiling)) ? 'styled' : 'plan';
  const hasBasement = canvasElements.some(e => e.floor === -1);
  const totalFloors = Math.min(9, Math.max(3, usedFloors + 1));   // one empty floor above, up to 9
  const [isSaving, setIsSaving] = useState(false);
  const [complianceResult, setComplianceResult] = useState(null);
  
  const [showCostModal, setShowCostModal] = useState(false);
  const [blueprintMode, setBlueprintMode] = useState(false);
  const [walkthroughMode, setWalkthroughMode] = useState(false);
  const [isCapturingForRender, setIsCapturingForRender] = useState(false);
  // Settings decide the units; square feet and rupees unless changed there
  const prefMeasurement = measurement();
  const money = (v) => `${currencySymbol()}${Math.round(v).toLocaleString(CURRENCY[currencyCode()].locale)}`;
  
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState([
    { role: 'ai', content: "Hi! I'm your AI Architect. Ask me for design suggestions, code compliance, or how to optimize your current layout!" }
  ]);
  const [isTyping, setIsTyping] = useState(false);

  // undo history: the list and the position in it live in one state, so they can never drift apart
  const [hist, setHist] = useState({ list: [], ptr: -1 });
  const isUndoing = useRef(false);

  useEffect(() => {
    if (isUndoing.current) {
      isUndoing.current = false;
      return;
    }
    setHist(({ list, ptr }) => {
      // the 2D canvas echoes a plan back with extra blank fields; that echo is not a new step to undo
      if (ptr >= 0 && planSignature(list[ptr]) === planSignature(canvasElements)) return { list, ptr };
      const next = [...list.slice(0, ptr + 1), canvasElements].slice(-30);
      return { list: next, ptr: next.length - 1 };
    });
  }, [canvasElements]);

  useEffect(() => {
    const handleGlobalKeyDown = (e) => {
      if (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA') return;
      // in the 3D view W A S D move the walker, so the 2D drawing shortcuts must not fire there
      if (activeTabRef.current === '3D' && !((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') && e.key !== ' ') return;
      
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        const target = hist.ptr + (e.shiftKey ? 1 : -1);
        if (target >= 0 && target < hist.list.length && hist.list[target]) {
          isUndoing.current = true;
          setHist(h => ({ ...h, ptr: target }));
          setCanvasElements(hist.list[target]);
        }
        return;
      }
      
      if (e.key.toLowerCase() === 'w') setDrawingMode(prev => prev === 'wall' ? null : 'wall');
      else if (e.key.toLowerCase() === 'd') setDrawingMode(prev => prev === 'door' ? null : 'door');
      else if (e.key.toLowerCase() === 'n' || e.key.toLowerCase() === 'g') setDrawingMode(prev => prev === 'window' ? null : 'window');
      else if (e.key.toLowerCase() === 's') setDrawingMode(prev => prev === 'stairs' ? null : 'stairs');
      else if (e.key.toLowerCase() === 'r') setDrawingMode(prev => prev === 'railing' ? null : 'railing');
      else if (e.key === 'Escape') setDrawingMode(null);
      else if (e.key === ' ') {
        e.preventDefault();
        setActiveTab(prev => prev === '2D' ? '3D' : '2D');
      }
    };
    
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [hist]);
  
  const calculateCosts = () => computeCosts(canvasElements);

  const costData = calculateCosts();

  // true once the project has been read from the server; until then the empty starting canvas
  // must not be autosaved over the real plan
  const loadedRef = useRef(!projectId);
  const [loadError, setLoadError] = useState(null);
  // set while applying the server copy, so loading it doesn't count as an unsaved edit
  const fromServerRef = useRef(false);
  const dirtyKey = projectId ? `archetech_dirty_${projectId}` : null;

  useEffect(() => {
    let isMounted = true;
    loadedRef.current = !projectId;
    const loadData = async () => {
      const projectKey = projectId ? `archetech_project_${projectId}` : 'archetech_draft_project';
      // a saved project only trusts its own cache; the shared draft belongs to unsaved sketches
      const cached = localStorage.getItem(projectKey) || (projectId ? null : localStorage.getItem('draftElements'));
      let cachedElements = null;
      
      if (cached) {
        try {
          let parsed = JSON.parse(cached);
          if (Array.isArray(parsed)) {
            cachedElements = cleanElements(parsed);
            parsed = cachedElements;
            if (isMounted && parsed.length > 0) setCanvasElements(parsed);
          }
        } catch (e) {}
      }

      if (!projectId) return;
      const token = localStorage.getItem('token');
      try {
        const res = await fetch(`${API_URL}/api/projects/${projectId}`, {
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.status === 401) {
          // expired login, or an account that no longer exists: sign in again, then come back here
          localStorage.removeItem('token');
          navigate('/auth', { replace: true });
          return;
        }
        if (res.status === 404) {
          if (isMounted) setLoadError("This project doesn't exist any more, or belongs to another account.");
          return;
        }
        if (!res.ok) throw new Error(`Load failed (${res.status})`);
        const data = await res.json();
        if (!isMounted) return;
        await registerMaterials(data.materials);         // scanned floors and walls, before the plan draws
        if (!isMounted) return;
        setProjectMaterials(data.materials || []);
        setProjectName(data.name || '');
        setProjectSite(data.site || null);
        setProjectNotes(data.notes || '');
        setProjectFacade(data.facade || null);
        // the roof as last set; a flat one when solar panels are planned, so they can be seen
        if (data.facade?.roofStyle) setRoofStyle(data.facade.roofStyle);
        else if (data.facade?.solar?.kw) setRoofStyle('flat');
        // edits that never reached the server (refresh mid-autosave, network drop) are newer
        // than the server copy, so keep them and push them up instead of overwriting them
        if (localStorage.getItem(dirtyKey) === '1' && cachedElements) {
          setCanvasElements(cachedElements);
          pushElements(cachedElements);
        } else if (Array.isArray(data.elements_data)) {
          fromServerRef.current = true;
          setCanvasElements(tidyElements(data.elements_data));
          localStorage.setItem(projectKey, JSON.stringify(cleanElements(data.elements_data)));
        }
        loadedRef.current = true;
        // welcome back: the floor, view and floors-stacked setting this project was left on
        try {
          const v = JSON.parse(localStorage.getItem(`archetech_view_${projectId}`) || 'null');
          const floors = new Set((data.elements_data || []).map(floorOf));
          if (v && !searchParams.get('tool')) {
            if (floors.has(v.floor)) setActiveFloor(v.floor);
            if (v.tab === '3D' || v.tab === '2D') setActiveTab(v.tab);
            if (typeof v.stacked === 'boolean') setStacked(v.stacked);
            if (v.roof) setRoofStyle(v.roof);
          }
        } catch { /* a bad saved view is just ignored */ }
        viewReadyRef.current = true;
      } catch (e) {
        console.error("Cloud fetch failed, using local cache", e);
        if (isMounted) {
          setSyncState('error');
          if (!cachedElements?.length) setLoadError("Couldn't reach the server to load this project. It may be waking up; try again in a few seconds.");
        }
      }
    };
    loadData();
    return () => { isMounted = false; };
  }, [projectId]);

  // remember where this project was left, for next time
  const viewReadyRef = useRef(false);
  useEffect(() => {
    if (!projectId || !viewReadyRef.current) return;
    try { localStorage.setItem(`archetech_view_${projectId}`, JSON.stringify({ floor: activeFloor, tab: activeTab, stacked, roof: roofStyle })); } catch { /* storage full */ }
  }, [projectId, activeFloor, activeTab, stacked, roofStyle]);

  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);
  const [selectedMaterial, setSelectedMaterial] = useState(null);

  // what a wall stores for the active brush ("Plain" clears the paint)
  const paintFor = (mat) => mat.id === PLAIN_WALL.id
    ? { material: null, isColor: false }
    : { material: mat.url ? mat.id : mat.color, isColor: !mat.url };   // a finish is saved by its id, not its whole image

  // a finish for one face of a wall ('A' / 'B'), or null to clear that face
  const sideFinish = (mat, extra = {}) => (mat.id === PLAIN_WALL.id ? null : { ...paintFor(mat), ...extra });
  const withSide = (el, side, finish) => {
    const sides = { ...(el.sides || {}) };
    if (finish) sides[side] = finish; else delete sides[side];
    return { ...el, sides: Object.keys(sides).length ? sides : undefined };
  };

  // clicking a wall paints the side that was clicked; a click on an end or the top paints the whole wall
  const handlePaintWall = (elementId, side) => {
    if (!selectedMaterial) return;
    // the 3D view numbers walls that have no id by their position among the walls
    let wallIdx = -1;
    setCanvasElements(prev => prev.map(el => {
      if (el.type !== 'wall') return el;
      wallIdx += 1;
      if ((el.id || `wall_${wallIdx}`) !== elementId) return el;
      return side ? withSide(el, side, sideFinish(selectedMaterial)) : { ...el, ...paintFor(selectedMaterial), sides: undefined };
    }));
  };

  // an accent room: every wall piece that runs along one of the room's edges
  const handlePaintRoomWalls = (roomId) => {
    if (!selectedMaterial) return;
    const room = canvasElements.find(e => e.id === roomId);
    if (!room) return;
    const x0 = room.left, x1 = room.left + room.width, y0 = room.top - room.height / 2, y1 = room.top + room.height / 2;
    const f = room.floor || 1, tol = 6;
    const onEdge = (w) => {
      const a = ((w.angle || 0) * Math.PI) / 180;
      const ax = w.left, ay = w.top, bx = w.left + w.width * Math.cos(a), by = w.top + w.width * Math.sin(a);
      const horiz = Math.abs(ay - by) < 1, vert = Math.abs(ax - bx) < 1;
      const overlap = (p0, p1, q0, q1) => Math.min(Math.max(p0, p1), q1) - Math.max(Math.min(p0, p1), q0) > 10;
      if (horiz && (Math.abs(ay - y0) < tol || Math.abs(ay - y1) < tol)) return overlap(ax, bx, x0, x1);
      if (vert && (Math.abs(ax - x0) < tol || Math.abs(ax - x1) < tol)) return overlap(ay, by, y0, y1);
      return false;
    };
    // only the face looking into the room, and only along the room: an accent stops at the room's corner
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const paintOne = (w) => {
      const a = ((w.angle || 0) * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a);
      const side = (cx - w.left) * -uy + (cy - w.top) * ux > 0 ? 'A' : 'B';
      const along = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([px, py]) => ((px - w.left) * ux + (py - w.top) * uy) / 20);
      const from = Math.max(0, Math.min(...along)), to = Math.min(w.width / 20, Math.max(...along));
      const range = { from: Math.round(from * 100) / 100, to: Math.round(to * 100) / 100 };
      return setSideRange(w, side, sideFinish(selectedMaterial, range), range);   // Plain clears just this stretch
    };
    setCanvasElements(prev => prev.map(el => (el.type === 'wall' && (el.floor || 1) === f && onEdge(el) ? paintOne(el) : el)));
  };

  // windows on the edges of the picked rooms get a frame and curtains / blinds; returns how many
  const handleSetWindows = (ids, props) => {
    const rooms = canvasElements.filter(e => e.type === 'room' && ids.includes(e.id));
    const onRoom = (w) => rooms.some(r => {
      if ((r.floor || 1) !== (w.floor || 1)) return false;
      const a = ((w.angle || 0) * Math.PI) / 180, mx = w.left + (w.width / 2) * Math.cos(a), my = w.top + (w.width / 2) * Math.sin(a);
      const x0 = r.left, x1 = r.left + r.width, y0 = r.top - r.height / 2, y1 = r.top + r.height / 2;
      return ((Math.abs(my - y0) < 8 || Math.abs(my - y1) < 8) && mx > x0 && mx < x1) || ((Math.abs(mx - x0) < 8 || Math.abs(mx - x1) < 8) && my > y0 && my < y1);
    });
    const n = canvasElements.filter(e => e.type === 'window' && onRoom(e)).length;
    setCanvasElements(prev => prev.map(el => (el.type === 'window' && onRoom(el) ? { ...el, ...props } : el)));
    return n;
  };

  const handleSetFlooring = (ids, flooring) => {
    setCanvasElements(prev => prev.map(el => (el.type === 'room' && ids.includes(el.id) ? { ...el, flooring: flooring || undefined } : el)));
  };

  const handleSetCeiling = (ids, ceiling) => {
    setCanvasElements(prev => prev.map(el => (el.type === 'room' && ids.includes(el.id) ? { ...el, ceiling } : el)));
  };

  const handlePaintAllWalls = () => {
    if (!selectedMaterial) return;
    setCanvasElements(prev => prev.map(el => (el.type === 'wall' ? { ...el, ...paintFor(selectedMaterial), sides: undefined } : el)));
  };

  // the front elevation: stored on the project, painted onto the outside of the walls
  const saveFacade = async (f) => {
    setProjectFacade(f);
    setCanvasElements(prev => applyFacade(prev, f));
    if (f.roofStyle) setRoofStyle(f.roofStyle);
    if (projectId) {
      await fetch(`${API_URL}/api/projects/${projectId}/facade`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: JSON.stringify({ facade: f }),
      }).catch(() => {});
    }
  };

  // which way north points on the drawing (set in the Vastu check; generated plans have north up)
  const northOf = () => { try { return localStorage.getItem(`vastu_north_${projectId || 'draft'}`) || projectSite?.north || 'up'; } catch { return 'up'; } };

  // the client brochure: everything the project knows, gathered from the server, in one A4 PDF
  const exportBrochure = async () => {
    setExporting('brochure');
    try {
      await flushSave();
      const h = { Authorization: `Bearer ${localStorage.getItem('token')}` };
      const json = (p) => p.then(r => (r.ok ? r.json() : null)).catch(() => null);
      const post = (path, body) => json(fetch(`${API_URL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
      const [renders, options, rules, vastu, quantities] = await Promise.all([
        projectId ? json(fetch(`${API_URL}/api/projects/${projectId}/renders`, { headers: h })) : null,
        projectId ? json(fetch(`${API_URL}/api/projects/${projectId}/options`, { headers: h })) : null,
        post('/api/ai/building-check', { elements: canvasElements, site: projectSite, city: projectSite?.city || null, rwh_tank_l: projectFacade?.solar?.tank_l || null }),
        post('/api/ai/vastu-check', { elements: canvasElements, north: northOf() }),
        post('/api/ai/quantities', { elements: canvasElements }),
      ]);
      const { buildBrochure } = await import('../utils/clientBrochure');   // PDF code loads only when asked for
      const pdf = buildBrochure({ project: projectName || 'Our home', projectId, elements: canvasElements, site: projectSite, facade: projectFacade,
        north: northOf(), renders: renders || [], options, rules, vastu, quantities });
      pdf.save(`${(projectName || 'home').replace(/[^\w-]+/g, '-')}-brochure.pdf`);
    } catch (e) {
      showAlert(e.message, { title: "Couldn't make the brochure", error: true });
    } finally { setExporting(null); }
  };

  const exportPlanSheet = async () => {
    setExporting('sheet');
    try {
      const { downloadPlanSheet } = await import('../utils/planSheet');
      downloadPlanSheet(canvasElements, { project: projectName || 'Plan', north: northOf(), site: projectSite, roofStyle, facade: projectFacade });
    } catch (e) {
      showAlert(e.message, { error: true });
    } finally {
      setExporting(null);
    }
  };

  const exportDxf = async () => {
    setExporting('dxf');
    try {
      const res = await fetch(`${API_URL}/api/export/dxf`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ elements: canvasElements, floor: activeFloor, name: projectName || 'Plan', imperial: prefMeasurement !== 'metric' }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || `The server answered ${res.status}.`);
      }
      const blob = await res.blob();
      const name = (res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'plan.dxf';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      showAlert(e.message, { title: "Couldn't export the drawing", error: true });
    } finally {
      setExporting(null);
    }
  };

  const generatePDFReport = async () => {
    if (canvasElements.length === 0) {
      showAlert("Add some rooms to the plan first, then make the report.", { title: "The plan is empty" });
      return;
    }
    
    setIsGeneratingPDF(true);
    try {
      const res = await fetch(`${API_URL}/api/ai/report-narrative`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ elements: canvasElements })
      });
      const aiData = await res.json();
      const narrative = aiData.narrative || "AI Analysis unavailable.";

      const canvasContainer = document.getElementById("studio-canvas-container");
      let imgData = null;
      if (canvasContainer) {
        const { default: html2canvas } = await import('html2canvas');
        const canvas = await html2canvas(canvasContainer, { backgroundColor: '#0f0e0d', scale: 2 });
        imgData = canvas.toDataURL('image/png');
      }

      const { default: jsPDF } = await import('jspdf');
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(22);
      pdf.setTextColor(40, 40, 40);
      pdf.text("Arch-E-Tech", 20, 20);
      
      pdf.setFontSize(16);
      pdf.setTextColor(100, 100, 100);
      pdf.text("Project Architectural Report", 20, 30);
      
      pdf.setLineWidth(0.5);
      pdf.setDrawColor(200, 200, 200);
      pdf.line(20, 35, 190, 35);

      if (imgData) {
        pdf.setFontSize(12);
        pdf.setTextColor(40, 40, 40);
        pdf.text(`Current Layout View (${activeTab})`, 20, 45);
        pdf.addImage(imgData, 'PNG', 20, 50, 170, 95);
      }

      pdf.setFontSize(14);
      pdf.setTextColor(40, 40, 40);
      pdf.text("AI Structural & Cost Analysis", 20, 160);
      
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(10);
      pdf.setTextColor(80, 80, 80);
      
      const splitText = pdf.splitTextToSize(narrative, 170);
      pdf.text(splitText, 20, 170);

      pdf.setFontSize(8);
      pdf.setTextColor(150, 150, 150);
      pdf.text(`Generated by Arch-E-Tech AI • ${new Date().toLocaleDateString()}`, 20, 285);

      pdf.save(`Project-Report-${Date.now()}.pdf`);

      try {
        const newReportRecord = {
          id: Date.now().toString(),
          projectId: projectId || null,
          name: `Architectural Report — ${new Date().toLocaleDateString()}`,
          date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
          size: `${(Math.random() * 1.5 + 1.2).toFixed(1)} MB`,
          narrative: narrative,
          snapshot: imgData,
          costs: costData,
          totalCost: costData.total,
          breakdown: costData.breakdown,
          currency: currencyCode(),       // amounts are in this currency
          elementCount: canvasElements.length
        };
        const existing = JSON.parse(localStorage.getItem('archetech_saved_reports') || '[]');
        localStorage.setItem('archetech_saved_reports', JSON.stringify([newReportRecord, ...existing]));
      } catch (e) {
        console.warn("Could not cache report record", e);
      }
    } catch (e) {
      console.error(e);
      showAlert("Check your internet connection and try again.", { title: "Couldn't make the PDF", error: true });
    } finally {
      setIsGeneratingPDF(false);
    }
  };

  const [saveSuccess, setSaveSuccess] = useState(false);
  // 'saved' | 'saving' | 'error' — shown in the toolbar so failed autosaves are visible
  const [syncState, setSyncState] = useState('saved');
  const [lastSaved, setLastSaved] = useState(null);     // when the server last confirmed the plan
  const elementsRef = useRef(canvasElements);
  const lastChangeRef = useRef(0);
  
  useEffect(() => {
    elementsRef.current = canvasElements;
    const projectKey = projectId ? `archetech_project_${projectId}` : 'archetech_draft_project';
    try {
      localStorage.setItem(projectKey, JSON.stringify(canvasElements));
      localStorage.setItem('draftElements', JSON.stringify(canvasElements));
      localStorage.setItem('renderStudioDraft', JSON.stringify(canvasElements));
      localStorage.setItem('immersiveDraft', JSON.stringify(canvasElements));
      localStorage.setItem('archetech_last_save_time', Date.now().toString());
      if (fromServerRef.current) {
        fromServerRef.current = false;
      } else if (dirtyKey && loadedRef.current) {
        localStorage.setItem(dirtyKey, '1');
        lastChangeRef.current = Date.now();
      }
    } catch (e) {
      console.warn("Local storage cache write failed:", e);
    }
  }, [canvasElements, projectId]);

  /** PUT the plan; clears the unsynced flag only when the server confirms. Returns success. */
  const pushElements = async (elements, { keepalive = false } = {}) => {
    const token = localStorage.getItem('token');
    if (!projectId || !token) return false;
    const startedAt = Date.now();
    setSyncState('saving');
    try {
      const res = await fetch(`${API_URL}/api/projects/${projectId}`, {
        method: 'PUT',
        headers: { 
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ elements_data: elements }),
        keepalive
      });
      if (!res.ok) throw new Error(`Save failed (${res.status})`);
      // an edit made while this request was in flight is still unsynced
      if (lastChangeRef.current <= startedAt) localStorage.removeItem(dirtyKey);
      setSyncState('saved');
      setLastSaved(Date.now());
      return true;
    } catch (e) {
      console.warn(e);
      setSyncState('error');
      return false;
    }
  };

  const flushSave = async (navTarget = null) => {
    const ok = projectId && loadedRef.current ? await pushElements(elementsRef.current) : true;
    if (navTarget) navigate(navTarget);
    return ok;
  };

  // autosave shortly after the last edit
  useEffect(() => {
    if (!projectId || !loadedRef.current || localStorage.getItem(dirtyKey) !== '1') return;
    const timer = setTimeout(() => pushElements(elementsRef.current), 1200);
    return () => clearTimeout(timer);
  }, [canvasElements, projectId]);

  // closing or refreshing the tab: send whatever is still unsynced
  useEffect(() => {
    if (!projectId) return;
    const onHide = () => {
      if (loadedRef.current && localStorage.getItem(dirtyKey) === '1') {
        pushElements(elementsRef.current, { keepalive: true });
      }
    };
    window.addEventListener('pagehide', onHide);
    return () => window.removeEventListener('pagehide', onHide);
  }, [projectId]);

  const handleOpenRenderStudio = async () => {
    setIsCapturingForRender(true);
    try {
      await flushSave();
      const container = document.getElementById("studio-canvas-container");
      if (container) {
        const { default: html2canvas } = await import('html2canvas');
        const snap = await html2canvas(container, { backgroundColor: '#0f0e0d', scale: 1 });
        localStorage.setItem('renderStudioSnapshot', snap.toDataURL('image/png'));
      }
    } catch (e) {
      console.warn("Could not capture studio snapshot", e);
    } finally {
      setIsCapturingForRender(false);
      navigate(`/render-studio?projectId=${projectId || ''}`);
    }
  };
  
  const saveProject = async () => {
    setIsSaving(true);
    setSaveSuccess(false);
    const flash = () => { setSaveSuccess(true); setTimeout(() => setSaveSuccess(false), 3000); };
    try {
      if (projectId) {
        if (await flushSave()) flash();
        return;
      }
      // an unsaved sketch becomes a real project
      const createRes = await fetch(`${API_URL}/api/projects`, {
        method: 'POST',
        headers: { 
          'Authorization': `Bearer ${localStorage.getItem('token')}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          name: `Project — ${new Date().toLocaleDateString()}`,
          elements_data: canvasElements
        })
      });
      if (!createRes.ok) throw new Error(`Save failed (${createRes.status})`);
      const newProject = await createRes.json();
      flash();
      navigate(`/studio?projectId=${newProject.id}`, { replace: true });
    } catch (e) {
      console.warn("Save failed", e);
      setSyncState('error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="h-screen w-screen flex overflow-hidden font-sans bg-transparent text-zinc-100">
      
      {/* Left Sidebar */}
      <aside className={`${leftOpen ? 'w-80 border-r' : 'w-0 border-r-0'} overflow-hidden bg-zinc-950 border-zinc-800 flex flex-col z-10 shrink-0 transition-[width] duration-200`}>
        
        <div className="h-16 flex items-center justify-between px-6 border-b border-zinc-800 bg-black/50 backdrop-blur-sm">
          <Link to="/dashboard" className="flex min-w-0 items-center gap-2.5" title="Back to your projects">
            <Mark className="h-6 w-6 shrink-0" />
            <span className="truncate text-sm font-semibold tracking-tight text-zinc-100" title={projectName || 'Untitled plan'}>{projectName || 'Untitled plan'}</span>
          </Link>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => flushSave('/dashboard')}
              title="Save changes and return to Dashboard"
              className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-white transition-colors"
            >
              <Home className="w-4 h-4" />
            </button>
            <button onClick={() => setLeftOpen(false)} title="Hide this panel" className="rounded p-1 text-zinc-500 hover:bg-zinc-800 hover:text-white">
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 border-b border-zinc-800 px-4 py-2.5">
            <select 
              value={activeFloor}
              onChange={(e) => setActiveFloor(Number(e.target.value))}
              className="flex-1 bg-zinc-900 border border-zinc-700 text-xs text-white rounded-md px-2 py-1.5 focus:outline-none"
            >
              {hasBasement && <option value={-1}>Basement</option>}
              {[...Array(totalFloors)].map((_, i) => (
                <option key={i+1} value={i+1}>{i === 0 ? 'Ground floor' : `Floor ${i + 1}`}{i < usedFloors ? '' : ' (empty)'}</option>
              ))}
            </select>
            <InfoTip id="floors" align="right" />
        </div>

        <div className="flex border-b border-zinc-800">
          <button 
            onClick={() => setActiveTab('2D')}
            className={`flex-1 py-3 text-xs font-semibold transition-colors ${activeTab === '2D' ? 'text-white border-b-2 border-white' : 'text-zinc-500 hover:text-zinc-300'}`}
          >
            2D Draft
          </button>
          <button 
            onClick={() => setActiveTab('3D')}
            className={`flex-1 py-3 text-xs font-semibold transition-colors ${activeTab === '3D' ? 'text-white border-b-2 border-white' : 'text-zinc-500 hover:text-zinc-300'}`}
          >
            3D View
          </button>
        </div>

        <div className="p-3 border-b border-zinc-800 grid grid-cols-3 gap-1.5">
          {[
            { id: 'detect', icon: ScanLine, label: 'Auto Detect', onClick: () => openTool('detect'), on: toolPanel === 'detect' },
            { id: 'snap', icon: Magnet, label: smartSnap ? 'Snap: On' : 'Smart Snap', onClick: toggleSmartSnap, on: smartSnap },
            { id: 'layout', icon: LayoutTemplate, label: 'AI Layout', onClick: () => openTool('layout'), on: toolPanel === 'layout' },
            { id: 'edit', icon: Wand2, label: 'AI Edit', onClick: () => openTool('edit'), on: toolPanel === 'edit' },
            { id: 'rooms', icon: Home, label: 'Rooms', onClick: () => openTool('rooms'), on: toolPanel === 'rooms' },
            { id: 'concept', icon: ImageIcon, label: 'Concept Viz', onClick: () => openTool('concept'), on: toolPanel === 'concept' },
          ].map(({ id, icon: Icon, label, onClick, on }, i) => (
            <div key={id} className="relative">
              <button
                onClick={onClick}
                aria-pressed={on}
                className={`flex w-full flex-col items-center justify-center rounded px-2 py-2.5 transition-colors ${on ? 'bg-indigo-500/15 text-indigo-200' : 'text-zinc-400 hover:bg-zinc-900 hover:text-white'}`}
              >
                <Icon className="mb-1.5 h-4 w-4" />
                <span className="text-center text-[10px] font-medium leading-tight">{label}</span>
              </button>
              <InfoTip id={id} align={i % 3 === 2 ? 'right' : i % 3 === 1 ? 'center' : 'left'} className="absolute right-1 top-1" />
            </div>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6 custom-scrollbar">
          
          <div>
            <h3 className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest mb-3">Live Computations</h3>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs py-1">
                <span className="flex items-center gap-2 text-zinc-300"><Box className="w-3.5 h-3.5" /> 3D Extrusion</span>
                <span className="text-emerald-400 text-[10px]">Active</span>
              </div>
              <div className="flex flex-col gap-2 py-2 border-t border-zinc-900 mt-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-zinc-300"><Sun className="w-3.5 h-3.5" /> Solar Sim (SunCalc)</span>
                  <span className="text-zinc-500 font-mono text-[10px]">{Math.floor(timeOfDay)}:00</span>
                </div>
                <input 
                  type="range" 
                  min="0" 
                  max="24" 
                  step="0.5" 
                  value={timeOfDay} 
                  onChange={(e) => setTimeOfDay(Number(e.target.value))} 
                  className="w-full accent-white h-1 bg-zinc-800 rounded-lg appearance-none cursor-pointer" 
                />
              </div>
            </div>
          </div>

          <div className="h-px bg-zinc-800/50 w-full"></div>

          <div>
            <h3 className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest mb-3 flex items-center justify-between">
              <span className="flex items-center gap-2"><Layers className="w-3.5 h-3.5" /> Vector Elements</span>
            </h3>
            <div className="space-y-1">
              <div className="flex items-center justify-between group cursor-pointer px-2 py-2 -mx-2 rounded hover:bg-zinc-900 transition-colors">
                <span className="flex items-center gap-2 text-xs text-zinc-300"><div className="w-1.5 h-1.5 bg-zinc-400"></div> Walls</span>
                <span className="text-xs text-zinc-500 font-mono">{(canvasElements || []).filter(el => el.type === 'wall').length}</span>
              </div>
              <div className="flex items-center justify-between group cursor-pointer px-2 py-2 -mx-2 rounded hover:bg-zinc-900 transition-colors">
                <span className="flex items-center gap-2 text-xs text-zinc-300"><div className="w-1.5 h-1.5 bg-yellow-400"></div> Doors</span>
                <span className="text-xs text-zinc-500 font-mono">{(canvasElements || []).filter(el => el.type === 'door').length}</span>
              </div>
              <div className="flex items-center justify-between group cursor-pointer px-2 py-2 -mx-2 rounded hover:bg-zinc-900 transition-colors">
                <span className="flex items-center gap-2 text-xs text-zinc-300"><div className="w-1.5 h-1.5 bg-blue-400"></div> Windows</span>
                <span className="text-xs text-zinc-500 font-mono">{(canvasElements || []).filter(el => el.type === 'window').length}</span>
              </div>
            </div>
          </div>

          <div className="h-px bg-zinc-800/50 w-full"></div>

          <div>
            <h3 className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest mb-3">Assistants</h3>
            <div className="space-y-2">
              <button 
                onClick={async () => {
                  setComplianceResult({ status: 'loading', messages: ['Analyzing structural integrity with AI...'] });
                  try {
                    const res = await fetch(`${API_URL}/api/ai/compliance`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ elements: canvasElements })
                    });
                    const data = await res.json();
                    setComplianceResult({ status: data.status, messages: data.messages });
                  } catch (err) {
                    console.error(err);
                    setComplianceResult({ status: 'warning', messages: ['Network error. Could not connect to AI.'] });
                  }
                }}
                className="w-full flex items-center justify-between bg-zinc-900 hover:bg-zinc-800 transition-colors p-3 rounded-lg border border-zinc-800 text-left text-xs"
              >
                <span className="flex items-center gap-2 text-zinc-300"><MessageSquare className="w-4 h-4 text-white" /> Code Compliance RAG</span>
                <ChevronRight className="w-3 h-3 text-zinc-600" />
              </button>
              <button 
                onClick={() => setShowCostModal(true)}
                className="w-full flex items-center justify-between bg-zinc-900 hover:bg-zinc-800 transition-colors p-3 rounded-lg border border-zinc-800 text-left text-xs"
              >
                <span className="flex items-center gap-2 text-zinc-300"><Calculator className="w-4 h-4 text-white" /> Live Cost Takeoff</span>
                <span className="text-emerald-400 font-mono">{money(costData.total)}</span>
              </button>
            </div>
          </div>

        </div>

      </aside>

      {/* Main Canvas Area */}
      <main id="studio-canvas-container" className="flex-1 relative bg-zinc-950 flex flex-col" style={{ '--dock': '1rem' }}>
        {!leftOpen && (
          <button onClick={() => setLeftOpen(true)} title="Show the tools panel"
            className="absolute left-4 top-6 z-30 flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-950/90 px-3 py-2 text-xs text-zinc-300 shadow-xl backdrop-blur-xl hover:text-white">
            <PanelLeftOpen className="h-4 w-4" /> Tools
          </button>
        )}
        {toolPanel === 'services' && (
          <ServicesPanel elements={canvasElements} floor={activeFloor} projectName={projectName} site={projectSite}
            north={northOf()} apiUrl={API_URL} onClose={() => setToolPanel(null)} />
        )}
        {toolPanel === 'loan' && (
          <LoanPanel elements={canvasElements} projectId={projectId} apiUrl={API_URL} onClose={() => setToolPanel(null)}
            houseCost={costData.total / CURRENCY[currencyCode()].rate * CURRENCY.INR.rate} />
        )}
        {toolPanel === 'solar' && (
          <SolarRain elements={canvasElements} projectId={projectId} facade={projectFacade} site={projectSite} north={northOf()} onClose={() => setToolPanel(null)}
            onSave={async (patch) => {
              // panels sit on a flat roof: show it, so they can be seen in 3D
              if (patch.solar && roofStyle !== 'flat') setRoofStyle('flat');
              await saveFacade({ ...DEFAULT_FACADE, ...(projectFacade || {}), ...patch });
            }} />
        )}
        {toolPanel === 'trades' && <TradeLists elements={canvasElements} projectName={projectName} apiUrl={API_URL} onClose={() => setToolPanel(null)} />}
        {toolPanel === 'basement' && <BasementPanel key={projectSite?.basement ? `${projectSite.basement.cars}-${projectSite.basement.rooms?.join()}` : 'none'} report={projectSite?.basement} notes={projectSite?.basement_notes || []} has={hasBasement}
          onApply={async ({ cars, uses }) => {
            const res = await fetch(`${API_URL}/api/ai/add-basement`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ elements: canvasElements, site: projectSite, cars, uses }) });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.elements) throw new Error(typeof data.detail === 'string' ? data.detail : `The server answered ${res.status}.`);
            setCanvasElements(cleanElements(data.elements)); setActiveFloor(-1);
            await saveSite({ ...(projectSite || {}), basement: data.basement, basement_notes: data.notes || [] });
          }}
          onRemove={async () => {
            setCanvasElements(canvasElements.filter(e => e.floor !== -1 && !e.basement)); setActiveFloor(1);
            const { basement, basement_notes, ...rest } = projectSite || {};       // eslint-disable-line no-unused-vars
            await saveSite(rest);
          }}
          onClose={() => setToolPanel(null)} />}
        {toolPanel === 'building' && <BuildingPanel building={projectSite?.building} notes={projectSite?.notes || []} changes={projectSite?.changes || []}
          onFix={projectSite?.request ? async () => {
            const res = await fetch(`${API_URL}/api/ai/generate-building`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...projectSite.request, fit_rules: true }) });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.elements) throw new Error(typeof data.detail === 'string' ? data.detail : `The server answered ${res.status}.`);
            const fl = data.building.floors;
            const site = { ...projectSite, ...data.site, building: data.building, notes: data.notes || [], changes: data.changes || [],
              request: { ...projectSite.request, floors: fl, stilt: data.building.stilt, ...(projectSite.request.floor_types ? { floor_types: projectSite.request.floor_types.slice(0, fl) } : {}) } };
            setCanvasElements(cleanElements(data.elements)); setActiveFloor(1);
            setProjectSite(site);
            if (projectId) await fetch(`${API_URL}/api/projects/${projectId}/site`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: JSON.stringify({ site }) });
          } : null}
          onClose={() => setToolPanel(null)} />}
        {toolPanel === 'notes' && <NotesPanel projectId={projectId} apiUrl={API_URL} notes={projectNotes} onChange={setProjectNotes} onClose={() => setToolPanel(null)} />}
        {toolPanel === 'furniture' && <FurniturePanel elements={canvasElements} floor={activeFloor} apiUrl={API_URL}
          onApply={(next) => setCanvasElements(cleanElements(next))} onClose={() => setToolPanel(null)} />}
        {toolPanel === 'access' && <AccessPanel elements={canvasElements} site={projectSite} onClose={() => setToolPanel(null)} />}
        {toolPanel === 'quake' && <QuakePanel elements={canvasElements} site={projectSite} apiUrl={API_URL} onClose={() => setToolPanel(null)} />}
        {toolPanel === 'future' && <FutureFloorPanel elements={canvasElements} site={projectSite} apiUrl={API_URL} onClose={() => setToolPanel(null)} />}
        {toolPanel === 'quote' && <QuoteCheck elements={canvasElements} projectId={projectId} apiUrl={API_URL} onClose={() => setToolPanel(null)} />}
        {toolPanel === 'shop' && <ShoppingList elements={canvasElements} projectId={projectId} projectName={projectName} onClose={() => setToolPanel(null)} />}
        {toolPanel === 'comfort' && <ComfortPanel elements={canvasElements} floor={activeFloor} north={northOf()} site={projectSite} onClose={() => setToolPanel(null)} />}
        {toolPanel === 'materials' && (
          <MaterialsPanel elements={canvasElements} projectName={projectName} apiUrl={API_URL} onClose={() => setToolPanel(null)} />
        )}
        {toolPanel === 'share' && <SharePanel projectId={projectId} apiUrl={API_URL} onClose={() => setToolPanel(null)} />}
        {toolPanel === 'rules' && (
          <RulesPanel elements={canvasElements} site={projectSite} projectId={projectId} apiUrl={API_URL} rainwaterTank={projectFacade?.solar?.tank_l || null} onClose={() => setToolPanel(null)} />
        )}
        {toolPanel === 'vastu' && (
          <VastuPanel elements={canvasElements} site={projectSite} projectId={projectId} apiUrl={API_URL} onClose={() => setToolPanel(null)} />
        )}
        {toolPanel === 'budget' && (
          <BudgetPanel elements={canvasElements} setElements={(els) => setCanvasElements(cleanElements(els))} costs={costData}
            projectId={projectId} apiUrl={API_URL} onClose={() => setToolPanel(null)} />
        )}
        <div className="absolute top-6 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 bg-zinc-900/95 border border-zinc-800 p-1.5 rounded-full shadow-2xl backdrop-blur">

          <button 
            onClick={() => setDrawingMode(drawingMode === 'wall' ? null : 'wall')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${drawingMode === 'wall' ? 'bg-zinc-200 text-black' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'}`}
          >
            <Layers className="w-3.5 h-3.5" /> Wall
          </button>
          <button 
            onClick={() => setDrawingMode(drawingMode === 'door' ? null : 'door')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${drawingMode === 'door' ? 'bg-yellow-400 text-black' : 'bg-zinc-800 text-yellow-400/70 hover:bg-zinc-700 hover:text-yellow-400'}`}
          >
            <LayoutTemplate className="w-3.5 h-3.5" /> Door
          </button>
          <button 
            onClick={() => setDrawingMode(drawingMode === 'window' ? null : 'window')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${drawingMode === 'window' ? 'bg-blue-400 text-black' : 'bg-zinc-800 text-blue-400/70 hover:bg-zinc-700 hover:text-blue-400'}`}
          >
            <Box className="w-3.5 h-3.5" /> Window
          </button>
          <button 
            onClick={() => setDrawingMode(drawingMode === 'stairs' ? null : 'stairs')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${drawingMode === 'stairs' ? 'bg-purple-400 text-black' : 'bg-zinc-800 text-purple-400/70 hover:bg-zinc-700 hover:text-purple-400'}`}
          >
            <Layers className="w-3.5 h-3.5 rotate-90" /> Stairs
          </button>
          <button 
            onClick={() => setDrawingMode(drawingMode === 'railing' ? null : 'railing')}
            title="Railing for a balcony, terrace or patio (R)"
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${drawingMode === 'railing' ? 'bg-indigo-400 text-black' : 'bg-zinc-800 text-indigo-300/80 hover:bg-zinc-700 hover:text-indigo-300'}`}
          >
            <Grip className="w-3.5 h-3.5" /> Railing
          </button>

          {drawingMode && (
            <button
              onClick={() => setDrawingMode(null)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 transition-colors shadow-sm animate-pulse"
            >
              <X className="w-3.5 h-3.5" /> Stop Drawing
            </button>
          )}
          
          <div className="w-px h-6 bg-zinc-800 mx-1"></div>


          <button 
            onClick={() => { setToolPanel(null); setShowFurnitureCatalog(!showFurnitureCatalog); }}
            className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-medium transition-colors ${showFurnitureCatalog ? 'bg-emerald-400 text-black' : 'bg-zinc-800 text-emerald-400/70 hover:bg-zinc-700 hover:text-emerald-400'}`}
          >
            <Home className="w-3.5 h-3.5" /> Furniture
          </button>
          
          <div className="w-px h-6 bg-zinc-800 mx-1"></div>
          

          <button 
            onClick={saveProject}
            disabled={isSaving}
            className={`flex items-center gap-2 whitespace-nowrap px-4 py-1.5 rounded-full text-xs font-medium transition-colors ${saveSuccess ? 'bg-emerald-500 hover:bg-emerald-600 text-white' : 'bg-white/10 hover:bg-white/20 text-white'}`}
          >
            {saveSuccess ? <CheckCircle className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
            {isSaving ? 'Saving…' : saveSuccess ? 'Saved' : syncState === 'error' ? 'Retry save' : 'Save'}
            {/* sync status as a dot: green saved, pulsing while saving, amber when not synced */}
            {projectId && (
              <span
                title={syncState === 'error' ? 'Not synced: changes are kept in this browser and sent when the server answers' : syncState === 'saving' ? 'Saving…' : 'All changes saved'}
                className={`h-1.5 w-1.5 rounded-full ${syncState === 'error' ? 'bg-amber-400' : syncState === 'saving' ? 'animate-pulse bg-zinc-400' : 'bg-emerald-400'}`}
              />
            )}
          </button>
          {projectId && <SavedAgo at={lastSaved} state={syncState} />}
        </div>

        <div className="absolute bottom-6 left-6 z-20 flex gap-2">
          {activeTab === '2D' && (
            <button
              onClick={() => setBlueprintMode(!blueprintMode)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all ${blueprintMode ? 'bg-blue-600 text-white border border-blue-500 shadow-[0_0_15px_rgba(37,99,235,0.5)]' : 'bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-white'}`}
            >
              <FileText className="w-4 h-4" /> Blueprint Mode
            </button>
          )}
          {activeTab === '3D' && (
            <>
              <button
                onClick={() => setWalkthroughMode(!walkthroughMode)}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all ${walkthroughMode ? 'bg-emerald-600 text-white border border-emerald-500 shadow-[0_0_15px_rgba(16,185,129,0.5)]' : 'bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-white'}`}
              >
                <Eye className="w-4 h-4" /> {walkthroughMode ? 'Exit Walkthrough' : 'First-Person Walkthrough'}
              </button>
              {/* roof: off, flat or pitched; with it on, the rooms get ceilings and warm lights */}
              <div className="flex items-center rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-xs font-semibold">
                <span className="flex items-center gap-1.5 px-2.5 text-zinc-400"><Home className="h-3.5 w-3.5" /> Roof</span>
                {[['none', 'Off'], ['flat', 'Flat'], ['pitched', 'Pitched']].map(([id, label]) => (
                  <button key={id} onClick={() => setRoofStyle(id)}
                    className={`rounded-md px-2.5 py-1.5 transition-colors ${roofStyle === id ? 'bg-zinc-200 text-zinc-950' : 'text-zinc-400 hover:text-white'}`}>
                    {label}
                  </button>
                ))}
              </div>
              <InfoTip id="roof" align="center" />
              {/* night: the sun goes down, every room's lights come on and the windows glow from inside */}
              <button
                onClick={() => { if (timeOfDay >= 19 || timeOfDay < 6) setTimeOfDay(dayTimeRef.current); else { dayTimeRef.current = timeOfDay; setTimeOfDay(21); } }}
                title="See the house at night with the lights on"
                className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-all ${timeOfDay >= 19 || timeOfDay < 6 ? 'bg-indigo-500 text-white border border-indigo-400' : 'bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-white'}`}
              >
                {timeOfDay >= 19 || timeOfDay < 6 ? <><Sun className="w-4 h-4" /> Day</> : <><Moon className="w-4 h-4" /> Night</>}
              </button>
              {(usedFloors > 1 || hasBasement) && !walkthroughMode && (
                <button
                  onClick={() => setStacked(v => !v)}
                  className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all ${stacked ? 'bg-zinc-200 text-zinc-950 border border-zinc-200' : 'bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-white'}`}
                >
                  <Layers className="w-4 h-4" /> {stacked ? `All ${usedFloors + (hasBasement ? 1 : 0)} floors` : `${activeFloor === -1 ? 'Basement' : activeFloor === 1 ? 'Ground floor' : `Floor ${activeFloor}`} only`}
                </button>
              )}
            </>
          )}
        </div>

        <div className={activeTab === '2D' ? 'absolute inset-0' : 'hidden'}>
          <Canvas2D elements={floorElements} drawingMode={drawingMode} setCanvasElements={setFloorElements} blueprintMode={blueprintMode} activeTab={activeTab} smartSnap={smartSnap} onSelectionChange={setSelectedEls} viewKey={`${projectId}-${activeFloor}`} flags={furnitureFlagsOnPlan} />
        </div>
        {/* mounted only while visible: a WebGL canvas created inside a display:none box stays blank after it is shown */}
        {activeTab === '3D' && (
          <div className="absolute inset-0">
            <Canvas3D 
              elements={stacked || walkthroughMode ? canvasElements : floorElements}   // the walk covers every floor 
              timeOfDay={timeOfDay} 
              onPaint={handlePaintWall} 
              walkthroughMode={walkthroughMode}
              roofStyle={roofStyle}
              facade={projectFacade}
              garden={garden3D}
            />
          </div>
        )}

        {toolPanel === 'edit' && (
          <EditPanel elements={canvasElements} setElements={(els) => setCanvasElements(cleanElements(els))} selected={selectedEls}
            floor={activeFloor} apiUrl={API_URL} onExterior={(patch) => saveFacade({ ...DEFAULT_FACADE, ...(projectFacade || {}), ...patch })}
            onClose={() => setToolPanel(null)} />
        )}
        {activeTab === '2D' && toolPanel === 'rooms' && (
          <RoomsPanel elements={canvasElements} setElements={setCanvasElements} onClose={() => setToolPanel(null)} />
        )}
        {activeTab === '2D' && toolPanel === 'detect' && (
          <AutoDetectPanel elements={floorElements} setElements={setFloorElements} onClose={() => setToolPanel(null)} />
        )}
        {activeTab === '2D' && toolPanel === 'layout' && (
          <AiLayoutPanel elements={canvasElements} setElements={setCanvasElements} onClose={() => setToolPanel(null)} apiUrl={API_URL} />
        )}
        {activeTab === '2D' && toolPanel === 'concept' && (
          <ConceptVizPanel elements={canvasElements} projectId={projectId} onClose={() => setToolPanel(null)} apiUrl={API_URL} />
        )}

        {activeTab === '2D' && showFurnitureCatalog && <FurniturePicker onClose={() => setShowFurnitureCatalog(false)} />}

        {activeTab === '3D' && !walkthroughMode && (
          <FinishesPanel elements={canvasElements} floor={activeFloor} brush={selectedMaterial} setBrush={setSelectedMaterial}
            onPaintAll={handlePaintAllWalls} onPaintRoom={handlePaintRoomWalls} onSetCeiling={handleSetCeiling} onSetFlooring={handleSetFlooring} onSetWindows={handleSetWindows}
            roofOff={roofStyle === 'none'} hidden={!!toolPanel}
            onWalk={() => { if (roofStyle === 'none') setRoofStyle('flat'); setWalkthroughMode(true); }} />
        )}

        {loadError && (
          <div className="absolute inset-0 z-50 flex items-center justify-center bg-zinc-950/80 backdrop-blur-sm">
            <div className="max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-6 text-center">
              <p className="text-sm text-zinc-200">{loadError}</p>
              <div className="mt-4 flex justify-center gap-2">
                <button onClick={() => window.location.reload()} className="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-zinc-200">Try again</button>
                <Link to="/dashboard" className="rounded-lg bg-zinc-800 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-700">Back to dashboard</Link>
              </div>
            </div>
          </div>
        )}

        {/* AI Copilot */}
        {/* the wrapper is click-through: it is as big as the chat box even when closed, and used to block the panels beneath it */}
        <div className={`absolute bottom-6 right-6 z-40 flex flex-col items-end pointer-events-none ${toolPanel && !chatOpen ? 'hidden' : ''}`}>
          <div className={`mb-4 w-80 bg-zinc-950 border border-zinc-800 rounded-2xl shadow-2xl flex flex-col transition-all origin-bottom-right duration-300 ${
            chatOpen ? 'opacity-100 scale-100 translate-y-0 pointer-events-auto' : 'opacity-0 scale-95 pointer-events-none translate-y-4'
          }`} style={{ height: '400px' }}>
            <div className="p-4 border-b border-zinc-800 bg-zinc-900/50 flex items-center justify-between rounded-t-2xl">
              <div className="flex items-center gap-2 text-indigo-400 font-semibold text-sm">
                <Sparkles className="w-4 h-4" /> AI Architect Copilot
              </div>
              <button onClick={() => setChatOpen(false)} className="text-zinc-500 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            
            <div className="flex-1 overflow-y-auto p-4 space-y-4 custom-scrollbar">
              {chatMessages.map((msg, i) => (
                <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div className={`px-4 py-2 text-sm rounded-2xl max-w-[85%] ${
                    msg.role === 'user' 
                      ? 'bg-indigo-500 text-white rounded-br-sm' 
                      : 'bg-zinc-800 text-zinc-200 rounded-bl-sm'
                  }`}>
                    {msg.content}
                  </div>
                </div>
              ))}
              {isTyping && (
                <div className="flex justify-start">
                  <div className="px-4 py-3 bg-zinc-800 text-zinc-200 rounded-2xl rounded-bl-sm flex items-center gap-1">
                    <div className="w-1.5 h-1.5 bg-zinc-400 rounded-full animate-bounce"></div>
                    <div className="w-1.5 h-1.5 bg-zinc-400 rounded-full animate-bounce" style={{ animationDelay: '0.15s' }}></div>
                    <div className="w-1.5 h-1.5 bg-zinc-400 rounded-full animate-bounce" style={{ animationDelay: '0.3s' }}></div>
                  </div>
                </div>
              )}
            </div>
            
            <form 
              onSubmit={async (e) => {
                e.preventDefault();
                if (!chatInput.trim()) return;
                
                const userMsg = chatInput;
                const newMsgs = [...chatMessages, { role: 'user', content: userMsg }];
                setChatMessages(newMsgs);
                setChatInput('');
                setIsTyping(true);
                
                try {
                  const res = await fetch(`${API_URL}/api/ai/chat`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ message: userMsg, elements: canvasElements })
                  });
                  const data = await res.json();
                  setChatMessages([...newMsgs, { role: 'ai', content: data.reply || "Error connecting to AI." }]);
                } catch (err) {
                  console.error(err);
                  setChatMessages([...newMsgs, { role: 'ai', content: "Network error connecting to Copilot." }]);
                } finally {
                  setIsTyping(false);
                }
              }}
              className="p-3 border-t border-zinc-800 bg-black flex gap-2 rounded-b-2xl"
            >
              <input 
                type="text" 
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask about your layout..."
                className="flex-1 bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500 transition-colors"
              />
              <button type="submit" disabled={!chatInput.trim()} className="bg-white text-black p-2 rounded-lg hover:bg-zinc-200 disabled:opacity-50 disabled:cursor-not-allowed">
                <ChevronRight className="w-5 h-5" />
              </button>
            </form>
          </div>

          <button 
            onClick={() => setChatOpen(!chatOpen)}
            className="pointer-events-auto w-14 h-14 bg-indigo-500 hover:bg-indigo-600 rounded-full flex items-center justify-center text-white shadow-[0_0_20px_rgba(99,102,241,0.5)] transition-transform hover:scale-105 active:scale-95"
          >
            {chatOpen ? <X className="w-6 h-6" /> : <MessageSquare className="w-6 h-6" />}
          </button>
        </div>
      </main>

      {/* Right sidebar: every feature */}
      <FeatureDock open={dockOpen} setOpen={setDockOpen} {...arrangeDock([
          { id: 'walk', icon: Eye, label: 'Walkthrough', desc: 'Walk the rooms at eye level', info: 'walkthrough', active: walkthroughMode && activeTab === '3D',
            onClick: () => { setActiveTab('3D'); setWalkthroughMode(true); } },
          { id: 'immersive', icon: Trees, label: 'Immersive View', desc: 'The house on its street', info: 'immersive',
            onClick: () => flushSave(projectId ? `/immersive?projectId=${projectId}` : '/immersive') },
          { id: 'ar', icon: Smartphone, label: 'View in AR', desc: 'The house on your phone camera, model or life size', disabled: !projectId,
            onClick: () => flushSave(`/ar?projectId=${projectId}`) },
          { id: 'video', icon: Clapperboard, label: 'Video tour', desc: 'A film of the house to send', disabled: !canvasElements.some(e => e.type === 'room'),
            onClick: () => setVideoOpen(true) },
          { id: 'facade', icon: Home, label: 'Front elevation', desc: 'Exterior paint, cladding, roof, gate and lights', disabled: !canvasElements.some(e => e.type === 'room'),
            onClick: () => setFacadeOpen(true) },
          { id: 'designer', icon: Sofa, label: 'Room Designer', desc: 'Furnish a room yourself', disabled: !projectId,
            onClick: () => flushSave(`/room-designer?projectId=${projectId}`) },
          { id: 'overview', icon: Play, label: 'Overview', desc: 'A presentation of the whole house', info: 'overview', disabled: !projectId,
            onClick: () => flushSave(`/overview?projectId=${projectId}`) },
          { id: 'style', icon: Palette, label: 'Design my house', desc: 'A whole interior style in one click', accent: true, disabled: !canvasElements.some(e => e.type === 'room'),
            onClick: () => setStyleOpen(true) },
          { id: 'plotmap', icon: MapPin, label: 'Plot from map', desc: 'Mark the plot on the map: size, facing, north, neighbours', disabled: !projectId,
            onClick: () => setMapOpen(true) },
          { id: 'photo', icon: ImagePlus, label: 'Match a photo', desc: 'Paint, floor and accents from a room you love', accent: true, disabled: !canvasElements.some(e => e.type === 'room'),
            onClick: () => setPhotoOpen(true) },
          { id: 'scan', icon: ScanLine, label: 'Scan a material', desc: 'Photograph wood, marble, stone or tile and lay it on the house', accent: true,
            disabled: !canvasElements.some(e => e.type === 'room'), onClick: () => setScanOpen(true) },
          { id: 'compare', icon: Columns3, label: 'Compare options', desc: 'Versions side by side; the client votes', disabled: !projectId,
            onClick: () => setCompareOpen(true) },
          { id: 'garden', icon: Trees, label: 'Garden & landscape', desc: 'Drive, lawn, trees, kitchen garden and planting round the house, costed',
            disabled: !canvasElements.some(e => e.type === 'room'), onClick: () => setGardenOpen(true) },
          { id: 'basement', icon: ArrowDownToLine, label: 'Basement', desc: 'Parking down a ramp or car lift, a stair and rooms below', active: toolPanel === 'basement',
            disabled: !canvasElements.some(e => e.type === 'room' && (e.floor || 1) === 1), onClick: () => setToolPanel(t => (t === 'basement' ? null : 'basement')) },
          ...(projectSite?.building ? [{ id: 'building', icon: Building2, label: 'The building', desc: 'Flats, floor area ratio, parking and the rules', active: toolPanel === 'building',
            onClick: () => setToolPanel(t => (t === 'building' ? null : 'building')) }] : []),
          { id: 'fitted', icon: ChefHat, label: 'Kitchen & wardrobes', desc: 'Modular kitchen and fitted wardrobes', disabled: !canvasElements.some(e => e.type === 'room'),
            onClick: () => setFittedOpen(true) },
          { id: 'import', icon: FileUp, label: 'Import plan', desc: 'Trace a drawing into this floor',
            onClick: () => setImportOpen(true) },
          { id: 'render', icon: Sparkles, label: isCapturingForRender ? 'Opening…' : 'Photo Render', desc: 'Every room as a photo', info: 'render', accent: true,
            onClick: handleOpenRenderStudio },
          { id: 'services', icon: Zap, label: 'Electrical & plumbing', desc: 'Light, power and water points', active: toolPanel === 'services',
            onClick: () => setToolPanel(t => (t === 'services' ? null : 'services')) },
          { id: 'comfort', icon: Sun, label: 'Daylight & comfort', desc: 'Light, sun, heat and air in every room', active: toolPanel === 'comfort',
            onClick: () => setToolPanel(t => (t === 'comfort' ? null : 'comfort')) },
          { id: 'solar', icon: SunMedium, label: 'Solar & rainwater', desc: 'Rooftop solar, subsidy and payback; rainwater tank and pits', active: toolPanel === 'solar',
            disabled: !canvasElements.some(e => e.type === 'room'), onClick: () => setToolPanel(t => (t === 'solar' ? null : 'solar')) },
          { id: 'future', icon: ArrowUpFromLine, label: 'Future floor', desc: 'What it costs to be ready to add a floor later', active: toolPanel === 'future', disabled: !canvasElements.some(e => e.type === 'room'), onClick: () => setToolPanel(t => (t === 'future' ? null : 'future')) },
          { id: 'notes', icon: StickyNote, label: 'Project notes', desc: projectNotes ? projectNotes.split('\n')[0].slice(0, 60) : 'Client wishes, site details, things to remember', active: toolPanel === 'notes',
            disabled: !projectId, onClick: () => setToolPanel(t => (t === 'notes' ? null : 'notes')) },
          { id: 'furniture', icon: Sofa, label: 'Furniture', desc: 'Furnish every room, and check each piece fits and can be used', active: toolPanel === 'furniture',
            disabled: !canvasElements.some(e => e.type === 'room'), onClick: () => setToolPanel(t => (t === 'furniture' ? null : 'furniture')) },
          { id: 'access', icon: Accessibility, label: 'Accessibility', desc: 'Step-free entry, door widths, a ground-floor bedroom', active: toolPanel === 'access', disabled: !canvasElements.some(e => e.type === 'room'), onClick: () => setToolPanel(t => (t === 'access' ? null : 'access')) },
          { id: 'quake', icon: Activity, label: 'Earthquake & wind', desc: 'Seismic zone, wind speed and what the plan needs', active: toolPanel === 'quake', disabled: !canvasElements.some(e => e.type === 'room'), onClick: () => setToolPanel(t => (t === 'quake' ? null : 'quake')) },
          { id: 'vastu', icon: Compass, label: 'Vastu check', desc: 'The plan against Vastu guidelines', active: toolPanel === 'vastu',
            onClick: () => setToolPanel(t => (t === 'vastu' ? null : 'vastu')) },
          { id: 'budget', icon: Wallet, label: 'Budget Advisor', desc: 'Find where to cut back', info: 'budget', accent: true, active: toolPanel === 'budget',
            onClick: () => setToolPanel(t => (t === 'budget' ? null : 'budget')) },
          { id: 'cost', icon: Calculator, label: 'Cost takeoff', desc: `${money(costData.total)} estimated`, onClick: () => setShowCostModal(true) },
          { id: 'loan', icon: Landmark, label: 'Home loan & EMI', desc: 'Monthly EMI, what a bank would lend, payments while it is built', active: toolPanel === 'loan',
            disabled: !canvasElements.some(e => e.type === 'room'), onClick: () => setToolPanel(t => (t === 'loan' ? null : 'loan')) },
          { id: 'trades', icon: Hammer, label: 'Lists for each trade', desc: 'Mason, carpenter, electrician, plumber, painter, tiler', active: toolPanel === 'trades', disabled: !canvasElements.some(e => e.type === 'room'), onClick: () => setToolPanel(t => (t === 'trades' ? null : 'trades')) },
          { id: 'quote', icon: FileSearch, label: 'Check a quote', desc: "A contractor's quote against this house's estimate", active: toolPanel === 'quote',
            disabled: !canvasElements.some(e => e.type === 'room'), onClick: () => setToolPanel(t => (t === 'quote' ? null : 'quote')) },
          { id: 'shop', icon: ShoppingBag, label: 'Shopping list', desc: 'Every piece to buy, room by room, with shop links', active: toolPanel === 'shop',
            disabled: !canvasElements.some(e => typeof e.type === 'string' && e.type.startsWith('furniture_')), onClick: () => setToolPanel(t => (t === 'shop' ? null : 'shop')) },
          { id: 'tracker', icon: ListChecks, label: 'Construction tracker', desc: 'Phases, spend against the estimate, site photos', disabled: !projectId,
            onClick: () => flushSave(`/tracker?projectId=${projectId}`) },
          { id: 'materials', icon: HardHat, label: 'Materials & schedule', desc: 'Cement, steel, bricks… and a build timeline', active: toolPanel === 'materials',
            onClick: () => setToolPanel(t => (t === 'materials' ? null : 'materials')) },
          { id: 'share', icon: Share2, label: 'Share with client', desc: 'View-only link, comments, approval', active: toolPanel === 'share',
            onClick: () => setToolPanel(t => (t === 'share' ? null : 'share')) },
          { id: 'rules', icon: ShieldCheck, label: 'Building rules', desc: 'Room sizes, light and plot limits', active: toolPanel === 'rules',
            onClick: () => setToolPanel(t => (t === 'rules' ? null : 'rules')) },
          { id: 'brochure', icon: BookOpen, label: exporting === 'brochure' ? 'Making brochure…' : 'Client brochure (PDF)', desc: 'Renders, plans, finishes, cost, EMI, approval and choices',
            disabled: !!exporting || !canvasElements.some(e => e.type === 'room'), onClick: exportBrochure },
          { id: 'sheet', icon: Ruler, label: exporting === 'sheet' ? 'Drawing set…' : 'Drawing set (PDF)',
            desc: 'Plans, site plan, elevations, section and schedules, A3', disabled: !!exporting, onClick: exportPlanSheet },
          { id: 'dxf', icon: PenLine, label: exporting === 'dxf' ? 'Exporting…' : 'CAD drawing (DXF)',
            desc: `${activeFloor === 1 ? 'Ground floor' : `Floor ${activeFloor}`} for AutoCAD and other CAD apps`, disabled: !!exporting,
            onClick: exportDxf },
          { id: 'finishes', icon: ClipboardList, label: 'Finish schedule (PDF)', desc: 'Room by room: paints, floors, ceilings, curtains, furniture',
            onClick: () => import('../utils/finishSchedule').then(m => m.downloadFinishSchedule(canvasElements, { project: projectName || 'House' })) },
          { id: 'pdf', icon: FileText, label: isGeneratingPDF ? 'Building PDF…' : 'PDF Report', desc: 'Plan, costs and notes', disabled: isGeneratingPDF,
            onClick: generatePDFReport },
      ], dockStage)} />

      {/* Cost Takeoff Modal */}
      {showCostModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-zinc-950 border border-zinc-800 rounded-2xl w-full max-w-md p-6 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-start justify-between mb-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-emerald-500/10 flex items-center justify-center">
                  <Calculator className="w-5 h-5 text-emerald-500" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-white">Cost Breakdown</h3>
                  <p className="text-xs text-zinc-400">Live Bill of Quantities</p>
                </div>
              </div>
              <button onClick={() => setShowCostModal(false)} className="text-zinc-500 hover:text-white transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="bg-zinc-900 rounded-lg p-4 max-h-60 overflow-y-auto custom-scrollbar">
              {costData.breakdown.length === 0 ? (
                <p className="text-zinc-500 text-sm text-center py-4">No elements added to the design yet.</p>
              ) : (
                <table className="w-full text-sm text-left text-zinc-300">
                  <thead className="text-xs text-zinc-500 uppercase border-b border-zinc-800">
                    <tr>
                      <th className="pb-2 font-medium">Element</th>
                      <th className="pb-2 font-medium text-right">Qty</th>
                      <th className="pb-2 font-medium text-right">Cost</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/50">
                    {costData.breakdown.map((item, idx) => (
                      <tr key={idx}>
                        <td className="py-3 font-medium text-zinc-200">{item.type}</td>
                        <td className="py-3 text-right text-zinc-400">{item.qty}</td>
                        <td className="py-3 text-right text-emerald-400 font-mono">{money(item.cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            
            <div className="mt-4 pt-4 border-t border-zinc-800 flex justify-between items-center">
              <span className="text-zinc-400 text-sm font-medium">Total Estimated Cost</span>
              <span className="text-2xl font-bold text-white tracking-tight">{money(costData.total)}</span>
            </div>
            
            <button 
              onClick={() => setShowCostModal(false)}
              className="w-full mt-6 py-3 rounded-xl bg-white text-black font-semibold hover:bg-zinc-200 transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Compliance Modal */}
      {complianceResult && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-zinc-950 border border-zinc-800 rounded-2xl w-full max-w-md p-6 shadow-2xl animate-in zoom-in-95 duration-200">
            <div className="flex items-start justify-between mb-6">
              <div className="flex items-center gap-3">
                {complianceResult.status === 'success' ? (
                  <div className="w-10 h-10 rounded-full bg-emerald-500/10 flex items-center justify-center">
                    <CheckCircle className="w-5 h-5 text-emerald-500" />
                  </div>
                ) : complianceResult.status === 'loading' ? (
                  <div className="w-10 h-10 rounded-full bg-indigo-500/10 flex items-center justify-center">
                    <div className="w-5 h-5 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
                  </div>
                ) : (
                  <div className="w-10 h-10 rounded-full bg-red-500/10 flex items-center justify-center">
                    <AlertTriangle className="w-5 h-5 text-red-500" />
                  </div>
                )}
                <div>
                  <h3 className="text-lg font-bold text-white">AI Inspector</h3>
                  <p className="text-xs text-zinc-400">
                    {complianceResult.status === 'success' ? 'Compliance Check Passed' : complianceResult.status === 'loading' ? 'Analyzing...' : 'Issues Found'}
                  </p>
                </div>
              </div>
              <button onClick={() => setComplianceResult(null)} className="text-zinc-500 hover:text-white transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="bg-zinc-900 rounded-lg p-4 max-h-60 overflow-y-auto custom-scrollbar">
              <ul className="space-y-3">
                {complianceResult.messages.map((msg, idx) => (
                  <li key={idx} className="flex gap-2 text-sm text-zinc-300">
                    <span className="text-zinc-600 mt-0.5">•</span>
                    <span>{msg}</span>
                  </li>
                ))}
              </ul>
            </div>
            
            <button 
              onClick={() => setComplianceResult(null)}
              className="w-full mt-6 py-3 rounded-xl bg-white text-black font-semibold hover:bg-zinc-200 transition-colors"
            >
              Acknowledge
            </button>
          </div>
        </div>
      )}
      {fittedOpen && <FittedModal elements={canvasElements} onApply={(next) => setCanvasElements(next)} onClose={() => setFittedOpen(false)} />}
      {styleOpen && <DesignStyleModal elements={canvasElements} onApply={(next) => setCanvasElements(next)} onClose={() => setStyleOpen(false)}
        onSee={() => { setStyleOpen(false); setActiveTab('3D'); if (roofStyle === 'none') setRoofStyle('flat'); }} />}
      {videoOpen && <VideoTour projectId={projectId} elements={canvasElements} projectName={projectName} facade={projectFacade} onClose={() => setVideoOpen(false)} />}
      {compareOpen && <CompareOptions projectId={projectId} apiUrl={API_URL} elements={canvasElements} site={{ ...(projectSite || {}), north: northOf() }}
        onUse={(els) => { setCanvasElements(cleanElements(els)); setActiveFloor(1); }} onClose={() => setCompareOpen(false)} />}
      {tourOpen && canvasElements.some(e => e.type === 'room') && (
        <StudioTour demo={searchParams.get('tour') === '1'} onClose={() => setTourOpen(false)} actions={{
          show3D: () => { setActiveTab('3D'); setToolPanel(null); },
          edit: () => { setActiveTab('2D'); setToolPanel('edit'); },
          cost: () => setShowCostModal(true),
          share: () => setToolPanel('share'),
        }} />
      )}
      {mapOpen && <PlotMap site={projectSite} front={frontOf(canvasElements).side} onClose={() => setMapOpen(false)}
        onSave={async (site) => {
          if (!projectId) throw new Error('Save the project first.');
          const res = await fetch(`${API_URL}/api/projects/${projectId}/site`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: JSON.stringify({ site }) });
          if (!res.ok) throw new Error(`Couldn't save the plot (${res.status}).`);
          setProjectSite(site);
          // north from the map now leads Vastu, daylight, solar and the drawings
          try { localStorage.setItem(`vastu_north_${projectId}`, site.north); localStorage.setItem('comfort_city', site.city); } catch { /* private mode */ }
        }} />}
      {scanOpen && <MaterialScan projectId={projectId} apiUrl={API_URL} elements={canvasElements} setElements={(els) => setCanvasElements(cleanElements(els))}
        materials={projectMaterials} setMaterials={setProjectMaterials} onClose={() => setScanOpen(false)} />}
      {gardenOpen && <LandscapePanel elements={canvasElements} site={projectSite} onClose={() => setGardenOpen(false)}
        onSave={projectId ? async (landscape) => {
          const site = { ...(projectSite || {}), landscape };
          const res = await fetch(`${API_URL}/api/projects/${projectId}/site`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, body: JSON.stringify({ site }) });
          if (!res.ok) throw new Error(`Couldn't save (${res.status}).`);
          setProjectSite(site);
        } : null} />}
      {photoOpen && <PhotoMatch elements={canvasElements} setElements={(els) => setCanvasElements(cleanElements(els))} onClose={() => setPhotoOpen(false)} />}
      {facadeOpen && <FacadeModal elements={canvasElements} facade={projectFacade} onClose={() => setFacadeOpen(false)}
        onSave={saveFacade} />}
      {importOpen && <ImportPlanModal onClose={() => setImportOpen(false)} mode="replace"
        floorLabel={activeFloor === 1 ? 'the ground floor' : `floor ${activeFloor}`}
        onAccept={async ({ elements }) => {
          setFloorElements(cleanElements(elements));     // one undo step, like any other edit
          setActiveTab('2D');
          return projectId;
        }}
        onFinished={() => setImportOpen(false)} />}
    </div>
  );
}

/** "Saved · 12 s ago" beside the Save button, so people can see their work is kept. */
function SavedAgo({ at, state }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 5000); return () => clearInterval(t); }, []);
  if (state === 'saving') return <span className="whitespace-nowrap pr-2 text-[10px] text-zinc-400">Saving…</span>;
  if (state === 'error') return <span className="whitespace-nowrap pr-2 text-[10px] text-amber-300" title="Kept in this browser; sent when the server answers">Not synced yet</span>;
  if (!at) return <span className="whitespace-nowrap pr-2 text-[10px] text-zinc-500">All changes saved</span>;
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  const ago = s < 5 ? 'just now' : s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return <span className="whitespace-nowrap pr-2 text-[10px] text-zinc-500" title={new Date(at).toLocaleString()}>Saved · {ago}</span>;
}
