import crypto from 'node:crypto';
import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { getEnv } from '../env.js';
import { PrismaService } from '../prisma.service.js';

export type NotificationEventType =
  | 'APPROVAL_REQUIRED'
  | 'SETTLEMENT_SUCCESS'
  | 'WORKFLOW_FAILURE'
  | 'TEST_EMAIL'
  | 'EMAIL_VERIFICATION';

@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private timer: NodeJS.Timeout | null = null;
  private activeWorkers = 0;
  private shuttingDown = false;
  private readonly inFlight = new Set<Promise<void>>();

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    const intervalMs = getEnv().OUTBOX_POLL_INTERVAL_MS;
    this.timer = setInterval(() => {
      void this.tickOutbox().catch(() => undefined);
    }, intervalMs);
  }

  async onModuleDestroy() {
    this.shuttingDown = true;
    if (this.timer) clearInterval(this.timer);
    if (this.inFlight.size > 0) {
      await Promise.allSettled([...this.inFlight]);
    }
  }

  isGmailEnabled(): boolean {
    const env = getEnv();
    return env.GMAIL_ENABLED === 'true' && Boolean(env.GMAIL_USER && env.GMAIL_APP_PASSWORD);
  }

  getGmailStatus() {
    const env = getEnv();
    const configured = Boolean(env.GMAIL_USER && env.GMAIL_APP_PASSWORD);
    return {
      enabled: env.GMAIL_ENABLED === 'true',
      configured,
      authMode: 'smtp_app_password',
      sender: env.GMAIL_USER ?? null,
    };
  }

  private createTransport() {
    const env = getEnv();
    const user = env.GMAIL_USER;
    const pass = env.GMAIL_APP_PASSWORD;
    if (!user || !pass) {
      throw new Error('GMAIL_USER and GMAIL_APP_PASSWORD are required for Gmail SMTP');
    }
    return nodemailer.createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: { user, pass },
    });
  }

  private hashCode(code: string): string {
    const pepper = getEnv().GMAIL_CODE_PEPPER;
    return crypto.createHash('sha256').update(`${pepper}:${code}`).digest('hex');
  }

  private renderTemplate(eventType: NotificationEventType, payload: Record<string, unknown>) {
    const env = getEnv();
    const webBase = env.WEB_BASE_URL ?? env.APP_ORIGIN;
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
        subject: `Verify your email for Writarc`,
        text: `Your verification code is: ${payload.code}\nIt expires in 15 minutes.`,
      };
    }
    return {
      subject: `Writarc Test Notification`,
      text: `This is a test notification from your Writarc instance (${new Date().toISOString()}).`,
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
      outboxStatus: outbox?.status ?? 'QUEUED',
      ...(getEnv().NODE_ENV !== 'production' && !this.isGmailEnabled() ? { localVerificationCodePreview: code } : {}),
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
    const initialStatus = this.isGmailEnabled() ? 'QUEUED' : 'SKIPPED_DISABLED';
    let row;
    try {
      row = await this.prisma.outbox.create({
        data: {
          workspaceId: params.workspaceId,
          recipient: params.recipient,
          eventType: params.eventType,
          subject: params.subject,
          payload: { ...params.payload, text: params.text } as any,
          dedupeKey: params.dedupeKey,
          status: initialStatus,
          ...(initialStatus === 'SKIPPED_DISABLED'
            ? { lastError: 'GMAIL_ENABLED is not true; email persisted to outbox only' }
            : {}),
        },
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        return null; // Deduplicated
      }
      throw err;
    }

    if (initialStatus === 'QUEUED') {
      void this.tickOutbox().catch(() => undefined);
    }
    return row;
  }

  async tickOutbox() {
    if (this.shuttingDown || !this.isGmailEnabled()) return;
    const maxConcurrency = getEnv().OUTBOX_WORKER_CONCURRENCY;
    const maxAttempts = getEnv().OUTBOX_MAX_ATTEMPTS;

    while (!this.shuttingDown && this.activeWorkers < maxConcurrency) {
      const claimed = await this.prisma.$queryRaw<
        Array<{
          id: string;
          recipient: string;
          eventType: string;
          subject: string;
          payload: any;
          attemptCount: number;
        }>
      >`
        WITH candidate AS (
          SELECT id FROM outbox
          WHERE channel = 'GMAIL'
            AND attempt_count < ${maxAttempts}
            AND (
              status = 'QUEUED'
              OR (
                status = 'FAILED'
                AND updated_at <= now() - make_interval(secs => LEAST(300, (5 * power(2, LEAST(attempt_count, 6)))::int))
              )
              OR (
                status = 'SENDING'
                AND updated_at <= now() - interval '120 seconds'
              )
            )
          ORDER BY created_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        UPDATE outbox AS o
        SET status = 'SENDING',
            attempt_count = o.attempt_count + 1,
            updated_at = now()
        FROM candidate AS c
        WHERE o.id = c.id
        RETURNING o.id, o.recipient, o.event_type AS "eventType", o.subject, o.payload, o.attempt_count AS "attemptCount";
      `;
      const job = claimed[0];
      if (!job) break;

      this.activeWorkers += 1;
      const p = (async () => {
        try {
          const text =
            typeof job.payload?.text === 'string'
              ? job.payload.text
              : this.renderTemplate(job.eventType as NotificationEventType, job.payload ?? {}).text;
          const transporter = this.createTransport();
          await transporter.sendMail({
            from: getEnv().GMAIL_FROM ?? getEnv().GMAIL_USER,
            to: job.recipient,
            subject: job.subject,
            text,
          });
          await this.prisma.outbox.update({
            where: { id: job.id },
            data: { status: 'SENT', sentAt: new Date(), lastError: null },
          });
        } catch (err: any) {
          const rawErr = err?.message ?? String(err);
          const failureClass = /auth|535|credentials|invalid login/i.test(rawErr)
            ? 'SMTP_AUTH_ERROR'
            : /timeout|econn|enotfound|enetunreach|socket/i.test(rawErr)
              ? 'SMTP_TRANSIENT_NETWORK'
              : 'SMTP_DELIVERY_ERROR';
          this.logger.warn(`Outbox ${job.id} delivery failed (${failureClass}, attempt ${job.attemptCount}/${maxAttempts})`);
          await this.prisma.outbox.update({
            where: { id: job.id },
            data: {
              status: 'FAILED',
              lastError: `${failureClass}: ${rawErr.slice(0, 400)}`,
            },
          });
        } finally {
          this.activeWorkers = Math.max(0, this.activeWorkers - 1);
        }
      })();
      this.inFlight.add(p);
      void p.finally(() => this.inFlight.delete(p));
    }
  }
}
