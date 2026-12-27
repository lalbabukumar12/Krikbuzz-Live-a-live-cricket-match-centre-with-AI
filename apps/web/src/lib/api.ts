import type {
  AskMatchInput,
  AuthResponse,
  BallWsMessage,
  ChatMessageDto,
  CreateChatMessageInput,
  CreatePredictionInput,
  HealthResponse,
  InningsSummaryDto,
  LeaderboardEntry,
  LoginInput,
  MatchDto,
  PredictionDto,
  PredictionWindow,
  SignupInput,
} from '@krikbuzz/shared';

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, message: string, code = 'API_ERROR') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

type UnauthorizedHandler = () => void;

let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

const DEFAULT_TIMEOUT_MS = 12_000;
const RETRY_BASE_DELAY_MS = 250;

interface RequestOptions extends RequestInit {
  skipAuth?: boolean;
  timeoutMs?: number;
  retries?: number;
}

function getStoredToken(): string | null {
  try {
    return localStorage.getItem('krikbuzz_token');
  } catch {
    return null;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

function isRetriableError(err: unknown): boolean {
  if (!(err instanceof ApiError)) {
    return true;
  }
  return err.status === 0 || err.status === 408 || err.status >= 500;
}

async function requestOnce<T>(
  path: string,
  options: RequestOptions,
  token: string | null,
): Promise<T> {
  const {
    skipAuth: _skipAuth,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    retries: _retries,
    headers: customHeaders,
    ...init
  } = options;
  const headers = new Headers(customHeaders);

  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  let response: Response;
  try {
    response = await fetch(path, {
      cache: 'no-store',
      ...init,
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ApiError(
        408,
        'Request timed out. Please try again.',
        'TIMEOUT',
      );
    }
    throw new ApiError(
      0,
      isOffline()
        ? 'You appear to be offline.'
        : 'Network request failed. Check your connection and try again.',
      'NETWORK_ERROR',
    );
  } finally {
    clearTimeout(timeout);
  }

  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');
  let body: unknown = null;
  if (isJson) {
    try {
      body = (await response.json()) as unknown;
    } catch {
      body = null;
    }
  }

  if (!response.ok) {
    const errObj =
      body && typeof body === 'object'
        ? (body as { error?: string; code?: string })
        : {};
    const message = errObj.error ?? `Request failed (${String(response.status)})`;
    const code = errObj.code ?? 'API_ERROR';

    if (response.status === 401 && token && unauthorizedHandler) {
      unauthorizedHandler();
    }

    throw new ApiError(response.status, message, code);
  }

  return body as T;
}

async function requestJson<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const { skipAuth = false, retries } = options;
  const method = (options.method ?? 'GET').toUpperCase();
  const maxRetries =
    retries ?? (method === 'GET' ? 1 : 0);
  const token = skipAuth ? null : getStoredToken();

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await requestOnce<T>(path, options, token);
    } catch (err) {
      lastError = err;
      if (attempt >= maxRetries || !isRetriableError(err)) {
        throw err;
      }
      await delay(RETRY_BASE_DELAY_MS * (attempt + 1));
    }
  }
  throw lastError;
}

export const apiClient = {
  health(): Promise<HealthResponse> {
    return requestJson<HealthResponse>('/api/health', { skipAuth: true });
  },

  signup(input: SignupInput): Promise<AuthResponse> {
    return requestJson<AuthResponse>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(input),
      skipAuth: true,
    });
  },

  login(input: LoginInput): Promise<AuthResponse> {
    return requestJson<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
      skipAuth: true,
    });
  },

  getMatches(): Promise<{ matches: MatchDto[] }> {
    return requestJson<{ matches: MatchDto[] }>('/api/matches');
  },

  getBalls(matchId: string, since = 0): Promise<{ balls: BallWsMessage[] }> {
    return requestJson<{ balls: BallWsMessage[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${String(since)}`,
    );
  },

  simulateBall(matchId: string): Promise<{ ball: BallWsMessage }> {
    return requestJson<{ ball: BallWsMessage }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: 'POST' },
    );
  },

  getPredictionWindow(matchId: string): Promise<{ window: PredictionWindow | null }> {
    return requestJson<{ window: PredictionWindow | null }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/window`,
    );
  },

  getMyPredictions(matchId: string): Promise<{ predictions: PredictionDto[] }> {
    return requestJson<{ predictions: PredictionDto[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
    );
  },

  submitPrediction(
    matchId: string,
    input: CreatePredictionInput,
  ): Promise<{ prediction: PredictionDto }> {
    return requestJson<{ prediction: PredictionDto }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  getLeaderboard(matchId: string): Promise<{ leaderboard: LeaderboardEntry[] }> {
    return requestJson<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    );
  },

  getChatMessages(matchId: string): Promise<{ messages: ChatMessageDto[] }> {
    return requestJson<{ messages: ChatMessageDto[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
    );
  },

  sendChatMessage(
    matchId: string,
    input: CreateChatMessageInput,
  ): Promise<{ message: ChatMessageDto }> {
    return requestJson<{ message: ChatMessageDto }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  askMatch(
    matchId: string,
    input: AskMatchInput,
  ): Promise<{ answer: string }> {
    return requestJson<{ answer: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  getSummaries(matchId: string): Promise<{ summaries: InningsSummaryDto[] }> {
    return requestJson<{ summaries: InningsSummaryDto[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/summaries`,
    );
  },

  getVapidPublicKey(): Promise<{ enabled: boolean; publicKey: string | null }> {
    return requestJson<{ enabled: boolean; publicKey: string | null }>(
      '/api/push/vapid-public-key',
    );
  },

  subscribePush(
    matchId: string,
    subscription: {
      endpoint: string;
      keys: { p256dh: string; auth: string };
    },
  ): Promise<{ subscription: { id: string; matchId: string; endpoint: string } }> {
    return requestJson<{
      subscription: { id: string; matchId: string; endpoint: string };
    }>('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ matchId, subscription }),
    });
  },

  unsubscribePush(endpoint: string): Promise<{ status: string }> {
    return requestJson<{ status: string }>('/api/push/unsubscribe', {
      method: 'POST',
      body: JSON.stringify({ endpoint }),
    });
  },
};
