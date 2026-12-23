import {
  PREDICTION_BUCKETS,
  type LeaderboardEntry,
  type PredictionBucket,
  type PredictionDto,
  type PredictionResultWsMessage,
  type PredictionWindow,
} from '@krikbuzz/shared';
import { Lock, Trophy } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { apiClient } from '../lib/api';

interface PredictPanelProps {
  matchId: string;
  window: PredictionWindow | null;
  latestResult: PredictionResultWsMessage | null;
  leaderboard: LeaderboardEntry[];
}

const BUCKET_LABELS: Record<PredictionBucket, { title: string; hint: string }> = {
  '0-5': { title: '0 – 5', hint: 'Tight over' },
  '6-10': { title: '6 – 10', hint: 'Balanced' },
  '11+': { title: '11+', hint: 'Big over' },
};

export function PredictPanel({
  matchId,
  window: predictionWindow,
  latestResult,
  leaderboard,
}: PredictPanelProps) {
  const { user, isAuthenticated } = useAuth();
  const [myPredictions, setMyPredictions] = useState<PredictionDto[]>([]);
  const [isLoadingMine, setIsLoadingMine] = useState<boolean>(false);
  const [submittingBucket, setSubmittingBucket] =
    useState<PredictionBucket | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadMyPredictions = useCallback(async () => {
    if (!isAuthenticated) {
      setMyPredictions([]);
      return;
    }
    setIsLoadingMine(true);
    try {
      const res = await apiClient.getMyPredictions(matchId);
      setMyPredictions(res.predictions);
    } catch {
      // Ignore transient refresh error
    } finally {
      setIsLoadingMine(false);
    }
  }, [isAuthenticated, matchId]);

  useEffect(() => {
    void loadMyPredictions();
  }, [loadMyPredictions, latestResult]);

  const activePick = predictionWindow
    ? myPredictions.find(
        (p) =>
          p.cycle === predictionWindow.cycle &&
          p.innings === predictionWindow.innings &&
          p.over === predictionWindow.over,
      )
    : undefined;

  const handlePick = async (bucket: PredictionBucket): Promise<void> => {
    if (!predictionWindow || !predictionWindow.isOpen || activePick) {
      return;
    }
    setError(null);
    setSubmittingBucket(bucket);
    try {
      const res = await apiClient.submitPrediction(matchId, {
        innings: predictionWindow.innings,
        over: predictionWindow.over,
        bucket,
      });
      setMyPredictions((prev) => [
        res.prediction,
        ...prev.filter((p) => p.id !== res.prediction.id),
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save prediction');
    } finally {
      setSubmittingBucket(null);
    }
  };

  const recentScored = myPredictions.slice(0, 6);

  return (
    <div className="space-y-4">
      <section
        aria-label="Over prediction"
        className="rounded-xl border border-emerald-900/60 bg-[#0d1713] p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">
              {predictionWindow && predictionWindow.isOpen
                ? `Predict Innings ${String(predictionWindow.innings)} · Over ${String(predictionWindow.over)}`
                : 'Predictions Locked'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              10 pts for exact bucket · 3 pts for adjacent bucket
            </p>
          </div>

          {(!predictionWindow || !predictionWindow.isOpen) && (
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-xs font-medium text-slate-300">
              <Lock className="h-3 w-3" aria-hidden="true" />
              <span>Locked</span>
            </span>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
          >
            {error}
          </div>
        )}

        {!isAuthenticated ? (
          <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/70 p-4 text-center">
            <p className="text-sm font-medium text-slate-200">
              Log in to submit your over prediction
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Guests can watch live scores and the leaderboard.
            </p>
            <div className="mt-3 flex justify-center gap-2">
              <Link
                to="/login"
                className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
              >
                Log in
              </Link>
              <Link
                to="/signup"
                className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                Sign up
              </Link>
            </div>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-3 gap-2.5">
            {PREDICTION_BUCKETS.map((bucket) => {
              const meta = BUCKET_LABELS[bucket];
              const isSelected = activePick?.bucket === bucket;
              const isDisabled =
                !predictionWindow ||
                !predictionWindow.isOpen ||
                Boolean(activePick) ||
                submittingBucket !== null;

              return (
                <button
                  key={bucket}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => {
                    void handlePick(bucket);
                  }}
                  aria-pressed={isSelected}
                  className={`flex flex-col items-center justify-center rounded-xl border px-3 py-4 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                    isSelected
                      ? 'border-emerald-400 bg-emerald-500/20 text-white'
                      : isDisabled
                        ? 'border-slate-800 bg-slate-950/60 text-slate-500'
                        : 'border-slate-700 bg-slate-900/90 text-slate-100 hover:border-emerald-500/60 hover:bg-emerald-950/40'
                  }`}
                >
                  <span className="text-base font-bold tabular-nums sm:text-lg">
                    {meta.title}
                  </span>
                  <span className="mt-1 text-[11px] text-slate-400">
                    {isSelected
                      ? 'Your pick'
                      : submittingBucket === bucket
                        ? 'Saving...'
                        : meta.hint}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {isAuthenticated && activePick && (
          <p className="mt-3 text-xs font-medium text-emerald-300">
            Locked in <span className="font-bold">{activePick.bucket}</span> runs
            for Innings {String(activePick.innings)}, Over{' '}
            {String(activePick.over)}.
          </p>
        )}
      </section>

      {isAuthenticated && (
        <section
          aria-label="Your recent predictions"
          className="rounded-xl border border-slate-800 bg-[#0d1713] p-4"
        >
          <h3 className="text-sm font-semibold text-white">Your Picks</h3>
          {isLoadingMine && recentScored.length === 0 ? (
            <p className="mt-2 text-xs text-slate-400">Loading your picks...</p>
          ) : recentScored.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">
              No predictions submitted yet.
            </p>
          ) : (
            <ul className="mt-3 space-y-2">
              {recentScored.map((pred) => (
                <li
                  key={pred.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-slate-800/80 bg-slate-950/50 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-medium text-slate-200">
                      Inn {String(pred.innings)} · Over {String(pred.over)}
                    </span>
                    <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 font-semibold text-emerald-300">
                      {pred.bucket}
                    </span>
                  </div>
                  <div className="text-right tabular-nums">
                    {pred.status === 'pending' ? (
                      <span className="text-slate-400">Pending</span>
                    ) : pred.status === 'void' ? (
                      <span className="text-slate-500">Void (0 pts)</span>
                    ) : (
                      <span
                        className={
                          pred.pointsAwarded === 10
                            ? 'font-semibold text-emerald-400'
                            : pred.pointsAwarded === 3
                              ? 'font-semibold text-amber-300'
                              : 'text-slate-400'
                        }
                      >
                        {String(pred.actualRuns ?? 0)} runs · +
                        {String(pred.pointsAwarded ?? 0)} pts
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section
        aria-label="Live leaderboard"
        className="rounded-xl border border-slate-800 bg-[#0d1713] p-4"
      >
        <div className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-amber-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-white">Live Leaderboard</h3>
        </div>

        {leaderboard.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">
            No scored predictions yet. Predict the next over to get on the board!
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3 font-medium">Rank</th>
                  <th className="py-2 pr-3 font-medium">Fan</th>
                  <th className="py-2 pr-3 text-right font-medium">Exact</th>
                  <th className="py-2 text-right font-medium">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {leaderboard.map((entry) => {
                  const isMe = user?.id === entry.userId;
                  return (
                    <tr
                      key={entry.userId}
                      className={
                        isMe
                          ? 'bg-emerald-500/15 font-semibold text-emerald-200'
                          : 'text-slate-200'
                      }
                    >
                      <td className="py-2 pr-3 tabular-nums">
                        #{String(entry.rank)}
                      </td>
                      <td className="py-2 pr-3">
                        {entry.name}
                        {isMe ? ' (You)' : ''}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {String(entry.correctCount)}
                      </td>
                      <td className="py-2 text-right font-semibold tabular-nums">
                        {String(entry.points)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
