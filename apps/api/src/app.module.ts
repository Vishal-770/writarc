import { Module } from '@nestjs/common';
import { AccountsController } from './accounts/accounts.controller.js';
import { AgentsController } from './agents/agents.controller.js';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { AgentTokenGuard, SessionGuard } from './auth/guards.js';
import { ChainService } from './chain/chain.service.js';
import { HealthController } from './health.controller.js';
import { NotificationsController } from './notifications/notifications.controller.js';
import { NotificationsService } from './notifications/notifications.service.js';
import { PoliciesController } from './policies/policies.controller.js';
import { PrismaService } from './prisma.service.js';
import { RunsController } from './runs/runs.controller.js';
import { RunsService } from './runs/runs.service.js';
import { SignersController } from './signers/signers.controller.js';
import { WorkspacesController } from './workspaces/workspaces.controller.js';

@Module({
  controllers: [
    HealthController,
    AuthController,
    WorkspacesController,
    AccountsController,
    AgentsController,
    SignersController,
    PoliciesController,
    RunsController,
    NotificationsController,
  ],
  providers: [
    PrismaService,
    ChainService,
    AuthService,
    SessionGuard,
    AgentTokenGuard,
    RunsService,
    NotificationsService,
  ],
})
export class AppModule {}
