export interface LLMGenerateRequest {
  systemInstruction: string;
  userContent: string;
  jsonMode?: boolean;
  timeoutMs?: number;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface LLMProvider {
  readonly name: string;
  generateText(request: LLMGenerateRequest): Promise<string>;
}

export interface LLMProviderErrorOptions {
  status?: number;
  retryAfterMs?: number;
  retryable?: boolean;
}

export class LLMProviderError extends Error {
  public readonly status: number | undefined;
  public readonly retryAfterMs: number | undefined;
  public readonly retryable: boolean;

  constructor(message: string, options: LLMProviderErrorOptions = {}) {
    super(message);
    this.name = 'LLMProviderError';
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
    this.retryable =
      options.retryable ??
      (options.status !== undefined
        ? options.status >= 500 || options.status === 408
        : true);
  }
}
