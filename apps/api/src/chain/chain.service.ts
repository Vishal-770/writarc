import fs from 'node:fs';
import { Injectable } from '@nestjs/common';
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

@Injectable()
export class ChainService {
  public readonly publicClient: PublicClient;
  public readonly broadcasterAccount: PrivateKeyAccount | null;
  public readonly broadcasterWallet: WalletClient | null;
  private cachedDeployment: ResolvedBloxchainDeployment | null = null;

  constructor() {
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

  async getDeployment(): Promise<ResolvedBloxchainDeployment> {
    if (!this.cachedDeployment) {
      this.cachedDeployment = await resolveDeployment(this.publicClient, getEnv().CHAIN_ID);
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
