import crypto from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { isAddress, keccak256, recoverTypedDataAddress, stringToHex, toBytes, type Address, type Hex } from 'viem';
import { AgentTokenGuard, SessionGuard } from '../auth/guards.js';
import { sha256Hex } from '../auth/auth.service.js';
import { getEnv } from '../env.js';
import { PrismaService } from '../prisma.service.js';

const PRESET_SCOPES: Record<string, string[]> = {
  PROPOSER: [
    'workflow:read',
    'workflow:invoke',
    'run:read',
    'task:claim/SIGN_INTENT',
    'task:complete/SIGN_INTENT',
    'task:claim/CREATE_NATIVE_REQUEST',
    'task:complete/CREATE_NATIVE_REQUEST',
    'task:claim/EXECUTE_AGENT_TASK',
    'task:complete/EXECUTE_AGENT_TASK',
    'task:claim/PROPOSE_ACTION',
    'task:complete/PROPOSE_ACTION',
    'task:claim/AUTHORIZE_INVOCATION',
    'task:complete/AUTHORIZE_INVOCATION',
    'task:claim/CONNECTION_TEST',
    'task:complete/CONNECTION_TEST',
  ],
  RISK_REVIEWER: [
    'task:claim/EVALUATE_RISK',
    'task:complete/EVALUATE_RISK',
    'run:read:assigned',
    'task:claim/CONNECTION_TEST',
    'task:complete/CONNECTION_TEST',
  ],
  TASK_EXECUTOR: [
    'workflow:read',
    'workflow:invoke',
    'run:read:assigned',
    'task:claim/EXECUTE_AGENT_TASK',
    'task:complete/EXECUTE_AGENT_TASK',
    'task:claim/CONNECTION_TEST',
    'task:complete/CONNECTION_TEST',
  ],
  GENERAL: [
    'workflow:read',
    'workflow:invoke',
    'run:read:assigned',
    'task:claim/EXECUTE_AGENT_TASK',
    'task:complete/EXECUTE_AGENT_TASK',
    'task:claim/PROPOSE_ACTION',
    'task:complete/PROPOSE_ACTION',
    'task:claim/CONNECTION_TEST',
    'task:complete/CONNECTION_TEST',
  ],
};

const createAgentSchema = z.object({
  workspaceId: z.string().uuid(),
  name: z.string().min(1).max(80),
  provider: z.enum(['CODEX', 'CLAUDE_CODE', 'ANTIGRAVITY', 'CUSTOM']),
  role: z.enum(['GENERAL', 'PROPOSER', 'RISK_REVIEWER', 'TASK_EXECUTOR']).default('GENERAL'),
  intentAddress: z.string().refine((v) => isAddress(v)).optional(),
  nativeAddress: z.string().refine((v) => isAddress(v)).optional(),
  signerProfileId: z.string().uuid().optional(),
  instructions: z.string().max(2000).default('Follow policy constraints strictly.'),
});

const exchangePairingSchema = z.object({
  code: z.string().min(10),
  candidateAddress: z.string().refine((v) => isAddress(v)).optional(),
  installationPublicKey: z.string().min(32).max(2048).optional(),
  transport: z.enum(['MCP_INTERACTIVE', 'POLL_RUNNER']).default('MCP_INTERACTIVE'),
});

const provePairingSchema = z.object({
  pairingId: z.string().uuid(),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
});

const assignSignerSchema = z.object({
  signerProfileId: z.string().uuid(),
  nativeAddress: z.string().refine((v) => isAddress(v)).optional(),
  role: z.enum(['GENERAL', 'PROPOSER', 'RISK_REVIEWER', 'TASK_EXECUTOR']).optional(),
});

const AGENT_PAIRING_TYPES = {
  AgentPairing: [
    { name: 'workspaceHash', type: 'bytes32' },
    { name: 'agentHash', type: 'bytes32' },
    { name: 'installationHash', type: 'bytes32' },
    { name: 'signer', type: 'address' },
    { name: 'nonce', type: 'bytes32' },
    { name: 'deadline', type: 'uint256' },
  ],
} as const;

function resolveRequestOrigin(req: any): string {
  const host = req?.get?.('host') ?? req?.headers?.host;
  if (host) {
    const proto = req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http';
    return `${proto}://${host}`;
  }
  const env = getEnv();
  return `http://${env.API_HOST}:${env.API_PORT}`;
}

@Controller()
export class AgentsController {
  constructor(private readonly prisma: PrismaService) {}

  private async assertMember(workspaceId: string, userId: string, requireOwner = false) {
    if (!workspaceId || typeof workspaceId !== 'string') {
      throw new BadRequestException({ code: 'INVALID_QUERY', message: 'workspaceId is required' });
    }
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

  @Get('agents')
  @UseGuards(SessionGuard)
  async list(@Query('workspaceId') workspaceId: string, @Req() req: any) {
    await this.assertMember(workspaceId, req.user.id);
    const agents = await this.prisma.agent.findMany({
      where: { workspaceId },
      include: {
        profiles: { orderBy: { version: 'desc' }, take: 1 },
        installations: { where: { revokedAt: null }, orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { createdAt: 'desc' },
    });
    return { agents };
  }

  @Post('agents')
  @UseGuards(SessionGuard)
  async create(@Body() body: unknown, @Req() req: any) {
    const parsed = createAgentSchema.parse(body);
    await this.assertMember(parsed.workspaceId, req.user.id, true);

    let intentAddress = parsed.intentAddress?.toLowerCase() ?? null;
    let nativeAddress =
      (parsed.nativeAddress ?? (parsed.role === 'PROPOSER' && intentAddress ? intentAddress : null))?.toLowerCase() ?? null;
    let signerScheme = 'eoa';
    let signerProfileId: string | null = null;

    if (parsed.signerProfileId) {
      const sp = await this.prisma.signerProfile.findUnique({ where: { id: parsed.signerProfileId } });
      if (!sp || (sp.workspaceId && sp.workspaceId !== parsed.workspaceId)) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Signer profile not found in workspace' });
      }
      if (sp.status !== 'VERIFIED') {
        throw new BadRequestException({ code: 'SIGNER_UNVERIFIED', message: 'Signer profile must be VERIFIED before assignment' });
      }
      intentAddress = sp.publicAddress.toLowerCase();
      nativeAddress = nativeAddress ?? sp.nativeAddress?.toLowerCase() ?? (sp.scheme === 'eoa' ? intentAddress : null);
      signerScheme = sp.scheme;
      signerProfileId = sp.id;
    }

    return this.prisma.$transaction(async (tx) => {
      const agent = await tx.agent.create({
        data: {
          workspaceId: parsed.workspaceId,
          name: parsed.name,
          provider: parsed.provider,
          role: parsed.role,
          intentAddress,
          nativeAddress,
          signerScheme,
          signerProfileId,
          lifecycle: 'DRAFT',
        },
      });
      const cfg = {
        name: parsed.name,
        provider: parsed.provider,
        role: parsed.role,
        scopes: PRESET_SCOPES[parsed.role] ?? PRESET_SCOPES.GENERAL,
        instructions: parsed.instructions,
        signerAddress: intentAddress,
      };
      const profile = await tx.agentProfile.create({
        data: {
          agentId: agent.id,
          version: 1,
          config: cfg,
          configHash: sha256Hex(JSON.stringify(cfg)),
          createdBy: req.user.id,
        },
      });
      return tx.agent.update({
        where: { id: agent.id },
        data: { activeProfileId: profile.id },
        include: { profiles: true },
      });
    });
  }

  @Post('agents/:id/pairings')
  @UseGuards(SessionGuard)
  async createPairing(@Param('id') id: string, @Req() req: any) {
    const agent = await this.prisma.agent.findUnique({ where: { id } });
    if (!agent) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Agent not found' });
    await this.assertMember(agent.workspaceId, req.user.id, true);

    const rawCode = `pair_${crypto.randomBytes(24).toString('hex')}`;
    const expiresAt = new Date(Date.now() + getEnv().AGENT_PAIRING_TTL_SECONDS * 1000);
    const pairing = await this.prisma.agentPairing.create({
      data: {
        agentId: agent.id,
        codeHash: sha256Hex(rawCode),
        expiresAt,
      },
    });
    await this.prisma.agent.update({ where: { id: agent.id }, data: { lifecycle: 'PAIRING' } });
    return { pairingId: pairing.id, pairingCode: rawCode, expiresAt: expiresAt.toISOString() };
  }

  @Post('agents/:id/assign-signer')
  @UseGuards(SessionGuard)
  async assignSigner(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const parsed = assignSignerSchema.parse(body);
    const agent = await this.prisma.agent.findUnique({ where: { id } });
    if (!agent) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Agent not found' });
    await this.assertMember(agent.workspaceId, req.user.id, true);

    const sp = await this.prisma.signerProfile.findUnique({ where: { id: parsed.signerProfileId } });
    if (!sp || (sp.workspaceId && sp.workspaceId !== agent.workspaceId)) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Signer profile not found in workspace' });
    }
    if (sp.status !== 'VERIFIED') {
      throw new BadRequestException({ code: 'SIGNER_UNVERIFIED', message: 'Only VERIFIED signing identities can be assigned' });
    }

    const nativeAddress =
      (parsed.nativeAddress ?? sp.nativeAddress ?? (sp.scheme === 'eoa' ? sp.publicAddress : agent.nativeAddress))?.toLowerCase() ?? null;

    const updated = await this.prisma.agent.update({
      where: { id: agent.id },
      data: {
        signerProfileId: sp.id,
        intentAddress: sp.publicAddress.toLowerCase(),
        nativeAddress,
        signerScheme: sp.scheme,
        ...(parsed.role ? { role: parsed.role } : {}),
      },
    });
    return { agent: updated };
  }

  @Post('agent-pairings/exchange')
  async exchange(@Body() body: unknown, @Req() req: any) {
    const parsed = exchangePairingSchema.parse(body);
    const codeHash = sha256Hex(parsed.code);
    const pairing = await this.prisma.agentPairing.findUnique({
      where: { codeHash },
      include: { agent: { include: { profiles: { orderBy: { version: 'desc' }, take: 1 } } } },
    });
    if (!pairing || pairing.consumedAt || pairing.expiresAt < new Date() || pairing.candidateInstallationId) {
      throw new BadRequestException({ code: 'E_PAIRING', message: 'Invalid, already exchanged, or expired pairing code' });
    }

    const candidate = parsed.candidateAddress?.toLowerCase() ?? null;
    if (candidate && (pairing.agent.intentAddress || pairing.agent.nativeAddress)) {
      if (candidate !== pairing.agent.intentAddress && candidate !== pairing.agent.nativeAddress) {
        throw new ForbiddenException({ code: 'WRONG_SIGNER', message: 'Candidate address does not match agent signer' });
      }
    }
    if (!candidate) {
      if (!parsed.installationPublicKey) {
        throw new BadRequestException({
          code: 'MISSING_INSTALLATION_KEY',
          message: 'Walletless pairing requires an Ed25519 installationPublicKey for proof-of-possession',
        });
      }
      try {
        const keyObj = crypto.createPublicKey(parsed.installationPublicKey);
        if (keyObj.asymmetricKeyType !== 'ed25519') {
          throw new Error('Not Ed25519');
        }
      } catch {
        throw new BadRequestException({
          code: 'INVALID_INSTALLATION_KEY',
          message: 'installationPublicKey must be a valid Ed25519 PEM public key',
        });
      }
    }

    const requestOrigin = resolveRequestOrigin(req);
    const domainSalt = keccak256(toBytes(requestOrigin));
    const chainId = getEnv().CHAIN_ID;
    const nonce = ('0x' + crypto.randomBytes(32).toString('hex')) as Hex;
    const deadline = Math.floor(pairing.expiresAt.getTime() / 1000);

    const result = await this.prisma.$transaction(async (tx) => {
      const installation = await tx.agentInstallation.create({
        data: {
          agentId: pairing.agentId,
          profileId: pairing.agent.activeProfileId ?? pairing.agent.profiles[0].id,
          transport: parsed.transport,
          health: 'UNKNOWN',
        },
      });

      const mode = candidate ? 'eoa' : 'walletless';
      const walletlessMessage = !candidate
        ? [
            'Writarc Installation Pairing Proof',
            `Workspace: ${pairing.agent.workspaceId}`,
            `Agent: ${pairing.agentId}`,
            `Installation: ${installation.id}`,
            `Pairing: ${pairing.id}`,
            `Nonce: ${nonce}`,
            `Deadline: ${deadline}`,
          ].join('\n')
        : undefined;
      const challenge = candidate
        ? {
            workspaceHash: keccak256(stringToHex(pairing.agent.workspaceId)),
            agentHash: keccak256(stringToHex(pairing.agentId)),
            installationHash: keccak256(stringToHex(installation.id)),
            signer: candidate as Address,
            nonce,
            deadline: String(deadline),
          }
        : {
            mode: 'walletless',
            workspaceId: pairing.agent.workspaceId,
            agentId: pairing.agentId,
            installationId: installation.id,
            installationPublicKey: parsed.installationPublicKey,
            challengeMessage: walletlessMessage,
            nonce,
            deadline: String(deadline),
          };
      const challengePayload = { ...challenge, mode, domainSalt, chainId };

      const claim = await tx.agentPairing.updateMany({
        where: {
          id: pairing.id,
          candidateInstallationId: null,
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: {
          candidateInstallationId: installation.id,
          candidateAddress: candidate,
          challengeHash: sha256Hex(JSON.stringify(challengePayload)),
          challengePayload: challengePayload as any,
        },
      });
      if (claim.count !== 1) {
        throw new ConflictException({ code: 'E_PAIRING_CONFLICT', message: 'Pairing code already exchanged' });
      }
      return { installation, challenge, mode };
    });

    return {
      pairingId: pairing.id,
      agentId: pairing.agentId,
      installationId: result.installation.id,
      chainId,
      mode: result.mode,
      provider: pairing.agent.provider,
      scopes: PRESET_SCOPES[pairing.agent.role] ?? PRESET_SCOPES.GENERAL,
      domain: {
        name: 'GovernedAgentConnector',
        version: '1',
        chainId,
        salt: domainSalt,
      },
      challenge: result.challenge,
    };
  }

  @Post('agent-pairings/prove')
  async prove(@Body() body: unknown) {
    const parsed = provePairingSchema.parse(body);
    const pairing = await this.prisma.agentPairing.findUnique({
      where: { id: parsed.pairingId },
      include: { agent: true },
    });
    if (
      !pairing ||
      pairing.consumedAt ||
      pairing.expiresAt < new Date() ||
      !pairing.candidateInstallationId ||
      !pairing.challengePayload
    ) {
      throw new BadRequestException({ code: 'E_PAIRING', message: 'Invalid or expired pairing state' });
    }

    const cp = pairing.challengePayload as {
      mode?: 'eoa' | 'walletless';
      domainSalt: Hex;
      chainId?: number;
      workspaceHash?: Hex;
      agentHash?: Hex;
      installationHash?: Hex;
      installationId?: string;
      installationPublicKey?: string;
      challengeMessage?: string;
      signer?: Address;
      nonce: Hex;
      deadline: string;
    };
    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    if (BigInt(cp.deadline) < nowSec) {
      throw new BadRequestException({ code: 'PAIRING_EXPIRED', message: 'Pairing challenge has expired' });
    }

    if (cp.mode === 'walletless') {
      if (!cp.installationPublicKey || !cp.challengeMessage) {
        throw new BadRequestException({ code: 'E_PAIRING', message: 'Missing walletless installation key or challenge' });
      }
      let ok = false;
      try {
        const pubKey = crypto.createPublicKey(cp.installationPublicKey);
        const sigBuf = Buffer.from(parsed.signature.slice(2), 'hex');
        ok = crypto.verify(null, Buffer.from(cp.challengeMessage, 'utf8'), pubKey, sigBuf);
      } catch {
        ok = false;
      }
      if (!ok) {
        throw new ForbiddenException({ code: 'INVALID_SIGNATURE', message: 'Invalid Ed25519 installation proof-of-possession' });
      }
    } else {
      if (!pairing.candidateAddress || !cp.workspaceHash || !cp.agentHash || !cp.installationHash || !cp.signer) {
        throw new BadRequestException({ code: 'E_PAIRING', message: 'Missing EOA pairing challenge fields' });
      }
      const env = getEnv();
      let recovered: Address;
      try {
        recovered = await recoverTypedDataAddress({
          domain: {
            name: 'GovernedAgentConnector',
            version: '1',
            chainId: cp.chainId ?? env.CHAIN_ID,
            salt: cp.domainSalt,
          },
          types: AGENT_PAIRING_TYPES,
          primaryType: 'AgentPairing',
          message: {
            workspaceHash: cp.workspaceHash,
            agentHash: cp.agentHash,
            installationHash: cp.installationHash,
            signer: cp.signer,
            nonce: cp.nonce,
            deadline: BigInt(cp.deadline),
          },
          signature: parsed.signature as Hex,
        });
      } catch {
        throw new ForbiddenException({ code: 'INVALID_SIGNATURE', message: 'Malformed pairing signature' });
      }

      if (recovered.toLowerCase() !== pairing.candidateAddress.toLowerCase()) {
        throw new ForbiddenException({
          code: 'WRONG_SIGNER',
          message: `Recovered signer ${recovered} does not match candidate ${pairing.candidateAddress}`,
        });
      }
    }

    const redemptionHandle = crypto.randomBytes(24).toString('hex');
    const updated = await this.prisma.agentPairing.updateMany({
      where: {
        id: pairing.id,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: {
        consumedAt: new Date(),
        redemptionHash: sha256Hex(redemptionHandle),
      },
    });
    if (updated.count !== 1) {
      throw new ConflictException({ code: 'PAIRING_ALREADY_PROVED', message: 'Pairing challenge already consumed' });
    }

    return { ok: true, pairingId: pairing.id, redemptionHandle, awaitingOwnerConfirmation: true };
  }

  @Post('agents/:id/pairings/:pairingId/confirm')
  @UseGuards(SessionGuard)
  async confirmPairing(@Param('id') id: string, @Param('pairingId') pairingId: string, @Req() req: any) {
    const agent = await this.prisma.agent.findUnique({ where: { id } });
    if (!agent) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Agent not found' });
    await this.assertMember(agent.workspaceId, req.user.id, true);

    const pairing = await this.prisma.agentPairing.findUnique({ where: { id: pairingId } });
    if (!pairing || pairing.agentId !== id || !pairing.consumedAt) {
      throw new BadRequestException({ code: 'E_PAIRING', message: 'Pairing has not been proved yet' });
    }
    if (pairing.expiresAt < new Date()) {
      throw new BadRequestException({ code: 'PAIRING_EXPIRED', message: 'Pairing has expired' });
    }

    await this.prisma.agentPairing.update({
      where: { id: pairingId },
      data: { approvedBy: req.user.id },
    });
    await this.prisma.agent.update({
      where: { id },
      data: { lifecycle: 'CONNECTED_NOT_AUTHORIZED' },
    });
    return { ok: true };
  }

  @Post('agent-pairings/credential')
  async redeemCredential(@Body() body: { redemptionHandle: string }) {
    if (!body?.redemptionHandle || typeof body.redemptionHandle !== 'string') {
      throw new BadRequestException({ code: 'INVALID_HANDLE', message: 'redemptionHandle is required' });
    }
    const handleHash = sha256Hex(body.redemptionHandle);
    const pairing = await this.prisma.agentPairing.findFirst({
      where: { redemptionHash: handleHash },
      include: { agent: true },
    });
    if (!pairing || !pairing.approvedBy || pairing.credentialRedeemedAt || !pairing.candidateInstallationId) {
      throw new ForbiddenException({ code: 'E_PAIRING', message: 'Pairing not confirmed or already redeemed' });
    }

    const rawToken = `agt_${crypto.randomBytes(32).toString('hex')}`;
    const scopes = PRESET_SCOPES[pairing.agent.role] ?? [];
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.agentPairing.updateMany({
        where: {
          id: pairing.id,
          credentialRedeemedAt: null,
          approvedBy: { not: null },
        },
        data: { credentialRedeemedAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw new ConflictException({ code: 'E_PAIRING_REDEEMED', message: 'Credential already redeemed' });
      }
      await tx.agentCredential.create({
        data: {
          installationId: pairing.candidateInstallationId!,
          tokenHash: sha256Hex(rawToken),
          scopes,
          expiresAt: new Date(Date.now() + getEnv().AGENT_CREDENTIAL_TTL_SECONDS * 1000),
        },
      });
    });

    return { token: rawToken, scopes, agentId: pairing.agentId, installationId: pairing.candidateInstallationId };
  }

  @Post('agents/:id/disable')
  @UseGuards(SessionGuard)
  async disable(@Param('id') id: string, @Req() req: any) {
    const agent = await this.prisma.agent.findUnique({ where: { id } });
    if (!agent) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Agent not found' });
    await this.assertMember(agent.workspaceId, req.user.id, true);
    await this.prisma.agent.update({ where: { id }, data: { lifecycle: 'DISABLED' } });
    return { ok: true, note: 'Disabled locally; revoke on-chain role separately if required.' };
  }

  @Get('agents/:id')
  @UseGuards(SessionGuard)
  async getDetail(@Param('id') id: string, @Req() req: any) {
    const agent = await this.prisma.agent.findUnique({
      where: { id },
      include: {
        profiles: { orderBy: { version: 'desc' }, take: 5 },
        installations: {
          orderBy: { createdAt: 'desc' },
          include: {
            credentials: {
              select: { id: true, scopes: true, expiresAt: true, revokedAt: true, createdAt: true },
              orderBy: { createdAt: 'desc' },
            },
          },
        },
        bindings: {
          include: {
            deployment: {
              include: {
                version: { include: { workflow: { select: { id: true, name: true } } } },
                account: { select: { id: true, address: true, chainId: true } },
              },
            },
          },
        },
        tasks: { orderBy: { createdAt: 'desc' }, take: 20 },
      },
    });
    if (!agent) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Agent not found' });
    await this.assertMember(agent.workspaceId, req.user.id);

    const signerProfile = await this.prisma.signerProfile.findFirst({
      where: { agentId: id },
      orderBy: { keyEpoch: 'desc' },
      include: {
        participants: {
          select: {
            id: true,
            participantIndex: true,
            publicPeerIdentity: true,
            status: true,
            lastSeen: true,
          },
          orderBy: { participantIndex: 'asc' },
        },
        ceremonies: { orderBy: { createdAt: 'desc' }, take: 5 },
        signingSessions: { orderBy: { createdAt: 'desc' }, take: 10 },
      },
    });

    return {
      agent,
      signerProfile,
      allowedScopes: PRESET_SCOPES[agent.role] ?? [],
    };
  }

  @Post('agents/:id/installations/:installationId/revoke')
  @UseGuards(SessionGuard)
  async revokeInstallation(
    @Param('id') id: string,
    @Param('installationId') installationId: string,
    @Req() req: any
  ) {
    const agent = await this.prisma.agent.findUnique({ where: { id } });
    if (!agent) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Agent not found' });
    await this.assertMember(agent.workspaceId, req.user.id, true);

    const inst = await this.prisma.agentInstallation.findFirst({ where: { id: installationId, agentId: id } });
    if (!inst) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Installation not found' });

    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.agentInstallation.update({
        where: { id: installationId },
        data: { revokedAt: now, health: 'OFFLINE' },
      });
      await tx.agentCredential.updateMany({
        where: { installationId, revokedAt: null },
        data: { revokedAt: now },
      });
      const remaining = await tx.agentInstallation.count({
        where: { agentId: id, revokedAt: null },
      });
      if (remaining === 0 && agent.lifecycle === 'ACTIVE') {
        await tx.agent.update({ where: { id }, data: { lifecycle: 'UNPAIRED' } });
      }
    });

    return { ok: true, revokedAt: now.toISOString() };
  }

  @Post('agents/:id/rotate-token')
  @UseGuards(SessionGuard)
  async rotateToken(@Param('id') id: string, @Req() req: any) {
    const agent = await this.prisma.agent.findUnique({ where: { id } });
    if (!agent) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Agent not found' });
    await this.assertMember(agent.workspaceId, req.user.id, true);

    const activeInst = await this.prisma.agentInstallation.findFirst({
      where: { agentId: id, revokedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!activeInst) {
      throw new BadRequestException({ code: 'NO_ACTIVE_INSTALLATION', message: 'Pair an installation first' });
    }

    const rawToken = `agt_${crypto.randomBytes(32).toString('hex')}`;
    const scopes = PRESET_SCOPES[agent.role] ?? [];
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.agentCredential.updateMany({
        where: { installationId: activeInst.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.agentCredential.create({
        data: {
          installationId: activeInst.id,
          tokenHash: sha256Hex(rawToken),
          scopes,
          expiresAt: new Date(Date.now() + getEnv().AGENT_CREDENTIAL_TTL_SECONDS * 1000),
        },
      });
    });

    return { token: rawToken, scopes, installationId: activeInst.id };
  }

  @Patch('agents/:id/profile')
  @UseGuards(SessionGuard)
  async updateProfile(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const parsed = z
      .object({
        instructions: z.string().max(2000).optional(),
        maxConcurrentTasks: z.number().int().min(1).max(20).optional(),
      })
      .parse(body);

    const agent = await this.prisma.agent.findUnique({
      where: { id },
      include: { profiles: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!agent) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Agent not found' });
    await this.assertMember(agent.workspaceId, req.user.id, true);

    const prevProfile = agent.profiles[0];
    const prevConfig = (prevProfile?.config as Record<string, unknown>) ?? {};
    const nextConfig = {
      ...prevConfig,
      ...(parsed.instructions !== undefined ? { instructions: parsed.instructions } : {}),
      ...(parsed.maxConcurrentTasks !== undefined ? { maxConcurrentTasks: parsed.maxConcurrentTasks } : {}),
    };
    const nextVersion = (prevProfile?.version ?? 0) + 1;

    const updated = await this.prisma.$transaction(async (tx) => {
      const profile = await tx.agentProfile.create({
        data: {
          agentId: id,
          version: nextVersion,
          config: nextConfig as any,
          configHash: sha256Hex(JSON.stringify(nextConfig)),
          createdBy: req.user.id,
        },
      });
      return tx.agent.update({
        where: { id },
        data: {
          activeProfileId: profile.id,
        },
        include: { profiles: { orderBy: { version: 'desc' }, take: 1 } },
      });
    });

    return { agent: updated };
  }

  @Post('agents/:id/test')
  @UseGuards(SessionGuard)
  async testConnectivity(@Param('id') id: string, @Req() req: any) {
    const agent = await this.prisma.agent.findUnique({
      where: { id },
      include: {
        installations: {
          where: { revokedAt: null },
          orderBy: { createdAt: 'desc' },
          include: { credentials: { where: { revokedAt: null } } },
        },
      },
    });
    if (!agent) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Agent not found' });
    await this.assertMember(agent.workspaceId, req.user.id);

    const activeInst = agent.installations[0] ?? null;
    const lastSeenAgeSec = activeInst?.lastSeen
      ? Math.round((Date.now() - activeInst.lastSeen.getTime()) / 1000)
      : null;

    let mpcParticipants: Array<{ id: string; participantIndex: number; healthy: boolean; publicPeerIdentity: string }> =
      [];
    if (agent.signerScheme === 'mpc') {
      const profile = await this.prisma.signerProfile.findFirst({
        where: { agentId: id },
        orderBy: { keyEpoch: 'desc' },
        include: { participants: { orderBy: { participantIndex: 'asc' } } },
      });
      if (profile) {
        mpcParticipants = profile.participants.map((p) => ({
          id: p.id,
          participantIndex: p.participantIndex,
          healthy: p.status === 'PAIRED' || p.status === 'ACTIVE',
          publicPeerIdentity: p.publicPeerIdentity,
        }));
      }
    }

    return {
      ok:
        agent.lifecycle !== 'DISABLED' &&
        agent.lifecycle !== 'UNPAIRED' &&
        Boolean(activeInst && activeInst.credentials.length > 0),
      lifecycle: agent.lifecycle,
      installationId: activeInst?.id ?? null,
      health: activeInst?.health ?? 'UNPAIRED',
      lastSeen: activeInst?.lastSeen?.toISOString() ?? null,
      lastSeenAgeSec,
      activeCredentialCount: activeInst?.credentials.length ?? 0,
      mpcParticipants,
    };
  }

  // ==================== Scoped Agent Endpoints ====================

  @Get('agent/me')
  @UseGuards(AgentTokenGuard)
  async agentMe(@Req() req: any) {
    return {
      agentId: req.agent.id,
      name: req.agent.name,
      role: req.agent.role,
      lifecycle: req.agent.lifecycle,
      intentAddress: req.agent.intentAddress,
      nativeAddress: req.agent.nativeAddress,
      installationId: req.agentInstallation.id,
      scopes: req.agentScopes,
    };
  }

  @Post('agent/heartbeat')
  @UseGuards(AgentTokenGuard)
  async heartbeat(@Req() req: any) {
    await this.prisma.agentInstallation.update({
      where: { id: req.agentInstallation.id },
      data: { lastSeen: new Date(), health: 'ONLINE' },
    });
    return { serverTime: new Date().toISOString(), health: 'ONLINE' };
  }

  @Get('agent/workflows')
  @UseGuards(AgentTokenGuard)
  async agentWorkflows(@Req() req: any) {
    const [bindings, activations] = await Promise.all([
      this.prisma.agentBinding.findMany({
        where: { agentId: req.agent.id },
        include: {
          deployment: {
            include: { version: { include: { workflow: true } }, account: true },
          },
        },
      }),
      this.prisma.activation.findMany({
        where: {
          workspaceId: req.agent.workspaceId,
          enabled: true,
          triggerKind: 'trigger.agent',
        },
        include: {
          version: { include: { workflow: true } },
        },
      }),
    ]);

    const v1Workflows = bindings
      .filter((b) => b.deployment.state === 'ACTIVE')
      .map((b) => ({
        kind: 'v1_deployment',
        deploymentId: b.deploymentId,
        workflowName: b.deployment.version.workflow.name,
        policyHash: b.deployment.policyHash,
        vaultAddress: b.deployment.vaultAddress,
        account: b.deployment.account.address,
        chainId: b.deployment.chainId,
      }));

    const v3Activations = activations
      .filter((a) => {
        const plan = a.version.executionPlan as any;
        const trig = (plan?.nodes ?? []).find((n: any) => n.id === plan?.triggerNodeId);
        const allowed: string[] = trig?.config?.allowedAgentIds ?? [];
        return allowed.length === 0 || allowed.includes(req.agent.id);
      })
      .map((a) => {
        const plan = a.version.executionPlan as any;
        const trig = (plan?.nodes ?? []).find((n: any) => n.id === plan?.triggerNodeId);
        return {
          kind: 'v3_activation',
          activationId: a.id,
          workflowId: a.version.workflowId,
          workflowName: a.version.workflow.name,
          versionNo: a.version.versionNo,
          graphHash: a.version.graphHash,
          protectedProfile: a.version.protectedProfile,
          inputSchema: trig?.config?.inputSchema ?? {},
        };
      });

    return {
      workflows: [...v1Workflows, ...v3Activations],
    };
  }

  @Get('agent/workflows/:deploymentId')
  @UseGuards(AgentTokenGuard)
  async agentInspectWorkflow(@Param('deploymentId') deploymentId: string, @Req() req: any) {
    const binding = await this.prisma.agentBinding.findFirst({
      where: { deploymentId, agentId: req.agent.id },
      include: { deployment: { include: { version: true, account: true } } },
    });
    if (!binding) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Deployment not assigned to agent' });
    return {
      deploymentId,
      chainId: binding.deployment.chainId,
      account: binding.deployment.account.address,
      vaultAddress: binding.deployment.vaultAddress,
      policyHash: binding.deployment.policyHash,
      policy: binding.deployment.version.policy,
      source: binding.deployment.version.source,
    };
  }

  @Get('agent/tasks')
  @UseGuards(AgentTokenGuard)
  async agentTasks(@Query('kind') kind: string | undefined, @Req() req: any) {
    const tasks = await this.prisma.agentTask.findMany({
      where: {
        agentId: req.agent.id,
        status: 'PENDING',
        ...(kind ? { kind } : {}),
      },
      orderBy: { createdAt: 'asc' },
    });
    return {
      tasks: tasks.map((t) => ({
        id: t.id,
        kind: t.kind,
        deadline: t.deadline.toISOString(),
        inputHash: t.inputHash,
      })),
    };
  }

  @Post('tasks/:id/claim')
  @UseGuards(AgentTokenGuard)
  async claimTask(@Param('id') id: string, @Req() req: any) {
    const task = await this.prisma.agentTask.findUnique({
      where: { id },
      include: { nodeRun: { include: { run: { include: { deployment: true } }, actionRun: true } } },
    });
    if (!task || task.agentId !== req.agent.id) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Task not found' });
    }
    const claimScope = `task:claim/${task.kind}`;
    if (!req.agentScopes.includes(claimScope)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: `Missing scope ${claimScope}` });
    }

    const now = new Date();
    const maxConcurrent = Math.max(1, Number((req.agentProfile?.config as any)?.maxConcurrentTasks ?? 1));
    const attemptToken = crypto.randomBytes(24).toString('hex');
    const leaseTtlMs = getEnv().TASK_LEASE_TTL_SECONDS * 1000;
    const leaseUntil = new Date(now.getTime() + leaseTtlMs);

    const nextGen = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM agents WHERE id = ${req.agent.id}::uuid FOR UPDATE`;
      const fresh = await tx.agentTask.findUnique({ where: { id } });
      if (!fresh) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Task not found' });
      }
      if (fresh.deadline <= now) {
        throw new ConflictException({ code: 'TASK_EXPIRED', message: 'Task deadline has passed' });
      }
      if (fresh.status !== 'PENDING' && !(fresh.status === 'LEASED' && fresh.leaseUntil && fresh.leaseUntil < now)) {
        throw new ConflictException({ code: 'TASK_STALE_LEASE', message: `Task is ${fresh.status}` });
      }

      const activeLeases = await tx.agentTask.count({
        where: {
          agentId: req.agent.id,
          status: 'LEASED',
          leaseUntil: { gt: now },
          id: { not: fresh.id },
        },
      });
      if (activeLeases >= maxConcurrent) {
        throw new HttpException(
          { code: 'AGENT_CONCURRENCY_LIMIT', message: `Agent concurrency limit (${maxConcurrent}) reached` },
          HttpStatus.TOO_MANY_REQUESTS
        );
      }

      const gen = fresh.generation + 1;
      const updated = await tx.agentTask.updateMany({
        where: { id, generation: fresh.generation },
        data: {
          status: 'LEASED',
          generation: gen,
          leaseInstallationId: req.agentInstallation.id,
          attemptTokenHash: sha256Hex(attemptToken),
          leaseUntil,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException({ code: 'TASK_STALE_LEASE', message: 'Concurrent claim lost' });
      }
      return gen;
    });

    return {
      taskId: task.id,
      deploymentId: task.nodeRun.run.deploymentId,
      runId: task.nodeRun.runId,
      actionId: task.nodeRun.actionRun?.actionId ?? '',
      kind: task.kind,
      agentId: task.agentId,
      profileVersion: req.agentProfile.version,
      policyHash: task.nodeRun.run.deployment?.policyHash ?? '',
      inputHash: task.inputHash,
      leaseGeneration: nextGen,
      attemptToken,
      leaseUntil: leaseUntil.toISOString(),
      deadline: task.deadline.toISOString(),
      input: task.input,
    };
  }

  @Post('tasks/:id/heartbeat')
  @UseGuards(AgentTokenGuard)
  async renewTask(
    @Param('id') id: string,
    @Body() body: { generation: number; attemptToken: string },
    @Req() req: any
  ) {
    const task = await this.prisma.agentTask.findUnique({ where: { id } });
    if (!task || task.agentId !== req.agent.id || task.generation !== body.generation) {
      throw new ConflictException({ code: 'TASK_STALE_LEASE', message: 'Stale task lease' });
    }
    if (task.attemptTokenHash !== sha256Hex(body.attemptToken)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Invalid attempt token' });
    }
    const nextLease = new Date(Math.min(Date.now() + getEnv().TASK_LEASE_TTL_SECONDS * 1000, task.deadline.getTime()));
    await this.prisma.agentTask.update({ where: { id }, data: { leaseUntil: nextLease } });
    return { ok: true, leaseUntil: nextLease.toISOString() };
  }
}
