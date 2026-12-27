import {
  LLMProviderError,
  type LLMGenerateRequest,
  type LLMProvider,
} from './provider.js';

interface GeminiCandidate {
  content?: {
    parts?: Array<{ text?: string }>;
  };
  finishReason?: string;
}

interface GeminiResponseBody {
  candidates?: GeminiCandidate[];
  promptFeedback?: {
    blockReason?: string;
  };
}

export interface GeminiProviderOptions {
  apiKey: string;
  model: string;
  defaultTimeoutMs?: number;
  maxRetries?: number;
}

const MAX_RETRY_AFTER_MS = 60_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function supportsThinkingOff(model: string): boolean {
  return /^gemini-2\.5-flash(?:-lite)?(?:-|$)/i.test(model.trim());
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) {
    return undefined;
  }
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.ceil(seconds * 1000), MAX_RETRY_AFTER_MS);
  }
  const timestamp = Date.parse(header);
  if (!Number.isNaN(timestamp)) {
    return Math.max(0, Math.min(timestamp - Date.now(), MAX_RETRY_AFTER_MS));
  }
  return undefined;
}

function parseRetryDelayFromBody(body: string): number | undefined {
  const match = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body);
  if (!match?.[1]) {
    return undefined;
  }
  const ms = Math.ceil(Number(match[1]) * 1000);
  if (!Number.isFinite(ms) || ms < 0) {
    return undefined;
  }
  return Math.min(ms, MAX_RETRY_AFTER_MS);
}

function stripJsonWrapper(raw: string): string {
  let text = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (fenced?.[1]) {
    text = fenced[1].trim();
  }
  if (text.startsWith('{') || text.startsWith('[')) {
    return text;
  }
  const objStart = text.indexOf('{');
  const arrStart = text.indexOf('[');
  const starts = [objStart, arrStart].filter((index) => index >= 0);
  if (starts.length === 0) {
    return text;
  }
  const start = Math.min(...starts);
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (end <= start) {
    return text;
  }
  return text.slice(start, end + 1);
}

export class GeminiLLMProvider implements LLMProvider {
  public readonly name = 'gemini';
  private readonly apiKey: string;
  private readonly model: string;
  private readonly defaultTimeoutMs: number;
  private readonly maxRetries: number;

  constructor(options: GeminiProviderOptions) {
    this.apiKey = options.apiKey;
    this.model = options.model;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 3500;
    this.maxRetries = options.maxRetries ?? 2;
  }

  public async generateText(request: LLMGenerateRequest): Promise<string> {
    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    const deadline = Date.now() + timeoutMs;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;

    const generationConfig: Record<string, unknown> = {
      temperature: request.temperature ?? 0.2,
      maxOutputTokens: request.maxOutputTokens ?? 256,
      ...(request.jsonMode ? { responseMimeType: 'application/json' } : {}),
    };
    if (supportsThinkingOff(this.model)) {
      // Gemini 2.5 Flash models spend output tokens on hidden thinking by default,
      // which starves short JSON replies and adds latency. Turn it off for these calls.
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    const body = {
      systemInstruction: {
        parts: [{ text: request.systemInstruction }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: request.userContent }],
        },
      ],
      generationConfig,
    };

    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        break;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, remaining);

      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': this.apiKey,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        if (!res.ok) {
          const text = await res.text().catch(() => '');
          const retryAfterMs =
            parseRetryAfter(res.headers.get('retry-after')) ??
            parseRetryDelayFromBody(text);
          const status = res.status;
          throw new LLMProviderError(
            `Gemini API error ${String(status)}: ${text.slice(0, 200)}`,
            {
              status,
              retryAfterMs,
              // Rate limiting (429) is surfaced to the caller so its own
              // scheduler can pause instead of burning request time in a retry loop.
              retryable:
                status === 429 || status === 408
                  ? false
                  : status >= 500,
            },
          );
        }

        const data = (await res.json()) as GeminiResponseBody;
        const blockReason = data.promptFeedback?.blockReason;
        if (blockReason) {
          throw new LLMProviderError(
            `Gemini API blocked response: ${blockReason}`,
          );
        }

        const candidate = data.candidates?.[0];
        const text = (candidate?.content?.parts ?? [])
          .map((part) => part.text ?? '')
          .join('')
          .trim();

        if (!text) {
          const reason = candidate?.finishReason
            ? ` (finishReason: ${candidate.finishReason})`
            : '';
          throw new LLMProviderError(
            `Gemini API returned empty response${reason}`,
          );
        }

        return request.jsonMode ? stripJsonWrapper(text) : text;
      } catch (err) {
        lastError = err;

        if (err instanceof Error && err.name === 'AbortError') {
          throw new LLMProviderError(
            `Gemini API timed out after ${String(timeoutMs)}ms`,
          );
        }

        const isProviderError = err instanceof LLMProviderError;
        const canRetry = isProviderError ? err.retryable : true;
        if (!canRetry || attempt >= this.maxRetries) {
          throw err instanceof Error
            ? err
            : new LLMProviderError('Gemini API request failed');
        }

        const retryAfterMs = isProviderError ? err.retryAfterMs : undefined;
        const backoffMs = retryAfterMs ?? 250 * 2 ** attempt;
        const remainingAfter = deadline - Date.now() - 50;
        if (remainingAfter <= 0) {
          throw err instanceof Error
            ? err
            : new LLMProviderError('Gemini API request failed');
        }
        await sleep(Math.min(backoffMs, remainingAfter));
      } finally {
        clearTimeout(timer);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new LLMProviderError('Gemini API request failed');
  }
}
