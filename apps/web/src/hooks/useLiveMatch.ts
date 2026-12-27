import type {
  BallWsMessage,
  ChatWsMessage,
  CommentaryWsMessage,
  InningsSummaryDto,
  LeaderboardEntry,
  MatchDto,
  MatchWsEvent,
  PredictionResultWsMessage,
  PredictionWindow,
  ScoreboardSnapshot,
} from '@krikbuzz/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../lib/api';
import { buildMatchWsUrl } from '../lib/wsUrl';

export type ConnectionStatus = 'Live' | 'Reconnecting' | 'Offline';

const MAX_STORED_BALLS = 240;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 15_000;

function buildAnnouncement(ball: BallWsMessage): string | null {
  const { scoreboard } = ball;
  if (scoreboard.resultText) {
    return `Match complete. ${scoreboard.resultText}.`;
  }
  if (ball.isWicket) {
    const outName = ball.dismissedPlayer ?? ball.striker;
    return `Wicket! ${outName} is out (${ball.wicketType ?? 'out'}). ${scoreboard.battingTeamShort} ${String(scoreboard.runs)} for ${String(scoreboard.wickets)} in ${scoreboard.overs} overs.`;
  }
  if (scoreboard.isInningsComplete) {
    return `End of innings. ${scoreboard.battingTeamShort} ${String(scoreboard.runs)} for ${String(scoreboard.wickets)} in ${scoreboard.overs} overs.`;
  }
  if (ball.isBoundarySix) {
    return `Six! ${ball.striker} hits a maximum. ${scoreboard.battingTeamShort} ${String(scoreboard.runs)} for ${String(scoreboard.wickets)}.`;
  }
  if (ball.isBoundaryFour) {
    return `Four runs! ${ball.striker} finds the boundary.`;
  }
  if (ball.isLegal && ball.ballInOver === 6) {
    return `End of over ${String(ball.over)}. ${scoreboard.battingTeamShort} ${String(scoreboard.runs)} for ${String(scoreboard.wickets)}, run rate ${String(scoreboard.runRate)}.`;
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
  const seenSeqsRef = useRef<Set<number>>(new Set());
  const seenChatIdsRef = useRef<Set<string>>(new Set());
  const pendingCommentaryRef = useRef<Map<number, string>>(new Map());
  const wsRef = useRef<WebSocket | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const attemptRef = useRef<number>(0);
  const isUnmountedRef = useRef<boolean>(false);

  const retry = useCallback(() => {
    setError(null);
    setIsLoading(true);
    setReloadTick((t) => t + 1);
  }, []);

  useEffect(() => {
    isUnmountedRef.current = false;
    lastSeqRef.current = 0;
    seenSeqsRef.current.clear();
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
          setScoreboard(cached.scoreboard);
          setIsLoading(false);
        }
        if (Array.isArray(cached.balls) && cached.balls.length > 0) {
          setBalls(cached.balls);
          for (const b of cached.balls) {
            seenSeqsRef.current.add(b.seq);
          }
        }
        if (typeof cached.lastSeq === 'number' && cached.lastSeq > 0) {
          lastSeqRef.current = cached.lastSeq;
          setLastSeq(cached.lastSeq);
        }
        if (typeof cached.updatedAt === 'string') {
          setLastUpdatedAt(cached.updatedAt);
        }
      }
    } catch {
      // Ignore invalid cache
    }

    let cancelled = false;

    const mergeChatMessages = (incoming: ChatItem[]): void => {
      const fresh: ChatItem[] = [];
      for (const item of incoming) {
        if (!seenChatIdsRef.current.has(item.id)) {
          seenChatIdsRef.current.add(item.id);
          fresh.push(item);
        }
      }
      if (fresh.length === 0) return;
      setChatMessages((prev) =>
        [...prev, ...fresh]
          .sort((a, b) => a.time.localeCompare(b.time))
          .slice(-150),
      );
    };

    const loadChatHistory = async (): Promise<void> => {
      try {
        const res = await apiClient.getChatMessages(matchId);
        if (cancelled) return;
        mergeChatMessages(
          res.messages.map((m) => ({
            id: m.id,
            name: m.name,
            text: m.text,
            time: m.time,
          })),
        );
      } catch {
        // Ignore transient chat history errors
      }
    };

    const loadInitialMatch = async (): Promise<void> => {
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
          // Server seq was reset (e.g., DB re-seed); discard stale cached seq and re-sync
          lastSeqRef.current = 0;
          seenSeqsRef.current.clear();
          pendingCommentaryRef.current.clear();
          setBalls([]);
          setLastSeq(0);
          setScoreboard(found.scoreboard);
          try {
            localStorage.removeItem(cacheKey);
          } catch {
            // Ignore storage errors
          }
          closeSocket();
          clearRetryTimer();
          attemptRef.current = 0;
          connect();
        } else if (lastSeqRef.current <= serverSeq) {
          setScoreboard(found.scoreboard);
        }
        setPredictionWindow((prev) => prev ?? winRes.window);
        setLeaderboard(lbRes.leaderboard);
        setSummaries(sumRes.summaries);
        mergeChatMessages(
          chatRes.messages.map((m) => ({
            id: m.id,
            name: m.name,
            text: m.text,
            time: m.time,
          })),
        );
        setIsLoading(false);
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof Error ? err.message : 'Failed to load match details';
        setError(msg);
        setIsLoading(false);
      }
    };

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
        const isReconnect = attemptRef.current > 0 || lastSeqRef.current > 0;
        attemptRef.current = 0;
        setStatus('Live');
        setError(null);
        setIsLoading(false);
        if (isReconnect) {
          void loadChatHistory();
        }
      };

      ws.onmessage = (event: MessageEvent<string>) => {
        if (cancelled || wsRef.current !== ws) return;
        try {
          const parsed = JSON.parse(event.data) as Partial<MatchWsEvent>;

          if (parsed.type === 'prediction_window') {
            const winEvent = parsed as { window?: PredictionWindow | null };
            setPredictionWindow(winEvent.window ?? null);
            return;
          }

          if (parsed.type === 'prediction_result') {
            setLatestPredictionResult(parsed as PredictionResultWsMessage);
            return;
          }

          if (parsed.type === 'leaderboard') {
            const lbEvent = parsed as { leaderboard?: LeaderboardEntry[] };
            if (Array.isArray(lbEvent.leaderboard)) {
              setLeaderboard(lbEvent.leaderboard);
            }
            return;
          }

          if (parsed.type === 'chat') {
            const chatEvent = parsed as ChatWsMessage;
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
            const summary = parsed.summary;
            if (summary) {
              setSummaries((prev) => {
                const filtered = prev.filter(
                  (s) =>
                    s.cycle === summary.cycle &&
                    !(
                      s.cycle === summary.cycle &&
                      s.innings === summary.innings
                    ),
                );
                return [...filtered, summary];
              });
            }
            return;
          }

          if (parsed.type === 'commentary') {
            const commEvent = parsed as CommentaryWsMessage;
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
              setBalls((prev) =>
                prev.map((b) =>
                  b.seq === commEvent.seq
                    ? { ...b, commentary: commEvent.text }
                    : b,
                ),
              );
            }
            return;
          }

          if (parsed.type !== 'ball' || typeof parsed.seq !== 'number') {
            return;
          }
          const rawBall = parsed as BallWsMessage;
          const bufferedComm = pendingCommentaryRef.current.get(rawBall.seq);
          if (bufferedComm !== undefined) {
            pendingCommentaryRef.current.delete(rawBall.seq);
          }
          const ball: BallWsMessage =
            rawBall.commentary === null && bufferedComm !== undefined
              ? { ...rawBall, commentary: bufferedComm }
              : rawBall;

          if (seenSeqsRef.current.has(ball.seq)) {
            return;
          }
          seenSeqsRef.current.add(ball.seq);
          if (seenSeqsRef.current.size > 600) {
            const cutoff = ball.seq - 400;
            for (const seenSeq of seenSeqsRef.current) {
              if (seenSeq <= cutoff) {
                seenSeqsRef.current.delete(seenSeq);
              }
            }
          }

          if (ball.seq > lastSeqRef.current) {
            lastSeqRef.current = ball.seq;
            setLastSeq(ball.seq);
            setScoreboard(ball.scoreboard);
            const nowIso = new Date().toISOString();
            setLastUpdatedAt(nowIso);
            setBalls((prev) => {
              const next = [ball, ...prev]
                .sort((a, b) => b.seq - a.seq)
                .slice(0, MAX_STORED_BALLS);
              try {
                localStorage.setItem(
                  cacheKey,
                  JSON.stringify({
                    scoreboard: ball.scoreboard,
                    balls: next.slice(0, 40),
                    lastSeq: ball.seq,
                    updatedAt: nowIso,
                  }),
                );
              } catch {
                // Ignore storage quota errors
              }
              return next;
            });
          } else {
            setBalls((prev) => {
              const next = [ball, ...prev].sort((a, b) => b.seq - a.seq);
              return next.slice(0, MAX_STORED_BALLS);
            });
          }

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

        if (ev.code === 4004) {
          setError(`Match "${matchId}" was not found.`);
          setStatus('Offline');
          return;
        }

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setStatus('Offline');
          return;
        }

        setStatus('Reconnecting');
        const expDelay = Math.min(
          MAX_BACKOFF_MS,
          BASE_BACKOFF_MS * Math.pow(2, attemptRef.current),
        );
        const jitter = Math.floor(Math.random() * 300);
        attemptRef.current += 1;

        clearRetryTimer();
        retryTimerRef.current = window.setTimeout(() => {
          connect();
    void loadInitialMatch();
        }, expDelay + jitter);
      };
    };

    connect();
    void loadInitialMatch();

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
      clearRetryTimer();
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
