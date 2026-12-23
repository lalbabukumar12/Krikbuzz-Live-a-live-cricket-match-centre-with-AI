import type { LLMGenerateRequest, LLMProvider } from './provider.js';

interface GeminiCandidate {
  content?: {
    parts?: Array<{ text?: string }>;
  };
}

interface GeminiResponseBody {
  candidates?: GeminiCandidate[];
}

export interface GeminiProviderOptions {
  apiKey: string;
  model: string;
  defaultTimeoutMs?: number;
  maxRetries?: number;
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
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 3000;
    this.maxRetries = options.maxRetries ?? 1;
  }

  public async generateText(request: LLMGenerateRequest): Promise<string> {
    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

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
      generationConfig: {
        temperature: request.temperature ?? 0.2,
        maxOutputTokens: request.maxOutputTokens ?? 256,
        ...(request.jsonMode
          ? { responseMimeType: 'application/json' }
          : {}),
      },
    };

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, timeoutMs);

      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        if (!res.ok) {
          const text = await res.text().catch(() => '');
          const err = new Error(
            `Gemini API error ${String(res.status)}: ${text.slice(0, 200)}`,
          );
          if (res.status >= 500 && attempt < this.maxRetries) {
            lastError = err;
            continue;
          }
          throw err;
        }

        const data = (await res.json()) as GeminiResponseBody;
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (!text) {
          throw new Error('Gemini API returned empty response');
        }
        return text;
      } catch (err) {
        lastError = err;
        if (err instanceof Error && err.name === 'AbortError') {
          throw new Error(`Gemini API timed out after ${String(timeoutMs)}ms`);
        }
        if (attempt >= this.maxRetries) {
          throw err;
        }
      } finally {
        clearTimeout(timer);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Gemini API request failed');
  }
}
