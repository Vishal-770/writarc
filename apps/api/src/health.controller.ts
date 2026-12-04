import { Controller, Get } from '@nestjs/common';
import { ChainService } from './chain/chain.service.js';
import { PrismaService } from './prisma.service.js';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chain: ChainService
  ) {}

  @Get('live')
  live() {
    return { ok: true, status: 'live' };
  }

  @Get('ready')
  async ready() {
    await this.prisma.$queryRaw`SELECT 1`;
    const chainId = await this.chain.publicClient.getChainId();
    return { ok: true, db: 'ready', chainId };
  }
}
