import { ArrowRight, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useLiveDashboard } from '../hooks/useLiveDashboard';

export function MatchesPage() {
  const { matches, status, isLoading, isRefreshing, error, retry } =
    useLiveDashboard();
  const showSkeleton = isLoading && matches.length === 0;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Live Match Centre
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Follow ball-by-ball action, predictions, and fan chat in real time.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span
            role="status"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
              status === 'Live'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : status === 'Reconnecting'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            {status === 'Offline' ? (
              <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{status}</span>
          </span>
          <button
            type="button"
            onClick={retry}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{isRefreshing ? 'Refreshing' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {error && matches.length > 0 && (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
        >
          <span>
            Showing cached scores. {error}
          </span>
          <button
            type="button"
            onClick={retry}
            className="rounded-md border border-amber-400/50 px-2.5 py-1 font-semibold text-amber-100 hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
          >
            Retry
          </button>
        </div>
      )}

      {showSkeleton ? (
        <div className="grid gap-4 md:grid-cols-2" aria-busy="true" aria-label="Loading matches">
          {[1, 2].map((item) => (
            <div
              key={item}
              className="h-40 animate-pulse rounded-xl border border-slate-800 bg-[#0d1713] p-5"
            >
              <div className="h-4 w-32 rounded bg-slate-800" />
              <div className="mt-4 h-7 w-48 rounded bg-slate-800" />
              <div className="mt-4 h-4 w-40 rounded bg-slate-800" />
            </div>
          ))}
        </div>
      ) : error && matches.length === 0 ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-6 text-center"
        >
          <p className="text-sm font-medium text-rose-200">{error}</p>
          <button
            type="button"
            onClick={retry}
            className="mt-4 rounded-lg bg-rose-500 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300"
          >
            Retry
          </button>
        </div>
      ) : matches.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#0d1713] p-8 text-center">
          <p className="text-sm font-medium text-slate-300">No matches available right now.</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {matches.map((match) => (
            <Link
              key={match.id}
              to={`/matches/${match.id}`}
              className="group block rounded-xl border border-emerald-900/60 bg-[#0d1713] p-5 transition-colors hover:border-emerald-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
                  {match.format} · {match.status}
                </span>
                <span className="text-xs text-slate-400 tabular-nums">
                  Seq #{String(match.scoreboard.lastSeq)}
                </span>
              </div>

              <h2 className="mt-3 text-lg font-semibold text-white group-hover:text-emerald-300">
                {match.title}
              </h2>

              <div className="mt-3 flex items-baseline justify-between gap-3">
                <div className="flex items-baseline gap-2">
                  <span className="text-sm font-bold text-emerald-400">
                    {match.scoreboard.battingTeamShort}
                  </span>
                  <span className="text-2xl font-bold text-white tabular-nums">
                    {String(match.scoreboard.runs)}/{String(match.scoreboard.wickets)}
                  </span>
                  <span className="text-xs text-slate-400 tabular-nums">
                    ({match.scoreboard.overs} ov)
                  </span>
                </div>

                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
                  <span>Open Match</span>
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
