import type { BallWsMessage, MatchDto } from '@krikbuzz/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../lib/api';
import {
  applyBallToMatches,
  DashboardMatchStream,
  mergeMatchesWithServer,
} from '../lib/liveDashboard';
import type { ConnectionStatus } from './useLiveMatch';

const DASHBOARD_CACHE_KEY = 'krikbuzz_offline_dashboard';
const CACHE_PERSIST_DEBOUNCE_MS = 500;
const BACKGROUND_REFRESH_INTERVAL_MS = 60_000;

interface CachedDashboard {
  matches?: MatchDto[];
  updatedAt?: string;
}

function readCachedMatches(): { matches: MatchDto[]; updatedAt: string | null } {
  try {
    const raw = localStorage.getItem(DASHBOARD_CACHE_KEY);
    if (!raw) {
      return { matches: [], updatedAt: null };
    }
    const parsed = JSON.parse(raw) as CachedDashboard;
    if (!Array.isArray(parsed.matches)) {
      return { matches: [], updatedAt: null };
    }
    return {
      matches: parsed.matches,
      updatedAt:
        typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    };
  } catch {
    return { matches: [], updatedAt: null };
  }
}

function shouldStreamMatch(match: MatchDto): boolean {
  return match.status === 'live' || match.isSimulatorRunning;
}

function aggregateStatus(
  statuses: ConnectionStatus[],
  online: boolean,
): ConnectionStatus {
  if (!online) {
    return 'Offline';
  }
  if (statuses.length === 0) {
    return 'Live';
  }
  if (statuses.every((s) => s === 'Live')) {
    return 'Live';
  }
  if (statuses.every((s) => s === 'Offline')) {
    return 'Offline';
  }
  return 'Reconnecting';
}

export interface UseLiveDashboardResult {
  matches: MatchDto[];
  status: ConnectionStatus;
  isLoading: boolean;
  isRefreshing: boolean;
  lastUpdatedAt: string | null;
  error: string | null;
  retry: () => void;
}

export function useLiveDashboard(): UseLiveDashboardResult {
  const [initialCache] = useState(() => readCachedMatches());
  const [matches, setMatches] = useState<MatchDto[]>(initialCache.matches);
  const [status, setStatus] = useState<ConnectionStatus>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine
      ? 'Offline'
      : 'Reconnecting',
  );
  const [isLoading, setIsLoading] = useState<boolean>(
    initialCache.matches.length === 0,
  );
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(
    initialCache.updatedAt,
  );
  const [error, setError] = useState<string | null>(null);

  const streamsRef = useRef<Map<string, DashboardMatchStream>>(new Map());
  const streamStatusesRef = useRef<Map<string, ConnectionStatus>>(new Map());
  const matchesRef = useRef<MatchDto[]>(initialCache.matches);
  const loadPromiseRef = useRef<Promise<void> | null>(null);
  const cacheTimerRef = useRef<number | null>(null);
  const mountedRef = useRef<boolean>(true);
  const refreshRef = useRef<(() => Promise<void>) | null>(null);

  const recomputeStatus = useCallback(() => {
    const online =
      typeof navigator === 'undefined' ? true : navigator.onLine;
    setStatus(
      aggregateStatus(Array.from(streamStatusesRef.current.values()), online),
    );
  }, []);

  const handleStreamStatus = useCallback(
    (matchId: string, nextStatus: ConnectionStatus) => {
      streamStatusesRef.current.set(matchId, nextStatus);
      recomputeStatus();
    },
    [recomputeStatus],
  );

  const commitMatches = useCallback(
    (updater: (previous: MatchDto[]) => MatchDto[]) => {
      const next = updater(matchesRef.current);
      if (next === matchesRef.current) {
        return;
      }
      matchesRef.current = next;
      setMatches(next);
    },
    [],
  );

  const handleBall = useCallback(
    (ball: BallWsMessage) => {
      commitMatches((previous) => applyBallToMatches(previous, ball));
    },
    [commitMatches],
  );

  const syncStreams = useCallback(
    (list: MatchDto[]) => {
      const streams = streamsRef.current;
      const desired = new Map(list.map((match) => [match.id, match]));

      for (const [matchId, stream] of streams) {
        const target = desired.get(matchId);
        if (!target || !shouldStreamMatch(target)) {
          stream.dispose();
          streams.delete(matchId);
          streamStatusesRef.current.delete(matchId);
        }
      }

      for (const match of list) {
        if (!shouldStreamMatch(match)) {
          continue;
        }
        const matchId = match.id;
        const serverSeq = Math.max(match.lastSeq, match.scoreboard.lastSeq);
        const existing = streams.get(matchId);
        if (existing) {
          existing.syncServerSeq(serverSeq);
          continue;
        }

        streamStatusesRef.current.set(
          matchId,
          typeof navigator !== 'undefined' && !navigator.onLine
            ? 'Offline'
            : 'Reconnecting',
        );
        const stream = new DashboardMatchStream({
          matchId,
          initialSeq: serverSeq,
          onBall: handleBall,
          onStatusChange: (nextStatus) => {
            handleStreamStatus(matchId, nextStatus);
          },
          onFatalError: (code) => {
            if (code === 4004) {
              void refreshRef.current?.();
            }
          },
        });
        streams.set(matchId, stream);
        stream.start();
      }

      recomputeStatus();
    },
    [handleBall, handleStreamStatus, recomputeStatus],
  );

  const loadMatches = useCallback(
    (background = false): Promise<void> => {
      if (loadPromiseRef.current) {
        return loadPromiseRef.current;
      }

      if (!background && matchesRef.current.length === 0) {
        setIsLoading(true);
      }
      setIsRefreshing(true);

      const run = (async (): Promise<void> => {
        try {
          const res = await apiClient.getMatches();
          if (!mountedRef.current) return;
          const merged = mergeMatchesWithServer(matchesRef.current, res.matches);
          matchesRef.current = merged;
          setMatches(merged);
          setError(null);
          syncStreams(merged);
        } catch (err) {
          if (!mountedRef.current) return;
          setError(
            err instanceof Error ? err.message : 'Failed to load matches',
          );
        } finally {
          if (mountedRef.current) {
            setIsLoading(false);
            setIsRefreshing(false);
          }
        }
      })();

      loadPromiseRef.current = run;
      const clear = (): void => {
        if (loadPromiseRef.current === run) {
          loadPromiseRef.current = null;
        }
      };
      void run.then(clear, clear);
      return run;
    },
    [syncStreams],
  );

  useEffect(() => {
    refreshRef.current = loadMatches;
  }, [loadMatches]);

  useEffect(() => {
    if (cacheTimerRef.current !== null) {
      window.clearTimeout(cacheTimerRef.current);
    }
    cacheTimerRef.current = window.setTimeout(() => {
      cacheTimerRef.current = null;
      if (!mountedRef.current || matchesRef.current.length === 0) {
        return;
      }
      const updatedAt = new Date().toISOString();
      try {
        localStorage.setItem(
          DASHBOARD_CACHE_KEY,
          JSON.stringify({ matches: matchesRef.current, updatedAt }),
        );
        setLastUpdatedAt(updatedAt);
      } catch {
        // Ignore storage quota errors
      }
    }, CACHE_PERSIST_DEBOUNCE_MS);
  }, [matches]);

  useEffect(() => {
    mountedRef.current = true;
    const streams = streamsRef.current;
    const statuses = streamStatusesRef.current;
    void loadMatches(false);

    const interval = window.setInterval(() => {
      if (document.hidden) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      void loadMatches(true);
    }, BACKGROUND_REFRESH_INTERVAL_MS);

    const handleOnline = (): void => {
      recomputeStatus();
      for (const stream of streams.values()) {
        stream.reconnectNow();
      }
      void loadMatches(true);
    };

    const handleOffline = (): void => {
      for (const stream of streams.values()) {
        stream.handleOffline();
      }
      for (const matchId of statuses.keys()) {
        statuses.set(matchId, 'Offline');
      }
      setStatus('Offline');
    };

    const handleVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        for (const stream of streams.values()) {
          stream.reconnectNow();
        }
        if (typeof navigator === 'undefined' || navigator.onLine) {
          recomputeStatus();
          void loadMatches(true);
        }
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      mountedRef.current = false;
      window.clearInterval(interval);
      if (cacheTimerRef.current !== null) {
        window.clearTimeout(cacheTimerRef.current);
        cacheTimerRef.current = null;
      }
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      for (const stream of streams.values()) {
        stream.dispose();
      }
      streams.clear();
      statuses.clear();
    };
  }, [loadMatches, recomputeStatus]);

  const retry = useCallback(() => {
    setError(null);
    const hasMatches = matchesRef.current.length > 0;
    if (!hasMatches) {
      setIsLoading(true);
    }
    for (const stream of streamsRef.current.values()) {
      stream.reconnectNow();
    }
    void loadMatches(hasMatches);
  }, [loadMatches]);

  return {
    matches,
    status,
    isLoading,
    isRefreshing,
    lastUpdatedAt,
    error,
    retry,
  };
}
