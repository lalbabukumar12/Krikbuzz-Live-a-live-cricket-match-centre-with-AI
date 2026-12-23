import type { BallWsMessage, ScoreboardSnapshot } from '@krikbuzz/shared';
import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
import type { ConnectionStatus } from '../hooks/useLiveMatch';

interface ScoreboardProps {
  title: string;
  scoreboard: ScoreboardSnapshot;
  balls: BallWsMessage[];
  status: ConnectionStatus;
  lastUpdatedAt?: string | null;
}

function getBallChipLabel(ball: BallWsMessage): string {
  if (ball.isWicket) return 'W';
  if (ball.extrasType === 'wide') {
    return ball.runsExtras > 1 ? `Wd+${String(ball.runsExtras - 1)}` : 'Wd';
  }
  if (ball.extrasType === 'no_ball') {
    return ball.runsBatter > 0 ? `Nb+${String(ball.runsBatter)}` : 'Nb';
  }
  if (ball.extrasType === 'bye') return `B${String(ball.runsExtras)}`;
  if (ball.extrasType === 'leg_bye') return `Lb${String(ball.runsExtras)}`;
  return String(ball.runsBatter);
}

function getBallChipClass(ball: BallWsMessage): string {
  if (ball.isWicket) {
    return 'border-rose-500/50 bg-rose-500/20 text-rose-200';
  }
  if (ball.isBoundarySix) {
    return 'border-amber-400/50 bg-amber-500/20 text-amber-200';
  }
  if (ball.isBoundaryFour) {
    return 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200';
  }
  if (ball.extrasType !== null) {
    return 'border-sky-400/40 bg-sky-500/15 text-sky-200';
  }
  if (ball.totalRuns === 0) {
    return 'border-slate-700 bg-slate-900 text-slate-400';
  }
  return 'border-slate-600 bg-slate-800 text-slate-100';
}

function StatusBadge({ status }: { status: ConnectionStatus }) {
  if (status === 'Live') {
    return (
      <span
        data-testid="connection-status"
        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-300"
      >
        <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Live</span>
      </span>
    );
  }

  if (status === 'Reconnecting') {
    return (
      <span
        data-testid="connection-status"
        className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-300"
      >
        <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        <span>Reconnecting</span>
      </span>
    );
  }

  return (
    <span
      data-testid="connection-status"
      className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 text-xs font-semibold text-rose-300"
    >
      <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Offline</span>
    </span>
  );
}

export function Scoreboard({
  title,
  scoreboard,
  balls,
  status,
  lastUpdatedAt,
}: ScoreboardProps) {
  const activeOverNumber =
    scoreboard.isInningsComplete && scoreboard.legalBalls > 0
      ? Math.ceil(scoreboard.legalBalls / 6)
      : Math.floor(scoreboard.legalBalls / 6) + 1;

  const currentOverBalls = balls
    .filter(
      (b) =>
        b.cycle === scoreboard.cycle &&
        b.innings === scoreboard.innings &&
        b.over === activeOverNumber,
    )
    .sort((a, b) => a.seq - b.seq);

  return (
    <section
      aria-label="Live scoreboard"
      className="sticky top-0 z-20 rounded-xl border border-emerald-900/70 bg-[#0d1713]/95 p-4 shadow-lg backdrop-blur"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-slate-400">{title}</p>
          <p className="text-xs text-slate-500">
            Cycle {String(scoreboard.cycle)} · Innings{' '}
            {String(scoreboard.innings)}
          </p>
        </div>
        <StatusBadge status={status} />
      </div>

      {status === 'Offline' && lastUpdatedAt && (
        <p className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-200">
          Offline, last updated at{' '}
          {new Date(lastUpdatedAt).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-4">
        <div className="flex items-baseline gap-2.5">
          <span className="text-lg font-bold tracking-tight text-emerald-400">
            {scoreboard.battingTeamShort}
          </span>
          <span
            data-testid="scoreboard-score"
            className="text-3xl font-bold tracking-tight text-white tabular-nums sm:text-4xl"
          >
            {String(scoreboard.runs)}/{String(scoreboard.wickets)}
          </span>
          <span
            data-testid="scoreboard-overs"
            className="text-sm font-medium text-slate-300 tabular-nums"
          >
            ({scoreboard.overs} ov)
          </span>
        </div>

        <div className="flex items-center gap-4 text-xs text-slate-300 tabular-nums sm:text-sm">
          <div>
            <span className="text-slate-400">CRR </span>
            <span className="font-semibold text-white">
              {scoreboard.runRate.toFixed(2)}
            </span>
          </div>
          {scoreboard.innings === 2 && scoreboard.target !== null && (
            <div>
              <span className="text-slate-400">Target </span>
              <span className="font-semibold text-white">
                {String(scoreboard.target)}
              </span>
            </div>
          )}
          {scoreboard.innings === 2 && scoreboard.requiredRunRate !== null && (
            <div>
              <span className="text-slate-400">RRR </span>
              <span className="font-semibold text-amber-300">
                {scoreboard.requiredRunRate.toFixed(2)}
              </span>
            </div>
          )}
        </div>
      </div>

      {scoreboard.innings === 2 &&
        scoreboard.innings1Score &&
        !scoreboard.isMatchComplete && (
          <p className="mt-1.5 text-xs text-slate-300 tabular-nums">
            {scoreboard.innings1Score.battingTeamShort}{' '}
            {String(scoreboard.innings1Score.runs)}/
            {String(scoreboard.innings1Score.wickets)} (
            {scoreboard.innings1Score.overs}) · Need{' '}
            <span className="font-semibold text-white">
              {String(scoreboard.runsNeeded ?? 0)}
            </span>{' '}
            runs from{' '}
            <span className="font-semibold text-white">
              {String(scoreboard.ballsRemaining)}
            </span>{' '}
            balls
          </p>
        )}

      {scoreboard.resultText && (
        <p className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300">
          {scoreboard.resultText}
        </p>
      )}

      <div className="mt-3 grid grid-cols-1 gap-2 border-t border-emerald-950/80 pt-3 text-xs sm:grid-cols-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-300">
          <span>
            <span className="font-semibold text-white">
              {scoreboard.striker}*
            </span>
          </span>
          <span className="text-slate-500">·</span>
          <span>{scoreboard.nonStriker}</span>
        </div>
        <div className="text-slate-400 sm:text-right">
          Bowling:{' '}
          <span className="font-medium text-slate-200">{scoreboard.bowler}</span>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2 overflow-x-auto border-t border-emerald-950/80 pt-3">
        <span className="shrink-0 text-xs font-medium text-slate-400 tabular-nums">
          Over {String(activeOverNumber)}:
        </span>
        {currentOverBalls.length === 0 ? (
          <span className="text-xs text-slate-500">No deliveries yet</span>
        ) : (
          <div className="flex items-center gap-1.5">
            {currentOverBalls.map((ball) => (
              <span
                key={ball.seq}
                title={`Seq ${String(ball.seq)}: ${ball.bowler} to ${ball.striker}`}
                className={`inline-flex h-7 min-w-7 items-center justify-center rounded-md border px-1.5 text-xs font-semibold tabular-nums ${getBallChipClass(ball)}`}
              >
                {getBallChipLabel(ball)}
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
