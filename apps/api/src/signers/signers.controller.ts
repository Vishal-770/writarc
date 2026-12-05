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
import { z } from 'zod';
import { isAddress, recoverMessageAddress, type Hex } from 'viem';
import { SessionGuard } from '../auth/guards.js';
import { sha256Hex } from '../auth/auth.service.js';
import { getEnv } from '../env.js';
import { PrismaService } from '../prisma.service.js';

const createCeremonySchema = z
  .object({
    workspaceId: z.string().uuid().optional(),
    agentId: z.string().uuid().optional(),
    label: z.string().min(1).max(80).optional(),
    participant0PeerId: z.string().min(1),
    participant1PeerId: z.string().min(1),
  })
  .refine((v) => Boolean(v.workspaceId || v.agentId), 'Either workspaceId or agentId is required');

const createEoaSignerSchema = z.object({
  workspaceId: z.string().uuid(),
  label: z.string().min(1).max(80),
  publicAddress: z.string().refine((v) => isAddress(v)),
  nativeAddress: z.string().refine((v) => isAddress(v)).optional(),
});

const verifyEoaSignerSchema = z.object({
  intentSignature: z.string().regex(/^0x[0-9a-fA-F]+$/),
  nativeSignature: z.string().regex(/^0x[0-9a-fA-F]+$/).optional(),
});

const ceremonyResultSchema = z.object({
  publicAddress: z.string().refine((v) => isAddress(v)),
  publicKeyFingerprint: z.string().min(8),
});

const confirmCeremonySchema = z.object({
  challengeMessage: z.string().min(1).optional(),
  challengeSignature: z.string().regex(/^0x[0-9a-fA-F]+$/),
});

const createSigningSessionSchema = z.object({
  signerProfileId: z.string().uuid(),
  intentId: z.string().uuid().optional(),
  digest: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  deadline: z.string().regex(/^[0-9]+$/),
});

@Controller()
@UseGuards(SessionGuard)
export class SignersController {
  constructor(private readonly prisma: PrismaService) {}

  private async assertWorkspaceOwner(workspaceId: string, userId: string) {
    const m = await this.prisma.membership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
    });
    if (!m || m.status !== 'ACTIVE') {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workspace not found' });
    }
    if (m.role !== 'OWNER') {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Owner role required' });
    }
    return m;
  }

  private async assertAgentOwner(agentId: string, userId: string) {
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Agent not found' });
    await this.assertWorkspaceOwner(agent.workspaceId, userId);
    return agent;
  }

  @Get('signers')
  async listSigners(@Query('workspaceId') workspaceId: string, @Req() req: any) {
    if (!workspaceId) throw new BadRequestException({ code: 'INVALID_QUERY', message: 'workspaceId is required' });
    const m = await this.prisma.membership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: req.user.id } },
    });
    if (!m || m.status !== 'ACTIVE') {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workspace not found' });
    }
    const agents = await this.prisma.agent.findMany({
      where: { workspaceId },
      select: { id: true, name: true, role: true, provider: true },
    });
    const agentMap = new Map(agents.map((a) => [a.id, a]));
    const agentIds = agents.map((a) => a.id);
    const rawSigners = await this.prisma.signerProfile.findMany({
      where: {
        OR: [
          { workspaceId },
          ...(agentIds.length > 0 ? [{ agentId: { in: agentIds } }] : []),
        ],
      },
      include: {
        participants: true,
        ceremonies: { orderBy: { createdAt: 'desc' }, take: 3 },
        signingSessions: { orderBy: { createdAt: 'desc' }, take: 5 },
      },
      orderBy: { createdAt: 'desc' },
    });
    const signers = rawSigners.map((s) => ({ ...s, agent: s.agentId ? agentMap.get(s.agentId) ?? null : null }));
    return { signers };
  }

  @Post('signers/eoa')
  async createEoaSigner(@Body() body: unknown, @Req() req: any) {
    const parsed = createEoaSignerSchema.parse(body);
    await this.assertWorkspaceOwner(parsed.workspaceId, req.user.id);
    const publicAddress = parsed.publicAddress.toLowerCase();
    const nativeAddress = parsed.nativeAddress?.toLowerCase() ?? null;
    const nonce = crypto.randomBytes(16).toString('hex');

    const profile = await this.prisma.signerProfile.create({
      data: {
        workspaceId: parsed.workspaceId,
        label: parsed.label,
        publicAddress,
        nativeAddress,
        scheme: 'eoa',
        keyEpoch: 1,
        libraryRelease: 'viem-eoa',
        publicKeyFingerprint: `eoa:${publicAddress.slice(2, 18)}`,
        challengeNonce: nonce,
        status: 'AWAITING_PROOF',
      },
    });

    const intentChallenge = `Writarc EOA Signer Intent Proof ${profile.id} (workspace:${parsed.workspaceId}, address:${publicAddress}, nonce:${nonce})`;
    const nativeChallenge =
      nativeAddress && nativeAddress !== publicAddress
        ? `Writarc EOA Signer Native Proof ${profile.id} (workspace:${parsed.workspaceId}, address:${nativeAddress}, nonce:${nonce})`
        : null;

    return { profile, intentChallenge, nativeChallenge };
  }

  @Post('signers/:id/verify-eoa')
  async verifyEoaSigner(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const parsed = verifyEoaSignerSchema.parse(body);
    const profile = await this.prisma.signerProfile.findUnique({ where: { id } });
    if (!profile || !profile.workspaceId) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Signer profile not found' });
    }
    await this.assertWorkspaceOwner(profile.workspaceId, req.user.id);
    if (profile.scheme !== 'eoa' || !profile.challengeNonce) {
      throw new BadRequestException({ code: 'INVALID_SIGNER', message: 'Signer profile is not an EOA challenge' });
    }

    const intentChallenge = `Writarc EOA Signer Intent Proof ${profile.id} (workspace:${profile.workspaceId}, address:${profile.publicAddress}, nonce:${profile.challengeNonce})`;
    let recoveredIntent: string;
    try {
      recoveredIntent = (await recoverMessageAddress({ message: intentChallenge, signature: parsed.intentSignature as Hex })).toLowerCase();
    } catch {
      throw new ForbiddenException({ code: 'INVALID_SIGNATURE', message: 'Malformed intent signature' });
    }
    if (recoveredIntent !== profile.publicAddress.toLowerCase()) {
      throw new ForbiddenException({ code: 'WRONG_SIGNER', message: 'Intent proof signature does not match publicAddress' });
    }

    if (profile.nativeAddress && profile.nativeAddress.toLowerCase() !== profile.publicAddress.toLowerCase()) {
      if (!parsed.nativeSignature) {
        throw new BadRequestException({
          code: 'NATIVE_PROOF_REQUIRED',
          message: 'Distinct nativeAddress requires an independent nativeSignature proof',
        });
      }
      const nativeChallenge = `Writarc EOA Signer Native Proof ${profile.id} (workspace:${profile.workspaceId}, address:${profile.nativeAddress}, nonce:${profile.challengeNonce})`;
      let recoveredNative: string;
      try {
        recoveredNative = (await recoverMessageAddress({ message: nativeChallenge, signature: parsed.nativeSignature as Hex })).toLowerCase();
      } catch {
        throw new ForbiddenException({ code: 'INVALID_SIGNATURE', message: 'Malformed native signature' });
      }
      if (recoveredNative !== profile.nativeAddress.toLowerCase()) {
        throw new ForbiddenException({ code: 'WRONG_SIGNER', message: 'Native proof signature does not match nativeAddress' });
      }
    }

    const updated = await this.prisma.signerProfile.update({
      where: { id: profile.id },
      data: { status: 'VERIFIED' },
    });
    return { ok: true, profile: updated };
  }

  @Post('signers/ceremonies')
  async createCeremony(@Body() body: unknown, @Req() req: any) {
    const parsed = createCeremonySchema.parse(body);
    let workspaceId = parsed.workspaceId ?? null;
    if (parsed.agentId) {
      const agent = await this.assertAgentOwner(parsed.agentId, req.user.id);
      workspaceId = agent.workspaceId;
    } else if (workspaceId) {
      await this.assertWorkspaceOwner(workspaceId, req.user.id);
    }

    const existingCount = parsed.agentId
      ? await this.prisma.signerProfile.count({ where: { agentId: parsed.agentId } })
      : await this.prisma.signerProfile.count({ where: { workspaceId } });
    const keyEpoch = existingCount + 1;
    const ceremonyId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + getEnv().MPC_CEREMONY_TTL_SECONDS * 1000);

    const created = await this.prisma.$transaction(async (tx) => {
      const profile = await tx.signerProfile.create({
        data: {
          workspaceId,
          agentId: parsed.agentId ?? null,
          label: parsed.label ?? null,
          publicAddress: '0x0000000000000000000000000000000000000000',
          scheme: 'threshold-ecdsa-2of2',
          keyEpoch,
          libraryRelease: '@silencelaboratories/dkls-wasm-ll-node@1.2.0',
          publicKeyFingerprint: 'pending',
          ceremonyId,
          status: 'KEYGEN_RUNNING',
        },
      });
      await tx.signerParticipant.createMany({
        data: [
          { signerProfileId: profile.id, participantIndex: 0, publicPeerIdentity: parsed.participant0PeerId, status: 'PAIRED' },
          { signerProfileId: profile.id, participantIndex: 1, publicPeerIdentity: parsed.participant1PeerId, status: 'PAIRED' },
        ],
      });
      const ceremony = await tx.keyCeremony.create({
        data: {
          id: ceremonyId,
          signerProfileId: profile.id,
          protocolRelease: 'dkls23-2of2',
          status: 'KEYGEN_RUNNING',
          participantPublicRefs: [parsed.participant0PeerId, parsed.participant1PeerId],
          expiresAt,
        },
      });
      return { profile, ceremony };
    });

    return created;
  }

  @Post('signers/ceremonies/:id/result')
  async recordCeremonyResult(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const parsed = ceremonyResultSchema.parse(body);
    const ceremony = await this.prisma.keyCeremony.findUnique({
      where: { id },
      include: { signerProfile: true },
    });
    if (!ceremony) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Ceremony not found' });
    if (ceremony.signerProfile.agentId) {
      await this.assertAgentOwner(ceremony.signerProfile.agentId, req.user.id);
    } else if (ceremony.signerProfile.workspaceId) {
      await this.assertWorkspaceOwner(ceremony.signerProfile.workspaceId, req.user.id);
    }

    const pubAddr = parsed.publicAddress.toLowerCase();
    const resultHash = sha256Hex(`${pubAddr}:${parsed.publicKeyFingerprint}`);
    const expectedChallenge = `Writarc MPC Ceremony Proof ${id} (profile:${ceremony.signerProfileId}, address:${pubAddr})`;

    await this.prisma.$transaction(async (tx) => {
      await tx.keyCeremony.update({
        where: { id },
        data: { status: 'AWAITING_PROOF', publicResultHash: resultHash },
      });
      await tx.signerProfile.update({
        where: { id: ceremony.signerProfileId },
        data: {
          publicAddress: pubAddr,
          publicKeyFingerprint: parsed.publicKeyFingerprint,
          status: 'AWAITING_PROOF',
        },
      });
    });

    return { ok: true, publicAddress: pubAddr, status: 'AWAITING_PROOF', challengeMessage: expectedChallenge };
  }

  @Post('signers/ceremonies/:id/confirm')
  async confirmCeremony(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const parsed = confirmCeremonySchema.parse(body);
    const ceremony = await this.prisma.keyCeremony.findUnique({
      where: { id },
      include: { signerProfile: true },
    });
    if (!ceremony) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Ceremony not found' });
    if (ceremony.signerProfile.agentId) {
      await this.assertAgentOwner(ceremony.signerProfile.agentId, req.user.id);
    } else if (ceremony.signerProfile.workspaceId) {
      await this.assertWorkspaceOwner(ceremony.signerProfile.workspaceId, req.user.id);
    }
    if (ceremony.expiresAt < new Date()) {
      throw new BadRequestException({ code: 'CEREMONY_EXPIRED', message: 'Key ceremony has expired' });
    }
    if (ceremony.signerProfile.publicAddress === '0x0000000000000000000000000000000000000000') {
      throw new BadRequestException({ code: 'E_CEREMONY', message: 'Ceremony result not recorded yet' });
    }

    const pubAddr = ceremony.signerProfile.publicAddress.toLowerCase();
    const expectedMsg = `Writarc MPC Ceremony Proof ${id} (profile:${ceremony.signerProfileId}, address:${pubAddr})`;
    const msg = parsed.challengeMessage ?? expectedMsg;
    if (msg !== expectedMsg && msg !== `Writarc MPC Ceremony Proof ${id}`) {
      throw new ForbiddenException({ code: 'INVALID_CHALLENGE', message: 'Challenge message must bind ceremony and threshold address' });
    }

    let recovered: string;
    try {
      recovered = (await recoverMessageAddress({ message: msg, signature: parsed.challengeSignature as Hex })).toLowerCase();
    } catch {
      throw new ForbiddenException({ code: 'INVALID_SIGNATURE', message: 'Malformed threshold challenge signature' });
    }
    if (recovered !== pubAddr) {
      throw new ForbiddenException({ code: 'WRONG_SIGNER', message: 'Threshold challenge signature mismatch' });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.keyCeremony.update({ where: { id }, data: { status: 'VERIFIED' } });
      await tx.signerProfile.update({ where: { id: ceremony.signerProfileId }, data: { status: 'VERIFIED' } });
      if (ceremony.signerProfile.agentId) {
        await tx.agent.update({
          where: { id: ceremony.signerProfile.agentId },
          data: {
            signerProfileId: ceremony.signerProfileId,
            intentAddress: ceremony.signerProfile.publicAddress,
            signerScheme: 'threshold-ecdsa-2of2',
          },
        });
      }
    });

    return { ok: true, intentAddress: ceremony.signerProfile.publicAddress, status: 'VERIFIED' };
  }

  private async assertAgentMember(agentId: string, userId: string) {
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Agent not found' });
    const m = await this.prisma.membership.findUnique({
      where: { workspaceId_userId: { workspaceId: agent.workspaceId, userId } },
    });
    if (!m || m.status !== 'ACTIVE') {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Agent not found' });
    }
    return agent;
  }

  private async assertProfileMember(profile: { agentId: string | null; workspaceId: string | null }, userId: string) {
    if (profile.agentId) {
      await this.assertAgentMember(profile.agentId, userId);
      return;
    }
    if (!profile.workspaceId) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Signer profile not found' });
    const m = await this.prisma.membership.findUnique({
      where: { workspaceId_userId: { workspaceId: profile.workspaceId, userId } },
    });
    if (!m || m.status !== 'ACTIVE') {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Signer profile not found' });
    }
  }

  private async assertProfileOwner(profile: { agentId: string | null; workspaceId: string | null }, userId: string) {
    if (profile.agentId) {
      await this.assertAgentOwner(profile.agentId, userId);
      return;
    }
    if (!profile.workspaceId) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Signer profile not found' });
    await this.assertWorkspaceOwner(profile.workspaceId, userId);
  }

  @Get('signers/:id')
  async getSigner(@Param('id') id: string, @Req() req: any) {
    const profile = await this.prisma.signerProfile.findUnique({
      where: { id },
      include: {
        participants: true,
        ceremonies: true,
        signingSessions: { orderBy: { createdAt: 'desc' }, take: 20 },
      },
    });
    if (!profile) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Signer profile not found' });
    await this.assertProfileMember(profile, req.user.id);
    const challengeMessage =
      profile.status === 'AWAITING_PROOF' && profile.ceremonyId
        ? `Writarc MPC Ceremony Proof ${profile.ceremonyId} (profile:${profile.id}, address:${profile.publicAddress.toLowerCase()})`
        : null;
    return { signerProfile: { ...profile, challengeMessage } };
  }

  @Post('signers/:id/revoke')
  async revokeSigner(@Param('id') id: string, @Req() req: any) {
    const profile = await this.prisma.signerProfile.findUnique({ where: { id } });
    if (!profile) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Signer profile not found' });
    await this.assertProfileOwner(profile, req.user.id);
    await this.prisma.signerProfile.update({ where: { id }, data: { status: 'REVOKED' } });
    return { ok: true, status: 'REVOKED' };
  }

  @Post('signing-sessions')
  async createSigningSession(@Body() body: unknown, @Req() req: any) {
    const parsed = createSigningSessionSchema.parse(body);
    const profile = await this.prisma.signerProfile.findUnique({
      where: { id: parsed.signerProfileId },
      include: { participants: true },
    });
    if (!profile || profile.status !== 'VERIFIED') {
      throw new BadRequestException({ code: 'E_SIGNER', message: 'Signer profile not verified' });
    }
    await this.assertProfileOwner(profile, req.user.id);

    const session = await this.prisma.signingSession.create({
      data: {
        signerProfileId: profile.id,
        intentId: parsed.intentId,
        digest: parsed.digest,
        keyEpoch: profile.keyEpoch,
        participantRefs: profile.participants.map((p) => p.publicPeerIdentity),
        status: 'CREATED',
        deadline: new Date(Number(parsed.deadline) * 1000),
      },
    });
    return { signingSession: session };
  }

  @Post('signing-sessions/:id/result')
  async recordSigningResult(
    @Param('id') id: string,
    @Body() body: { signatureRef: string },
    @Req() req: any
  ) {
    const sess = await this.prisma.signingSession.findUnique({
      where: { id },
      include: { signerProfile: true },
    });
    if (!sess) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Signing session not found' });
    await this.assertProfileOwner(sess.signerProfile, req.user.id);

    const updated = await this.prisma.signingSession.update({
      where: { id },
      data: { status: 'SIGNED', finalSignatureRef: sha256Hex(body.signatureRef) },
    });
    return { signingSession: updated };
  }

  @Get('signing-sessions/:id')
  async getSigningSession(@Param('id') id: string, @Req() req: any) {
    const sess = await this.prisma.signingSession.findUnique({
      where: { id },
      include: { signerProfile: { include: { participants: true } } },
    });
    if (!sess) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Signing session not found' });
    await this.assertProfileOwner(sess.signerProfile, req.user.id);
    return { signingSession: sess };
  }

  @Post('signing-sessions/:id/abort')
  async abortSigning(@Param('id') id: string, @Req() req: any) {
    const sess = await this.prisma.signingSession.findUnique({
      where: { id },
      include: { signerProfile: true },
    });
    if (!sess) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Signing session not found' });
    await this.assertProfileOwner(sess.signerProfile, req.user.id);
    const updated = await this.prisma.signingSession.update({
      where: { id },
      data: { status: 'ABORTED' },
    });
    return { signingSession: updated };
  }
}
