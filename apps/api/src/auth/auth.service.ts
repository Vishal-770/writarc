import crypto from 'node:crypto';
import { Injectable, OnModuleDestroy, OnModuleInit, UnauthorizedException } from '@nestjs/common';
import { getAddress, hashMessage, recoverMessageAddress, type Address, type Hex } from 'viem';
import { getEnv } from '../env.js';
import { PrismaService } from '../prisma.service.js';

export function hmacToken(raw: string, pepper: string): string {
  return crypto.createHmac('sha256', pepper).update(raw).digest('hex');
}

export function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

@Injectable()
export class AuthService implements OnModuleInit, OnModuleDestroy {
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    const intervalMs = getEnv().SESSION_CLEANUP_INTERVAL_MS;
    this.cleanupTimer = setInterval(() => {
      void this.cleanupExpiredAuthRecords().catch(() => undefined);
    }, intervalMs);
  }

  onModuleDestroy() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }

  async cleanupExpiredAuthRecords(batchSize = 500) {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const expiredSessions = await this.prisma.session.findMany({
      where: { expiresAt: { lt: cutoff } },
      select: { id: true },
      take: batchSize,
    });
    if (expiredSessions.length > 0) {
      await this.prisma.session.deleteMany({
        where: { id: { in: expiredSessions.map((s) => s.id) } },
      });
    }
    const expiredChallenges = await this.prisma.authChallenge.findMany({
      where: { expiresAt: { lt: cutoff } },
      select: { id: true },
      take: batchSize,
    });
    if (expiredChallenges.length > 0) {
      await this.prisma.authChallenge.deleteMany({
        where: { id: { in: expiredChallenges.map((c) => c.id) } },
      });
    }
  }

  async createChallenge(walletAddress: string, chainId: number) {
    const env = getEnv();
    if (chainId !== env.CHAIN_ID) {
      throw new UnauthorizedException({ code: 'E_CHAIN', message: `Expected chainId ${env.CHAIN_ID}` });
    }
    const checksummed = getAddress(walletAddress);
    const normalized = checksummed.toLowerCase();
    const nonce = crypto.randomBytes(16).toString('hex');
    const originUrl = new URL(env.APP_ORIGIN);
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + env.AUTH_CHALLENGE_TTL_SECONDS * 1000);

    const message = [
      `${originUrl.host} wants you to sign in with your Ethereum account:`,
      checksummed,
      '',
      'Sign in to Governed Workflows (local governance session).',
      '',
      `URI: ${env.APP_ORIGIN}`,
      'Version: 1',
      `Chain ID: ${chainId}`,
      `Nonce: ${nonce}`,
      `Issued At: ${issuedAt.toISOString()}`,
      `Expiration Time: ${expiresAt.toISOString()}`,
    ].join('\n');

    const challenge = await this.prisma.authChallenge.create({
      data: {
        wallet: normalized,
        nonceHash: sha256Hex(nonce),
        messageHash: hashMessage(message),
        origin: env.APP_ORIGIN,
        chainId,
        expiresAt,
      },
    });

    return {
      challengeId: challenge.id,
      message,
      expiresAt: expiresAt.toISOString(),
    };
  }

  async verifyChallenge(challengeId: string, signature: Hex, expectedMessage?: string) {
    const env = getEnv();
    const challenge = await this.prisma.authChallenge.findUnique({ where: { id: challengeId } });
    if (!challenge || challenge.consumedAt || challenge.expiresAt < new Date()) {
      throw new UnauthorizedException({ code: 'E_CHALLENGE', message: 'Invalid or expired SIWE challenge' });
    }
    if (!expectedMessage || hashMessage(expectedMessage) !== challenge.messageHash) {
      throw new UnauthorizedException({ code: 'E_CHALLENGE', message: 'SIWE message mismatch' });
    }

    const recovered = (await recoverMessageAddress({ message: expectedMessage, signature })).toLowerCase();
    if (recovered !== challenge.wallet) {
      throw new UnauthorizedException({ code: 'WRONG_SIGNER', message: 'Signature does not match wallet' });
    }

    const updated = await this.prisma.authChallenge.updateMany({
      where: { id: challengeId, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (updated.count !== 1) {
      throw new UnauthorizedException({ code: 'E_CHALLENGE', message: 'Challenge already consumed' });
    }

    const user = await this.prisma.user.upsert({
      where: { walletAddress: challenge.wallet },
      create: { walletAddress: challenge.wallet },
      update: {},
    });

    const rawSessionToken = crypto.randomBytes(32).toString('hex');
    const rawCsrfToken = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + env.SESSION_TTL_SECONDS * 1000);

    await this.prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: hmacToken(rawSessionToken, env.SESSION_TOKEN_PEPPER),
        csrfHash: hmacToken(rawCsrfToken, env.SESSION_TOKEN_PEPPER),
        expiresAt,
      },
    });

    return {
      sessionToken: rawSessionToken,
      csrfToken: rawCsrfToken,
      expiresAt,
      user: { id: user.id, walletAddress: user.walletAddress as Address },
    };
  }

  async validateSessionToken(rawToken: string) {
    const env = getEnv();
    const tokenHash = hmacToken(rawToken, env.SESSION_TOKEN_PEPPER);
    const session = await this.prisma.session.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!session || session.revokedAt || session.expiresAt < new Date()) {
      return null;
    }
    return session;
  }

  async revokeSession(sessionId: string) {
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });
  }
}
