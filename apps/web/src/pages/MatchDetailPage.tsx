import {
  ArrowLeft,
  CircleDot,
  Info,
  MessageSquare,
  Play,
  Radio,
  Sparkles,
  Target,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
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

const TABS: Array<{ id: MatchTab; label: string; icon: LucideIcon }> = [
  { id: 'feed', label: 'Feed', icon: CircleDot },
  { id: 'predict', label: 'Predict', icon: Target },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'ask', label: 'Ask', icon: Sparkles },
];

const KEY_CHIPS: Array<{ label: string; classes: string; caption: string }> = [
  {
    label: '4',
    classes: 'border-primary/60 bg-primary/20 text-primary',
    caption: 'Boundary four',
  },
  {
    label: '6',
    classes: 'border-warning/60 bg-warning/20 text-warning',
    caption: 'Boundary six',
  },
  {
    label: 'W',
    classes: 'border-danger/60 bg-danger/20 text-danger',
    caption: 'Wicket',
  },
  {
    label: 'Wd',
    classes: 'border-border-strong bg-surface-3 text-foreground',
    caption: 'Extras',
  },
];

function MatchDetailSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading match"
      className="space-y-4"
    >
      <div className="space-y-3">
        <div className="h-3 w-24 animate-pulse rounded-full bg-surface-2" />
        <div className="h-9 w-72 max-w-full animate-pulse rounded-lg bg-surface-2" />
      </div>
      <div className="h-64 animate-pulse rounded-2xl border border-border bg-surface sm:h-56" />
      <div className="h-20 animate-pulse rounded-2xl border border-border bg-surface" />
      <div className="h-64 animate-pulse rounded-2xl border border-border bg-surface" />
    </div>
  );
}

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
    <main
      id="main-content"
      className="mx-auto w-full max-w-6xl px-4 pb-16 pt-5 sm:px-6 sm:pt-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-muted transition-colors hover:border-border-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>All matches</span>
        </Link>

        <div className="flex items-center gap-2">
          <WicketAlertButton matchId={id} />
          {user?.role === 'admin' && scoreboard && (
            <button
              type="button"
              disabled={isSimulating}
              onClick={() => {
                void handleAdminSimulate();
              }}
              className="inline-flex items-center gap-1.5 rounded-full bg-warning px-3.5 py-1.5 text-xs font-semibold text-on-primary transition-colors hover:bg-warning/90 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-warning"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isSimulating ? 'Bowling…' : 'Bowl ball'}</span>
            </button>
          )}
        </div>
      </div>

      {simError && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2 rounded-xl border border-danger/40 bg-danger/10 px-3.5 py-2.5 text-xs font-medium text-danger"
        >
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{simError}</span>
        </div>
      )}

      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      {isLoading && !scoreboard ? (
        <MatchDetailSkeleton />
      ) : error && !scoreboard ? (
        <div
          role="alert"
          className="rounded-2xl border border-danger/40 bg-danger/10 p-8 text-center"
        >
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-danger/40 bg-danger/15 text-danger">
            <TriangleAlert className="h-5 w-5" aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-semibold text-foreground">{error}</p>
          <button
            type="button"
            onClick={retry}
            className="mt-4 rounded-full bg-danger px-5 py-2 text-xs font-semibold text-background transition-colors hover:bg-danger/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger"
          >
            Retry
          </button>
        </div>
      ) : scoreboard ? (
        <div className="space-y-4 sm:space-y-5">
          <header>
            <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.24em] text-primary">
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              Match centre
            </p>
            <h1 className="mt-1.5 text-balance font-display text-3xl font-bold uppercase leading-none tracking-wide text-foreground sm:text-4xl">
              {match?.title ?? 'Live match'}
            </h1>
            {match && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <span className="rounded-full border border-border bg-surface px-2.5 py-1">
                  {match.format}
                </span>
                <span className="rounded-full border border-border bg-surface px-2.5 py-1">
                  {String(match.oversPerInnings)} overs
                </span>
                <span className="rounded-full border border-border bg-surface px-2.5 py-1">
                  {match.teamAShort} vs {match.teamBShort}
                </span>
              </div>
            )}
          </header>

          <Scoreboard
            title={match?.title ?? 'Live Match'}
            scoreboard={scoreboard}
            balls={balls}
            status={status}
            lastUpdatedAt={lastUpdatedAt}
            oversPerInnings={match?.oversPerInnings}
          />

          <SummaryCard summaries={summaries} />

          <div className="grid gap-4 lg:grid-cols-12 lg:gap-5">
            <div className="min-w-0 lg:col-span-8">
              <div
                role="tablist"
                aria-label="Match sections"
                className="mb-3 flex gap-1 rounded-full border border-border bg-surface p-1 sm:mb-4"
              >
                {TABS.map((tab, index) => {
                  const selected = activeTab === tab.id;
                  const Icon = tab.icon;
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
                      className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-2 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:text-sm ${
                        selected
                          ? 'bg-primary text-on-primary'
                          : 'text-muted hover:bg-surface-2 hover:text-foreground'
                      }`}
                    >
                      <Icon
                        className="hidden h-4 w-4 sm:block"
                        aria-hidden="true"
                      />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="min-h-[16rem]">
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
                        <div className="h-64 animate-pulse rounded-2xl border border-border bg-surface" />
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
                        <div className="h-64 animate-pulse rounded-2xl border border-border bg-surface" />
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
                        <div className="h-64 animate-pulse rounded-2xl border border-border bg-surface" />
                      }
                    >
                      <AskPanel matchId={id} />
                    </Suspense>
                  )}
                </div>
              </div>
            </div>

            <aside aria-label="Match information" className="space-y-3 lg:col-span-4">
              <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-border-strong bg-surface-2 text-muted">
                    <Info className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h2 className="text-sm font-semibold text-foreground">
                    Match info
                  </h2>
                </div>

                <dl className="mt-2 divide-y divide-border/70 text-sm">
                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <dt className="text-xs font-medium text-muted">Format</dt>
                    <dd className="font-medium text-foreground">
                      {match?.format ?? 'T20'} ·{' '}
                      {String(match?.oversPerInnings ?? 20)} overs
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <dt className="text-xs font-medium text-muted">Teams</dt>
                    <dd className="font-medium text-foreground">
                      {match?.teamAShort ?? scoreboard.battingTeamShort} vs{' '}
                      {match?.teamBShort ?? scoreboard.bowlingTeamShort}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <dt className="text-xs font-medium text-muted">Innings</dt>
                    <dd className="font-medium text-foreground">
                      {scoreboard.innings === 1 ? '1st innings' : '2nd innings'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 py-2.5">
                    <dt className="text-xs font-medium text-muted">
                      Last sequence
                    </dt>
                    <dd className="font-display text-lg font-semibold leading-none text-primary tabular-nums">
                      #{String(scoreboard.lastSeq)}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
                <h2 className="text-sm font-semibold text-foreground">
                  Scoreboard key
                </h2>
                <ul className="mt-3 grid grid-cols-2 gap-2.5 text-xs text-muted">
                  {KEY_CHIPS.map((chip) => (
                    <li key={chip.label} className="flex items-center gap-2">
                      <span
                        className={`inline-flex h-6 min-w-6 items-center justify-center rounded-md border px-1 font-display text-sm font-bold leading-none tabular-nums ${chip.classes}`}
                      >
                        {chip.label}
                      </span>
                      <span>{chip.caption}</span>
                    </li>
                  ))}
                </ul>
              </section>
            </aside>
          </div>
        </div>
      ) : null}
    </main>
  );
}
