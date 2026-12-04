import crypto from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { PrismaService } from '../prisma.service.js';

export type NotificationEventType =
  | 'APPROVAL_REQUIRED'
  | 'SETTLEMENT_SUCCESS'
  | 'WORKFLOW_FAILURE'
  | 'TEST_EMAIL'
  | 'EMAIL_VERIFICATION';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  isGmailEnabled(): boolean {
    return process.env.GMAIL_ENABLED === 'true' && Boolean(process.env.GMAIL_USER);
  }

  getGmailStatus() {
    const mode = process.env.GMAIL_AUTH_MODE ?? 'app_password';
    const configured =
      mode === 'oauth2'
        ? Boolean(
            process.env.GMAIL_USER &&
              process.env.GMAIL_OAUTH_CLIENT_ID &&
              process.env.GMAIL_OAUTH_CLIENT_SECRET &&
              process.env.GMAIL_OAUTH_REFRESH_TOKEN
          )
        : Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
    return {
      enabled: process.env.GMAIL_ENABLED === 'true',
      configured,
      authMode: mode,
      sender: process.env.GMAIL_USER ?? null,
    };
  }

  private createTransport() {
    const user = process.env.GMAIL_USER;
    const mode = process.env.GMAIL_AUTH_MODE ?? 'app_password';
    if (!user) throw new Error('GMAIL_USER not configured');
    if (mode === 'oauth2') {
      return nodemailer.createTransport({
        service: 'gmail',
        auth: {
          type: 'OAuth2',
          user,
          clientId: process.env.GMAIL_OAUTH_CLIENT_ID,
          clientSecret: process.env.GMAIL_OAUTH_CLIENT_SECRET,
          refreshToken: process.env.GMAIL_OAUTH_REFRESH_TOKEN,
        },
      });
    }
    return nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user,
        pass: process.env.GMAIL_APP_PASSWORD,
      },
    });
  }

  private hashCode(code: string): string {
    const pepper = process.env.GMAIL_CODE_PEPPER ?? 'gwc-local-email-pepper';
    return crypto.createHash('sha256').update(`${pepper}:${code}`).digest('hex');
  }

  private renderTemplate(eventType: NotificationEventType, payload: Record<string, unknown>) {
    const webBase = process.env.WEB_BASE_URL ?? 'http://localhost:3000';
    if (eventType === 'APPROVAL_REQUIRED') {
      return {
        subject: `[Action Required] Approval needed for run ${String(payload.runId ?? '').slice(0, 8)}`,
        text: [
          `A governed workflow action requires your approval.`,
          `Run ID: ${payload.runId}`,
          `Stage: ${payload.stage ?? 'APPLICATION'}`,
          `Recipient: ${payload.recipient ?? 'N/A'}`,
          `Amount: ${payload.amount ?? 'N/A'}`,
          `Review & Approve: ${webBase}/approvals/${payload.approvalId ?? ''}`,
        ].join('\n'),
      };
    }
    if (eventType === 'SETTLEMENT_SUCCESS') {
      return {
        subject: `[Settled] Workflow run ${String(payload.runId ?? '').slice(0, 8)} executed`,
        text: [
          `A governed workflow settlement succeeded on Base Sepolia.`,
          `Run ID: ${payload.runId}`,
          `Action Index: ${payload.actionIndex ?? 0}`,
          `Tx Hash: ${payload.txHash ?? 'N/A'}`,
          `Explorer: ${webBase}/runs/${payload.runId ?? ''}`,
        ].join('\n'),
      };
    }
    if (eventType === 'WORKFLOW_FAILURE') {
      return {
        subject: `[Failed] Workflow run ${String(payload.runId ?? '').slice(0, 8)} failed`,
        text: [
          `A governed workflow run encountered a failure.`,
          `Run ID: ${payload.runId}`,
          `Reason: ${payload.error ?? 'Unknown error'}`,
          `Explorer: ${webBase}/runs/${payload.runId ?? ''}`,
        ].join('\n'),
      };
    }
    if (eventType === 'EMAIL_VERIFICATION') {
      return {
        subject: `Verify your email for Governed Workflows`,
        text: `Your verification code is: ${payload.code}\nIt expires in 15 minutes.`,
      };
    }
    return {
      subject: `Governed Workflows Test Notification`,
      text: `This is a test notification from your local Governed Workflows instance (${new Date().toISOString()}).`,
    };
  }

  async listRecipients(workspaceId: string) {
    return this.prisma.emailRecipient.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        email: true,
        verifiedAt: true,
        enabled: true,
        events: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async listOutbox(workspaceId: string, limit = 50) {
    return this.prisma.outbox.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  async upsertRecipient(workspaceId: string, email: string, events?: string[]) {
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      throw new BadRequestException('Invalid email address');
    }
    const code = String(crypto.randomInt(100000, 999999));
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const record = await this.prisma.emailRecipient.upsert({
      where: { workspaceId_email: { workspaceId, email: normalized } },
      update: {
        verificationCodeHash: this.hashCode(code),
        verificationExpiresAt: expiresAt,
        verifiedAt: null,
        ...(events ? { events } : {}),
      },
      create: {
        workspaceId,
        email: normalized,
        verificationCodeHash: this.hashCode(code),
        verificationExpiresAt: expiresAt,
        events: events ?? ['APPROVAL_REQUIRED', 'SETTLEMENT_SUCCESS', 'WORKFLOW_FAILURE'],
      },
    });

    const rendered = this.renderTemplate('EMAIL_VERIFICATION', { code });
    const outbox = await this.dispatchDirect({
      workspaceId,
      recipient: normalized,
      eventType: 'EMAIL_VERIFICATION',
      subject: rendered.subject,
      text: rendered.text,
      payload: { recipientId: record.id },
      dedupeKey: `verify:${record.id}:${expiresAt.getTime()}`,
    });

    return {
      recipient: {
        id: record.id,
        email: record.email,
        verifiedAt: record.verifiedAt,
        enabled: record.enabled,
        events: record.events,
      },
      outboxStatus: outbox?.status ?? 'PENDING',
      ...(this.isGmailEnabled() ? {} : { localVerificationCodePreview: code }),
    };
  }

  async verifyRecipient(workspaceId: string, email: string, code: string) {
    const normalized = email.trim().toLowerCase();
    const record = await this.prisma.emailRecipient.findUnique({
      where: { workspaceId_email: { workspaceId, email: normalized } },
    });
    if (!record) throw new NotFoundException('Recipient not found');
    if (!record.verificationCodeHash || !record.verificationExpiresAt) {
      throw new BadRequestException('No pending verification code');
    }
    if (record.verificationExpiresAt.getTime() < Date.now()) {
      throw new BadRequestException('Verification code expired');
    }
    if (this.hashCode(code.trim()) !== record.verificationCodeHash) {
      throw new BadRequestException('Invalid verification code');
    }
    return this.prisma.emailRecipient.update({
      where: { id: record.id },
      data: {
        verifiedAt: new Date(),
        verificationCodeHash: null,
        verificationExpiresAt: null,
      },
      select: {
        id: true,
        email: true,
        verifiedAt: true,
        enabled: true,
        events: true,
      },
    });
  }

  async sendTestNotification(workspaceId: string) {
    const recipients = await this.prisma.emailRecipient.findMany({
      where: { workspaceId, enabled: true, NOT: { verifiedAt: null } },
    });
    if (recipients.length === 0) {
      throw new BadRequestException('No verified enabled recipients configured');
    }
    const results = [];
    for (const r of recipients) {
      const rendered = this.renderTemplate('TEST_EMAIL', {});
      const entry = await this.dispatchDirect({
        workspaceId,
        recipient: r.email,
        eventType: 'TEST_EMAIL',
        subject: rendered.subject,
        text: rendered.text,
        payload: { triggeredAt: new Date().toISOString() },
        dedupeKey: `test:${workspaceId}:${r.id}:${Date.now()}`,
      });
      results.push(entry);
    }
    return results;
  }

  async enqueueWorkspaceEvent(params: {
    workspaceId: string;
    eventType: Exclude<NotificationEventType, 'TEST_EMAIL' | 'EMAIL_VERIFICATION'>;
    payload: Record<string, unknown>;
    dedupeKey: string;
  }) {
    const recipients = await this.prisma.emailRecipient.findMany({
      where: { workspaceId: params.workspaceId, enabled: true, NOT: { verifiedAt: null } },
    });
    const rendered = this.renderTemplate(params.eventType, params.payload);
    const out = [];
    for (const r of recipients) {
      const subscribed = Array.isArray(r.events) ? (r.events as string[]) : [];
      if (!subscribed.includes(params.eventType)) continue;
      const entry = await this.dispatchDirect({
        workspaceId: params.workspaceId,
        recipient: r.email,
        eventType: params.eventType,
        subject: rendered.subject,
        text: rendered.text,
        payload: params.payload,
        dedupeKey: `${params.dedupeKey}:${r.id}`,
      });
      if (entry) out.push(entry);
    }
    return out;
  }

  private async dispatchDirect(params: {
    workspaceId: string;
    recipient: string;
    eventType: NotificationEventType;
    subject: string;
    text: string;
    payload: Record<string, unknown>;
    dedupeKey: string;
  }) {
    let row;
    try {
      row = await this.prisma.outbox.create({
        data: {
          workspaceId: params.workspaceId,
          recipient: params.recipient,
          eventType: params.eventType,
          subject: params.subject,
          payload: params.payload as any,
          dedupeKey: params.dedupeKey,
          status: 'PENDING',
        },
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        return null; // Deduplicated
      }
      throw err;
    }

    if (!this.isGmailEnabled()) {
      return this.prisma.outbox.update({
        where: { id: row.id },
        data: {
          status: 'SKIPPED_DISABLED',
          lastError: 'GMAIL_ENABLED is not true; email persisted to outbox only',
        },
      });
    }

    try {
      const transporter = this.createTransport();
      await transporter.sendMail({
        from: process.env.GMAIL_FROM ?? process.env.GMAIL_USER,
        to: params.recipient,
        subject: params.subject,
        text: params.text,
      });
      return this.prisma.outbox.update({
        where: { id: row.id },
        data: {
          status: 'SENT',
          attemptCount: { increment: 1 },
          sentAt: new Date(),
        },
      });
    } catch (err: any) {
      return this.prisma.outbox.update({
        where: { id: row.id },
        data: {
          status: 'FAILED',
          attemptCount: { increment: 1 },
          lastError: err?.message ?? String(err),
        },
      });
    }
  }
}
