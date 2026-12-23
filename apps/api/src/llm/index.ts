import { getEnv } from '../config/env.js';
import { GeminiLLMProvider } from './gemini.js';
import type { LLMProvider } from './provider.js';

export type { LLMGenerateRequest, LLMProvider } from './provider.js';
export { FakeLLMProvider, type FakeLLMHandler } from './fake.js';
export { GeminiLLMProvider } from './gemini.js';

let overrideProvider: LLMProvider | null | undefined;

export function setLLMProviderOverride(
  provider: LLMProvider | null | undefined,
): void {
  overrideProvider = provider;
}

export function getLLMProvider(): LLMProvider | null {
  if (overrideProvider !== undefined) {
    return overrideProvider;
  }

  const env = getEnv();
  if (!env.GEMINI_API_KEY) {
    return null;
  }

  return new GeminiLLMProvider({
    apiKey: env.GEMINI_API_KEY,
    model: env.GEMINI_MODEL,
  });
}
