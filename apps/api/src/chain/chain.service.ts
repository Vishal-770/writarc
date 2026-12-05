import fs from 'node:fs';
import { Injectable, Logger } from '@nestjs/common';
import {
  createPublicClient,
  createWalletClient,
  http,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { resolveDeployment, type ResolvedBloxchainDeployment } from '@writarc/bloxchain-adapter';
import { getEnv } from '../env.js';
import { PrismaService } from '../prisma.service.js';

@Injectable()
export class ChainService {
  private readonly logger = new Logger(ChainService.name);
  public readonly publicClient: PublicClient;
  public readonly broadcasterAccount: PrivateKeyAccount | null;
  public readonly broadcasterWallet: WalletClient | null;
  private cachedDeployment: ResolvedBloxchainDeployment | null = null;
  private cachedChainId: number | null = null;
  private activeRpc = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly prisma: PrismaService) {
    const env = getEnv();
    this.publicClient = createPublicClient({
      chain: baseSepolia,
      transport: http(env.ALCHEMY_RPC_URL),
    }) as unknown as PublicClient;

    const broadcasterKey = env.BROADCASTER_KEY_FILE
      ? (fs.readFileSync(env.BROADCASTER_KEY_FILE, 'utf8').trim() as Hex)
      : (env.BROADCASTER_PRIVATE_KEY as Hex | undefined);

    if (broadcasterKey) {
      this.broadcasterAccount = privateKeyToAccount(broadcasterKey);
      this.broadcasterWallet = createWalletClient({
        account: this.broadcasterAccount,
        chain: baseSepolia,
        transport: http(env.ALCHEMY_RPC_URL),
      });
    } else {
      this.broadcasterAccount = null;
      this.broadcasterWallet = null;
    }
  }

  private async acquireSlot(priority: 'high' | 'normal' | 'low'): Promise<void> {
    const max = getEnv().RPC_MAX_CONCURRENCY;
    if (this.activeRpc < max) {
      this.activeRpc += 1;
      return;
    }
    await new Promise<void>((resolve) => {
      if (priority === 'high') this.waiters.unshift(resolve);
      else this.waiters.push(resolve);
    });
    this.activeRpc += 1;
  }

  private releaseSlot(): void {
    this.activeRpc = Math.max(0, this.activeRpc - 1);
    const next = this.waiters.shift();
    if (next) next();
  }

  async rpcCall<T>(priority: 'high' | 'normal' | 'low', cuCost: number, fn: () => Promise<T>): Promise<T> {
    await this.acquireSlot(priority);
    try {
      let lastErr: unknown;
      for (let attempt = 0; attempt < 4; attempt++) {
        if (priority === 'low' && cuCost > 0) {
          const reserved = await this.reserveEventBudget(cuCost).catch(() => false);
          if (!reserved) {
            throw new Error('RPC_EVENT_BUDGET_EXHAUSTED');
          }
        } else if (cuCost > 0) {
          await this.recordCuUsage(cuCost).catch(() => undefined);
        }
        try {
          return await fn();
        } catch (err: any) {
          lastErr = err;
          const msg = String(err?.message ?? err);
          const transient = /429|rate|timeout|econn|socket|network|503|502/i.test(msg);
          if (!transient || attempt === 3) break;
          const backoffMs = 500 * Math.pow(2, attempt) + Math.floor(Math.random() * 200);
          this.logger.warn(`RPC transient error (attempt ${attempt + 1}/4), retrying in ${backoffMs}ms`);
          await new Promise((r) => setTimeout(r, backoffMs));
        }
      }
      throw lastErr;
    } finally {
      this.releaseSlot();
    }
  }

  private todayStreamId(): string {
    return `rpc-cu:${new Date().toISOString().slice(0, 10)}`;
  }

  async reserveEventBudget(cu: number): Promise<boolean> {
    if (cu <= 0) return true;
    const env = getEnv();
    const chainId = env.CHAIN_ID;
    const streamId = this.todayStreamId();
    const budget = BigInt(env.RPC_DAILY_CU_BUDGET);
    const rows = await this.prisma.$queryRaw<Array<{ block_number: bigint }>>`
      INSERT INTO chain_cursors (chain_id, stream_id, block_number, block_hash)
      VALUES (${chainId}, ${streamId}, ${BigInt(cu)}, 'budget')
      ON CONFLICT (chain_id, stream_id)
      DO UPDATE SET block_number = chain_cursors.block_number + ${BigInt(cu)}
      WHERE chain_cursors.block_number + ${BigInt(cu)} <= ${budget}
      RETURNING block_number
    `;
    return rows.length > 0;
  }

  async recordCuUsage(cu: number): Promise<void> {
    if (cu <= 0) return;
    const chainId = getEnv().CHAIN_ID;
    const streamId = this.todayStreamId();
    await this.prisma.$executeRaw`
      INSERT INTO chain_cursors (chain_id, stream_id, block_number, block_hash)
      VALUES (${chainId}, ${streamId}, ${BigInt(cu)}, 'budget')
      ON CONFLICT (chain_id, stream_id)
      DO UPDATE SET block_number = chain_cursors.block_number + ${BigInt(cu)}
    `;
  }

  async getDailyCuUsage(): Promise<{ date: string; usedCu: number; budgetCu: number }> {
    const env = getEnv();
    const row = await this.prisma.chainCursor.findUnique({
      where: { chainId_streamId: { chainId: env.CHAIN_ID, streamId: this.todayStreamId() } },
    });
    return {
      date: new Date().toISOString().slice(0, 10),
      usedCu: Number(row?.blockNumber ?? 0n),
      budgetCu: env.RPC_DAILY_CU_BUDGET,
    };
  }

  async hasEventBudgetRemaining(): Promise<boolean> {
    const { usedCu, budgetCu } = await this.getDailyCuUsage();
    return usedCu < budgetCu;
  }

  async getCachedChainId(): Promise<number> {
    if (this.cachedChainId === null) {
      this.cachedChainId = await this.rpcCall('high', 0, () => this.publicClient.getChainId());
    }
    return this.cachedChainId;
  }

  async getDeployment(): Promise<ResolvedBloxchainDeployment> {
    if (!this.cachedDeployment) {
      this.cachedDeployment = await this.rpcCall('high', 78, () =>
        resolveDeployment(this.publicClient, getEnv().CHAIN_ID)
      );
    }
    return this.cachedDeployment;
  }

  getBroadcasterAddress(): Address {
    if (!this.broadcasterAccount) {
      throw new Error('BROADCASTER_PRIVATE_KEY is not configured');
    }
    return this.broadcasterAccount.address;
  }
}
