import { useState, useRef, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Plus, LayoutDashboard, Settings, LogOut, Clock, MoreVertical,
  Layout, Trash2, Copy, FileText, Edit2, Eye,
  Globe, User, CheckCircle, Sparkles, X, Download,
  Check, ArrowRight, Search, Images, Play, FileUp,
  Sparkles as DemoIcon,
} from 'lucide-react';
import PhotoGallery from './PhotoGallery';
import ImportPlanModal from './ImportPlanModal';
import Mark from './Mark';
import { formatArea, formatMoney, CURRENCY } from '../utils/units';

// a small drawing of a project's ground floor for its card
function PlanThumb({ elements }) {
  const rooms = (elements || []).filter(e => e && e.type === 'room' && (e.floor || 1) === 1);
  if (!rooms.length) {
    return <div className="relative z-10 flex h-full items-center justify-center font-mono text-[10px] tracking-[0.2em] text-zinc-600">EMPTY SHEET</div>;
  }
  const x0 = Math.min(...rooms.map(r => r.left)), y0 = Math.min(...rooms.map(r => r.top - r.height / 2));
  const x1 = Math.max(...rooms.map(r => r.left + r.width)), y1 = Math.max(...rooms.map(r => r.top + r.height / 2));
  const pad = Math.max(x1 - x0, y1 - y0) * 0.08;
  return (
    <svg className="relative z-10 h-full w-full p-3" viewBox={`${x0 - pad} ${y0 - pad} ${x1 - x0 + pad * 2} ${y1 - y0 + pad * 2}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {rooms.map((r, i) => (
        <rect key={i} x={r.left} y={r.top - r.height / 2} width={r.width} height={r.height}
          fill={['living', 'dining', 'lounge'].includes(r.kind) ? 'rgba(200,121,74,0.14)' : 'rgba(231,226,217,0.04)'}
          stroke="#e7e2d9" strokeWidth={Math.max(x1 - x0, y1 - y0) / 160} />
      ))}
    </svg>
  );
}

// a plan's floor area in m², from its rooms
const projectArea = (p) => (p?.elements_data || []).filter(e => e && e.type === 'room')
  .reduce((s, r) => s + (Number(r.area) || 0), 0);

// reports saved from the Studio record their currency; the built-in samples are in US dollars
const reportMoney = (report, amount) => {
  const c = report?.currency && CURRENCY[report.currency];
  return c ? `${c.symbol}${Math.round(amount || 0).toLocaleString(c.locale)}` : formatMoney(amount);
};

// shown until the first report is made in the Studio, and marked as samples
const DEFAULT_REPORTS = [
  {
    id: 'rep_1',
    sample: true,
    name: "Skyline Villa: plan and costs",
    projectName: "Skyline Villa",
    date: "Oct 18, 2026",
    buildingType: "Luxury Residential",
    totalCost: 48500,
    narrative: "A single-storey villa with the main bedroom facing south. The estimate below counts walls, glazing, doors and floor finishes at standard rates.",
    breakdown: [
      { type: "EXTERIOR WALLS", qty: "64.5m", cost: 15480 },
      { type: "INTERIOR PARTITIONS", qty: "42.0m", cost: 8400 },
      { type: "TEMPERED GLAZING (WINDOWS)", qty: "6 units", cost: 7200 },
      { type: "ARCHITECTURAL DOORS", qty: "5 units", cost: 4200 },
      { type: "HARDWOOD SLAB FLOORING", qty: "185 sq m", cost: 13220 }
    ]
  },
  {
    id: 'rep_2',
    sample: true,
    name: "Modern 3-BHK: material costs",
    projectName: "3-BHK Modern Villa",
    date: "Oct 15, 2026",
    buildingType: "Contemporary Single-Family",
    totalCost: 36200,
    narrative: "Three bedrooms with their own bathrooms, an open living and dining space, and a central hall. Quantities are measured from the plan.",
    breakdown: [
      { type: "BRICK & PLASTER WALLS", qty: "52.0m", cost: 12480 },
      { type: "SOLID CORE TIMBER DOORS", qty: "6 units", cost: 5100 },
      { type: "DOUBLE-PANE LOW-E WINDOWS", qty: "7 units", cost: 8400 },
      { type: "CERAMIC & MARBLE FINISHES", qty: "120 sq m", cost: 10220 }
    ]
  },
  {
    id: 'rep_3',
    sample: true,
    name: "Urban Penthouse: plan and costs",
    projectName: "Urban Penthouse",
    date: "Oct 12, 2026",
    buildingType: "Commercial / Residential Loft",
    totalCost: 59000,
    narrative: "A top-floor loft with a glazed living room. The estimate covers the curtain walls, board walls, entrance doors and a micro-cement floor.",
    breakdown: [
      { type: "STEEL FRAME CURTAIN WALLS", qty: "38.0m", cost: 22800 },
      { type: "CONCRETE BOARD WALLS", qty: "34.0m", cost: 10200 },
      { type: "PIVOT ENTRANCE DOORS", qty: "3 units", cost: 6000 },
      { type: "MICRO-CEMENT FLOOR SLABS", qty: "160 sq m", cost: 20000 }
    ]
  }
];

// the email the account signed in with, read from the login token
const signedInEmail = () => {
  try {
    const part = (localStorage.getItem('token') || '').split('.')[1];
    return part ? JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))).sub || '' : '';
  } catch { return ''; }
};

// the top of each dashboard page: a small kicker, the page title and an optional line under it
function PageHeader({ kicker, title, children, actions }) {
  return (
    <header className="sticky top-0 z-20 flex items-end justify-between gap-6 overflow-hidden border-b border-zinc-800/80 bg-zinc-950/90 px-10 pt-8 pb-6 backdrop-blur-xl">
      <div className="pointer-events-none absolute -left-20 -top-24 h-56 w-[520px] rounded-full bg-indigo-500/[0.07] blur-3xl" />
      <div className="relative">
        <p className="label-caps">{kicker}</p>
        <h1 className="font-display mt-2 text-3xl font-semibold text-zinc-100">{title}</h1>
        {children && <p className="mt-1.5 max-w-xl text-sm text-zinc-400">{children}</p>}
      </div>
      {actions && <div className="relative flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}

// a section of the Settings page
function SettingsSection({ icon: Icon, title, children }) {
  return (
    <section>
      <h2 className="font-display mb-3 flex items-center gap-2 text-lg font-semibold text-white"><Icon className="h-4 w-4 text-zinc-500" /> {title}</h2>
      <div className="rounded-2xl border border-zinc-800 bg-zinc-950 p-6">{children}</div>
    </section>
  );
}


export default function Dashboard() {
  const navigate = useNavigate();
  
  const [projects, setProjects] = useState([]);
  const [importOpen, setImportOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('projects'); // 'projects', 'reports', 'photos', 'settings'
  const [searchQuery, setSearchQuery] = useState('');
  const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';

  // Toast Feedback State
  const [toastMessage, setToastMessage] = useState(null);
  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Fetch Projects from backend
  const fetchProjects = async () => {
    const token = localStorage.getItem('token');
    if (!token) { navigate('/auth'); return; }
    try {
      const res = await fetch(`${API_URL}/api/projects`, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.status === 401) {
        // expired login, or an account that no longer exists
        localStorage.removeItem('token');
        navigate('/auth');
        return;
      }
      if (!res.ok) throw new Error(`server answered ${res.status}`);
      setProjects(await res.json());
    } catch (e) {
      console.error("Failed to load projects", e);
      showToast("Couldn't load your projects. The server may be waking up; refresh in a few seconds.");
    }
  };

  useEffect(() => {
    fetchProjects();
  }, []);

  const [photoCount, setPhotoCount] = useState(null);
  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) return;
    fetch(`${API_URL}/api/photos`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : []))
      .then(list => setPhotoCount(list.length))
      .catch(() => setPhotoCount(0));
  }, [API_URL]);

  const [activeMenu, setActiveMenu] = useState(null);
  const menuRef = useRef(null);

  // Settings State
  const [settings, setSettings] = useState({
    measurement: localStorage.getItem('pref_measurement') || 'imperial',
    currency: localStorage.getItem('pref_currency') || 'INR'
  });
  const [saveSettingsSuccess, setSaveSettingsSuccess] = useState(false);

  const handleSaveSettings = () => {
    localStorage.setItem('pref_measurement', settings.measurement);
    localStorage.setItem('pref_currency', settings.currency);
    setSaveSettingsSuccess(true);
    setTimeout(() => setSaveSettingsSuccess(false), 2000);
    showToast("Settings saved.");
  };

  // Close menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setActiveMenu(null);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Permanent Delete Project (Server + LocalStorage + UI State)
  const handleDelete = async (id, e) => {
    e.stopPropagation();
    setActiveMenu(null);

    // 1. Optimistic state update
    setProjects(prev => prev.filter(p => p.id !== id));

    // 2. Clear cached local storage keys
    try {
      localStorage.removeItem(`archetech_project_${id}`);
      localStorage.removeItem(`archetech_draft_${id}`);
    } catch { /* private mode */ }

    // 3. Delete on backend database
    const token = localStorage.getItem('token');
    if (token) {
      try {
        const res = await fetch(`${API_URL}/api/projects/${id}`, {
          method: 'DELETE',
          headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
          showToast("Project deleted.");
        } else {
          console.error("Failed to delete project on backend");
          fetchProjects(); // Revert on failure
        }
      } catch (err) {
        console.error("Error deleting project", err);
        fetchProjects();
      }
    }
  };

  // Duplicate Project
  // a finished sample house to explore: plan, plot, solar, options and a scanned material, copied into the account
  const [demoBusy, setDemoBusy] = useState(false);
  const openDemo = async () => {
    setDemoBusy(true);
    try {
      const res = await fetch(`${API_URL}/api/projects/demo`, { method: 'POST', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
      if (res.status === 401) { navigate('/auth'); return; }
      if (!res.ok) throw new Error(`The server answered ${res.status}.`);
      const p = await res.json();
      try { localStorage.removeItem(`archetech_tour_${p.id}`); } catch { /* private mode */ }
      navigate(`/studio?projectId=${p.id}&tour=1`);
    } catch (e) {
      showToast(`Couldn't open the demo house: ${e.message}`);
    } finally { setDemoBusy(false); }
  };

  const handleDuplicate = async (id, e) => {
    e.stopPropagation();
    setActiveMenu(null);
    const token = localStorage.getItem('token');
    if (!token) return;

    try {
      const res = await fetch(`${API_URL}/api/projects/${id}/duplicate`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (res.ok) {
        const duplicated = await res.json();
        setProjects(prev => [duplicated, ...prev]);
        showToast(`Duplicated "${duplicated.name}"`);
      } else {
        // Fallback: copy in local storage if backend duplicate endpoint is unavailable
        const orig = projects.find(p => p.id === id);
        if (orig) {
          const createRes = await fetch(`${API_URL}/api/projects`, {
            method: 'POST',
            headers: { 
              'Authorization': `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              name: `${orig.name} (Copy)`,
              elements_data: orig.elements_data || []
            })
          });
          if (createRes.ok) {
            const newProj = await createRes.json();
            setProjects(prev => [newProj, ...prev]);
            showToast(`Duplicated "${newProj.name}"`);
          }
        }
      }
    } catch (err) {
      console.error("Duplicate failed", err);
    }
  };

  const handleSignOut = () => {
    localStorage.removeItem('token');
    navigate('/');
  };

  // =========================================================
  // REPORTS REPOSITORY STATE & MODALS
  // =========================================================
  const [reports, setReports] = useState(() => {
    try {
      const saved = localStorage.getItem('archetech_saved_reports');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch { /* private mode */ }
    return DEFAULT_REPORTS;
  });

  const saveReportsToStorage = (updatedReports) => {
    setReports(updatedReports);
    try {
      localStorage.setItem('archetech_saved_reports', JSON.stringify(updatedReports));
    } catch { /* private mode */ }
  };

  // Selected Report for View Modal
  const [viewingReport, setViewingReport] = useState(null);

  // Selected Report for Edit Modal
  const [editingReport, setEditingReport] = useState(null);
  const [editFormData, setEditFormData] = useState({ name: '', buildingType: '', narrative: '' });

  // Open Edit Modal
  const openEditReport = (report, e) => {
    e.stopPropagation();
    setEditingReport(report);
    setEditFormData({
      name: report.name,
      buildingType: report.buildingType || 'Residential',
      narrative: report.narrative || ''
    });
  };

  // Save Edit Changes
  const handleSaveReportEdit = () => {
    if (!editingReport) return;
    const updated = reports.map(r => {
      if (r.id === editingReport.id) {
        return {
          ...r,
          name: editFormData.name.trim() || r.name,
          buildingType: editFormData.buildingType,
          narrative: editFormData.narrative
        };
      }
      return r;
    });
    saveReportsToStorage(updated);
    setEditingReport(null);
    showToast("Report updated.");
  };

  // Delete Report
  const handleDeleteReport = (id, e) => {
    e.stopPropagation();
    const updated = reports.filter(r => r.id !== id);
    saveReportsToStorage(updated);
    showToast("Report deleted.");
  };


  // Download PDF directly from Report Record
  const handleDownloadReportPDF = async (report) => {
    try {
      const { default: jsPDF } = await import('jspdf');
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(22);
      pdf.setTextColor(40, 40, 40);
      pdf.text("Arch-E-Tech", 20, 20);
      
      pdf.setFontSize(15);
      pdf.setTextColor(90, 90, 90);
      pdf.text(report.name, 20, 30);
      
      pdf.setLineWidth(0.5);
      pdf.setDrawColor(200, 200, 200);
      pdf.line(20, 35, 190, 35);

      pdf.setFontSize(10);
      pdf.setTextColor(120, 120, 120);
      pdf.text(`${report.date}   |   ${report.buildingType || 'Residential'}${report.projectName ? `   |   ${report.projectName}` : ''}`, 20, 43);

      pdf.setFontSize(13);
      pdf.setFont("helvetica", "bold");
      pdf.setTextColor(40, 40, 40);
      pdf.text("Summary", 20, 56);

      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(10);
      pdf.setTextColor(70, 70, 70);
      const splitText = pdf.splitTextToSize(report.narrative || "No summary was written for this report.", 170);
      pdf.text(splitText, 20, 64);

      if (report.breakdown && report.breakdown.length > 0) {
        let curY = 110;
        pdf.setFont("helvetica", "bold");
        pdf.setFontSize(13);
        pdf.setTextColor(40, 40, 40);
        pdf.text("Cost breakdown", 20, curY);

        curY += 8;
        pdf.setFontSize(9);
        pdf.setFont("helvetica", "bold");
        pdf.setTextColor(100, 100, 100);
        pdf.text("ITEM", 20, curY);
        pdf.text("QUANTITY", 120, curY);
        pdf.text("ESTIMATED COST", 160, curY);

        curY += 3;
        pdf.line(20, curY, 190, curY);

        curY += 6;
        pdf.setFont("helvetica", "normal");
        pdf.setTextColor(60, 60, 60);
        report.breakdown.forEach(item => {
          pdf.text(item.type, 20, curY);
          pdf.text(item.qty, 120, curY);
          pdf.text(reportMoney(report, item.cost).replace('₹', 'Rs ').replace('€', 'EUR '), 160, curY);
          curY += 7;
        });

        if (report.totalCost) {
          curY += 4;
          pdf.line(20, curY, 190, curY);
          curY += 7;
          pdf.setFont("helvetica", "bold");
          pdf.text("ESTIMATED TOTAL", 20, curY);
          pdf.text(reportMoney(report, report.totalCost).replace('₹', 'Rs ').replace('€', 'EUR '), 160, curY);
        }
      }

      pdf.setFontSize(8);
      pdf.setTextColor(150, 150, 150);
      pdf.text(`Made with Arch-E-Tech • ${new Date().toLocaleDateString()}. Costs are estimates at standard rates.`, 20, 285);

      pdf.save(`${report.name.replace(/\s+/g, '-')}.pdf`);
      showToast("PDF downloaded.");
    } catch (e) {
      console.error("PDF generation failed", e);
      showToast("Couldn't make the PDF. Check your connection and try again.");
    }
  };

  return (
    <div className="flex h-screen bg-transparent text-zinc-100 font-sans overflow-hidden">
      
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-zinc-900 border border-emerald-500/40 text-emerald-300 px-4 py-2.5 rounded-xl shadow-2xl flex items-center gap-2 text-xs font-semibold animate-in fade-in slide-in-from-bottom-2 duration-200">
          <CheckCircle className="w-4 h-4 text-emerald-400" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Sidebar */}
      <aside className="w-64 border-r border-zinc-800 bg-zinc-950 flex flex-col z-20">
        <div className="p-6 border-b border-zinc-800 flex items-center gap-3 cursor-pointer" onClick={() => navigate('/')}>
          <Mark />
          <span className="font-semibold text-zinc-100 tracking-tight">Arch-E-Tech</span>
        </div>
        <nav className="flex-1 p-4 space-y-1">
          <div 
            onClick={() => setActiveTab('projects')}
            className={`flex items-center gap-3 px-3 py-2.5 rounded-lg font-medium cursor-pointer transition-colors ${
              activeTab === 'projects' ? 'bg-zinc-900 text-white shadow-[inset_2px_0_0_#c8794a,0_0_18px_-8px_rgba(200,121,74,0.5)]' : 'text-zinc-400 hover:text-white hover:bg-zinc-900/50'
            }`}
          >
            <LayoutDashboard className="w-4 h-4" /> Projects
          </div>
          <div 
            onClick={() => setActiveTab('reports')}
            className={`flex items-center gap-3 px-3 py-2.5 rounded-lg font-medium cursor-pointer transition-colors ${
              activeTab === 'reports' ? 'bg-zinc-900 text-white shadow-[inset_2px_0_0_#c8794a,0_0_18px_-8px_rgba(200,121,74,0.5)]' : 'text-zinc-400 hover:text-white hover:bg-zinc-900/50'
            }`}
          >
            <FileText className="w-4 h-4" /> Reports
            {reports.length > 0 && (
              <span className="ml-auto text-[10px] font-bold bg-indigo-500/20 text-indigo-400 px-2 py-0.5 rounded-full border border-indigo-500/30">
                {reports.length}
              </span>
            )}
          </div>
          <div 
            onClick={() => setActiveTab('photos')}
            className={`flex items-center gap-3 px-3 py-2.5 rounded-lg font-medium cursor-pointer transition-colors ${
              activeTab === 'photos' ? 'bg-zinc-900 text-white shadow-[inset_2px_0_0_#c8794a,0_0_18px_-8px_rgba(200,121,74,0.5)]' : 'text-zinc-400 hover:text-white hover:bg-zinc-900/50'
            }`}
          >
            <Images className="w-4 h-4" /> Photos
          </div>
          <div 
            onClick={() => setActiveTab('settings')}
            className={`flex items-center gap-3 px-3 py-2.5 rounded-lg font-medium cursor-pointer transition-colors ${
              activeTab === 'settings' ? 'bg-zinc-900 text-white shadow-[inset_2px_0_0_#c8794a,0_0_18px_-8px_rgba(200,121,74,0.5)]' : 'text-zinc-400 hover:text-white hover:bg-zinc-900/50'
            }`}
          >
            <Settings className="w-4 h-4" /> Settings
          </div>
        </nav>
        <div className="p-4 border-t border-zinc-800">
          <button onClick={handleSignOut} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-900/50 font-medium transition-colors">
            <LogOut className="w-4 h-4" /> Sign out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto" onClick={() => setActiveMenu(null)}>
        
        {/* ========================================================= */}
        {/* PROJECTS TAB                                              */}
        {/* ========================================================= */}
        {activeTab === 'projects' && (
          <>
            <PageHeader kicker="Projects" title="Your homes" actions={<>
              <button onClick={openDemo} disabled={demoBusy} title="A finished sample house to explore every feature" className="btn-secondary px-4 py-2.5 text-sm">
                <DemoIcon className="h-4 w-4" /> {demoBusy ? 'Opening…' : 'Demo house'}
              </button>
              <button onClick={() => setImportOpen(true)} className="btn-secondary px-4 py-2.5 text-sm">
                <FileUp className="h-4 w-4" /> Import plan
              </button>
              <Link to="/new-project" className="btn-primary px-5 shadow-[0_0_24px_-6px_rgba(200,121,74,0.55)]">
                <Plus className="h-4 w-4" /> New project
              </Link>
            </>} />

            {/* the numbers, laid out like a drawing's title block, each saying what it counts */}
            <div className="mx-10 mt-8">
              <p className="label-caps mb-2">At a glance</p>
              <div className="relative grid grid-cols-2 border border-zinc-800 bg-zinc-950 lg:grid-cols-4">
                {/* a thin warm line of light along the top edge */}
                <span className="pointer-events-none absolute inset-x-8 -top-px h-px bg-gradient-to-r from-transparent via-indigo-400/70 to-transparent shadow-[0_0_12px_rgba(200,121,74,0.6)]" />
                {[
                  ['PROJECTS', String(projects.length), 'Homes you have started'],
                  ['FLOOR AREA', formatArea(projects.reduce((s, p) => s + projectArea(p), 0)), 'All rooms, every floor, every project'],
                  ['ROOMS DESIGNED', String(projects.reduce((s, p) => s + (p.elements_data || []).filter(e => e && e.type === 'room').length, 0)), 'Rooms across all your plans'],
                  ['SAVED PHOTOS', photoCount === null ? '—' : String(photoCount), 'Renders kept in your gallery'],
                ].map(([k, v, hint], i) => (
                  <div key={k} className={`px-5 py-4 ${i ? 'border-l' : ''} ${i === 2 ? 'border-l-0 border-t lg:border-l lg:border-t-0' : ''} ${i === 3 ? 'border-t lg:border-t-0' : ''} border-zinc-800`}>
                    <div className="font-mono text-[10px] tracking-[0.2em] text-zinc-500">{k}</div>
                    <div className="mt-1.5 text-2xl font-semibold tracking-tight text-zinc-100">{v}</div>
                    <div className="mt-1 text-[11px] text-zinc-500">{hint}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Search & Filter Toolbar */}
            <div className="px-10 pt-4 pb-2 flex flex-wrap items-center justify-between gap-4">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input 
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search projects"
                  className="w-full bg-zinc-900/80 border border-zinc-800 rounded-xl pl-10 pr-9 py-2.5 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-indigo-500 transition-all"
                />
                {searchQuery && (
                  <button 
                    onClick={() => setSearchQuery('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white p-0.5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-3 text-xs text-zinc-400 font-mono">
                <span className="px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-[11px]">
                  {(() => { const n = projects.filter(p => (p.name || '').toLowerCase().includes(searchQuery.toLowerCase())).length; return `${n} project${n === 1 ? '' : 's'}`; })()}
                </span>
              </div>
            </div>

            {/* Projects Grid */}
            <div className="p-10 pt-4">
              {projects.length === 0 ? (
                <div className="text-center py-20 bg-zinc-900/40 border border-zinc-800/80 rounded-3xl p-8 max-w-lg mx-auto">
                  <Layout className="w-12 h-12 text-zinc-600 mx-auto mb-4" />
                  <h3 className="font-display text-lg font-semibold text-white mb-2">No homes yet</h3>
                  <p className="text-zinc-400 text-xs leading-relaxed mb-6">
                    Describe your house in a sentence and get a plan, 3D model and costs in seconds. Or open the demo house: a finished home with every feature filled in, to look around first.
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    <Link to="/new-project" className="btn-primary px-5 py-2 text-xs">
                      <Plus className="w-4 h-4" /> Design my home
                    </Link>
                    <button onClick={openDemo} disabled={demoBusy} className="btn-secondary px-5 py-2 text-xs">
                      <DemoIcon className="w-4 h-4" /> {demoBusy ? 'Opening…' : 'Explore the demo house'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {projects
                    .filter(p => (p.name || '').toLowerCase().includes(searchQuery.toLowerCase()))
                    .map((project) => (
                    <div 
                      key={project.id} 
                      role="link"
                      tabIndex={0}
                      // the whole card opens the project; buttons and links inside handle their own clicks
                      onClick={(e) => { if (!e.target.closest('a, button')) navigate(`/studio?projectId=${project.id}`); }}
                      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) navigate(`/studio?projectId=${project.id}`); }}
                      className="bg-zinc-900/70 backdrop-blur-md border border-zinc-800/90 rounded-2xl overflow-hidden flex flex-col justify-between hover:border-indigo-500/35 hover:shadow-[0_0_32px_-12px_rgba(200,121,74,0.5)] transition-all duration-300 group relative cursor-pointer"
                    >
                      {/* Top Blueprint Visual Stage */}
                      <div className="w-full h-36 bg-[#121110] border-b border-zinc-800/80 relative overflow-hidden group/canvas">
                        {/* drafting grid */}
                        <div className="absolute inset-0 bg-[linear-gradient(to_right,rgba(231,226,217,0.05)_1px,transparent_1px),linear-gradient(to_bottom,rgba(231,226,217,0.05)_1px,transparent_1px)] bg-[size:16px_16px]"></div>

                        {/* the project's own ground-floor plan, in miniature */}
                        <PlanThumb elements={project.elements_data} />

                        <div className="absolute top-2.5 left-2.5 z-20">
                          <span className="rounded-sm border border-zinc-700 bg-zinc-950/80 px-2 py-0.5 font-mono text-[10px] text-zinc-400">
                            {(() => { const n = Math.max(1, ...(project.elements_data || []).filter(Boolean).map(e => e.floor || 1)); return n > 1 ? `${n} FLOORS` : 'SINGLE FLOOR'; })()}
                          </span>
                        </div>

                        {/* Options Menu on Top Right */}
                        <div className="absolute top-2.5 right-2.5 z-30" ref={menuRef}>
                          <button 
                            onClick={(e) => { e.stopPropagation(); setActiveMenu(activeMenu === project.id ? null : project.id); }}
                            className="text-zinc-400 hover:text-white p-1 rounded-lg bg-zinc-950/80 hover:bg-zinc-800 border border-zinc-800 transition-colors"
                          >
                            <MoreVertical className="w-3.5 h-3.5" />
                          </button>
                          
                          {activeMenu === project.id && (
                            <div className="absolute right-0 top-full mt-1.5 w-44 bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl overflow-hidden z-40">
                              <button 
                                onClick={(e) => handleDuplicate(project.id, e)}
                                className="w-full flex items-center gap-2 px-4 py-2.5 text-xs text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors text-left font-medium"
                              >
                                <Copy className="w-3.5 h-3.5 text-indigo-400" /> Duplicate
                              </button>
                              <button 
                                onClick={(e) => handleDelete(project.id, e)}
                                className="w-full flex items-center gap-2 px-4 py-2.5 text-xs text-red-400 hover:text-red-300 hover:bg-red-950/40 transition-colors text-left border-t border-zinc-800 font-medium"
                              >
                                <Trash2 className="w-3.5 h-3.5" /> Delete
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Quick Hover Overlay */}
                        <div className="absolute inset-0 bg-black/60 backdrop-blur-xs opacity-0 group-hover/canvas:opacity-100 transition-opacity z-20 flex items-center justify-center gap-2">
                          <Link 
                            to={`/studio?projectId=${project.id}`}
                            className="px-3 py-1.5 rounded-lg bg-white text-black text-xs font-bold shadow-lg hover:bg-zinc-200 transition-colors flex items-center gap-1.5"
                          >
                            <Eye className="w-3.5 h-3.5" /> Open in studio
                          </Link>
                        </div>
                      </div>

                      {/* Card Body */}
                      <div className="p-5 flex-1 flex flex-col justify-between">
                        <div>
                          <h3 className="font-display text-base font-semibold text-white mb-1 truncate" title={project.name}>
                            {project.name}
                          </h3>
                          <div className="flex items-center gap-3 text-[11px] text-zinc-400 font-mono mb-4">
                            <span className="flex items-center gap-1">
                              <Clock className="w-3 h-3 text-zinc-500" /> {project.created_at ? new Date(project.created_at.endsWith('Z') ? project.created_at : `${project.created_at}Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Recently saved'}
                            </span>
                            <span>•</span>
                            <span className="text-zinc-500">{projectArea(project) ? formatArea(projectArea(project)) : 'No rooms yet'}</span>
                          </div>
                        </div>

                        {/* Direct Navigation Links */}
                        <div className="pt-3 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-2">
                          <Link 
                            to={`/studio?projectId=${project.id}`} 
                            className="whitespace-nowrap text-xs font-bold text-white hover:text-indigo-400 flex items-center gap-1 transition-colors group-hover:translate-x-0.5"
                          >
                            Open in studio <ArrowRight className="w-3.5 h-3.5 text-indigo-400" />
                          </Link>
                          
                          <div className="flex items-center gap-1.5">
                            <Link
                              to={`/overview?projectId=${project.id}`}
                              className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-zinc-700/60 bg-zinc-800/80 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700 hover:text-white transition-colors"
                              title="Play a presentation of this house: plans, 3D, rooms, renders and costs"
                            >
                              <Play className="w-3 h-3 text-indigo-300" /> Overview
                            </Link>
                            <Link 
                              to={`/render-studio?projectId=${project.id}`} 
                              className="flex items-center gap-1 whitespace-nowrap rounded-lg border border-zinc-700/60 bg-zinc-800/80 px-2 py-1 text-[11px] font-medium text-zinc-200 hover:bg-zinc-700 hover:text-white transition-colors"
                              title="See this plan's rooms as AI photos, empty and furnished"
                            >
                              <Sparkles className="w-3 h-3 text-indigo-300" /> Photo Render
                            </Link>
                            <Link 
                              to={`/war-room?projectId=${project.id}`} 
                              className="p-1.5 rounded-lg bg-zinc-800/80 text-zinc-400 hover:text-blue-300 hover:bg-blue-950/40 border border-zinc-700/60 transition-colors text-xs" 
                              title="War room"
                            >
                              <LayoutDashboard className="w-3.5 h-3.5" />
                            </Link>
                          </div>
                        </div>

                      </div>

                    </div>
                  ))}
                </div>
              )}
            </div></>
        )}

        {/* ========================================================= */}
        {/* PHOTOS TAB                                                */}
        {/* ========================================================= */}
        {activeTab === 'photos' && (
          <>
            <PageHeader kicker="Photos" title="Saved photos">
              Room photos and concept renders you kept, from every project.
            </PageHeader>
            <div className="px-10 py-8">
              <PhotoGallery />
            </div>
          </>
        )}

        {activeTab === 'reports' && (
          <>
            <PageHeader kicker="Reports" title="Saved reports" actions={
              <button
                onClick={() => navigate(projects.length > 0 ? `/studio?projectId=${projects[0].id}` : '/new-project')}
                className="btn-primary px-5"
              >
                <Plus className="w-4 h-4" /> New report in the studio
              </button>
            }>
              PDF reports made in the studio: the plan, a written summary and the cost breakdown.
            </PageHeader>

            <div className="p-10">
              <div className="bg-zinc-950 border border-zinc-800 rounded-2xl overflow-hidden">
                <table className="w-full text-left text-sm">
                  <thead className="bg-zinc-900/90 text-zinc-400 border-b border-zinc-800">
                    <tr>
                      <th className="px-6 py-3.5 label-caps">Report</th>
                      <th className="px-6 py-3.5 label-caps">Type</th>
                      <th className="px-6 py-3.5 label-caps">Date</th>
                      <th className="px-6 py-3.5 label-caps">Estimate</th>
                      <th className="px-6 py-3.5 label-caps text-right"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/80">
                    {reports.map((report) => (
                      <tr key={report.id} className="hover:bg-zinc-900/40 transition-colors">
                        <td className="px-6 py-4 flex items-center gap-3 font-medium text-white">
                          <div className="w-8 h-8 rounded-lg bg-indigo-500/10 border border-indigo-500/30 flex items-center justify-center text-indigo-400 shrink-0">
                            <FileText className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="flex items-center gap-2 whitespace-nowrap font-semibold text-white">
                              {report.name}
                              {report.sample && <span className="shrink-0 rounded-sm border border-zinc-700 px-1.5 py-px text-[10px] font-medium text-zinc-400">Sample</span>}
                            </div>
                            {report.projectName && <div className="text-[11px] text-zinc-500">{report.projectName}</div>}
                          </div>
                        </td>
                        <td className="px-6 py-4 text-zinc-300">
                          <span className="whitespace-nowrap rounded-sm border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-300">
                            {report.buildingType || 'Residential'}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-zinc-400 text-xs font-mono">{report.date}</td>
                        <td className="px-6 py-4 whitespace-nowrap text-zinc-300 text-xs font-mono">{report.totalCost != null ? reportMoney(report, report.totalCost) : '—'}</td>
                        <td className="px-6 py-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <button 
                              onClick={() => setViewingReport(report)}
                              className="btn-secondary px-2.5 py-1.5" 
                              title="Read the report"
                            >
                              <Eye className="w-3.5 h-3.5 text-indigo-400" /> View
                            </button>
                            <button 
                              onClick={(e) => openEditReport(report, e)}
                              className="btn-secondary px-2.5 py-1.5" 
                              title="Change the title, type or summary"
                            >
                              <Edit2 className="w-3.5 h-3.5 text-zinc-400" /> Edit
                            </button>
                            <button 
                              onClick={() => handleDownloadReportPDF(report)}
                              className="btn-secondary px-2.5 py-1.5" 
                              title="Download as a PDF to send"
                            >
                              <Download className="w-3.5 h-3.5 text-zinc-400" /> PDF
                            </button>
                            <button 
                              onClick={(e) => handleDeleteReport(report.id, e)}
                              className="ml-1 rounded-md border border-red-900/40 bg-red-950/20 p-2 text-red-400 transition-colors hover:bg-red-950/40 hover:text-red-300" 
                              title="Delete this report"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {reports.length === 0 && (
                  <div className="p-16 text-center text-zinc-500">
                    <FileText className="w-10 h-10 mx-auto text-zinc-700 mb-3" />
                    <p className="font-display text-base font-semibold text-zinc-200">No reports yet</p>
                    <p className="text-xs text-zinc-500 mt-1">In the studio, open Share &amp; export and choose PDF Report.</p>
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {/* ========================================================= */}
        {/* SETTINGS TAB                                              */}
        {/* ========================================================= */}
        {activeTab === 'settings' && (
          <>
            <PageHeader kicker="Settings" title="Settings">
              Units and currency for every project, and the account you are signed in with.
            </PageHeader>
            <div className="p-10 max-w-3xl space-y-8">

              <SettingsSection icon={Globe} title="Units and currency">
                <div className="grid grid-cols-2 gap-6">
                  <div>
                    <label htmlFor="pref-measurement" className="label-caps mb-2 block">Measurements</label>
                    <select
                      id="pref-measurement"
                      value={settings.measurement}
                      onChange={(e) => setSettings({...settings, measurement: e.target.value})}
                      className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500 transition-colors"
                    >
                      <option value="imperial">Feet and inches</option>
                      <option value="metric">Metres</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="pref-currency" className="label-caps mb-2 block">Currency for costs</label>
                    <select
                      id="pref-currency"
                      value={settings.currency}
                      onChange={(e) => setSettings({...settings, currency: e.target.value})}
                      className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-4 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500 transition-colors"
                    >
                      <option value="INR">Indian rupee (₹)</option>
                      <option value="USD">US dollar ($)</option>
                      <option value="EUR">Euro (€)</option>
                    </select>
                  </div>
                </div>
                <p className="mt-4 text-xs text-zinc-500">Areas, lengths and costs across the app use these. Other currencies are converted at a fixed, rough rate.</p>
              </SettingsSection>

              <SettingsSection icon={User} title="Account">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="label-caps">Signed in as</p>
                    <p className="mt-1 text-sm text-white">{signedInEmail() || 'Your account'}</p>
                  </div>
                  <button onClick={handleSignOut} className="btn-secondary px-4 py-2">
                    <LogOut className="h-3.5 w-3.5" /> Sign out
                  </button>
                </div>
              </SettingsSection>

              <SettingsSection icon={Sparkles} title="AI services">
                <div className="divide-y divide-zinc-800">
                  <div className="pb-4">
                    <h3 className="text-sm font-medium text-white">Plans, edits and advice</h3>
                    <p className="mt-1 max-w-lg text-xs text-zinc-500">Writing plans from a brief, edits in plain words, the interior designer and budget advice use language models on Groq.</p>
                  </div>
                  <div className="pt-4">
                    <h3 className="text-sm font-medium text-white">Room photos and concept renders</h3>
                    <p className="mt-1 max-w-lg text-xs text-zinc-500">Made by an image model from the room or plan you send.</p>
                  </div>
                </div>
                <p className="mt-4 text-xs text-zinc-500">Both are set up on the server, so there are no keys to add here.</p>
              </SettingsSection>

              <div className="flex justify-end pt-4">
                <button onClick={handleSaveSettings} className="btn-primary px-6">
                  {saveSettingsSuccess ? <><Check className="h-4 w-4" /> Saved</> : 'Save settings'}
                </button>
              </div>
            </div>
          </>
        )}
      </main>

      {/* ========================================================= */}
      {/* MODAL 1: VIEW FULL REPORT MODAL                           */}
      {/* ========================================================= */}
      {viewingReport && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-6 animate-in fade-in duration-200"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setViewingReport(null); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="report-title" className="bg-zinc-950 border border-zinc-800 w-full max-w-3xl rounded-2xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden">
            
            {/* Modal Header */}
            <div className="px-6 py-5 border-b border-zinc-800 flex items-start justify-between gap-4">
              <div>
                <p className="label-caps">{viewingReport.sample ? 'Sample report' : 'Report'}</p>
                <h2 id="report-title" className="font-display mt-1.5 text-xl font-semibold text-white">{viewingReport.name}</h2>
                <p className="mt-1 text-xs text-zinc-500">{viewingReport.date} · {viewingReport.buildingType || 'Residential'}</p>
              </div>
              <button 
                onClick={() => setViewingReport(null)}
                aria-label="Close"
                className="text-zinc-500 hover:text-white p-1.5 rounded-md hover:bg-zinc-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto space-y-6 custom-scrollbar">
              
              {/* the figures the report actually holds */}
              <div className="grid grid-cols-3 border border-zinc-800 rounded-xl">
                {[
                  ['Estimated cost', reportMoney(viewingReport, viewingReport.totalCost ?? viewingReport.costs?.total ?? 0), 'At standard rates for the plan'],
                  ['Project', viewingReport.projectName || 'This project', viewingReport.elementCount ? `${viewingReport.elementCount} items on the plan` : 'The house it covers'],
                  ['Cost lines', String(viewingReport.breakdown?.length || 0), 'Counted in the breakdown below'],
                ].map(([k, v, hint], i) => (
                  <div key={k} className={`p-4 ${i ? 'border-l border-zinc-800' : ''}`}>
                    <p className="label-caps">{k}</p>
                    <p className="mt-1.5 truncate text-lg font-semibold text-white" title={v}>{v}</p>
                    <p className="mt-0.5 text-[11px] text-zinc-500">{hint}</p>
                  </div>
                ))}
              </div>

              <div>
                <h3 className="label-caps mb-2">Summary</h3>
                <div className="bg-zinc-900/40 border border-zinc-800/80 rounded-xl p-4 text-sm text-zinc-300 leading-relaxed">
                  {viewingReport.narrative || "No summary was written for this report."}
                </div>
              </div>

              {/* Takeoff Table */}
              {viewingReport.breakdown && viewingReport.breakdown.length > 0 && (
                <div>
                  <h3 className="label-caps mb-2">Cost breakdown</h3>
                  <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl overflow-hidden">
                    <table className="w-full text-left text-xs font-mono">
                      <thead className="bg-zinc-900 text-zinc-400 border-b border-zinc-800">
                        <tr>
                          <th className="px-4 py-2.5 font-semibold">Item</th>
                          <th className="px-4 py-2.5 font-semibold">Qty</th>
                          <th className="px-4 py-2.5 font-semibold text-right">Cost</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/60">
                        {viewingReport.breakdown.map((item, idx) => (
                          <tr key={idx} className="hover:bg-zinc-800/30">
                            <td className="px-4 py-2.5 text-zinc-200">{item.type}</td>
                            <td className="px-4 py-2.5 text-zinc-400">{item.qty}</td>
                            <td className="px-4 py-2.5 text-right text-emerald-400 font-bold">{reportMoney(viewingReport, item.cost)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 border-t border-zinc-800 flex items-center justify-between">
              <span className="text-[11px] text-zinc-500">Costs are estimates, not a contractor's quote.</span>
              <div className="flex items-center gap-2">
                <button onClick={() => setViewingReport(null)} className="btn-secondary px-4 py-2">
                  Close
                </button>
                <button onClick={() => handleDownloadReportPDF(viewingReport)} className="btn-primary px-4 py-2 text-xs">
                  <Download className="w-3.5 h-3.5" /> Download PDF
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL 2: EDIT REPORT MODAL                                */}
      {/* ========================================================= */}
      {editingReport && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-6 animate-in fade-in duration-200"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setEditingReport(null); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="edit-report-title" className="bg-zinc-950 border border-zinc-800 w-full max-w-lg rounded-2xl shadow-2xl p-6 space-y-5">
            <div className="flex items-start justify-between pb-4 border-b border-zinc-800">
              <div>
                <p className="label-caps">Report</p>
                <h2 id="edit-report-title" className="font-display mt-1.5 text-xl font-semibold text-white">Edit report</h2>
              </div>
              <button onClick={() => setEditingReport(null)} aria-label="Close" className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-800 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div>
              <label htmlFor="edit-report-name" className="label-caps mb-1.5 block">Title</label>
              <input 
                id="edit-report-name"
                type="text" 
                value={editFormData.name}
                onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
                className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-indigo-500 transition-colors"
              />
            </div>

            <div>
              <label htmlFor="edit-report-type" className="label-caps mb-1.5 block">Type</label>
              <select 
                id="edit-report-type"
                value={editFormData.buildingType}
                onChange={(e) => setEditFormData({ ...editFormData, buildingType: e.target.value })}
                className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-indigo-500 transition-colors"
              >
                <option value="Luxury Residential">Luxury Residential</option>
                <option value="Contemporary Single-Family">Contemporary Single-Family</option>
                <option value="Commercial / Residential Loft">Commercial / Residential Loft</option>
                <option value="Modern Villa / Compound">Modern Villa / Compound</option>
                <option value="Boutique Commercial Studio">Boutique Commercial Studio</option>
              </select>
            </div>

            <div>
              <label htmlFor="edit-report-notes" className="label-caps mb-1.5 block">Summary</label>
              <textarea 
                id="edit-report-notes"
                rows={4}
                value={editFormData.narrative}
                onChange={(e) => setEditFormData({ ...editFormData, narrative: e.target.value })}
                className="w-full bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-indigo-500 transition-colors resize-none font-sans"
              />
            </div>

            <div className="pt-3 border-t border-zinc-800 flex items-center justify-end gap-3">
              <button onClick={() => setEditingReport(null)} className="btn-secondary px-4 py-2">
                Cancel
              </button>
              <button onClick={handleSaveReportEdit} className="btn-primary px-5 py-2 text-xs">
                Save changes
              </button>
            </div>
          </div>
        </div>
      )}

      {importOpen && <ImportPlanModal onClose={() => setImportOpen(false)} mode="new"
        onAccept={async ({ elements, name }) => {
          const res = await fetch(`${API_URL}/api/projects`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${localStorage.getItem('token')}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, elements_data: elements }),
          });
          if (res.status === 401) { localStorage.removeItem('token'); navigate('/auth'); throw new Error('Log in again.'); }
          if (!res.ok) throw new Error(`Couldn't create the project (the server answered ${res.status}).`);
          return (await res.json()).id;
        }}
        onFinished={(projectId) => navigate(`/studio?projectId=${projectId}`)} />}
    </div>
  );
}
