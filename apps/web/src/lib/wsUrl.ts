export function buildMatchWsUrl(
  matchId: string,
  since: number | null,
): string {
  const params = new URLSearchParams({ matchId });
  if (since !== null && since > 0) {
    params.set('since', String(since));
  }

  const configured =
    typeof import.meta !== 'undefined' &&
    typeof import.meta.env !== 'undefined' &&
    typeof import.meta.env.VITE_WS_URL === 'string'
      ? import.meta.env.VITE_WS_URL.trim().replace(/\/+$/, '')
      : '';

  if (configured.length > 0) {
    let base = configured
      .replace(/^https:\/\//i, 'wss://')
      .replace(/^http:\/\//i, 'ws://');

    if (
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      base.startsWith('ws://')
    ) {
      base = `wss://${base.slice('ws://'.length)}`;
    }

    return `${base}/ws?${params.toString()}`;
  }

  const protocol =
    typeof window !== 'undefined' && window.location.protocol === 'https:'
      ? 'wss:'
      : 'ws:';
  const host =
    typeof window !== 'undefined' ? window.location.host : 'localhost:4000';
  return `${protocol}//${host}/ws?${params.toString()}`;
}
