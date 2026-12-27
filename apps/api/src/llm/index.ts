import { getEnv } from '../config/env.js';
import { GeminiLLMProvider } from './gemini.js';
import type { LLMProvider } from './provider.js';

export type { LLMProvider } from './provider.js';
export { FakeLLMProvider } from './fake.js';

let overrideProvider: LLMProvider | null | undefined;
let cachedProvider: LLMProvider | null = null;
let cachedProviderKey = '';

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

  const cacheKey = `${env.GEMINI_MODEL}:${env.GEMINI_API_KEY}`;
  if (cachedProvider && cachedProviderKey === cacheKey) {
    return cachedProvider;
  }

  cachedProvider = new GeminiLLMProvider({
    apiKey: env.GEMINI_API_KEY,
    model: env.GEMINI_MODEL,
  });
  cachedProviderKey = cacheKey;
  return cachedProvider;
}
