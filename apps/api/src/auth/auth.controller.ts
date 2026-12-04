import { Body, Controller, Get, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { isAddress, type Hex } from 'viem';
import { getEnv } from '../env.js';
import { PrismaService } from '../prisma.service.js';
import { AuthService, hmacToken } from './auth.service.js';
import { SESSION_COOKIE_NAME, SessionGuard } from './guards.js';

const challengeSchema = z.object({
  walletAddress: z.string().refine((v) => isAddress(v), 'Invalid address'),
  chainId: z.number().int(),
});

const verifySchema = z.object({
  challengeId: z.string().uuid(),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
  message: z.string().min(10),
});

@Controller()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly prisma: PrismaService
  ) {}

  @Post('auth/challenge')
  async challenge(@Body() body: unknown) {
    const parsed = challengeSchema.parse(body);
    return this.auth.createChallenge(parsed.walletAddress, parsed.chainId);
  }

  @Post('auth/verify')
  async verify(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const parsed = verifySchema.parse(body);
    const result = await this.auth.verifyChallenge(
      parsed.challengeId,
      parsed.signature as Hex,
      parsed.message
    );
    const env = getEnv();
    const secure = env.NODE_ENV === 'production' && env.APP_ORIGIN.startsWith('https://');
    res.cookie(SESSION_COOKIE_NAME, result.sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure,
      maxAge: env.SESSION_TTL_SECONDS * 1000,
    });
    res.cookie('gwc_csrf', result.csrfToken, {
      httpOnly: false,
      sameSite: 'lax',
      path: '/',
      secure,
      maxAge: env.SESSION_TTL_SECONDS * 1000,
    });
    return {
      user: result.user,
      csrfToken: result.csrfToken,
      expiresAt: result.expiresAt.toISOString(),
    };
  }

  @Post('auth/logout')
  @UseGuards(SessionGuard)
  async logout(@Req() req: any, @Res({ passthrough: true }) res: Response) {
    await this.auth.revokeSession(req.session.id);
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    res.clearCookie('gwc_csrf', { path: '/' });
    return { ok: true };
  }

  @Get('me')
  @UseGuards(SessionGuard)
  async me(@Req() req: any) {
    const memberships = await this.prisma.membership.findMany({
      where: { userId: req.user.id, status: 'ACTIVE' },
      include: { workspace: true },
    });
    return {
      user: {
        id: req.user.id,
        walletAddress: req.user.walletAddress,
      },
      memberships: memberships.map((m) => ({
        workspaceId: m.workspaceId,
        workspaceName: m.workspace.name,
        role: m.role,
      })),
    };
  }
}
