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

function getStoredToken(): string | null {
  try {
    return localStorage.getItem('krikbuzz_token');
  } catch {
    return null;
  }
}

async function requestJson<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {},
): Promise<T> {
  const { skipAuth = false, headers: customHeaders, ...init } = options;
  const headers = new Headers(customHeaders);

  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const token = skipAuth ? null : getStoredToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(path, {
    ...init,
    headers,
  });

  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');
  const body = isJson ? ((await response.json()) as unknown) : null;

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
