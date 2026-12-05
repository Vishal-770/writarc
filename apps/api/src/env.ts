import 'dotenv/config';
import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z.enum(['log', 'error', 'warn', 'debug', 'verbose']).default('log'),
    API_HOST: z.string().default('127.0.0.1'),
    API_PORT: z.coerce.number().int().positive().default(4000),
    APP_ORIGIN: z.string().url().default('http://localhost:3000'),
    CORS_ORIGINS: z.string().optional(),
    TRUST_PROXY: z.coerce.boolean().default(false),
    WEB_BASE_URL: z.string().url().optional(),
    DATABASE_URL: z.string().min(1),
    CHAIN_ID: z.coerce.number().int().refine((v) => v === 84532, 'CHAIN_ID must be 84532'),
    ALCHEMY_RPC_URL: z.string().url(),
    CHAIN_CONFIRMATIONS: z.coerce.number().int().min(1).default(3),
    TEST_TOKEN_ADDRESS: z
      .string()
      .regex(/^0x[0-9a-fA-F]{40}$/)
      .default('0x693e2b15488998243ad64255cba0e1f58bd7786c'),
    SESSION_TTL_SECONDS: z.coerce.number().int().min(60).default(28800),
    AUTH_CHALLENGE_TTL_SECONDS: z.coerce.number().int().min(30).default(300),
    WALLET_CHALLENGE_TTL_SECONDS: z.coerce.number().int().min(30).default(600),
    AGENT_PAIRING_TTL_SECONDS: z.coerce.number().int().min(30).default(600),
    AGENT_CREDENTIAL_TTL_SECONDS: z.coerce.number().int().min(60).default(2592000),
    TASK_LEASE_TTL_SECONDS: z.coerce.number().int().min(10).default(60),
    MPC_CEREMONY_TTL_SECONDS: z.coerce.number().int().min(60).default(900),
    RUNS_POLL_INTERVAL_MS: z.coerce.number().int().min(200).max(60000).default(1500),
    RUNS_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(4),
    EVENTS_POLL_INTERVAL_MS: z.coerce.number().int().min(1000).max(300000).default(10000),
    EVENTS_BATCH_BLOCKS: z.coerce.number().int().min(1).max(2000).default(100),
    AGENT_INVOKE_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(1000).default(60),
    SESSION_TOKEN_PEPPER: z.string().min(32),
    PAYLOAD_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/),
    BROADCASTER_PRIVATE_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/).optional(),
    BROADCASTER_KEY_FILE: z.string().min(1).optional(),
    GMAIL_ENABLED: z.enum(['true', 'false']).default('false'),
    GMAIL_USER: z.string().optional(),
    GMAIL_APP_PASSWORD: z.string().optional(),
    GMAIL_FROM: z.string().optional(),
    GMAIL_CODE_PEPPER: z.string().min(8).default('gwc-local-email-pepper'),
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(1000).max(300000).default(5000),
    OUTBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    OUTBOX_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),
    SESSION_CLEANUP_INTERVAL_MS: z.coerce.number().int().min(60000).max(86400000).default(3600000),
    RPC_DAILY_CU_BUDGET: z.coerce.number().int().min(10000).max(10000000).default(800000),
    RPC_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),
  })
  .superRefine((val, ctx) => {
    const isDefaultPepper =
      val.GMAIL_CODE_PEPPER === 'gwc-local-email-pepper' ||
      val.GMAIL_CODE_PEPPER.startsWith('replace-with-');
    if (val.GMAIL_ENABLED === 'true') {
      if (!val.GMAIL_USER || !val.GMAIL_APP_PASSWORD) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'GMAIL_USER and GMAIL_APP_PASSWORD are required when GMAIL_ENABLED=true',
          path: ['GMAIL_USER'],
        });
      }
      if (isDefaultPepper || val.GMAIL_CODE_PEPPER.length < 16) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'GMAIL_CODE_PEPPER must be a securely generated secret (>= 16 chars) when GMAIL_ENABLED=true',
          path: ['GMAIL_CODE_PEPPER'],
        });
      }
    }
    if (val.NODE_ENV === 'production') {
      if (isDefaultPepper) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'GMAIL_CODE_PEPPER must be overridden in production',
          path: ['GMAIL_CODE_PEPPER'],
        });
      }
      if (val.SESSION_TOKEN_PEPPER.startsWith('replace-with-')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'SESSION_TOKEN_PEPPER must not use example placeholder in production',
          path: ['SESSION_TOKEN_PEPPER'],
        });
      }
      if (/^0+$/.test(val.PAYLOAD_ENCRYPTION_KEY)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'PAYLOAD_ENCRYPTION_KEY must not be all-zeros in production',
          path: ['PAYLOAD_ENCRYPTION_KEY'],
        });
      }
    }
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

export function resetEnvCacheForTest(): void {
  cachedEnv = null;
}
