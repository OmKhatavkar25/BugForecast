import { Link, NavLink, Outlet } from 'react-router-dom';

const link = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-1.5 text-sm font-medium ${isActive ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:bg-slate-100'}`;

export default function Layout() {
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
          <Link to="/" className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-indigo-600 text-white" aria-hidden>
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 16l5-6 4 3 7-9" /></svg>
            </span>
            <span className="text-lg font-semibold tracking-tight">BugForecast</span>
            <span className="hidden text-sm text-slate-500 md:inline">Predict defects. Understand risks. Prioritise testing.</span>
          </Link>
          <nav className="flex gap-1" aria-label="Main">
            <NavLink to="/" end className={link}>Analyse</NavLink>
            <NavLink to="/compare" className={link}>Compare</NavLink>
            <NavLink to="/model" className={link}>Model &amp; evaluation</NavLink>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6">
        <Outlet />
      </main>
      <footer className="mx-auto max-w-7xl px-4 pb-10 text-xs text-slate-500">
        Risk scores are <strong>relative rankings</strong> inside one analysis, not calibrated defect probabilities. &ldquo;Fix&rdquo; means a commit message matched the labelling rules - a proxy for bug-fix activity, not a confirmed defect.
      </footer>
    </div>
  );
}
