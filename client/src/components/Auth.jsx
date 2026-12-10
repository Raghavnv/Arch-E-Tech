import { useState, useEffect, useRef } from 'react';
import { ArrowLeft, ArrowRight, AlertCircle, X, Mail, Lock, User, Eye, EyeOff, Sparkles, Loader2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';

export default function Auth() {
  const [isLogin, setIsLogin] = useState(true);
  const [error, setError] = useState(null);
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [nameInput, setNameInput] = useState('');

  const canvasRef = useRef(null);
  const animFrameRef = useRef(null);
  const navigate = useNavigate();

  // Auto-hide error after 5 seconds
  useEffect(() => {
    if (error) {
      const timer = setTimeout(() => setError(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [error]);

  // Fill Demo Credentials for instant 1-click test
  const handleQuickDemoLogin = () => {
    setEmailInput('demo@archetech.io');
    setPasswordInput('architect2026');
    setError(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);
    const email = emailInput || e.target.email?.value;
    const password = passwordInput || e.target.password?.value;
    const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';
    
    try {
      if (isLogin) {
        let res;
        try {
          res = await fetch(`${API_URL}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
          });
        } catch (networkErr) {
          console.warn('Backend not reachable:', networkErr);
          setError("Can't reach the server. It may be waking up, try again in a few seconds.");
          return;
        }

        if (res.ok) {
          const data = await res.json();
          localStorage.setItem('token', data.token);
          localStorage.setItem('isNewUser', 'false');
          navigate('/dashboard');
        } else {
          try {
            const errorData = await res.json();
            setError(errorData.detail || 'That email and password don\'t match an account.');
          } catch {
            setError(`The server couldn't sign you in (it answered ${res.status}). Try again in a moment.`);
          }
        }
      } else {
        const fullName = nameInput || e.target.fullName?.value;
        let res;
        try {
          res = await fetch(`${API_URL}/api/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ full_name: fullName, email, password })
          });
        } catch (networkErr) {
          console.warn('Backend not reachable:', networkErr);
          setError("Can't reach the server. It may be waking up, try again in a few seconds.");
          return;
        }

        if (res.ok) {
          const data = await res.json();
          localStorage.setItem('token', data.token);
          localStorage.setItem('isNewUser', 'true');
          navigate('/welcome');
        } else {
          try {
            const errorData = await res.json();
            setError(errorData.detail || 'Couldn\'t create the account. Try again in a moment.');
          } catch {
            setError(`The server couldn't sign you in (it answered ${res.status}). Try again in a moment.`);
          }
        }
      }
    } catch (err) {
      console.error("Unexpected auth error:", err);
      setError("Something went wrong signing you in. Try again in a moment.");
    } finally {
      setIsLoading(false);
    }
  };

  // the left panel's turning model: a small house in line on a drawing sheet, in the app's bone and terracotta
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let active = true;
    let angle = 30;
    let laserProgress = 0;

    const render = () => {
      if (!active) return;
      const width = canvas.width = canvas.parentElement.clientWidth;
      const height = canvas.height = canvas.parentElement.clientHeight;
      const cx = width / 2;
      const cy = height / 2 + 10;

      angle = (angle + 0.3) % 360;
      laserProgress = (laserProgress + 0.01) % 1;
      const laserX = -120 + laserProgress * 240;

      const radYaw = (angle * Math.PI) / 180;
      const radPitch = (26 * Math.PI) / 180;

      ctx.fillStyle = '#0f0e0d';
      ctx.fillRect(0, 0, width, height);

      // 3D Projection Helper
      const project = (x, y, z) => {
        const x1 = x * Math.cos(radYaw) - z * Math.sin(radYaw);
        const z1 = x * Math.sin(radYaw) + z * Math.cos(radYaw);
        const y2 = y * Math.cos(radPitch) - z1 * Math.sin(radPitch);
        return { x: cx + x1 * 0.95, y: cy - y2 * 0.95 };
      };

      // Architectural Grid
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(231, 226, 217, 0.06)';
      for (let i = -160; i <= 160; i += 32) {
        const p1 = project(i, -10, -160);
        const p2 = project(i, -10, 160);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();

        const p3 = project(-160, -10, i);
        const p4 = project(160, -10, i);
        ctx.beginPath();
        ctx.moveTo(p3.x, p3.y);
        ctx.lineTo(p4.x, p4.y);
        ctx.stroke();
      }

      // Foundation Slab
      const f1 = project(-120, -10, -90);
      const f2 = project(130, -10, -90);
      const f3 = project(130, -10, 100);
      const f4 = project(-120, -10, 100);

      ctx.beginPath();
      ctx.moveTo(f1.x, f1.y);
      ctx.lineTo(f2.x, f2.y);
      ctx.lineTo(f3.x, f3.y);
      ctx.lineTo(f4.x, f4.y);
      ctx.closePath();
      ctx.fillStyle = 'rgba(231, 226, 217, 0.03)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(231, 226, 217, 0.3)';
      ctx.stroke();

      // Modern Villa Rooms
      const rooms = [
        { x: -100, z: -70, w: 90, d: 70, h: 45, col: '#e7e2d9' },
        { x: 0, z: -40, w: 110, d: 90, h: 50, col: '#c8794a' },
        { x: -100, z: 10, w: 60, d: 50, h: 40, col: '#a8a29a' }
      ];

      rooms.forEach(r => {
        const c1 = project(r.x, 0, r.z);
        const c2 = project(r.x + r.w, 0, r.z);
        const c3 = project(r.x + r.w, 0, r.z + r.d);
        const c4 = project(r.x, 0, r.z + r.d);

        const t1 = project(r.x, r.h, r.z);
        const t2 = project(r.x + r.w, r.h, r.z);
        const t3 = project(r.x + r.w, r.h, r.z + r.d);
        const t4 = project(r.x, r.h, r.z + r.d);

        // Floor
        ctx.beginPath();
        ctx.moveTo(c1.x, c1.y);
        ctx.lineTo(c2.x, c2.y);
        ctx.lineTo(c3.x, c3.y);
        ctx.lineTo(c4.x, c4.y);
        ctx.closePath();
        ctx.fillStyle = `${r.col}18`;
        ctx.fill();

        // Wireframe edges
        ctx.strokeStyle = r.col;
        ctx.lineWidth = 1.6;
        const edges = [
          [c1, c2], [c2, c3], [c3, c4], [c4, c1],
          [t1, t2], [t2, t3], [t3, t4], [t4, t1],
          [c1, t1], [c2, t2], [c3, t3], [c4, t4]
        ];
        edges.forEach(([a, b]) => {
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        });
      });

      // Sweeping Laser Scanner
      const l1 = project(laserX, 70, -100);
      const l2 = project(laserX, -10, -100);
      const l3 = project(laserX, -10, 110);
      const l4 = project(laserX, 70, 110);

      const grad = ctx.createLinearGradient(l1.x, l1.y, l3.x, l3.y);
      grad.addColorStop(0, 'rgba(200, 121, 74, 0)');
      grad.addColorStop(0.5, 'rgba(200, 121, 74, 0.12)');
      grad.addColorStop(1, 'rgba(200, 121, 74, 0.2)');

      ctx.beginPath();
      ctx.moveTo(l1.x, l1.y);
      ctx.lineTo(l4.x, l4.y);
      ctx.lineTo(l3.x, l3.y);
      ctx.lineTo(l2.x, l2.y);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(l2.x, l2.y);
      ctx.lineTo(l3.x, l3.y);
      ctx.strokeStyle = '#d4895d';
      ctx.lineWidth = 2;
      ctx.stroke();

      animFrameRef.current = requestAnimationFrame(render);
    };

    render();

    return () => {
      active = false;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, []);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex font-sans relative overflow-hidden">
      
      {/* a warm glow behind the form */}
      <div className="absolute bottom-1/4 right-1/4 w-[500px] h-[500px] bg-indigo-500/[0.07] rounded-full blur-[140px] pointer-events-none"></div>

      {/* Custom Error Toast */}
      {error && (
        <div className="absolute top-6 left-1/2 -translate-x-1/2 z-50 animate-in slide-in-from-top-4 fade-in duration-300">
          <div role="alert" className="bg-rose-500/15 border border-rose-500/50 text-rose-200 px-4 py-3 rounded-xl shadow-2xl flex items-center gap-3 backdrop-blur-xl">
            <AlertCircle className="w-5 h-5 text-rose-400 shrink-0" />
            <span className="text-xs font-semibold">{error}</span>
            <button onClick={() => setError(null)} aria-label="Dismiss" className="ml-3 hover:bg-rose-500/20 p-1 rounded-md transition-colors">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* LEFT PANEL: the model on a drawing sheet                                   */}
      {/* ========================================================================= */}
      <div className="hidden lg:flex flex-1 relative bg-zinc-950 border-r border-zinc-900 flex-col justify-between p-12 overflow-hidden select-none">
        
        {/* top: the studio mark and the sheet it is on */}
        <div className="relative z-10 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-3">
            <svg viewBox="0 0 28 28" className="h-8 w-8" aria-hidden="true">
              <rect x="1.5" y="1.5" width="25" height="25" fill="none" stroke="#e7e2d9" strokeWidth="1.5" />
              <path d="M1.5 26.5 V14 A12.5 12.5 0 0 1 14 26.5" fill="none" stroke="#c8794a" strokeWidth="1.5" />
            </svg>
            <span className="text-lg font-semibold tracking-tight text-stone-100">Arch-E-Tech</span>
          </Link>
          <span className="font-mono text-[11px] tracking-[0.25em] text-stone-500">SHEET A-000</span>
        </div>

        {/* centre: the model, with a north arrow and scale bar like a drawing */}
        <div className="relative flex-1 my-6 flex items-center justify-center min-h-[360px]">
          <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" />
          <svg className="absolute bottom-2 left-2 h-12 w-32 text-stone-600" viewBox="0 0 128 48" aria-hidden="true">
            <path d="M14 4 L21 22 L14 17 L7 22 Z" fill="currentColor" />
            <text x="14" y="36" textAnchor="middle" fontSize="10" fill="currentColor" fontFamily="'JetBrains Mono', monospace">N</text>
            <g stroke="currentColor" strokeWidth="1"><line x1="42" y1="30" x2="122" y2="30" /><line x1="42" y1="25" x2="42" y2="35" /><line x1="82" y1="26" x2="82" y2="34" /><line x1="122" y1="25" x2="122" y2="35" /></g>
            <text x="82" y="20" textAnchor="middle" fontSize="9" fill="currentColor" fontFamily="'JetBrains Mono', monospace">5 m</text>
          </svg>
        </div>

        {/* bottom: what the studio is for, and a title block */}
        <div className="relative z-10">
          <h2 className="font-display text-3xl font-semibold leading-tight text-stone-100">Every home begins<br /><span className="text-stone-500">as a plan.</span></h2>
          <p className="mt-3 max-w-sm text-sm leading-relaxed text-stone-400">
            Describe it, and see it drawn to scale, raised in 3D and photographed room by room.
          </p>
          <div className="mt-8 grid grid-cols-3 border border-stone-800 font-mono text-[10px] text-stone-500">
            {[['PROJECT', 'Your home'], ['SCALE', '1 : 100'], ['DRAWN', 'Arch-E-Tech']].map(([k, v], i) => (
              <div key={k} className={`px-3 py-2.5 ${i ? 'border-l border-stone-800' : ''}`}>
                <div className="tracking-[0.2em] text-stone-600">{k}</div>
                <div className="mt-0.5 text-stone-300">{v}</div>
              </div>
            ))}
          </div>
        </div>

      </div>

      {/* ========================================================================= */}
      {/* RIGHT PANEL: the sign-in / create-account form                            */}
      {/* ========================================================================= */}
      <div className="flex-1 flex flex-col justify-center relative px-6 sm:px-12 lg:px-16 py-12">
        
        {/* Back to Home Button */}
        <Link 
          to="/" 
          className="absolute top-8 left-8 sm:left-12 text-xs font-semibold text-zinc-400 hover:text-white transition-colors flex items-center gap-2 group"
        >
          <ArrowLeft className="w-4 h-4 group-hover:-translate-x-1 transition-transform" /> Back to home
        </Link>

        <div className="w-full max-w-md mx-auto">
          
          {/* Card Container with subtle gradient border */}
          <div className="bg-zinc-900/70 backdrop-blur-2xl border border-zinc-800/90 rounded-2xl p-8 sm:p-10 shadow-[0_0_50px_rgba(0,0,0,0.5)] relative overflow-hidden">
            

            {/* Mode Switch Tabs (Sign In / Create Account) */}
            <div className="flex items-center p-1 bg-zinc-950/80 rounded-lg border border-zinc-800/80 mb-8" role="tablist">
              <button
                type="button"
                onClick={() => {
                  setIsLogin(true);
                  setError(null);
                }}
                role="tab"
                aria-selected={isLogin}
                className={`flex-1 py-2 rounded-md text-xs font-semibold transition-colors ${
                  isLogin
                    ? 'bg-zinc-200 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsLogin(false);
                  setError(null);
                }}
                role="tab"
                aria-selected={!isLogin}
                className={`flex-1 py-2 rounded-md text-xs font-semibold transition-colors ${
                  !isLogin
                    ? 'bg-zinc-200 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Create account
              </button>
            </div>

            {/* Header Text */}
            <div className="mb-6">
              <p className="label-caps">{isLogin ? 'Sign in' : 'New account'}</p>
              <h1 className="font-display mt-2 text-2xl sm:text-3xl font-semibold text-white">
                {isLogin ? 'Welcome back' : 'Start your first home'}
              </h1>
              <p className="text-sm text-zinc-400 mt-1.5">
                {isLogin 
                  ? 'Your plans, 3D models, photos and costs are where you left them.' 
                  : 'Describe a house and get a plan drawn to scale, a 3D model and a cost estimate.'}
              </p>
            </div>

            {/* 1-Click Quick Demo Sign-In Pill */}
            {isLogin && (
              <div className="mb-6 p-3 rounded-lg border border-stone-800 bg-stone-900/40 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-stone-300">
                  <Sparkles className="w-4 h-4 text-[#c8794a] shrink-0" />
                  <span className="font-medium">Just looking around?</span>
                </div>
                <button
                  type="button"
                  onClick={handleQuickDemoLogin}
                  className="btn-secondary whitespace-nowrap px-3 py-1.5 text-[11px]"
                >
                  Use the demo account
                </button>
              </div>
            )}

            {/* Auth Form */}
            <form onSubmit={handleSubmit} className="space-y-4">
              
              {!isLogin && (
                <div>
                  <label htmlFor="auth-name" className="label-caps mb-1.5 block">
                    Your name
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input 
                      id="auth-name"
                      type="text" 
                      name="fullName"
                      autoComplete="name"
                      placeholder="Your full name" 
                      required
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      className="w-full bg-zinc-950/80 border border-zinc-800 rounded-lg pl-10 pr-4 py-3 text-sm text-white focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all placeholder:text-zinc-600"
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="label-caps mb-1.5 block">
                  Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input 
                    id="auth-email"
                    type="email" 
                    name="email"
                    autoComplete="email"
                    placeholder="you@example.com" 
                    required
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    className="w-full bg-zinc-950/80 border border-zinc-800 rounded-lg pl-10 pr-4 py-3 text-sm text-white focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all placeholder:text-zinc-600"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="auth-password" className="label-caps mb-1.5 block">
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input 
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    name="password" 
                    autoComplete={isLogin ? 'current-password' : 'new-password'}
                    placeholder="••••••••" 
                    required
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    className="w-full bg-zinc-950/80 border border-zinc-800 rounded-lg pl-10 pr-11 py-3 text-sm text-white focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all placeholder:text-zinc-600 font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 transition-colors p-1"
                    title={showPassword ? "Hide password" : "Show password"}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Submit Button */}
              <button 
                type="submit"
                disabled={isLoading}
                className="btn-primary mt-4 w-full py-3"
              >
                {isLoading ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" /> {isLogin ? 'Signing in…' : 'Creating your account…'}
                  </span>
                ) : (
                  <>
                    <span>{isLogin ? 'Sign in' : 'Create account'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

            </form>

            {/* Bottom Toggle Note */}
            <div className="mt-6 text-center text-xs text-zinc-500">
              {isLogin ? "Don't have an account? " : "Already have an account? "}
              <button 
                type="button"
                onClick={() => {
                  setIsLogin(!isLogin);
                  setError(null);
                }} 
                className="text-zinc-100 hover:text-indigo-300 font-semibold ml-1"
              >
                {isLogin ? 'Create one' : 'Sign in'}
              </button>
            </div>

          </div>

        </div>

      </div>

    </div>
  );
}
