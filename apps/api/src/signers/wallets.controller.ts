import crypto from 'node:crypto';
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
import { isAddress, recoverMessageAddress, type Address, type Hex } from 'viem';
import { z } from 'zod';
import { SessionGuard } from '../auth/guards.js';
import { getEnv } from '../env.js';
import { PrismaService } from '../prisma.service.js';

const WALLET_PURPOSES = [
  'OWNER',
  'HUMAN_APPROVER',
  'RECOVERY',
  'PROPOSER_NATIVE',
  'PROPOSER_INTENT',
  'RISK_REVIEWER',
  'MPC_SIGNER',
] as const;

const createChallengeSchema = z.object({
  workspaceId: z.string().uuid(),
  address: z.string().refine((v) => isAddress(v), 'Invalid address'),
  label: z.string().min(1).max(80),
  purpose: z.enum(WALLET_PURPOSES),
  agentId: z.string().uuid().optional(),
});

const verifyWalletSchema = z.object({
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
});

function buildWalletProofMessage(opts: {
  workspaceId: string;
  address: string;
  purpose: string;
  nonce: string;
}) {
  return [
    'Writarc Wallet Ownership Proof',
    `Workspace: ${opts.workspaceId}`,
    `Address: ${opts.address.toLowerCase()}`,
    `Purpose: ${opts.purpose}`,
    `Nonce: ${opts.nonce}`,
  ].join('\n');
}

@Controller('wallets')
@UseGuards(SessionGuard)
export class WalletsController {
  constructor(private readonly prisma: PrismaService) {}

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
    const wallets = await this.prisma.walletLink.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
    });
    return { wallets };
  }

  @Post('challenge')
  async createChallenge(@Body() body: unknown, @Req() req: any) {
    const parsed = createChallengeSchema.parse(body);
    await this.assertMember(parsed.workspaceId, req.user.id, true);

    const address = parsed.address.toLowerCase();
    const nonce = crypto.randomBytes(16).toString('hex');
    const expiresAt = new Date(Date.now() + getEnv().WALLET_CHALLENGE_TTL_SECONDS * 1000);

    const wallet = await this.prisma.walletLink.upsert({
      where: {
        workspaceId_address_purpose: {
          workspaceId: parsed.workspaceId,
          address,
          purpose: parsed.purpose,
        },
      },
      create: {
        workspaceId: parsed.workspaceId,
        address,
        label: parsed.label,
        purpose: parsed.purpose,
        status: 'PENDING',
        challengeNonce: nonce,
        challengeExpiresAt: expiresAt,
        agentId: parsed.agentId ?? null,
      },
      update: {
        label: parsed.label,
        status: 'PENDING',
        challengeNonce: nonce,
        challengeExpiresAt: expiresAt,
        disabledAt: null,
        agentId: parsed.agentId ?? null,
      },
    });

    const message = buildWalletProofMessage({
      workspaceId: parsed.workspaceId,
      address,
      purpose: parsed.purpose,
      nonce,
    });
    return { wallet, message, expiresAt: expiresAt.toISOString() };
  }

  @Post(':id/verify')
  async verify(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const parsed = verifyWalletSchema.parse(body);
    const wallet = await this.prisma.walletLink.findUnique({ where: { id } });
    if (!wallet) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Wallet link not found' });
    await this.assertMember(wallet.workspaceId, req.user.id, true);

    if (!wallet.challengeNonce || !wallet.challengeExpiresAt || wallet.challengeExpiresAt < new Date()) {
      throw new BadRequestException({ code: 'CHALLENGE_EXPIRED', message: 'Wallet verification challenge expired or missing' });
    }

    const message = buildWalletProofMessage({
      workspaceId: wallet.workspaceId,
      address: wallet.address,
      purpose: wallet.purpose,
      nonce: wallet.challengeNonce,
    });
    let recovered: Address;
    try {
      recovered = await recoverMessageAddress({
        message,
        signature: parsed.signature as Hex,
      });
    } catch {
      throw new ForbiddenException({ code: 'INVALID_SIGNATURE', message: 'Malformed wallet signature' });
    }
    if (recovered.toLowerCase() !== wallet.address.toLowerCase()) {
      throw new ForbiddenException({
        code: 'WRONG_SIGNER',
        message: `Recovered signer ${recovered} does not match ${wallet.address}`,
      });
    }

    const updated = await this.prisma.walletLink.update({
      where: { id },
      data: {
        status: 'VERIFIED',
        verifiedAt: new Date(),
        challengeNonce: null,
        challengeExpiresAt: null,
      },
    });
    return { wallet: updated };
  }

  @Post(':id/disable')
  async disable(@Param('id') id: string, @Req() req: any) {
    const wallet = await this.prisma.walletLink.findUnique({ where: { id } });
    if (!wallet) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Wallet link not found' });
    await this.assertMember(wallet.workspaceId, req.user.id, true);

    const updated = await this.prisma.walletLink.update({
      where: { id },
      data: { status: 'DISABLED', disabledAt: new Date() },
    });
    return { wallet: updated };
  }

  @Get(':id/affected-policies')
  async affectedPolicies(@Param('id') id: string, @Req() req: any) {
    const wallet = await this.prisma.walletLink.findUnique({ where: { id } });
    if (!wallet) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Wallet link not found' });
    await this.assertMember(wallet.workspaceId, req.user.id);

    const deployments = await this.prisma.deployment.findMany({
      where: {
        workspaceId: wallet.workspaceId,
        bindings: {
          some: {
            OR: [{ signerAddress: wallet.address }, { nativeAddress: wallet.address }],
          },
        },
      },
      include: { version: { include: { workflow: { select: { id: true, name: true } } } } },
    });
    return { deployments };
  }
}
