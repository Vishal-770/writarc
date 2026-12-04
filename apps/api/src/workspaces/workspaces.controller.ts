import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { isAddress } from 'viem';
import { SessionGuard } from '../auth/guards.js';
import { PrismaService } from '../prisma.service.js';

const createWorkspaceSchema = z.object({
  name: z.string().min(1).max(80),
});

const addMemberSchema = z.object({
  walletAddress: z.string().refine((v) => isAddress(v), 'Invalid address'),
  role: z.enum(['APPROVER', 'MEMBER']),
});

@Controller('workspaces')
@UseGuards(SessionGuard)
export class WorkspacesController {
  constructor(private readonly prisma: PrismaService) {}

  @Post()
  async create(@Body() body: unknown, @Req() req: any) {
    const parsed = createWorkspaceSchema.parse(body);
    return this.prisma.$transaction(async (tx) => {
      const ws = await tx.workspace.create({
        data: {
          name: parsed.name,
          ownerUserId: req.user.id,
        },
      });
      await tx.membership.create({
        data: {
          workspaceId: ws.id,
          userId: req.user.id,
          role: 'OWNER',
          status: 'ACTIVE',
        },
      });
      return ws;
    });
  }

  @Get(':id')
  async getOne(@Param('id') id: string, @Req() req: any) {
    const membership = await this.prisma.membership.findUnique({
      where: { workspaceId_userId: { workspaceId: id, userId: req.user.id } },
      include: { workspace: true },
    });
    if (!membership || membership.status !== 'ACTIVE') {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workspace not found' });
    }
    const members = await this.prisma.membership.findMany({
      where: { workspaceId: id, status: 'ACTIVE' },
      include: { user: true },
    });
    return {
      workspace: membership.workspace,
      myRole: membership.role,
      members: members.map((m) => ({
        userId: m.userId,
        walletAddress: m.user.walletAddress,
        role: m.role,
      })),
    };
  }

  @Post(':id/members')
  async addMember(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const caller = await this.prisma.membership.findUnique({
      where: { workspaceId_userId: { workspaceId: id, userId: req.user.id } },
    });
    if (!caller || caller.role !== 'OWNER') {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Owner role required' });
    }
    const parsed = addMemberSchema.parse(body);
    const wallet = parsed.walletAddress.toLowerCase();
    const user = await this.prisma.user.upsert({
      where: { walletAddress: wallet },
      create: { walletAddress: wallet },
      update: {},
    });
    return this.prisma.membership.upsert({
      where: { workspaceId_userId: { workspaceId: id, userId: user.id } },
      create: { workspaceId: id, userId: user.id, role: parsed.role, status: 'ACTIVE' },
      update: { role: parsed.role, status: 'ACTIVE' },
    });
  }
}
