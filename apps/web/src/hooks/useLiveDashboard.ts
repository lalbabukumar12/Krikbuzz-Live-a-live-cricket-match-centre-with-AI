import type { BallWsMessage, MatchDto } from '@krikbuzz/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '../lib/api';
import { applyBallToMatches, DashboardMatchStream } from '../lib/liveDashboard';
import type { ConnectionStatus } from './useLiveMatch';

export interface UseLiveDashboardResult {
  matches: MatchDto[];
  status: ConnectionStatus;
  isLoading: boolean;
  error: string | null;
  retry: () => void;
}

export function useLiveDashboard(): UseLiveDashboardResult {
  const [matches, setMatches] = useState<MatchDto[]>([]);
  const [status, setStatus] = useState<ConnectionStatus>(() =>
    typeof navigator !== 'undefined' && !navigator.onLine
      ? 'Offline'
      : 'Reconnecting',
  );
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const streamsRef = useRef<Map<string, DashboardMatchStream>>(new Map());
  const matchIdsKeyRef = useRef<string>('');

  const handleBall = useCallback((ball: BallWsMessage) => {
    setMatches((prev) => applyBallToMatches(prev, ball));
  }, []);

  const syncStreams = useCallback(
    (list: MatchDto[]) => {
      const key = list.map((m) => m.id).sort().join(',');
      if (key === matchIdsKeyRef.current) {
        return;
      }
      matchIdsKeyRef.current = key;

      for (const stream of streamsRef.current.values()) {
        stream.dispose();
      }
      streamsRef.current.clear();

      for (const match of list) {
        const initialSeq = Math.max(match.lastSeq, match.scoreboard.lastSeq);
        const stream = new DashboardMatchStream({
          matchId: match.id,
          initialSeq,
          onBall: handleBall,
          onStatusChange: (nextStatus) => {
            setStatus(nextStatus);
          },
        });
        streamsRef.current.set(match.id, stream);
        stream.start();
      }
    },
    [handleBall],
  );

  const loadMatches = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await apiClient.getMatches();
      setMatches(res.matches);
      syncStreams(res.matches);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load matches');
    } finally {
      setIsLoading(false);
    }
  }, [syncStreams]);

  useEffect(() => {
    const streams = streamsRef.current;
    void loadMatches();

    const handleOnline = () => {
      for (const stream of streams.values()) {
        stream.reconnectNow();
      }
    };

    const handleOffline = () => {
      for (const stream of streams.values()) {
        stream.handleOffline();
      }
      setStatus('Offline');
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        for (const stream of streams.values()) {
          stream.reconnectNow();
        }
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      for (const stream of streams.values()) {
        stream.dispose();
      }
      streams.clear();
      matchIdsKeyRef.current = '';
    };
  }, [loadMatches]);

  return {
    matches,
    status,
    isLoading,
    error,
    retry: () => {
      void loadMatches();
    },
  };
}
