import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  APP_ORIGIN: z.string().url().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1),
  CHAIN_ID: z.coerce.number().int().refine((v) => v === 84532, 'CHAIN_ID must be 84532'),
  ALCHEMY_RPC_URL: z.string().url(),
  CHAIN_CONFIRMATIONS: z.coerce.number().int().min(1).default(3),
  SESSION_TTL_SECONDS: z.coerce.number().int().min(60).default(28800),
  SESSION_TOKEN_PEPPER: z.string().min(32),
  PAYLOAD_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/),
  BROADCASTER_PRIVATE_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional(),
  BROADCASTER_KEY_FILE: z.string().min(1).optional(),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    const parsed = envSchema.safeParse(process.env);
    if (!parsed.success) {
      throw new Error(`Invalid environment: ${JSON.stringify(parsed.error.issues)}`);
    }
    cachedEnv = parsed.data;
  }
  return cachedEnv;
}
