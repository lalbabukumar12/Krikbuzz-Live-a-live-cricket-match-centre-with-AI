import type {
  BallWsMessage,
  ChatWsMessage,
  CommentaryWsMessage,
  InningsSummaryDto,
  LeaderboardEntry,
  MatchDto,
  PredictionResultWsMessage,
  PredictionWindow,
  ScoreboardSnapshot,
} from '@krikbuzz/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../lib/api';
import { computeReconnectDelay } from '../lib/reconnect';
import { buildMatchWsUrl } from '../lib/wsUrl';

export type ConnectionStatus = 'Live' | 'Reconnecting' | 'Offline';

const MAX_STORED_BALLS = 240;
const CACHED_BALLS_LIMIT = 40;
const CACHE_PERSIST_INTERVAL_MS = 1000;
const WATCHDOG_INTERVAL_MS = 15_000;
const HEARTBEAT_STALE_MS = 75_000;
const FATAL_CLOSE_CODES = new Set([4000, 4001, 4004]);
const STALE_SINCE_CLOSE_CODE = 4009;

function buildAnnouncement(ball: BallWsMessage): string | null {
  if (ball.isWicket) {
    const outName = ball.dismissedPlayer ?? ball.striker;
    return `Wicket! ${outName} is out (${ball.wicketType ?? 'out'}). ${ball.scoreboard.battingTeamShort} ${String(ball.scoreboard.runs)} for ${String(ball.scoreboard.wickets)} in ${ball.scoreboard.overs} overs.`;
  }
  if (ball.isBoundarySix) {
    return `Six! ${ball.striker} hits a maximum. ${ball.scoreboard.battingTeamShort} ${String(ball.scoreboard.runs)} for ${String(ball.scoreboard.wickets)}.`;
  }
  if (ball.isBoundaryFour) {
    return `Four runs! ${ball.striker} finds the boundary.`;
  }
  if (ball.isLegal && ball.ballInOver === 6) {
    return `End of over ${String(ball.over)}. ${ball.scoreboard.battingTeamShort} ${String(ball.scoreboard.runs)} for ${String(ball.scoreboard.wickets)}, run rate ${String(ball.scoreboard.runRate)}.`;
  }
  return null;
}

export interface ChatItem {
  id: string;
  name: string;
  text: string;
  time: string;
}

export interface UseLiveMatchResult {
  match: MatchDto | null;
  scoreboard: ScoreboardSnapshot | null;
  balls: BallWsMessage[];
  lastSeq: number;
  status: ConnectionStatus;
  announcement: string;
  predictionWindow: PredictionWindow | null;
  latestPredictionResult: PredictionResultWsMessage | null;
  leaderboard: LeaderboardEntry[];
  chatMessages: ChatItem[];
  summaries: InningsSummaryDto[];
  lastUpdatedAt: string | null;
  isLoading: boolean;
  error: string | null;
  retry: () => void;
}

export function useLiveMatch(matchId: string): UseLiveMatchResult {
  const [match, setMatch] = useState<MatchDto | null>(null);
  const [scoreboard, setScoreboard] = useState<ScoreboardSnapshot | null>(null);
  const [balls, setBalls] = useState<BallWsMessage[]>([]);
  const [lastSeq, setLastSeq] = useState<number>(0);
  const [status, setStatus] = useState<ConnectionStatus>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine
      ? 'Offline'
      : 'Reconnecting',
  );
  const [announcement, setAnnouncement] = useState<string>('');
  const [predictionWindow, setPredictionWindow] =
    useState<PredictionWindow | null>(null);
  const [latestPredictionResult, setLatestPredictionResult] =
    useState<PredictionResultWsMessage | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatItem[]>([]);
  const [summaries, setSummaries] = useState<InningsSummaryDto[]>([]);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState<number>(0);

  const lastSeqRef = useRef<number>(0);
  const ballsRef = useRef<BallWsMessage[]>([]);
  const scoreboardRef = useRef<ScoreboardSnapshot | null>(null);
  const lastUpdatedRef = useRef<string | null>(null);
  const seenChatIdsRef = useRef<Set<string>>(new Set());
  const pendingCommentaryRef = useRef<Map<number, string>>(new Map());
  const wsRef = useRef<WebSocket | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const attemptRef = useRef<number>(0);
  const isUnmountedRef = useRef<boolean>(false);
  const lastMessageAtRef = useRef<number>(0);

  const retry = useCallback(() => {
    setError(null);
    setIsLoading(true);
    setReloadTick((t) => t + 1);
  }, []);

  useEffect(() => {
    isUnmountedRef.current = false;
    lastSeqRef.current = 0;
    ballsRef.current = [];
    scoreboardRef.current = null;
    lastUpdatedRef.current = null;
    seenChatIdsRef.current.clear();
    pendingCommentaryRef.current.clear();
    setBalls([]);
    setLastSeq(0);
    setScoreboard(null);
    setMatch(null);
    setPredictionWindow(null);
    setLatestPredictionResult(null);
    setLeaderboard([]);
    setChatMessages([]);
    setSummaries([]);
    setLastUpdatedAt(null);
    setError(null);
    setIsLoading(true);

    const cacheKey = `krikbuzz_offline_match_${matchId}`;
    let persistTimer: number | null = null;

    try {
      const rawCached = localStorage.getItem(cacheKey);
      if (rawCached) {
        const cached = JSON.parse(rawCached) as {
          scoreboard?: ScoreboardSnapshot;
          balls?: BallWsMessage[];
          lastSeq?: number;
          updatedAt?: string;
        };
        if (cached.scoreboard) {
          scoreboardRef.current = cached.scoreboard;
          setScoreboard(cached.scoreboard);
          setIsLoading(false);
        }
        if (Array.isArray(cached.balls) && cached.balls.length > 0) {
          const cachedBalls = cached.balls
            .slice()
            .sort((a, b) => b.seq - a.seq)
            .slice(0, MAX_STORED_BALLS);
          ballsRef.current = cachedBalls;
          setBalls(cachedBalls);
        }
        const maxCachedBallSeq = cached.balls?.reduce(
          (max, b) => Math.max(max, b.seq),
          0,
        );
        const cachedSeq = Math.max(
          typeof cached.lastSeq === 'number' ? cached.lastSeq : 0,
          maxCachedBallSeq ?? 0,
        );
        if (cachedSeq > 0) {
          lastSeqRef.current = cachedSeq;
          setLastSeq(cachedSeq);
        }
        if (typeof cached.updatedAt === 'string') {
          lastUpdatedRef.current = cached.updatedAt;
          setLastUpdatedAt(cached.updatedAt);
        }
      }
    } catch {
      // Ignore invalid cache
    }

    let cancelled = false;
    let matchLoadPromise: Promise<void> | null = null;

    const persistCacheNow = (): void => {
      const payload = {
        scoreboard: scoreboardRef.current,
        balls: ballsRef.current.slice(0, CACHED_BALLS_LIMIT),
        lastSeq: lastSeqRef.current,
        updatedAt: lastUpdatedRef.current ?? new Date().toISOString(),
      };
      if (!payload.scoreboard && payload.balls.length === 0) {
        return;
      }
      try {
        localStorage.setItem(cacheKey, JSON.stringify(payload));
      } catch {
        // Ignore storage quota errors
      }
    };

    const scheduleCachePersist = (): void => {
      if (persistTimer !== null) {
        return;
      }
      persistTimer = window.setTimeout(() => {
        persistTimer = null;
        persistCacheNow();
      }, CACHE_PERSIST_INTERVAL_MS);
    };

    const removeCachedMatch = (): void => {
      if (persistTimer !== null) {
        window.clearTimeout(persistTimer);
        persistTimer = null;
      }
      try {
        localStorage.removeItem(cacheKey);
      } catch {
        // Ignore storage errors
      }
    };

    const mergeChatMessages = (incoming: ChatItem[]): void => {
      const fresh: ChatItem[] = [];
      for (const item of incoming) {
        if (!seenChatIdsRef.current.has(item.id)) {
          seenChatIdsRef.current.add(item.id);
          fresh.push(item);
        }
      }
      if (seenChatIdsRef.current.size > 1000) {
        for (const id of Array.from(seenChatIdsRef.current).slice(0, 500)) {
          seenChatIdsRef.current.delete(id);
        }
      }
      if (fresh.length === 0) return;
      setChatMessages((prev) =>
        [...prev, ...fresh]
          .sort((a, b) => a.time.localeCompare(b.time))
          .slice(-150),
      );
    };

    const mapChatRows = (
      messages: Array<{
        id: string;
        name: string;
        text: string;
        time: string;
      }>,
    ): ChatItem[] =>
      messages.map((m) => ({
        id: m.id,
        name: m.name,
        text: m.text,
        time: m.time,
      }));

    const clearRetryTimer = (): void => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };

    const closeSocket = (): void => {
      const current = wsRef.current;
      if (current) {
        current.onopen = null;
        current.onmessage = null;
        current.onerror = null;
        current.onclose = null;
        current.close();
        wsRef.current = null;
      }
    };

    const loadInitialMatch = (): Promise<void> => {
      if (matchLoadPromise) {
        return matchLoadPromise;
      }

      const run = (async (): Promise<void> => {
        try {
          const [res, winRes, lbRes, chatRes, sumRes] = await Promise.all([
            apiClient.getMatches(),
            apiClient.getPredictionWindow(matchId).catch(() => ({ window: null })),
            apiClient.getLeaderboard(matchId).catch(() => ({ leaderboard: [] })),
            apiClient.getChatMessages(matchId).catch(() => ({ messages: [] })),
            apiClient.getSummaries(matchId).catch(() => ({ summaries: [] })),
          ]);
          if (cancelled) return;
          const found = res.matches.find((m) => m.id === matchId);
          if (!found) {
            setError(`Match "${matchId}" was not found.`);
            setIsLoading(false);
            return;
          }
          setMatch(found);
          const serverSeq = Math.max(found.lastSeq, found.scoreboard.lastSeq);
          if (lastSeqRef.current > serverSeq) {
            // Server seq was reset (e.g., DB re-seed); discard stale cached
            // seq and re-sync from a fresh snapshot.
            lastSeqRef.current = 0;
            pendingCommentaryRef.current.clear();
            ballsRef.current = [];
            setBalls([]);
            setLastSeq(0);
            scoreboardRef.current = found.scoreboard;
            setScoreboard(found.scoreboard);
            lastUpdatedRef.current = null;
            setLastUpdatedAt(null);
            removeCachedMatch();
            closeSocket();
            clearRetryTimer();
            attemptRef.current = 0;
            connect();
          } else if (!scoreboardRef.current) {
            scoreboardRef.current = found.scoreboard;
            setScoreboard(found.scoreboard);
          }
          setPredictionWindow(winRes.window);
          setLeaderboard(lbRes.leaderboard);
          setSummaries(sumRes.summaries);
          mergeChatMessages(mapChatRows(chatRes.messages));
          setIsLoading(false);
        } catch (err) {
          if (cancelled) return;
          const msg =
            err instanceof Error ? err.message : 'Failed to load match details';
          setError(msg);
          setIsLoading(false);
        }
      })();

      matchLoadPromise = run;
      const clear = (): void => {
        if (matchLoadPromise === run) {
          matchLoadPromise = null;
        }
      };
      void run.then(clear, clear);
      return run;
    };

    const connect = (): void => {
      if (cancelled || isUnmountedRef.current) return;

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('Offline');
        return;
      }

      clearRetryTimer();
      closeSocket();
      setStatus('Reconnecting');

      const sinceParam = lastSeqRef.current > 0 ? lastSeqRef.current : null;
      const ws = new WebSocket(buildMatchWsUrl(matchId, sinceParam));
      wsRef.current = ws;

      ws.onopen = () => {
        if (cancelled || wsRef.current !== ws) return;
        const shouldRefresh = attemptRef.current > 0;
        attemptRef.current = 0;
        lastMessageAtRef.current = Date.now();
        setStatus('Live');
        setError(null);
        setIsLoading(false);
        if (shouldRefresh) {
          // Refresh match metadata, predictions, leaderboard, chat and
          // summaries once the socket is healthy again.
          void loadInitialMatch();
        }
      };

      ws.onmessage = (event: MessageEvent<string>) => {
        if (cancelled || wsRef.current !== ws) return;
        lastMessageAtRef.current = Date.now();
        try {
          const parsed = JSON.parse(event.data) as {
            type?: string;
          } & Record<string, unknown>;

          if (parsed.type === 'heartbeat') {
            return;
          }

          if (parsed.type === 'prediction_window') {
            const winEvent = parsed as unknown as {
              window?: PredictionWindow | null;
            };
            setPredictionWindow(winEvent.window ?? null);
            return;
          }

          if (parsed.type === 'prediction_result') {
            setLatestPredictionResult(
              parsed as unknown as PredictionResultWsMessage,
            );
            return;
          }

          if (parsed.type === 'leaderboard') {
            const lbEvent = parsed as unknown as {
              leaderboard?: LeaderboardEntry[];
            };
            if (Array.isArray(lbEvent.leaderboard)) {
              setLeaderboard(lbEvent.leaderboard);
            }
            return;
          }

          if (parsed.type === 'chat') {
            const chatEvent = parsed as unknown as ChatWsMessage;
            mergeChatMessages([
              {
                id: chatEvent.id,
                name: chatEvent.name,
                text: chatEvent.text,
                time: chatEvent.time,
              },
            ]);
            return;
          }

          if (parsed.type === 'innings_summary') {
            const summary = parsed.summary as InningsSummaryDto | undefined;
            if (summary) {
              setSummaries((prev) => {
                const filtered = prev.filter(
                  (s) =>
                    !(
                      s.cycle === summary.cycle &&
                      s.innings === summary.innings
                    ),
                );
                return [...filtered, summary].sort(
                  (a, b) => a.cycle - b.cycle || a.innings - b.innings,
                );
              });
            }
            return;
          }

          if (parsed.type === 'commentary') {
            const commEvent = parsed as unknown as CommentaryWsMessage;
            if (
              typeof commEvent.seq === 'number' &&
              typeof commEvent.text === 'string'
            ) {
              pendingCommentaryRef.current.set(commEvent.seq, commEvent.text);
              if (pendingCommentaryRef.current.size > 300) {
                const firstKey = pendingCommentaryRef.current.keys().next().value;
                if (firstKey !== undefined) {
                  pendingCommentaryRef.current.delete(firstKey);
                }
              }
              if (ballsRef.current.some((b) => b.seq === commEvent.seq)) {
                ballsRef.current = ballsRef.current.map((b) =>
                  b.seq === commEvent.seq
                    ? { ...b, commentary: commEvent.text }
                    : b,
                );
                setBalls(ballsRef.current);
                scheduleCachePersist();
              }
            }
            return;
          }

          if (parsed.type !== 'ball' || typeof parsed.seq !== 'number') {
            return;
          }
          const rawBall = parsed as unknown as BallWsMessage;
          const bufferedComm = pendingCommentaryRef.current.get(rawBall.seq);
          if (bufferedComm !== undefined) {
            pendingCommentaryRef.current.delete(rawBall.seq);
          }
          const ball: BallWsMessage =
            rawBall.commentary === null && bufferedComm !== undefined
              ? { ...rawBall, commentary: bufferedComm }
              : rawBall;

          if (ball.seq <= lastSeqRef.current) {
            return;
          }
          lastSeqRef.current = ball.seq;
          setLastSeq(ball.seq);
          scoreboardRef.current = ball.scoreboard;
          setScoreboard(ball.scoreboard);
          const nowIso = new Date().toISOString();
          lastUpdatedRef.current = nowIso;
          setLastUpdatedAt(nowIso);
          const next = [ball, ...ballsRef.current]
            .sort((a, b) => b.seq - a.seq)
            .slice(0, MAX_STORED_BALLS);
          ballsRef.current = next;
          setBalls(next);
          scheduleCachePersist();

          const note = buildAnnouncement(ball);
          if (note) {
            setAnnouncement(note);
          }
        } catch {
          // Ignore malformed frames
        }
      };

      ws.onerror = () => {
        // Close handler manages reconnection
      };

      ws.onclose = (ev) => {
        if (cancelled || wsRef.current !== ws) return;
        wsRef.current = null;

        if (ev.code === STALE_SINCE_CLOSE_CODE) {
          // Our cursor is ahead of the server (e.g. database reset). Drop the
          // stale local state and resync from a fresh snapshot.
          lastSeqRef.current = 0;
          pendingCommentaryRef.current.clear();
          ballsRef.current = [];
          setBalls([]);
          setLastSeq(0);
          scoreboardRef.current = null;
          setScoreboard(null);
          lastUpdatedRef.current = null;
          setLastUpdatedAt(null);
          removeCachedMatch();
          attemptRef.current = 0;
          clearRetryTimer();
          setIsLoading(true);
          connect();
          void loadInitialMatch();
          return;
        }

        if (FATAL_CLOSE_CODES.has(ev.code)) {
          setError(
            ev.code === 4004
              ? `Match "${matchId}" was not found.`
              : 'Unable to connect to live updates for this match.',
          );
          setStatus('Offline');
          return;
        }

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setStatus('Offline');
          return;
        }

        setStatus('Reconnecting');
        if (typeof document !== 'undefined' && document.hidden) {
          // Avoid reconnect churn for background tabs; visibilitychange will
          // reconnect immediately when the tab becomes active again.
          return;
        }
        const delay = computeReconnectDelay(attemptRef.current);
        attemptRef.current += 1;

        clearRetryTimer();
        retryTimerRef.current = window.setTimeout(() => {
          retryTimerRef.current = null;
          connect();
        }, delay);
      };
    };

    connect();
    void loadInitialMatch();

    const watchdogTimer = window.setInterval(() => {
      if (cancelled) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      if (Date.now() - lastMessageAtRef.current > HEARTBEAT_STALE_MS) {
        // Half-open socket (e.g. mobile network switch): force reconnect.
        ws.close();
      }
    }, WATCHDOG_INTERVAL_MS);

    const handleOnline = (): void => {
      if (cancelled) return;
      attemptRef.current = 0;
      clearRetryTimer();
      connect();
      void loadInitialMatch();
    };

    const handleOffline = (): void => {
      if (cancelled) return;
      clearRetryTimer();
      closeSocket();
      setStatus('Offline');
    };

    const handleVisibilityChange = (): void => {
      if (cancelled) return;
      if (document.visibilityState === 'visible') {
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          attemptRef.current = 0;
          clearRetryTimer();
          connect();
          void loadInitialMatch();
        }
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      isUnmountedRef.current = true;
      window.clearInterval(watchdogTimer);
      clearRetryTimer();
      if (persistTimer !== null) {
        window.clearTimeout(persistTimer);
        persistTimer = null;
      }
      persistCacheNow();
      closeSocket();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [matchId, reloadTick]);

  return {
    match,
    scoreboard,
    balls,
    lastSeq,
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
  };
}
