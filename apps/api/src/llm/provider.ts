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
