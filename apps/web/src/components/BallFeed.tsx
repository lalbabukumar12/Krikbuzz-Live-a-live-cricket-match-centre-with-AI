import type { BallWsMessage } from '@krikbuzz/shared';
import { CircleDot } from 'lucide-react';
import { motion } from 'motion/react';
import { memo, useState } from 'react';

interface BallFeedProps {
  balls: BallWsMessage[];
}

const PAGE_SIZE = 40;

function formatBallBadge(ball: BallWsMessage): {
  label: string;
  classes: string;
} {
  if (ball.isWicket) {
    return {
      label: 'W',
      classes: 'border-danger/60 bg-danger/20 text-danger',
    };
  }
  if (ball.isBoundarySix) {
    return {
      label: '6',
      classes: 'border-warning/60 bg-warning/20 text-warning',
    };
  }
  if (ball.isBoundaryFour) {
    return {
      label: '4',
      classes: 'border-primary/60 bg-primary/20 text-primary',
    };
  }
  if (ball.extrasType === 'wide') {
    return {
      label: 'Wd',
      classes: 'border-border-strong bg-surface-3 text-foreground',
    };
  }
  if (ball.extrasType === 'no_ball') {
    return {
      label: 'Nb',
      classes: 'border-border-strong bg-surface-3 text-foreground',
    };
  }
  if (ball.extrasType === 'bye') {
    return {
      label: `B${String(ball.runsExtras)}`,
      classes: 'border-border-strong bg-surface-3 text-foreground',
    };
  }
  if (ball.extrasType === 'leg_bye') {
    return {
      label: `Lb${String(ball.runsExtras)}`,
      classes: 'border-border-strong bg-surface-3 text-foreground',
    };
  }
  if (ball.totalRuns === 0) {
    return {
      label: '0',
      classes: 'border-border bg-surface-2 text-subtle',
    };
  }
  return {
    label: String(ball.totalRuns),
    classes: 'border-border-strong bg-surface-3 text-foreground',
  };
}

function describeDelivery(ball: BallWsMessage): string {
  if (ball.isWicket) {
    const outPlayer = ball.dismissedPlayer ?? ball.striker;
    return `WICKET! ${outPlayer} (${ball.wicketType ?? 'out'})`;
  }
  if (ball.isBoundarySix) return 'SIX runs!';
  if (ball.isBoundaryFour) return 'FOUR runs!';
  if (ball.extrasType === 'wide') {
    return `Wide (+${String(ball.totalRuns)})`;
  }
  if (ball.extrasType === 'no_ball') {
    return `No ball (+${String(ball.totalRuns)})`;
  }
  if (ball.extrasType === 'bye') {
    return `${String(ball.totalRuns)} bye`;
  }
  if (ball.extrasType === 'leg_bye') {
    return `${String(ball.totalRuns)} leg bye`;
  }
  if (ball.totalRuns === 0) return 'No run';
  if (ball.totalRuns === 1) return '1 run';
  return `${String(ball.totalRuns)} runs`;
}

function getDeliveryTone(ball: BallWsMessage): string {
  if (ball.isWicket) return 'text-danger';
  if (ball.isBoundarySix) return 'text-warning';
  if (ball.isBoundaryFour) return 'text-primary';
  if (ball.extrasType !== null || ball.totalRuns === 0) return 'text-muted';
  return 'text-foreground';
}

export const BallFeed = memo(function BallFeed({ balls }: BallFeedProps) {
  const [visibleLimit, setVisibleLimit] = useState<number>(PAGE_SIZE);

  if (balls.length === 0) {
    return (
      <div
        data-testid="ball-feed"
        className="rounded-2xl border border-border bg-surface p-10 text-center"
      >
        <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-border-strong bg-surface-2 text-muted">
          <CircleDot className="h-5 w-5" aria-hidden="true" />
        </span>
        <p className="mt-3 text-sm font-semibold text-foreground">
          Waiting for the next delivery
        </p>
        <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-muted">
          Live balls, commentary and milestones appear here the moment they are
          bowled.
        </p>
      </div>
    );
  }

  const visibleBalls = balls.slice(0, visibleLimit);
  const remainingCount = Math.max(0, balls.length - visibleBalls.length);

  return (
    <section
      aria-label="Ball-by-ball feed"
      data-testid="ball-feed"
      className="overflow-hidden rounded-2xl border border-border bg-surface"
    >
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">Ball-by-ball</h2>
          <span className="rounded-full border border-border bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-muted tabular-nums">
            {String(balls.length)} deliveries
          </span>
        </div>
        <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
          Newest first
        </span>
      </header>

      <ol className="divide-y divide-border/70">
        {visibleBalls.map((ball, index) => {
          const badge = formatBallBadge(ball);
          const overLabel = `${String(ball.over - 1)}.${String(ball.ballInOver)}`;
          const isLatest = index === 0;
          const rowTint = ball.isWicket
            ? 'bg-danger/[0.06]'
            : isLatest
              ? 'bg-primary/[0.04]'
              : '';

          return (
            <motion.li
              key={ball.seq}
              initial={isLatest ? { opacity: 0, y: -6 } : false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18 }}
              data-seq={ball.seq}
              className={`flex gap-3 px-4 py-3.5 sm:gap-4 sm:px-5 ${rowTint}`}
            >
              <div className="flex w-11 shrink-0 flex-col items-center gap-1.5 pt-0.5">
                <span className="font-display text-sm font-semibold leading-none tracking-wide text-subtle tabular-nums">
                  {overLabel}
                </span>
                <span
                  className={`inline-flex h-9 min-w-9 items-center justify-center rounded-lg border px-1.5 font-display text-lg font-bold leading-none tabular-nums ${badge.classes}`}
                >
                  {badge.label}
                </span>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <p className="text-sm font-medium text-foreground">
                    {ball.bowler} to {ball.striker}
                  </p>
                  <p
                    className={`text-sm font-semibold ${getDeliveryTone(ball)}`}
                  >
                    {describeDelivery(ball)}
                  </p>
                  {isLatest && (
                    <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary">
                      Latest
                    </span>
                  )}
                </div>

                <p
                  className={`mt-1 min-h-5 text-[13px] leading-relaxed ${
                    ball.commentary ? 'text-muted' : 'italic text-subtle'
                  }`}
                >
                  {ball.commentary ?? 'Commentary generating…'}
                </p>
              </div>

              <span className="hidden shrink-0 pt-0.5 text-[11px] font-medium text-subtle tabular-nums sm:block">
                #{String(ball.seq)}
              </span>
            </motion.li>
          );
        })}
      </ol>

      {remainingCount > 0 && (
        <div className="border-t border-border px-4 py-3 sm:px-5">
          <button
            type="button"
            onClick={() => {
              setVisibleLimit((prev) => prev + PAGE_SIZE);
            }}
            className="w-full rounded-xl border border-border-strong bg-surface-2 px-4 py-2.5 text-xs font-semibold text-foreground transition-colors hover:border-primary/50 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Show more deliveries{' '}
            <span className="font-medium text-muted">
              ({String(remainingCount)} remaining)
            </span>
          </button>
        </div>
      )}
    </section>
  );
});
