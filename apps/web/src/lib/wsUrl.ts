export function buildMatchWsUrl(
  matchId: string,
  since: number | null,
): string {
  const params = new URLSearchParams({ matchId });
  if (since !== null && since > 0) {
    params.set('since', String(since));
  }

  const protocol =
    typeof window !== 'undefined' && window.location.protocol === 'https:'
      ? 'wss:'
      : 'ws:';
  const host =
    typeof window !== 'undefined' ? window.location.host : 'localhost:4000';
  return `${protocol}//${host}/ws?${params.toString()}`;
}
