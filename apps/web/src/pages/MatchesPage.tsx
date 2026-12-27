import type { MatchDto } from '@krikbuzz/shared';
import {
  ArrowUpRight,
  CalendarX,
  Radio,
  RefreshCw,
  TriangleAlert,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useLiveDashboard } from '../hooks/useLiveDashboard';
import type { ConnectionStatus } from '../hooks/useLiveMatch';

function MatchStatusPill({ status }: { status: MatchDto['status'] }) {
  if (status === 'live') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-primary">
        <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
        </span>
        Live
      </span>
    );
  }

  return (
    <span className="inline-flex items-center rounded-full border border-border bg-surface-2 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
      {status === 'completed' ? 'Completed' : 'Scheduled'}
    </span>
  );
}

function ConnectionPill({ status }: { status: ConnectionStatus }) {
  const tone =
    status === 'Live'
      ? 'border-primary/40 bg-primary/10 text-primary'
      : status === 'Reconnecting'
        ? 'border-warning/40 bg-warning/10 text-warning'
        : 'border-danger/40 bg-danger/10 text-danger';

  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${tone}`}
    >
      {status === 'Live' ? (
        <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
      ) : status === 'Reconnecting' ? (
        <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      ) : (
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <span>{status}</span>
    </span>
  );
}

function MatchCard({ match }: { match: MatchDto }) {
  const sb = match.scoreboard;
  const isChase =
    sb.innings === 2 &&
    sb.target !== null &&
    sb.target > 0 &&
    !sb.isMatchComplete;
  const chaseTarget = sb.target ?? 0;
  const chaseProgress =
    isChase && chaseTarget > 0
      ? Math.min(100, Math.round((sb.runs / chaseTarget) * 100))
      : 0;

  return (
    <Link
      to={`/matches/${match.id}`}
      className="group flex flex-col rounded-2xl border border-border bg-surface p-4 transition-colors hover:border-primary/40 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MatchStatusPill status={match.status} />
          <span className="rounded-full border border-border bg-surface-2 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
            {match.format}
          </span>
        </div>
        <span className="text-[11px] font-medium text-subtle tabular-nums">
          Seq #{String(sb.lastSeq)}
        </span>
      </div>

      <h2 className="mt-3.5 text-balance font-display text-2xl font-semibold uppercase leading-none tracking-wide text-foreground transition-colors group-hover:text-primary">
        {match.title}
      </h2>

      <div className="mt-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-primary/10 font-display text-base font-bold uppercase tracking-wide text-primary">
            {sb.battingTeamShort.slice(0, 3)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-[11px] font-semibold uppercase tracking-[0.14em] text-subtle">
              {sb.battingTeam} · batting
            </p>
            <p className="mt-0.5 flex items-baseline gap-2">
              <span className="font-display text-4xl font-bold leading-none tracking-wide text-foreground tabular-nums">
                {String(sb.runs)}/{String(sb.wickets)}
              </span>
              <span className="text-sm font-medium text-muted tabular-nums">
                {sb.overs} ov
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs text-muted sm:text-sm">
          <span>
            CRR{' '}
            <span className="font-semibold text-foreground tabular-nums">
              {sb.runRate.toFixed(2)}
            </span>
          </span>
          {isChase && sb.requiredRunRate !== null && (
            <span>
              RRR{' '}
              <span className="font-semibold text-warning tabular-nums">
                {sb.requiredRunRate.toFixed(2)}
              </span>
            </span>
          )}
        </div>
      </div>

      {sb.resultText ? (
        <p className="mt-3.5 rounded-xl border border-primary/25 bg-primary/10 px-3 py-2 text-xs font-semibold text-primary">
          {sb.resultText}
        </p>
      ) : isChase ? (
        <div className="mt-3.5">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-muted tabular-nums">
            <span>
              {sb.innings1Score
                ? `${sb.innings1Score.battingTeamShort} ${String(sb.innings1Score.runs)}/${String(sb.innings1Score.wickets)}`
                : `${sb.bowlingTeamShort} bowling`}
            </span>
            <span className="font-medium text-foreground">
              Need{' '}
              <span className="font-semibold">
                {String(sb.runsNeeded ?? 0)}
              </span>{' '}
              off <span className="font-semibold">{String(sb.ballsRemaining)}</span>
            </span>
          </div>
          <div
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-3"
            aria-hidden="true"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-500"
              style={{ width: `${String(chaseProgress)}%` }}
            />
          </div>
        </div>
      ) : sb.innings === 1 && !sb.isInningsComplete ? (
        <p className="mt-3.5 text-xs leading-relaxed text-muted">
          <span className="font-medium text-foreground">{sb.bowlingTeam}</span>{' '}
          yet to bat · {String(sb.ballsRemaining)} balls left in the innings
        </p>
      ) : null}

      <footer className="mt-auto pt-4">
        <div className="flex items-center justify-between gap-3 border-t border-border/70 pt-3.5">
          <span className="text-[11px] font-medium text-subtle">
            {match.status === 'completed'
              ? 'Final result'
              : sb.innings === 2
                ? `2nd innings · ${sb.bowlingTeamShort} bowling`
                : '1st innings'}
          </span>
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
            Open match centre
            <ArrowUpRight
              className="h-3.5 w-3.5 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </span>
        </div>
      </footer>
    </Link>
  );
}

export function MatchesPage() {
  const { matches, status, isLoading, error, retry } = useLiveDashboard();

  return (
    <main
      id="main-content"
      className="mx-auto w-full max-w-6xl px-4 pb-16 pt-6 sm:px-6 sm:pt-8"
    >
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-xl">
          <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.24em] text-primary">
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            Krikbuzz live
          </p>
          <h1 className="mt-2 font-display text-5xl font-bold uppercase leading-[0.9] tracking-wide text-foreground sm:text-6xl">
            Match Centre
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-muted">
            Live scores, over-by-over predictions, fan chat and grounded AI
            answers — all in one place.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ConnectionPill status={status} />
          <button
            type="button"
            onClick={retry}
            className="inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-surface-2 px-3.5 py-1.5 text-xs font-semibold text-foreground transition-colors hover:border-primary/50 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      </header>

      <div className="mb-3 mt-8 flex items-center justify-between gap-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.2em] text-subtle">
          {isLoading ? 'Loading matches' : 'Live & upcoming'}
        </h2>
        {!isLoading && !error && matches.length > 0 && (
          <span className="text-[11px] font-medium text-subtle tabular-nums">
            {String(matches.length)}{' '}
            {matches.length === 1 ? 'match' : 'matches'}
          </span>
        )}
      </div>

      {isLoading ? (
        <div
          className="grid gap-4 md:grid-cols-2"
          aria-busy="true"
          aria-label="Loading matches"
        >
          {[0, 1].map((item) => (
            <div
              key={item}
              className="rounded-2xl border border-border bg-surface p-4 sm:p-5"
            >
              <div className="flex items-center justify-between">
                <div className="h-6 w-32 animate-pulse rounded-full bg-surface-2" />
                <div className="h-3 w-14 animate-pulse rounded-full bg-surface-2" />
              </div>
              <div className="mt-4 h-7 w-3/4 animate-pulse rounded-md bg-surface-2" />
              <div className="mt-5 flex items-center gap-3">
                <div className="h-10 w-10 animate-pulse rounded-xl bg-surface-2" />
                <div className="space-y-2">
                  <div className="h-3 w-28 animate-pulse rounded-full bg-surface-2" />
                  <div className="h-8 w-36 animate-pulse rounded-md bg-surface-2" />
                </div>
              </div>
              <div className="mt-6 h-3 w-full animate-pulse rounded-full bg-surface-2" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-2xl border border-danger/40 bg-danger/10 p-8 text-center"
        >
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-danger/40 bg-danger/15 text-danger">
            <TriangleAlert className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-semibold text-foreground">{error}</p>
          <p className="mt-1 text-xs text-muted">
            Check your connection and try again.
          </p>
          <button
            type="button"
            onClick={retry}
            className="mt-4 rounded-full bg-danger px-5 py-2 text-xs font-semibold text-background transition-colors hover:bg-danger/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
          >
            Retry
          </button>
        </div>
      ) : matches.length === 0 ? (
        <div className="rounded-2xl border border-border bg-surface p-10 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-border-strong bg-surface-2 text-muted">
            <CalendarX className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-semibold text-foreground">
            No matches on the board right now
          </p>
          <p className="mt-1 text-xs text-muted">
            New fixtures will appear here as soon as they are scheduled.
          </p>
          <button
            type="button"
            onClick={retry}
            className="mt-4 rounded-full border border-border-strong bg-surface-2 px-5 py-2 text-xs font-semibold text-foreground transition-colors hover:border-primary/50 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Refresh
          </button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {matches.map((match) => (
            <MatchCard key={match.id} match={match} />
          ))}
        </div>
      )}
    </main>
  );
}
