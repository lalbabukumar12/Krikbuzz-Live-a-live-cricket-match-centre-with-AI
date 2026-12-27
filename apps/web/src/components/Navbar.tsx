import { LogOut, Radio, ShieldCheck, User } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/useAuth';

export function Navbar() {
  const { user, isAuthenticated, isAdmin, logout } = useAuth();

  return (
    <header className="border-b border-emerald-950/80 bg-[#0b1310]/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4">
        <Link
          to="/"
          className="flex items-center gap-2 rounded-md px-1 py-1 text-base font-semibold tracking-tight text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <Radio className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="whitespace-nowrap">Krikbuzz Live</span>
        </Link>

        <nav
          aria-label="Primary navigation"
          className="flex items-center gap-1.5 sm:gap-2"
        >
          <Link
            to="/"
            className="rounded-md px-2.5 py-1.5 text-sm font-medium text-slate-300 transition-colors hover:bg-emerald-950/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            Matches
          </Link>

          {isAdmin && (
            <Link
              to="/admin"
              className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-sm font-medium text-amber-300 transition-colors hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 sm:gap-1.5 sm:px-2.5"
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Admin</span>
            </Link>
          )}

          {isAuthenticated && user ? (
            <div className="flex items-center gap-2">
              <span className="hidden items-center gap-1.5 rounded-md border border-emerald-900/70 bg-emerald-950/40 px-2.5 py-1 text-xs font-medium text-slate-200 sm:inline-flex">
                {user.role === 'admin' ? (
                  <ShieldCheck className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                ) : (
                  <User className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                )}
                <span className="max-w-[120px] truncate">{user.name}</span>
              </span>
              <button
                type="button"
                onClick={logout}
                aria-label="Log out"
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 sm:px-2.5"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Log out</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <Link
                to="/login"
                className="rounded-md px-2.5 py-1.5 text-sm font-medium text-slate-200 transition-colors hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                Log in
              </Link>
              <Link
                to="/signup"
                className="rounded-md bg-emerald-500 px-3 py-1.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
              >
                Sign up
              </Link>
            </div>
          )}
        </nav>
      </div>
    </header>
  );
}
