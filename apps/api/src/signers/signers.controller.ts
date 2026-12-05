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
import { PrismaService } from '../prisma.service.js';

const createCeremonySchema = z.object({
  agentId: z.string().uuid(),
  participant0PeerId: z.string().min(1),
  participant1PeerId: z.string().min(1),
});

const ceremonyResultSchema = z.object({
  publicAddress: z.string().refine((v) => isAddress(v)),
  publicKeyFingerprint: z.string().min(8),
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

  private async assertAgentOwner(agentId: string, userId: string) {
    const agent = await this.prisma.agent.findUnique({ where: { id: agentId } });
    if (!agent) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Agent not found' });
    const m = await this.prisma.membership.findUnique({
      where: { workspaceId_userId: { workspaceId: agent.workspaceId, userId } },
    });
    if (!m || m.role !== 'OWNER') {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Owner role required' });
    }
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
    const rawSigners = await this.prisma.signerProfile.findMany({
      where: { agentId: { in: agents.map((a) => a.id) } },
      include: {
        participants: true,
        ceremonies: { orderBy: { createdAt: 'desc' }, take: 3 },
        signingSessions: { orderBy: { createdAt: 'desc' }, take: 5 },
      },
      orderBy: { createdAt: 'desc' },
    });
    const signers = rawSigners.map((s) => ({ ...s, agent: agentMap.get(s.agentId) ?? null }));
    return { signers };
  }

  @Post('signers/ceremonies')
  async createCeremony(@Body() body: unknown, @Req() req: any) {
    const parsed = createCeremonySchema.parse(body);
    await this.assertAgentOwner(parsed.agentId, req.user.id);

    const existingCount = await this.prisma.signerProfile.count({ where: { agentId: parsed.agentId } });
    const keyEpoch = existingCount + 1;
    const ceremonyId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    const created = await this.prisma.$transaction(async (tx) => {
      const profile = await tx.signerProfile.create({
        data: {
          agentId: parsed.agentId,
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
    await this.assertAgentOwner(ceremony.signerProfile.agentId, req.user.id);

    const pubAddr = parsed.publicAddress.toLowerCase();
    const resultHash = sha256Hex(`${pubAddr}:${parsed.publicKeyFingerprint}`);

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

    return { ok: true, publicAddress: pubAddr, status: 'AWAITING_PROOF' };
  }

  @Post('signers/ceremonies/:id/confirm')
  async confirmCeremony(
    @Param('id') id: string,
    @Body() body: { challengeMessage?: string; challengeSignature?: string } | undefined,
    @Req() req: any
  ) {
    const ceremony = await this.prisma.keyCeremony.findUnique({
      where: { id },
      include: { signerProfile: true },
    });
    if (!ceremony) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Ceremony not found' });
    const agent = await this.assertAgentOwner(ceremony.signerProfile.agentId, req.user.id);
    if (ceremony.signerProfile.publicAddress === '0x0000000000000000000000000000000000000000') {
      throw new BadRequestException({ code: 'E_CEREMONY', message: 'Ceremony result not recorded yet' });
    }
    if (body?.challengeSignature) {
      const msg = body.challengeMessage || `Writarc MPC Ceremony Proof ${id}`;
      const recovered = await recoverMessageAddress({
        message: msg,
        signature: body.challengeSignature as Hex,
      });
      if (recovered.toLowerCase() !== ceremony.signerProfile.publicAddress.toLowerCase()) {
        throw new ForbiddenException({ code: 'WRONG_SIGNER', message: 'Threshold challenge signature mismatch' });
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.keyCeremony.update({ where: { id }, data: { status: 'VERIFIED' } });
      await tx.signerProfile.update({ where: { id: ceremony.signerProfileId }, data: { status: 'VERIFIED' } });
      await tx.agent.update({
        where: { id: agent.id },
        data: {
          intentAddress: ceremony.signerProfile.publicAddress,
          signerScheme: 'threshold-ecdsa-2of2',
        },
      });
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
    await this.assertAgentMember(profile.agentId, req.user.id);
    return { signerProfile: profile };
  }

  @Post('signers/:id/revoke')
  async revokeSigner(@Param('id') id: string, @Req() req: any) {
    const profile = await this.prisma.signerProfile.findUnique({ where: { id } });
    if (!profile) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Signer profile not found' });
    await this.assertAgentOwner(profile.agentId, req.user.id);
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
    await this.assertAgentOwner(profile.agentId, req.user.id);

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
    await this.assertAgentOwner(sess.signerProfile.agentId, req.user.id);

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
    await this.assertAgentOwner(sess.signerProfile.agentId, req.user.id);
    return { signingSession: sess };
  }

  @Post('signing-sessions/:id/abort')
  async abortSigning(@Param('id') id: string, @Req() req: any) {
    const sess = await this.prisma.signingSession.findUnique({
      where: { id },
      include: { signerProfile: true },
    });
    if (!sess) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Signing session not found' });
    await this.assertAgentOwner(sess.signerProfile.agentId, req.user.id);
    const updated = await this.prisma.signingSession.update({
      where: { id },
      data: { status: 'ABORTED' },
    });
    return { signingSession: updated };
  }
}
