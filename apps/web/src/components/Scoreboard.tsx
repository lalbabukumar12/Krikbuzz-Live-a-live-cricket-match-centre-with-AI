import type { BallWsMessage, ScoreboardSnapshot } from '@krikbuzz/shared';
import { RefreshCw, WifiOff } from 'lucide-react';
import type { ConnectionStatus } from '../hooks/useLiveMatch';

interface ScoreboardProps {
  title: string;
  scoreboard: ScoreboardSnapshot;
  balls: BallWsMessage[];
  status: ConnectionStatus;
  lastUpdatedAt?: string | null;
  oversPerInnings?: number;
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
    return 'border-danger/60 bg-danger/20 text-danger';
  }
  if (ball.isBoundarySix) {
    return 'border-warning/60 bg-warning/20 text-warning';
  }
  if (ball.isBoundaryFour) {
    return 'border-primary/60 bg-primary/20 text-primary';
  }
  if (ball.extrasType !== null) {
    return 'border-border-strong bg-surface-3 text-foreground';
  }
  if (ball.totalRuns === 0) {
    return 'border-border bg-surface-2 text-subtle';
  }
  return 'border-border-strong bg-surface-3 text-foreground';
}

function StatusBadge({ status }: { status: ConnectionStatus }) {
  if (status === 'Live') {
    return (
      <span
        data-testid="connection-status"
        className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-primary"
      >
        <span className="relative flex h-2 w-2" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-primary opacity-60 motion-reduce:animate-none" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
        </span>
        <span>Live</span>
      </span>
    );
  }

  if (status === 'Reconnecting') {
    return (
      <span
        data-testid="connection-status"
        className="inline-flex items-center gap-1.5 rounded-full border border-warning/40 bg-warning/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-warning"
      >
        <RefreshCw className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        <span>Reconnecting</span>
      </span>
    );
  }

  return (
    <span
      data-testid="connection-status"
      className="inline-flex items-center gap-1.5 rounded-full border border-danger/40 bg-danger/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-danger"
    >
      <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Offline</span>
    </span>
  );
}

interface StatTileProps {
  label: string;
  value: string;
  tone?: 'default' | 'warning';
}

function StatTile({ label, value, tone = 'default' }: StatTileProps) {
  return (
    <div className="bg-surface px-3 py-2.5 sm:px-3.5">
      <dt className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
        {label}
      </dt>
      <dd
        className={`mt-1 font-display text-2xl font-semibold leading-none tabular-nums ${
          tone === 'warning' ? 'text-warning' : 'text-foreground'
        }`}
      >
        {value}
      </dd>
    </div>
  );
}

export function Scoreboard({
  title,
  scoreboard,
  balls,
  status,
  lastUpdatedAt,
  oversPerInnings = 20,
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

  const totalInningsBalls = Math.max(1, oversPerInnings * 6);
  const oversProgress = Math.min(
    100,
    Math.round((scoreboard.legalBalls / totalInningsBalls) * 100),
  );

  const isChase =
    scoreboard.innings === 2 && scoreboard.target !== null && scoreboard.target > 0;
  const chaseTarget = scoreboard.target ?? 0;
  const chaseProgress = isChase
    ? Math.min(100, Math.round((scoreboard.runs / chaseTarget) * 100))
    : 0;

  const phaseLabel = scoreboard.isMatchComplete
    ? 'Result'
    : scoreboard.isInningsComplete
      ? 'Innings break'
      : `Innings ${String(scoreboard.innings)}`;

  return (
    <section
      aria-label="Live scoreboard"
      className="pitch-lines relative overflow-hidden rounded-2xl border border-border bg-surface shadow-[0_24px_50px_-32px_rgba(0,0,0,0.95)]"
    >
      <div className="absolute inset-x-0 top-0 h-0.5 bg-surface-3" aria-hidden="true">
        <div
          className="h-full bg-primary transition-[width] duration-500 motion-reduce:transition-none"
          style={{ width: `${String(oversProgress)}%` }}
        />
      </div>

      <div className="p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 rounded-full border border-border-strong bg-surface-2 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.16em] text-muted">
              {phaseLabel}
            </span>
            <p className="truncate text-xs font-medium text-muted">{title}</p>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="hidden text-[11px] font-medium text-subtle tabular-nums sm:inline">
              Cycle {String(scoreboard.cycle)} · Seq #{String(scoreboard.lastSeq)}
            </span>
            <StatusBadge status={status} />
          </div>
        </div>

        {status === 'Offline' && lastUpdatedAt && (
          <p className="mt-2.5 flex items-center gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs font-medium text-danger">
            <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Offline — showing cached score, last updated at{' '}
              {new Date(lastUpdatedAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
          </p>
        )}

        <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-primary/30 bg-primary/10 font-display text-base font-bold uppercase tracking-wide text-primary">
                {scoreboard.battingTeamShort.slice(0, 3)}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">
                  {scoreboard.battingTeam}
                </p>
                <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-subtle">
                  Batting · vs {scoreboard.bowlingTeamShort}
                </p>
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <span
                data-testid="scoreboard-score"
                className="font-display text-6xl font-bold leading-[0.85] tracking-wide text-foreground tabular-nums sm:text-7xl"
              >
                {String(scoreboard.runs)}/{String(scoreboard.wickets)}
              </span>
              <span
                data-testid="scoreboard-overs"
                className="text-base font-medium text-muted tabular-nums sm:text-lg"
              >
                ({scoreboard.overs} ov)
              </span>
            </div>
          </div>

          <dl className="grid w-full grid-cols-3 gap-px overflow-hidden rounded-xl border border-border bg-border sm:w-auto sm:min-w-[264px]">
            <StatTile label="CRR" value={scoreboard.runRate.toFixed(2)} />
            {isChase ? (
              <>
                <StatTile label="Target" value={String(scoreboard.target)} />
                <StatTile
                  label="RRR"
                  value={
                    scoreboard.requiredRunRate !== null
                      ? scoreboard.requiredRunRate.toFixed(2)
                      : '—'
                  }
                  tone="warning"
                />
              </>
            ) : (
              <>
                <StatTile label="Balls left" value={String(scoreboard.ballsRemaining)} />
                <StatTile
                  label="Wkts left"
                  value={String(Math.max(0, 10 - scoreboard.wickets))}
                />
              </>
            )}
          </dl>
        </div>

        {isChase &&
          scoreboard.innings1Score &&
          !scoreboard.isMatchComplete && (
            <div className="mt-4 rounded-xl border border-border bg-background/60 px-3.5 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <p className="text-xs font-medium text-muted tabular-nums">
                  {scoreboard.innings1Score.battingTeamShort}{' '}
                  {String(scoreboard.innings1Score.runs)}/
                  {String(scoreboard.innings1Score.wickets)} (
                  {scoreboard.innings1Score.overs} ov)
                </p>
                <p className="text-xs font-semibold text-foreground tabular-nums sm:text-sm">
                  Need{' '}
                  <span className="font-display text-lg font-bold text-primary">
                    {String(scoreboard.runsNeeded ?? 0)}
                  </span>{' '}
                  runs from{' '}
                  <span className="font-display text-lg font-bold text-primary">
                    {String(scoreboard.ballsRemaining)}
                  </span>{' '}
                  balls
                </p>
              </div>
              <div
                className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-surface-3"
                aria-hidden="true"
              >
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none"
                  style={{ width: `${String(chaseProgress)}%` }}
                />
              </div>
            </div>
          )}

        {scoreboard.resultText && (
          <p className="mt-3 flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-3.5 py-2.5 text-sm font-semibold text-primary">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
            <span>{scoreboard.resultText}</span>
          </p>
        )}

        <div className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-3">
          <div className="bg-surface px-3.5 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
              Striker
            </p>
            <p className="mt-0.5 truncate text-sm font-semibold text-foreground">
              {scoreboard.striker}
              <span className="text-primary" aria-hidden="true">
                {' '}*
              </span>
              <span className="sr-only"> (on strike)</span>
            </p>
          </div>
          <div className="bg-surface px-3.5 py-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
              Non-striker
            </p>
            <p className="mt-0.5 truncate text-sm font-medium text-muted">
              {scoreboard.nonStriker}
            </p>
          </div>
          <div className="col-span-2 bg-surface px-3.5 py-2.5 sm:col-span-1">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
              Bowler
            </p>
            <p className="mt-0.5 truncate text-sm font-medium text-muted">
              {scoreboard.bowler}
            </p>
          </div>
        </div>

        <div className="mt-4 border-t border-border/80 pt-3.5">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle tabular-nums">
              This over · Over {String(activeOverNumber)}
            </p>
            {currentOverBalls.length > 0 && (
              <span className="text-[11px] font-medium text-subtle tabular-nums">
                {String(currentOverBalls.length)}{' '}
                {currentOverBalls.length === 1 ? 'ball' : 'balls'}
              </span>
            )}
          </div>

          {currentOverBalls.length === 0 ? (
            <p className="mt-2 text-xs text-subtle">First ball coming up…</p>
          ) : (
            <div className="scrollbar-slim mt-2 flex items-center gap-1.5 overflow-x-auto pb-1">
              {currentOverBalls.map((ball, index) => {
                const isLatestBall = index === currentOverBalls.length - 1;
                return (
                  <span
                    key={ball.seq}
                    title={`Seq ${String(ball.seq)}: ${ball.bowler} to ${ball.striker}`}
                    className={`inline-flex h-8 min-w-8 shrink-0 items-center justify-center rounded-lg border px-1.5 font-display text-base font-bold leading-none tabular-nums ${getBallChipClass(ball)} ${
                      isLatestBall ? 'ring-1 ring-foreground/30' : ''
                    }`}
                  >
                    {getBallChipLabel(ball)}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
