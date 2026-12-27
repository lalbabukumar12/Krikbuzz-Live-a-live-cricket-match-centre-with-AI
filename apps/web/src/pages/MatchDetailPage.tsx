import { ArrowLeft, Play } from 'lucide-react';
import { lazy, Suspense, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BallFeed } from '../components/BallFeed';
import { Scoreboard } from '../components/Scoreboard';
import { SummaryCard } from '../components/SummaryCard';
import { WicketAlertButton } from '../components/WicketAlertButton';

const AskPanel = lazy(() =>
  import('../components/AskPanel').then((m) => ({ default: m.AskPanel })),
);
const ChatPanel = lazy(() =>
  import('../components/ChatPanel').then((m) => ({ default: m.ChatPanel })),
);
const PredictPanel = lazy(() =>
  import('../components/PredictPanel').then((m) => ({
    default: m.PredictPanel,
  })),
);
import { useAuth } from '../context/useAuth';
import { useLiveMatch } from '../hooks/useLiveMatch';
import { apiClient } from '../lib/api';

type MatchTab = 'feed' | 'predict' | 'chat' | 'ask';

const TABS: Array<{ id: MatchTab; label: string }> = [
  { id: 'feed', label: 'Feed' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask' },
];

export function MatchDetailPage() {
  const { id = 'demo' } = useParams<{ id: string }>();
  const { user } = useAuth();
  const {
    match,
    scoreboard,
    balls,
    status,
    announcement,
    predictionWindow,
    latestPredictionResult,
    leaderboard,
    chatMessages,
    summaries,
    lastUpdatedAt,
    isLoading,
    error,
    retry,
  } = useLiveMatch(id);

  const [activeTab, setActiveTab] = useState<MatchTab>('feed');
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [simError, setSimError] = useState<string | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void => {
    let nextIndex = index;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TABS.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    const nextTab = TABS[nextIndex];
    if (nextTab) {
      setActiveTab(nextTab.id);
      tabRefs.current[nextIndex]?.focus();
    }
  };

  const handleAdminSimulate = async (): Promise<void> => {
    setIsSimulating(true);
    setSimError(null);
    try {
      await apiClient.simulateBall(id);
    } catch (err) {
      setSimError(err instanceof Error ? err.message : 'Failed to bowl ball');
    } finally {
      setIsSimulating(false);
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-4 pb-12">
      <div className="mb-3 flex items-center justify-between gap-2">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>All Matches</span>
        </Link>

        <div className="flex items-center gap-2">
          <WicketAlertButton matchId={id} />
          {user?.role === 'admin' && (
            <button
              type="button"
              disabled={isSimulating}
              onClick={() => {
                void handleAdminSimulate();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isSimulating ? 'Bowling...' : 'Bowl Ball'}</span>
            </button>
          )}
        </div>
      </div>

      {simError && (
        <div
          role="alert"
          className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
        >
          {simError}
        </div>
      )}

      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      {error && scoreboard && (
        <div
          role="alert"
          className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
        >
          <span>Showing cached scorecard. {error}</span>
          <button
            type="button"
            onClick={retry}
            className="rounded-md border border-amber-400/50 px-2.5 py-1 font-semibold text-amber-100 hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
          >
            Retry
          </button>
        </div>
      )}

      {isLoading && !scoreboard ? (
        <div
          aria-busy="true"
          aria-label="Loading match"
          className="space-y-4"
        >
          <div className="h-44 animate-pulse rounded-xl border border-slate-800 bg-[#0d1713] p-4" />
          <div className="h-24 animate-pulse rounded-xl border border-slate-800 bg-[#0d1713] p-4" />
          <div className="h-24 animate-pulse rounded-xl border border-slate-800 bg-[#0d1713] p-4" />
        </div>
      ) : error && !scoreboard ? (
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
      ) : scoreboard ? (
        <div className="space-y-4">
          <Scoreboard
            title={match?.title ?? 'Live Match'}
            scoreboard={scoreboard}
            balls={balls}
            status={status}
            lastUpdatedAt={lastUpdatedAt}
          />

          <SummaryCard summaries={summaries} />

          <div className="grid gap-4 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <div
                role="tablist"
                aria-label="Match sections"
                className="mb-3 grid grid-cols-4 gap-1 rounded-xl border border-slate-800 bg-[#0d1713] p-1"
              >
                {TABS.map((tab, index) => {
                  const selected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        tabRefs.current[index] = el;
                      }}
                      id={`tab-${tab.id}`}
                      role="tab"
                      type="button"
                      aria-selected={selected}
                      aria-controls={`panel-${tab.id}`}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => {
                        setActiveTab(tab.id);
                      }}
                      onKeyDown={(e) => {
                        handleTabKeyDown(e, index);
                      }}
                      className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 sm:text-sm ${
                        selected
                          ? 'bg-emerald-500 text-slate-950'
                          : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div
                id="panel-feed"
                role="tabpanel"
                aria-labelledby="tab-feed"
                hidden={activeTab !== 'feed'}
              >
                {activeTab === 'feed' && <BallFeed balls={balls} />}
              </div>

              <div
                id="panel-predict"
                role="tabpanel"
                aria-labelledby="tab-predict"
                hidden={activeTab !== 'predict'}
              >
                {activeTab === 'predict' && (
                  <Suspense
                    fallback={
                      <div className="h-48 animate-pulse rounded-xl border border-slate-800 bg-[#0d1713]" />
                    }
                  >
                    <PredictPanel
                      matchId={id}
                      window={predictionWindow}
                      latestResult={latestPredictionResult}
                      leaderboard={leaderboard}
                    />
                  </Suspense>
                )}
              </div>

              <div
                id="panel-chat"
                role="tabpanel"
                aria-labelledby="tab-chat"
                hidden={activeTab !== 'chat'}
              >
                {activeTab === 'chat' && (
                  <Suspense
                    fallback={
                      <div className="h-48 animate-pulse rounded-xl border border-slate-800 bg-[#0d1713]" />
                    }
                  >
                    <ChatPanel matchId={id} messages={chatMessages} />
                  </Suspense>
                )}
              </div>

              <div
                id="panel-ask"
                role="tabpanel"
                aria-labelledby="tab-ask"
                hidden={activeTab !== 'ask'}
              >
                {activeTab === 'ask' && (
                  <Suspense
                    fallback={
                      <div className="h-48 animate-pulse rounded-xl border border-slate-800 bg-[#0d1713]" />
                    }
                  >
                    <AskPanel matchId={id} />
                  </Suspense>
                )}
              </div>
            </div>

            <aside
              aria-label="Match information"
              className="hidden space-y-4 lg:col-span-4 lg:block"
            >
              <div className="rounded-xl border border-slate-800 bg-[#0d1713] p-4">
                <h2 className="text-sm font-semibold text-white">
                  Match Info
                </h2>
                <dl className="mt-3 space-y-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">Format</dt>
                    <dd className="font-medium text-slate-200">
                      {match?.format ?? 'T20'} ({String(match?.oversPerInnings ?? 20)} ov)
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">Teams</dt>
                    <dd className="font-medium text-slate-200">
                      {match?.teamAShort ?? scoreboard.battingTeamShort} vs{' '}
                      {match?.teamBShort ?? scoreboard.bowlingTeamShort}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-400">Last Sequence</dt>
                    <dd className="font-medium text-emerald-400 tabular-nums">
                      #{String(scoreboard.lastSeq)}
                    </dd>
                  </div>
                </dl>
              </div>
            </aside>
          </div>
        </div>
      ) : null}
    </main>
  );
}
