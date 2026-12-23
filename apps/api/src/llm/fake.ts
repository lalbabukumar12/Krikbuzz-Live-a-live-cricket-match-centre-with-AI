import type { LLMGenerateRequest, LLMProvider } from './provider.js';

export type FakeLLMHandler = (
  request: LLMGenerateRequest,
) => Promise<string> | string;

export class FakeLLMProvider implements LLMProvider {
  public readonly name = 'fake';
  private handler: FakeLLMHandler;

  constructor(handler?: FakeLLMHandler) {
    this.handler =
      handler ??
      (() => JSON.stringify({ allowed: true, reason: 'ok' }));
  }

  public setHandler(handler: FakeLLMHandler): void {
    this.handler = handler;
  }

  public async generateText(request: LLMGenerateRequest): Promise<string> {
    const timeoutMs = request.timeoutMs ?? 3000;

    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`FakeLLMProvider timed out after ${String(timeoutMs)}ms`));
      }, timeoutMs);

      Promise.resolve(this.handler(request))
        .then((res) => {
          clearTimeout(timer);
          resolve(res);
        })
        .catch((err: unknown) => {
          clearTimeout(timer);
          reject(err instanceof Error ? err : new Error(String(err)));
        });
    });
  }
}
