export const BASE_RECONNECT_DELAY_MS = 500;
export const MAX_RECONNECT_DELAY_MS = 15_000;

export function computeReconnectDelay(
  attempt: number,
  options: { baseMs?: number; maxMs?: number } = {},
): number {
  const base = options.baseMs ?? BASE_RECONNECT_DELAY_MS;
  const max = options.maxMs ?? MAX_RECONNECT_DELAY_MS;
  const safeAttempt = Number.isFinite(attempt)
    ? Math.max(0, Math.floor(attempt))
    : 0;
  const exponential = Math.min(max, base * 2 ** safeAttempt);
  const jitter = Math.floor(Math.random() * Math.min(500, exponential * 0.5));
  return exponential + jitter;
}
