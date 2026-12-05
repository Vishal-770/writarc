import assert from 'node:assert/strict';
import { getEnv, resetEnvCacheForTest } from '../dist/env.js';

const baseEnv = { ...process.env };

function withEnv(overrides: Record<string, string | undefined>, fn: () => void) {
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetEnvCacheForTest();
  try {
    fn();
  } finally {
    process.env = { ...baseEnv };
    resetEnvCacheForTest();
  }
}

// 1. Valid config passes
withEnv(
  {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5432/db',
    CHAIN_ID: '84532',
    ALCHEMY_RPC_URL: 'https://sepolia.base.org',
    SESSION_TOKEN_PEPPER: 'a'.repeat(32),
    PAYLOAD_ENCRYPTION_KEY: 'b'.repeat(64),
  },
  () => {
    const env = getEnv();
    assert.equal(env.CHAIN_ID, 84532);
    assert.equal(env.API_PORT, 4000);
  }
);

// 2. Unsupported chain ID rejected
withEnv(
  {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5432/db',
    CHAIN_ID: '1',
    ALCHEMY_RPC_URL: 'https://sepolia.base.org',
    SESSION_TOKEN_PEPPER: 'a'.repeat(32),
    PAYLOAD_ENCRYPTION_KEY: 'b'.repeat(64),
  },
  () => {
    assert.throws(() => getEnv(), /CHAIN_ID must be 84532/);
  }
);

// 3. Missing required secret fails clearly
withEnv(
  {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5432/db',
    CHAIN_ID: '84532',
    ALCHEMY_RPC_URL: 'https://sepolia.base.org',
    SESSION_TOKEN_PEPPER: undefined,
    PAYLOAD_ENCRYPTION_KEY: 'b'.repeat(64),
  },
  () => {
    assert.throws(() => getEnv(), /Invalid environment/);
  }
);

// 4. Production Gmail enabled with default pepper fails closed
withEnv(
  {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://user:pass@127.0.0.1:5432/db',
    CHAIN_ID: '84532',
    ALCHEMY_RPC_URL: 'https://sepolia.base.org',
    SESSION_TOKEN_PEPPER: 'a'.repeat(32),
    PAYLOAD_ENCRYPTION_KEY: 'b'.repeat(64),
    GMAIL_ENABLED: 'true',
    GMAIL_USER: 'ops@example.com',
    GMAIL_APP_PASSWORD: 'app-password',
    GMAIL_CODE_PEPPER: 'gwc-local-email-pepper',
  },
  () => {
    assert.throws(() => getEnv(), /GMAIL_CODE_PEPPER/);
  }
);

console.log('ENV_CONFIG_TESTS_PASS');
