import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { encodeFunctionData, isAddress, keccak256, toBytes, toFunctionSelector, type Address, type Hex } from 'viem';
import { baseSepolia } from 'viem/chains';
import {
  ABIS,
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  GUARD_CONTROLLER_OPERATION_TYPES,
  GuardController,
  MetaTransactionBuilder,
  metaTxDeadlineFor,
  RUNTIME_RBAC_FUNCTION_SELECTORS,
  RUNTIME_RBAC_OPERATION_TYPES,
  TxAction,
  waitForTransactionAndAssertInner,
} from '@bloxchain/sdk';
import {
  inspectAccount,
  materializeConfig,
  NATIVE_ROLE_HASHES,
  roleHashForName,
  verifyConfiguration,
  type PermissionManifest,
} from '@writarc/bloxchain-adapter';
import { SessionGuard } from '../auth/guards.js';
import { ChainService } from '../chain/chain.service.js';
import { getEnv } from '../env.js';
import { PrismaService } from '../prisma.service.js';

const prepareAccountSchema = z.object({
  workspaceId: z.string().uuid(),
  recovery: z.string().refine((v) => isAddress(v)),
  broadcaster: z.string().refine((v) => isAddress(v)).optional(),
  timeLockPeriodSec: z.coerce.number().int().min(86400).max(7776000).default(86400),
});

const reconcileAccountSchema = z.object({
  workspaceId: z.string().uuid(),
  txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
});

@Controller('accounts')
@UseGuards(SessionGuard)
export class AccountsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chain: ChainService
  ) {}

  private async assertMember(workspaceId: string, userId: string, requireOwner = false) {
    const m = await this.prisma.membership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
    });
    if (!m || m.status !== 'ACTIVE') {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workspace not found' });
    }
    if (requireOwner && m.role !== 'OWNER') {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Owner role required' });
    }
    return m;
  }

  @Get()
  async list(@Query('workspaceId') workspaceId: string, @Req() req: any) {
    await this.assertMember(workspaceId, req.user.id);
    const accounts = await this.prisma.account.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
    });
    return {
      accounts: accounts.map((a) => ({
        ...a,
        verifiedBlock: a.verifiedBlock?.toString() ?? null,
      })),
    };
  }

  @Post('prepare')
  async prepare(@Body() body: unknown, @Req() req: any) {
    const parsed = prepareAccountSchema.parse(body);
    await this.assertMember(parsed.workspaceId, req.user.id, true);
    const dep = await this.chain.getDeployment();
    const backendBroadcaster = this.chain.getBroadcasterAddress();
    if (parsed.broadcaster && parsed.broadcaster.toLowerCase() !== backendBroadcaster.toLowerCase()) {
      throw new BadRequestException({
        code: 'E_BROADCASTER_MISMATCH',
        message: `Custom broadcaster ${parsed.broadcaster} does not match configured backend broadcaster ${backendBroadcaster}`,
      });
    }
    const broadcaster = backendBroadcaster as Address;
    const owner = req.user.walletAddress as Address;

    const calldata = encodeFunctionData({
      abi: ABIS.BasicFactory,
      functionName: 'cloneBlox',
      args: [owner, broadcaster, parsed.recovery as Address, BigInt(parsed.timeLockPeriodSec)],
    });

    return {
      chainId: dep.chainId,
      to: dep.factory,
      data: calldata,
      gas: dep.basicFactorySendGasLimit.toString(),
      expectedOwner: owner,
      broadcaster,
      recovery: parsed.recovery.toLowerCase(),
      timeLockPeriodSec: parsed.timeLockPeriodSec,
      catalogId: dep.catalogId,
    };
  }

  @Post('reconcile')
  async reconcileCreate(@Body() body: unknown, @Req() req: any) {
    const parsed = reconcileAccountSchema.parse(body);
    await this.assertMember(parsed.workspaceId, req.user.id, true);
    const dep = await this.chain.getDeployment();
    const receipt = await this.chain.publicClient.waitForTransactionReceipt({
      hash: parsed.txHash as Hex,
    });
    if (receipt.status !== 'success') {
      throw new BadRequestException({ code: 'TX_REVERTED', message: 'Factory transaction reverted' });
    }

    const { BasicFactory } = await import('@bloxchain/sdk');
    const factory = new BasicFactory(
      this.chain.publicClient,
      undefined,
      dep.factory,
      baseSepolia,
      dep.basicFactorySendGasLimit
    );
    const cloneAddr = factory.cloneAddressFromReceipt(receipt);
    if (!cloneAddr) {
      throw new BadRequestException({ code: 'NO_CLONE_EVENT', message: 'No BloxCloned log in receipt' });
    }

    const snap = await inspectAccount(
      this.chain.publicClient,
      baseSepolia,
      cloneAddr,
      req.user.walletAddress as Address
    );
    if (this.chain.broadcasterAccount) {
      const expectedBroadcaster = this.chain.broadcasterAccount.address.toLowerCase();
      if (!snap.broadcasters.some((b) => b.toLowerCase() === expectedBroadcaster)) {
        throw new BadRequestException({
          code: 'E_BROADCASTER_MISMATCH',
          message: `Account ${cloneAddr} does not authorize backend broadcaster ${this.chain.broadcasterAccount.address}`,
        });
      }
    }

    const account = await this.prisma.account.upsert({
      where: { chainId_address: { chainId: dep.chainId, address: cloneAddr.toLowerCase() } },
      create: {
        workspaceId: parsed.workspaceId,
        chainId: dep.chainId,
        address: cloneAddr.toLowerCase(),
        owner: snap.owner.toLowerCase(),
        recovery: snap.recovery.toLowerCase(),
        broadcaster: (snap.broadcasters[0] ?? '').toLowerCase(),
        factory: dep.factory.toLowerCase(),
        release: dep.catalogId,
        deploymentTx: parsed.txHash.toLowerCase(),
        verifiedBlock: snap.blockNumber,
        verifiedBlockHash: snap.blockHash,
        status: 'VERIFIED',
      },
      update: {
        workspaceId: parsed.workspaceId,
        verifiedBlock: snap.blockNumber,
        verifiedBlockHash: snap.blockHash,
        status: 'VERIFIED',
      },
    });

    return {
      account: { ...account, verifiedBlock: account.verifiedBlock?.toString() ?? null },
    };
  }

  @Get(':id/config')
  async getConfig(@Param('id') id: string, @Req() req: any) {
    const account = await this.prisma.account.findUnique({ where: { id } });
    if (!account) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Account not found' });
    await this.assertMember(account.workspaceId, req.user.id);

    const tokenAddr = getEnv().TEST_TOKEN_ADDRESS as Address;
    const [snap, ethBalance, tokenBalance, deployments] = await Promise.all([
      inspectAccount(
        this.chain.publicClient,
        baseSepolia,
        account.address as Address,
        account.owner as Address
      ),
      this.chain.publicClient.getBalance({ address: account.address as Address }),
      this.chain.publicClient
        .readContract({
          address: tokenAddr,
          abi: [
            {
              type: 'function',
              name: 'balanceOf',
              stateMutability: 'view',
              inputs: [{ name: 'account', type: 'address' }],
              outputs: [{ name: '', type: 'uint256' }],
            },
          ],
          functionName: 'balanceOf',
          args: [account.address as Address],
        })
        .catch(() => 0n),
      this.prisma.deployment.findMany({
        where: { accountId: id },
        include: { version: { include: { workflow: { select: { id: true, name: true } } } } },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return {
      account: { ...account, verifiedBlock: account.verifiedBlock?.toString() ?? null },
      balances: {
        ethWei: ethBalance.toString(),
        tokenAddress: tokenAddr,
        tokenAmount: (tokenBalance as bigint).toString(),
      },
      deployments,
      snapshot: {
        ...snap,
        blockNumber: snap.blockNumber.toString(),
        timeLockPeriodSec: snap.timeLockPeriodSec.toString(),
      },
    };
  }
}
