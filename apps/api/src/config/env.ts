import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(currentDir, '../../../../.env');
const localEnvPath = path.resolve(currentDir, '../../.env');

dotenv.config({ path: rootEnvPath });
dotenv.config({ path: localEnvPath, override: false });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  JWT_SECRET: z
    .string()
    .min(16, 'JWT_SECRET must be at least 16 characters')
    .default('dev-only-insecure-jwt-secret-change-me'),
  JWT_EXPIRES_IN: z.string().min(1).default('7d'),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(100),
  ADMIN_EMAIL: z.string().email().default('admin@krikbuzz.live'),
  ADMIN_PASSWORD: z.string().min(6).default('AdminPassword123!'),
  ADMIN_NAME: z.string().min(1).default('Match Admin'),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().min(1).default('gemini-2.5-flash'),
  LLM_COMMENTARY_RPM: z.coerce.number().int().min(1).max(600).default(15),
  LLM_COMMENTARY_BATCH_SIZE: z.coerce.number().int().min(1).max(10).default(4),
  LLM_COMMENTARY_BATCH_WAIT_MS: z.coerce
    .number()
    .int()
    .min(0)
    .max(15_000)
    .default(3500),
  PUBSUB_DRIVER: z.enum(['memory', 'redis']).default('memory'),
  LEADER_ELECTION_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .default('false')
    .transform((v) => v === 'true'),
  LEADER_TTL_MS: z.coerce.number().int().min(1000).max(30000).default(5000),
  VAPID_PUBLIC_KEY: z.string().optional().default(''),
  VAPID_PRIVATE_KEY: z.string().optional().default(''),
  VAPID_SUBJECT: z.string().default('mailto:admin@krikbuzz.live'),
  PUSH_COOLDOWN_MS: z.coerce.number().int().min(1000).default(60000),
  SIMULATOR_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .default('true')
    .transform((v) => v === 'true'),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(100).max(3000).default(2000),
  MAX_RETAINED_CYCLES: z.coerce.number().int().min(2).max(100).default(5),
});

export type Env = z.infer<typeof envSchema>;

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (cachedEnv) {
    return cachedEnv;
  }

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}
