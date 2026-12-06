import dns from 'node:dns/promises';
import net from 'node:net';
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
import { decryptEnvelope, encryptEnvelope } from '@writarc/runtime';
import { z } from 'zod';
import { SessionGuard } from '../auth/guards.js';
import { getEnv } from '../env.js';
import { PrismaService } from '../prisma.service.js';

export function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const norm = ip.toLowerCase();
    if (norm === '::1' || norm === '::') return true;
    if (norm.startsWith('fe80:') || norm.startsWith('fc') || norm.startsWith('fd')) return true;
    if (norm.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(norm.slice('::ffff:'.length));
    }
    return false;
  }
  return true;
}

export async function assertSafeHttpsOrigin(originStr: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(originStr);
  } catch {
    throw new BadRequestException({ code: 'INVALID_ORIGIN', message: 'Invalid URL origin' });
  }
  if (url.protocol !== 'https:') {
    throw new BadRequestException({ code: 'INVALID_ORIGIN', message: 'Only https:// origins are allowed' });
  }
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new BadRequestException({
      code: 'INVALID_ORIGIN',
      message: 'Origin must be scheme + host (+ optional port) only',
    });
  }
  if (net.isIP(url.hostname)) {
    if (isPrivateOrReservedIp(url.hostname)) {
      throw new BadRequestException({ code: 'SSRF_BLOCKED', message: 'Private/loopback/metadata IP blocked' });
    }
  } else {
    if (url.hostname === 'localhost' || url.hostname.endsWith('.local') || url.hostname.endsWith('.internal')) {
      throw new BadRequestException({ code: 'SSRF_BLOCKED', message: 'Internal hostname blocked' });
    }
    const resolved = await dns.lookup(url.hostname, { all: true }).catch(() => []);
    if (resolved.length === 0) {
      throw new BadRequestException({ code: 'DNS_FAILED', message: `Cannot resolve ${url.hostname}` });
    }
    for (const r of resolved) {
      if (isPrivateOrReservedIp(r.address)) {
        throw new BadRequestException({
          code: 'SSRF_BLOCKED',
          message: `Resolved address ${r.address} is private/reserved`,
        });
      }
    }
  }
  return url;
}

export async function safeHttpRead(opts: {
  origin: string;
  path: string;
  authHeader?: string;
  timeoutMs?: number;
  maxBytes?: number;
}) {
  const base = await assertSafeHttpsOrigin(opts.origin);
  if (!opts.path.startsWith('/') || opts.path.includes('..') || opts.path.includes('://')) {
    throw new Error('INVALID_PATH: Path must start with / without traversal or scheme');
  }
  const target = new URL(opts.path, base);
  if (target.origin !== base.origin) {
    throw new Error('ORIGIN_MISMATCH');
  }

  const headers: Record<string, string> = { accept: 'application/json' };
  if (opts.authHeader) headers.authorization = opts.authHeader;

  const res = await fetch(target.toString(), {
    method: 'GET',
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
  });
  if (res.status >= 300 && res.status < 400) {
    throw new Error('REDIRECT_BLOCKED: Redirects are disabled for HTTP Read');
  }
  if (!res.ok) {
    throw new Error(`HTTP_${res.status}: Upstream returned ${res.statusText}`);
  }
  const ct = res.headers.get('content-type') ?? '';
  if (!ct.toLowerCase().includes('application/json')) {
    throw new Error(`INVALID_CONTENT_TYPE: Expected application/json, got "${ct}"`);
  }
  const buf = await res.arrayBuffer();
  const maxBytes = opts.maxBytes ?? 262_144;
  if (buf.byteLength > maxBytes) {
    throw new Error(`RESPONSE_TOO_LARGE: ${buf.byteLength} > ${maxBytes} bytes`);
  }
  const data = JSON.parse(new TextDecoder().decode(buf));
  return {
    status: res.status,
    data,
    observedAt: new Date().toISOString(),
  };
}

const createConnectionSchema = z.object({
  workspaceId: z.string().uuid(),
  name: z.string().min(1).max(80),
  origin: z.string().min(8).max(256),
  authType: z.enum(['NONE', 'BEARER']).default('NONE'),
  bearerToken: z.string().min(1).max(2048).optional(),
});

@Controller()
@UseGuards(SessionGuard)
export class ConnectionsController {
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

  @Get('connections')
  async list(@Query('workspaceId') workspaceId: string, @Req() req: any) {
    await this.assertMember(workspaceId, req.user.id);
    const connections = await this.prisma.apiConnection.findMany({
      where: { workspaceId, revokedAt: null },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        origin: true,
        authType: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return { connections };
  }

  @Post('connections')
  async create(@Body() body: unknown, @Req() req: any) {
    const parsed = createConnectionSchema.parse(body);
    await this.assertMember(parsed.workspaceId, req.user.id, true);
    const url = await assertSafeHttpsOrigin(parsed.origin);

    const env = getEnv();
    const conn = await this.prisma.apiConnection.create({
      data: {
        workspaceId: parsed.workspaceId,
        name: parsed.name,
        origin: url.origin,
        authType: parsed.authType,
        credentialCiphertext:
          parsed.authType === 'BEARER' && parsed.bearerToken
            ? encryptEnvelope(
                parsed.bearerToken,
                env.PAYLOAD_ENCRYPTION_KEY,
                `${parsed.workspaceId}:api_conn:${parsed.name}`
              )
            : null,
      },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        origin: true,
        authType: true,
        createdAt: true,
      },
    });
    return { connection: conn };
  }

  @Post('connections/:id/test')
  async testConnection(@Param('id') id: string, @Body() body: { path?: string }, @Req() req: any) {
    const conn = await this.prisma.apiConnection.findUnique({ where: { id } });
    if (!conn || conn.revokedAt) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Connection not found' });
    }
    await this.assertMember(conn.workspaceId, req.user.id);
    const env = getEnv();
    const token =
      conn.authType === 'BEARER' && conn.credentialCiphertext
        ? decryptEnvelope(
            conn.credentialCiphertext,
            env.PAYLOAD_ENCRYPTION_KEY,
            `${conn.workspaceId}:api_conn:${conn.name}`
          )
        : undefined;
    try {
      const res = await safeHttpRead({
        origin: conn.origin,
        path: body?.path || '/',
        authHeader: token ? `Bearer ${token}` : undefined,
      });
      return { ok: true, status: res.status, observedAt: res.observedAt };
    } catch (err: any) {
      if (err instanceof BadRequestException) throw err;
      const message = err instanceof Error ? err.message : String(err);
      const code = message.includes(':') ? message.split(':', 1)[0].trim() : 'HTTP_TEST_FAILED';
      throw new BadRequestException({ code, message });
    }
  }

  @Post('connections/:id/revoke')
  async revoke(@Param('id') id: string, @Req() req: any) {
    const conn = await this.prisma.apiConnection.findUnique({ where: { id } });
    if (!conn) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Connection not found' });
    await this.assertMember(conn.workspaceId, req.user.id, true);
    await this.prisma.apiConnection.update({
      where: { id },
      data: { revokedAt: new Date(), credentialCiphertext: null },
    });
    return { ok: true };
  }
}
