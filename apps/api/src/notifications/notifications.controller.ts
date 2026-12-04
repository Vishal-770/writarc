import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { SessionGuard } from '../auth/guards.js';
import { PrismaService } from '../prisma.service.js';
import { NotificationsService } from './notifications.service.js';

@Controller('settings/email')
@UseGuards(SessionGuard)
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly prisma: PrismaService
  ) {}

  private async assertMember(workspaceId: string, userId: string, requireOwner = false) {
    if (!workspaceId) throw new BadRequestException('workspaceId is required');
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
  async getSettings(@Query('workspaceId') workspaceId: string, @Req() req: any) {
    await this.assertMember(workspaceId, req.user.id);
    const [recipients, outbox] = await Promise.all([
      this.notifications.listRecipients(workspaceId),
      this.notifications.listOutbox(workspaceId),
    ]);
    return {
      gmail: this.notifications.getGmailStatus(),
      recipients,
      outbox,
    };
  }

  @Post()
  async upsertRecipient(@Query('workspaceId') workspaceId: string, @Req() req: any, @Body() body: unknown) {
    await this.assertMember(workspaceId, req.user.id, true);
    const input = z
      .object({
        email: z.string().email(),
        events: z.array(z.string()).optional(),
      })
      .parse(body);
    return this.notifications.upsertRecipient(workspaceId, input.email, input.events);
  }

  @Post('verify')
  async verifyRecipient(@Query('workspaceId') workspaceId: string, @Req() req: any, @Body() body: unknown) {
    await this.assertMember(workspaceId, req.user.id, true);
    const input = z
      .object({
        email: z.string().email(),
        code: z.string().min(4),
      })
      .parse(body);
    return this.notifications.verifyRecipient(workspaceId, input.email, input.code);
  }

  @Post('test')
  async sendTest(@Query('workspaceId') workspaceId: string, @Req() req: any) {
    await this.assertMember(workspaceId, req.user.id, true);
    return this.notifications.sendTestNotification(workspaceId);
  }
}
