import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { getEnv } from '../env.js';
import { PrismaService } from '../prisma.service.js';
import { AuthService, hmacToken, sha256Hex } from './auth.service.js';

export const SESSION_COOKIE_NAME = 'gwc_session';

export function parseCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const raw = parseCookie(req.headers.cookie, SESSION_COOKIE_NAME) ?? req.headers['x-session-token'];
    if (!raw || typeof raw !== 'string') {
      throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Session required' });
    }
    const session = await this.auth.validateSessionToken(raw);
    if (!session) {
      throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Invalid or expired session' });
    }

    const method = (req.method ?? 'GET').toUpperCase();
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const csrf = req.headers['x-csrf-token'];
      if (typeof csrf !== 'string' || hmacToken(csrf, getEnv().SESSION_TOKEN_PEPPER) !== session.csrfHash) {
        throw new ForbiddenException({ code: 'E_CSRF', message: 'Invalid CSRF token' });
      }
    }

    req.session = session;
    req.user = session.user;
    return true;
  }
}

@Injectable()
export class AgentTokenGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const authHeader = req.headers.authorization;
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Bearer agent token required' });
    }
    const rawToken = authHeader.slice(7).trim();
    const tokenHash = sha256Hex(rawToken);
    const cred = await this.prisma.agentCredential.findUnique({
      where: { tokenHash },
      include: {
        installation: {
          include: {
            agent: true,
            profile: true,
          },
        },
      },
    });

    if (
      !cred ||
      cred.revokedAt ||
      cred.expiresAt < new Date() ||
      cred.installation.revokedAt ||
      cred.installation.agent.lifecycle === 'DISABLED' ||
      cred.installation.agent.lifecycle === 'ARCHIVED'
    ) {
      throw new UnauthorizedException({ code: 'INVALID_AGENT_TOKEN', message: 'Agent credential invalid or revoked' });
    }

    await this.prisma.agentCredential.update({
      where: { id: cred.id },
      data: { lastUsedAt: new Date() },
    });

    req.agentCredential = cred;
    req.agent = cred.installation.agent;
    req.agentInstallation = cred.installation;
    req.agentProfile = cred.installation.profile;
    req.agentScopes = Array.isArray(cred.scopes) ? cred.scopes : [];
    return true;
  }
}
