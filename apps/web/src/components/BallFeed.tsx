import type { BallWsMessage } from '@krikbuzz/shared';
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
      classes: 'border-rose-500/50 bg-rose-500/20 text-rose-200',
    };
  }
  if (ball.isBoundarySix) {
    return {
      label: '6',
      classes: 'border-amber-400/50 bg-amber-500/20 text-amber-200',
    };
  }
  if (ball.isBoundaryFour) {
    return {
      label: '4',
      classes: 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200',
    };
  }
  if (ball.extrasType === 'wide') {
    return {
      label: 'Wd',
      classes: 'border-sky-400/40 bg-sky-500/15 text-sky-200',
    };
  }
  if (ball.extrasType === 'no_ball') {
    return {
      label: 'Nb',
      classes: 'border-sky-400/40 bg-sky-500/15 text-sky-200',
    };
  }
  if (ball.extrasType === 'bye') {
    return {
      label: `B${String(ball.runsExtras)}`,
      classes: 'border-sky-400/40 bg-sky-500/15 text-sky-200',
    };
  }
  if (ball.extrasType === 'leg_bye') {
    return {
      label: `Lb${String(ball.runsExtras)}`,
      classes: 'border-sky-400/40 bg-sky-500/15 text-sky-200',
    };
  }
  if (ball.totalRuns === 0) {
    return {
      label: '0',
      classes: 'border-slate-700 bg-slate-900 text-slate-400',
    };
  }
  return {
    label: String(ball.totalRuns),
    classes: 'border-slate-600 bg-slate-800 text-slate-100',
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

export const BallFeed = memo(function BallFeed({ balls }: BallFeedProps) {
  const [visibleLimit, setVisibleLimit] = useState<number>(PAGE_SIZE);

  if (balls.length === 0) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#0d1713] p-8 text-center">
        <p className="text-sm font-medium text-slate-300">
          Waiting for the next delivery...
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Live balls will appear here as soon as they are bowled.
        </p>
      </div>
    );
  }

  const visibleBalls = balls.slice(0, visibleLimit);
  const remainingCount = Math.max(0, balls.length - visibleBalls.length);

  return (
    <div className="space-y-2.5" data-testid="ball-feed">
      {visibleBalls.map((ball, index) => {
        const badge = formatBallBadge(ball);
        const overLabel = `${String(ball.over - 1)}.${String(ball.ballInOver)}`;
        const isLatest = index === 0;

        return (
          <motion.article
            key={ball.seq}
            initial={isLatest ? { opacity: 0, y: -6 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18 }}
            data-seq={ball.seq}
            className="rounded-xl border border-slate-800/90 bg-[#0d1713] p-3.5"
          >
            <div className="flex items-start gap-3">
              <div className="flex w-11 shrink-0 flex-col items-center gap-1">
                <span className="text-xs font-semibold text-slate-400 tabular-nums">
                  {overLabel}
                </span>
                <span
                  className={`inline-flex h-8 min-w-8 items-center justify-center rounded-lg border px-1.5 text-xs font-bold tabular-nums ${badge.classes}`}
                >
                  {badge.label}
                </span>
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium text-white">
                    {ball.bowler} to {ball.striker},{' '}
                    <span className="text-emerald-300">
                      {describeDelivery(ball)}
                    </span>
                  </p>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    #{String(ball.seq)}
                  </span>
                </div>

                <p
                  className={`mt-1.5 min-h-[1.25rem] text-xs leading-relaxed ${
                    ball.commentary
                      ? 'text-slate-300'
                      : 'italic text-slate-500'
                  }`}
                >
                  {ball.commentary ?? 'Commentary generating...'}
                </p>
              </div>
            </div>
          </motion.article>
        );
      })}

      {remainingCount > 0 && (
        <div className="pt-2 text-center">
          <button
            type="button"
            onClick={() => {
              setVisibleLimit((prev) => prev + PAGE_SIZE);
            }}
            className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            Show more deliveries ({String(remainingCount)} remaining)
          </button>
        </div>
      )}
    </div>
  );
});
