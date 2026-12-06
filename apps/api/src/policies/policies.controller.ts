import { transactionMessage } from '@writarc/policy-ir/transaction-message';
import fs from 'node:fs';
import path from 'node:path';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import {
  erc20Abi,
  parseEventLogs,
  encodeDeployData,
  encodeFunctionData,
  isAddress,
  keccak256,
  toBytes,
  toFunctionSelector,
  type Address,
  type Hex,
} from 'viem';
import { baseSepolia } from 'viem/chains';
import {
  InnerTransactionFailedError,
  ALL_ERROR_ABI,
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  GUARD_CONTROLLER_OPERATION_TYPES,
  GuardController,
  MetaTransactionBuilder,
  MetaTransactionSigner,
  metaTxDeadlineFor,
  RUNTIME_RBAC_FUNCTION_SELECTORS,
  RUNTIME_RBAC_OPERATION_TYPES,
  RuntimeRBAC,
  TxAction,
} from '@bloxchain/sdk';
import {
  ConfirmedRevert,
  waitForCompletedExecution,
  inspectAccount,
  materializeConfig,
  NATIVE_ROLE_HASHES,
  roleHashForName,
  verifyConfiguration,
  type PermissionManifest,
} from '@writarc/bloxchain-adapter';
import { compile, compileGraph, stableStringify } from '@writarc/compiler';
import { NODE_DEFINITIONS, type CompiledGraphPlan } from '@writarc/policy-ir';
import { SessionGuard } from '../auth/guards.js';
import { sha256Hex } from '../auth/auth.service.js';
import { ChainService } from '../chain/chain.service.js';
import { getEnv } from '../env.js';
import { PrismaService } from '../prisma.service.js';

function jsonSafe(obj: unknown): any {
  return JSON.parse(JSON.stringify(obj, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
}

function loadVaultArtifact() {
  const candidates = [
    path.resolve('contracts/out/WorkflowVault.sol/WorkflowVault.json'),
    path.resolve('../../contracts/out/WorkflowVault.sol/WorkflowVault.json'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  }
  throw new Error('WorkflowVault.json artifact not found; run forge build');
}

const createWorkflowSchema = z.object({
  workspaceId: z.string().uuid(),
  name: z.string().min(1).max(80),
  source: z.record(z.unknown()),
  layout: z.record(z.unknown()).default({}),
});

const updateDraftSchema = z.object({
  source: z.record(z.unknown()),
  layout: z.record(z.unknown()).default({}),
  expectedRevision: z.number().int().positive(),
});

const publishSchema = z.object({
  expectedRevision: z.number().int().positive(),
  accountId: z.string().uuid().optional(),
  proposerAgentId: z.string().uuid().optional(),
  riskAgentId: z.string().uuid().optional(),
});

const createActivationSchema = z.object({
  versionId: z.string().uuid(),
  triggerConfig: z.record(z.unknown()).default({}),
  deploymentId: z.string().uuid().optional(),
  enabled: z.boolean().default(true),
});

const toggleActivationSchema = z.object({
  enabled: z.boolean(),
});

@Controller()
@UseGuards(SessionGuard)
export class PoliciesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chain: ChainService
  ) {}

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

  @Get('node-registry')
  getNodeRegistry() {
    return { nodes: NODE_DEFINITIONS };
  }

  @Get('workflows')
  async list(@Query('workspaceId') workspaceId: string, @Req() req: any) {
    await this.assertMember(workspaceId, req.user.id);
    const workflows = await this.prisma.workflow.findMany({
      where: { workspaceId, archivedAt: null },
      include: {
        versions: {
          orderBy: { versionNo: 'desc' },
          take: 1,
          include: { deployments: { orderBy: { createdAt: 'desc' }, take: 1 } },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });
    return { workflows };
  }

  @Post('workflows')
  async create(@Body() body: unknown, @Req() req: any) {
    const parsed = createWorkflowSchema.parse(body);
    await this.assertMember(parsed.workspaceId, req.user.id, true);
    const slug = `${parsed.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const workflow = await this.prisma.workflow.create({
      data: {
        workspaceId: parsed.workspaceId,
        name: parsed.name,
        slug,
        draftSource: parsed.source as any,
        layout: parsed.layout as any,
      },
    });
    return { workflow };
  }

  @Post('workflows/import')
  async importWorkflow(@Body() body: unknown, @Req() req: any) {
    const parsed = createWorkflowSchema.parse(body);
    await this.assertMember(parsed.workspaceId, req.user.id, true);
    const slug = `${parsed.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const workflow = await this.prisma.workflow.create({
      data: {
        workspaceId: parsed.workspaceId,
        name: parsed.name,
        slug,
        draftSource: parsed.source as any,
        layout: parsed.layout as any,
      },
    });
    return { workflow };
  }

  @Post('workflows/:id/clone')
  async cloneWorkflow(@Param('id') id: string, @Req() req: any) {
    const wf = await this.prisma.workflow.findUnique({ where: { id } });
    if (!wf) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workflow not found' });
    await this.assertMember(wf.workspaceId, req.user.id, true);
    const cloneName = `${wf.name} (Copy)`;
    const slug = `${cloneName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const workflow = await this.prisma.workflow.create({
      data: {
        workspaceId: wf.workspaceId,
        name: cloneName,
        slug,
        draftSource: wf.draftSource as any,
        layout: wf.layout as any,
      },
    });
    return { workflow };
  }

  @Post('workflows/:id/archive')
  async archiveWorkflow(@Param('id') id: string, @Req() req: any) {
    const wf = await this.prisma.workflow.findUnique({ where: { id } });
    if (!wf) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workflow not found' });
    await this.assertMember(wf.workspaceId, req.user.id, true);
    const workflow = await this.prisma.workflow.update({
      where: { id },
      data: { archivedAt: new Date() },
    });
    return { workflow };
  }

  @Post('workflows/:id/public')
  async setWorkflowPublic(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const wf = await this.prisma.workflow.findUnique({ where: { id } });
    if (!wf) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workflow not found' });
    await this.assertMember(wf.workspaceId, req.user.id, true);
    const parsed = z.object({ isPublic: z.boolean() }).parse(body);
    const workflow = await this.prisma.workflow.update({
      where: { id },
      data: { isPublic: parsed.isPublic },
    });
    return { workflow };
  }

  @Post('workflows/:id/description')
  async setWorkflowDescription(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const wf = await this.prisma.workflow.findUnique({ where: { id } });
    if (!wf) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workflow not found' });
    await this.assertMember(wf.workspaceId, req.user.id, true);
    const parsed = z.object({ description: z.string().max(4000).nullable().optional() }).parse(body);
    const workflow = await this.prisma.workflow.update({
      where: { id },
      data: { description: parsed.description?.trim() ? parsed.description.trim() : null },
    });
    return { workflow };
  }

  @Get('workflows/:id/export')
  async exportWorkflow(@Param('id') id: string, @Req() req: any) {
    const wf = await this.prisma.workflow.findUnique({ where: { id } });
    if (!wf) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workflow not found' });
    await this.assertMember(wf.workspaceId, req.user.id);
    return jsonSafe({
      schemaVersion: 3,
      name: wf.name,
      source: wf.draftSource,
      layout: wf.layout,
      exportedAt: new Date().toISOString(),
    });
  }

  @Get('deployments')
  async listDeployments(@Query('workspaceId') workspaceId: string, @Req() req: any) {
    await this.assertMember(workspaceId, req.user.id);
    const deployments = await this.prisma.deployment.findMany({
      where: { workspaceId },
      include: {
        version: { include: { workflow: { select: { id: true, name: true } } } },
        account: { select: { id: true, address: true } },
        run: { select: { id: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return jsonSafe({ deployments });
  }

  @Get('workflows/:id')
  async getOne(@Param('id') id: string, @Req() req: any) {
    const workflow = await this.prisma.workflow.findUnique({
      where: { id },
      include: {
        versions: {
          orderBy: { versionNo: 'desc' },
          include: { deployments: { orderBy: { createdAt: 'desc' } } },
        },
      },
    });
    if (!workflow) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workflow not found' });
    await this.assertMember(workflow.workspaceId, req.user.id);
    return { workflow };
  }

  @Put('workflows/:id/draft')
  async updateDraft(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const wf = await this.prisma.workflow.findUnique({ where: { id } });
    if (!wf) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workflow not found' });
    await this.assertMember(wf.workspaceId, req.user.id, true);
    const parsed = updateDraftSchema.parse(body);

    const updated = await this.prisma.workflow.updateMany({
      where: { id, draftRevision: parsed.expectedRevision },
      data: {
        draftSource: parsed.source as any,
        layout: parsed.layout as any,
        draftRevision: { increment: 1 },
      },
    });
    if (updated.count !== 1) {
      throw new ConflictException({ code: 'E_REVISION_CONFLICT', message: 'Draft revision conflict' });
    }
    return this.prisma.workflow.findUnique({ where: { id } });
  }

  @Post('workflows/:id/compile')
  async compileDraft(@Param('id') id: string, @Req() req: any) {
    const wf = await this.prisma.workflow.findUnique({ where: { id } });
    if (!wf) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workflow not found' });
    await this.assertMember(wf.workspaceId, req.user.id);
    if ((wf.draftSource as any)?.schemaVersion === 3) {
      return jsonSafe(compileGraph(wf.draftSource));
    }
    const result = compile(wf.draftSource);
    return jsonSafe(result);
  }

  @Post('workflows/:id/publish')
  async publish(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const wf = await this.prisma.workflow.findUnique({
      where: { id },
      include: { versions: { orderBy: { versionNo: 'desc' }, take: 1 } },
    });
    if (!wf) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workflow not found' });
    await this.assertMember(wf.workspaceId, req.user.id, true);

    const parsed = publishSchema.parse(body);
    if (wf.draftRevision !== parsed.expectedRevision) {
      throw new ConflictException({ code: 'E_REVISION_CONFLICT', message: 'Draft changed; recompile first' });
    }

    const nextVersionNo = (wf.versions[0]?.versionNo ?? 0) + 1;

    // V3 Graph Publish Path
    if ((wf.draftSource as any)?.schemaVersion === 3) {
      const appEnv = getEnv();
      const compiledV3 = compileGraph(wf.draftSource, { chainId: appEnv.CHAIN_ID });
      if (!compiledV3.ok) {
        throw new BadRequestException({
          code: 'E_COMPILE_FAILED',
          message: 'V3 workflow compilation failed',
          details: compiledV3.diagnostics,
        });
      }
      const v3 = compiledV3.value;
      if (v3.protectedProfile === 'CUSTOM_GATE') {
        throw new BadRequestException({
          code: 'E_UNSUPPORTED_PROFILE',
          message: 'CUSTOM_GATE profile requires Stage E',
        });
      }

      if (v3.protectedProfile === 'NONE') {
        const version = await this.prisma.$transaction(async (tx) => {
          const ver = await tx.version.create({
            data: {
              workflowId: wf.id,
              versionNo: nextVersionNo,
              compilerVersion: v3.compilerVersion,
              schemaVersion: 3,
              source: jsonSafe(wf.draftSource),
              normalizedIr: jsonSafe(v3.normalizedGraph),
              executionPlan: jsonSafe(v3.executionPlan),
              semanticHash: v3.graphHash,
              graphHash: v3.graphHash,
              planHash: v3.planHash,
              protectedProfile: v3.protectedProfile,
            },
          });
          const artifactEntries: Array<{ type: string; content: unknown }> = [
            { type: 'normalized-graph.json', content: jsonSafe(v3.normalizedGraph) },
            { type: 'execution-plan.json', content: jsonSafe(v3.executionPlan) },
            { type: 'graph-hash.txt', content: { graphHash: v3.graphHash } },
            { type: 'plan-hash.txt', content: { planHash: v3.planHash } },
            { type: 'explain.md', content: { markdown: v3.explainReport } },
          ];
          for (const art of artifactEntries) {
            await tx.compilerArtifact.create({
              data: {
                versionId: ver.id,
                artifactType: art.type,
                content: art.content as any,
                contentHash: keccak256(toBytes(stableStringify(art.content))),
                compilerVersion: v3.compilerVersion,
              },
            });
          }
          return ver;
        });

        return jsonSafe({ version, deployment: null });
      }

      // FINANCIAL_V1 V3 Graph Publish Path
      if (!parsed.accountId || !parsed.proposerAgentId || !parsed.riskAgentId) {
        throw new BadRequestException({
          code: 'E_ACTOR_REQUIRED',
          message: 'accountId, proposerAgentId, and riskAgentId are required for FINANCIAL_V1 workflows',
        });
      }

      const [account, proposerAgent, riskAgent] = await Promise.all([
        this.prisma.account.findUnique({ where: { id: parsed.accountId } }),
        this.prisma.agent.findUnique({ where: { id: parsed.proposerAgentId }, include: { profiles: { orderBy: { version: 'desc' }, take: 1 } } }),
        this.prisma.agent.findUnique({ where: { id: parsed.riskAgentId }, include: { profiles: { orderBy: { version: 'desc' }, take: 1 } } }),
      ]);

      if (!account || account.workspaceId !== wf.workspaceId) {
        throw new NotFoundException({ code: 'NOT_FOUND', message: 'Account not found in workspace' });
      }
      if (!proposerAgent || proposerAgent.workspaceId !== wf.workspaceId || proposerAgent.lifecycle === 'DISABLED') {
        throw new BadRequestException({ code: 'E_AGENT_BINDING', message: 'Proposer agent not found or disabled' });
      }
      if (!riskAgent || riskAgent.workspaceId !== wf.workspaceId || riskAgent.lifecycle === 'DISABLED') {
        throw new BadRequestException({ code: 'E_AGENT_BINDING', message: 'Risk reviewer agent not found or disabled' });
      }
      if (proposerAgent.id === riskAgent.id) {
        throw new BadRequestException({ code: 'E_AGENT_BINDING', message: 'Proposer and risk reviewer must be distinct agents' });
      }

      const finProposer = String((v3.normalizedGraph.financial as any)?.proposer ?? '').toLowerCase();
      const finNative = String(
        (v3.normalizedGraph.financial as any)?.nativeRequester ?? finProposer
      ).toLowerCase();
      const finReviewer = String((v3.normalizedGraph.financial as any)?.riskReviewer ?? '').toLowerCase();

      if ((v3.financialPolicy as any)?.signerScheme === 1) {
        const verifiedSigner = await this.prisma.signerProfile.findFirst({
          where: {
            workspaceId: wf.workspaceId,
            status: 'VERIFIED',
            publicAddress: finProposer,
            OR: [{ agentId: proposerAgent.id }, { id: proposerAgent.signerProfileId ?? undefined }],
          },
        });
        if (!verifiedSigner) {
          throw new BadRequestException({
            code: 'E_MPC_UNVERIFIED',
            message: 'MPC policy requires a VERIFIED SignerProfile matching the proposer threshold address',
          });
        }
      } else if (proposerAgent.signerProfileId) {
        const verifiedEoa = await this.prisma.signerProfile.findUnique({
          where: { id: proposerAgent.signerProfileId },
        });
        if (!verifiedEoa || verifiedEoa.status !== 'VERIFIED' || verifiedEoa.publicAddress.toLowerCase() !== finProposer) {
          throw new BadRequestException({
            code: 'E_PUBLISH_SIGNER',
            message: 'Proposer agent assigned SignerProfile is not VERIFIED for the policy proposer address',
          });
        }
      }

      if ((proposerAgent.intentAddress ?? '').toLowerCase() !== finProposer) {
        throw new BadRequestException({
          code: 'E_PUBLISH_SIGNER',
          message: 'Proposer agent signing identity does not match graph.financial.proposer',
        });
      }
      const proposerNative = (proposerAgent.nativeAddress ?? proposerAgent.intentAddress ?? '').toLowerCase();
      if (proposerNative !== finNative) {
        throw new BadRequestException({
          code: 'E_PUBLISH_SIGNER',
          message: 'Proposer native requester identity does not match graph.financial.nativeRequester',
        });
      }
      if ((riskAgent.intentAddress ?? '').toLowerCase() !== finReviewer) {
        throw new BadRequestException({
          code: 'E_PUBLISH_SIGNER',
          message: 'Risk reviewer agent signing identity does not match graph.financial.riskReviewer',
        });
      }
      if (riskAgent.signerProfileId) {
        const verifiedRisk = await this.prisma.signerProfile.findUnique({
          where: { id: riskAgent.signerProfileId },
        });
        if (!verifiedRisk || verifiedRisk.status !== 'VERIFIED') {
          throw new BadRequestException({
            code: 'E_PUBLISH_SIGNER',
            message: 'Risk reviewer agent assigned SignerProfile is not VERIFIED',
          });
        }
      }

      const createdFin = await this.prisma.$transaction(async (tx) => {
        const ver = await tx.version.create({
          data: {
            workflowId: wf.id,
            versionNo: nextVersionNo,
            compilerVersion: v3.compilerVersion,
            schemaVersion: 3,
            source: jsonSafe(wf.draftSource),
            normalizedIr: jsonSafe(v3.normalizedGraph),
            executionPlan: jsonSafe(v3.executionPlan),
            policy: jsonSafe(v3.financialPolicy),
            policyAbiHex: v3.financialPolicyAbiHex,
            policyHash: v3.financialPolicyHash,
            semanticHash: v3.graphHash,
            graphHash: v3.graphHash,
            planHash: v3.planHash,
            protectedProfile: 'FINANCIAL_V1',
            manifest: jsonSafe(v3.financialManifest),
          },
        });
        const deployment = await tx.deployment.create({
          data: {
            workspaceId: wf.workspaceId,
            versionId: ver.id,
            accountId: account.id,
            chainId: appEnv.CHAIN_ID,
            policyHash: v3.financialPolicyHash!,
            state: 'PUBLISHED',
          },
        });
        if (!proposerAgent.intentAddress || !riskAgent.intentAddress) {
          throw new BadRequestException({
            code: 'E_PUBLISH_SIGNER',
            message: 'Protected workflow requires proposer and risk agents with verified signing identities',
          });
        }
        await tx.agentBinding.createMany({
          data: [
            {
              deploymentId: deployment.id,
              role: 'PROPOSER',
              agentId: proposerAgent.id,
              profileId: proposerAgent.activeProfileId ?? proposerAgent.profiles[0].id,
              signerAddress: proposerAgent.intentAddress,
              nativeAddress: proposerAgent.nativeAddress,
            },
            {
              deploymentId: deployment.id,
              role: 'RISK_REVIEWER',
              agentId: riskAgent.id,
              profileId: riskAgent.activeProfileId ?? riskAgent.profiles[0].id,
              signerAddress: riskAgent.intentAddress,
              nativeAddress: riskAgent.nativeAddress,
            },
          ],
        });
        return { version: ver, deployment };
      });
      return jsonSafe(createdFin);
    }

    const compiled = compile(wf.draftSource);
    if (!compiled.ok) {
      throw new BadRequestException({
        code: 'E_COMPILE_FAILED',
        message: 'Policy compilation failed',
        details: compiled.diagnostics,
      });
    }

    if (!parsed.accountId || !parsed.proposerAgentId || !parsed.riskAgentId) {
      throw new BadRequestException({
        code: 'E_ACTOR_REQUIRED',
        message: 'accountId, proposerAgentId, and riskAgentId are required for protected policies',
      });
    }

    const [account, proposerAgent, riskAgent] = await Promise.all([
      this.prisma.account.findUnique({ where: { id: parsed.accountId } }),
      this.prisma.agent.findUnique({ where: { id: parsed.proposerAgentId }, include: { profiles: { orderBy: { version: 'desc' }, take: 1 } } }),
      this.prisma.agent.findUnique({ where: { id: parsed.riskAgentId }, include: { profiles: { orderBy: { version: 'desc' }, take: 1 } } }),
    ]);

    if (!account || account.workspaceId !== wf.workspaceId) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Account not found in workspace' });
    }
    if (!proposerAgent || proposerAgent.workspaceId !== wf.workspaceId || proposerAgent.role !== 'PROPOSER') {
      throw new BadRequestException({ code: 'E_AGENT_BINDING', message: 'Invalid proposer agent' });
    }
    if (compiled.value.canonicalPolicy.signerScheme === 1) {
      const verifiedSigner = await this.prisma.signerProfile.findFirst({
        where: {
          agentId: proposerAgent.id,
          status: 'VERIFIED',
          publicAddress: compiled.value.ir.actors.proposer.toLowerCase(),
        },
      });
      if (!verifiedSigner) {
        throw new BadRequestException({
          code: 'E_MPC_UNVERIFIED',
          message: 'MPC policy requires a VERIFIED SignerProfile matching the proposer threshold address',
        });
      }
    }
    if (!riskAgent || riskAgent.workspaceId !== wf.workspaceId || riskAgent.role !== 'RISK_REVIEWER') {
      throw new BadRequestException({ code: 'E_AGENT_BINDING', message: 'Invalid risk agent' });
    }

    const v = compiled.value;

    const created = await this.prisma.$transaction(async (tx) => {
      const version = await tx.version.create({
        data: {
          workflowId: wf.id,
          versionNo: nextVersionNo,
          compilerVersion: v.compilerVersion,
          schemaVersion: 1,
          source: jsonSafe(v.source),
          normalizedIr: jsonSafe(v.ir),
          executionPlan: jsonSafe(v.executionPlan),
          policy: jsonSafe(v.canonicalPolicy),
          policyAbiHex: v.policyAbiHex,
          policyHash: v.policyHash,
          semanticHash: v.semanticGraphHash,
          manifest: jsonSafe(v.permissionManifest),
        },
      });
      const deployment = await tx.deployment.create({
        data: {
          workspaceId: wf.workspaceId,
          versionId: version.id,
          accountId: account.id,
          chainId: v.ir.chainId,
          policyHash: v.policyHash,
          state: 'PUBLISHED',
        },
      });
      if (!proposerAgent.intentAddress || !riskAgent.intentAddress) {
        throw new BadRequestException({
          code: 'E_PUBLISH_SIGNER',
          message: 'Protected workflow requires proposer and risk agents with verified signing identities',
        });
      }
      await tx.agentBinding.createMany({
        data: [
          {
            deploymentId: deployment.id,
            role: 'PROPOSER',
            agentId: proposerAgent.id,
            profileId: proposerAgent.activeProfileId ?? proposerAgent.profiles[0].id,
            signerAddress: proposerAgent.intentAddress,
            nativeAddress: proposerAgent.nativeAddress,
          },
          {
            deploymentId: deployment.id,
            role: 'RISK_REVIEWER',
            agentId: riskAgent.id,
            profileId: riskAgent.activeProfileId ?? riskAgent.profiles[0].id,
            signerAddress: riskAgent.intentAddress,
            nativeAddress: null,
          },
        ],
      });
      return { version, deployment };
    });

    return created;
  }

  @Get('versions/:id')
  async getVersion(@Param('id') id: string, @Req() req: any) {
    const version = await this.prisma.version.findUnique({
      where: { id },
      include: { workflow: true, deployments: true },
    });
    if (!version) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Version not found' });
    await this.assertMember(version.workflow.workspaceId, req.user.id);
    return { version };
  }

  @Get('deployments/:id')
  async getDeployment(@Param('id') id: string, @Req() req: any) {
    const deployment = await this.prisma.deployment.findUnique({
      where: { id },
      include: {
        version: { include: { workflow: true } },
        account: true,
        bindings: { include: { agent: true } },
        steps: { orderBy: { sequence: 'asc' } },
        run: { include: { actionRuns: { orderBy: { actionIndex: 'asc' } } } },
      },
    });
    if (!deployment) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Deployment not found' });
    await this.assertMember(deployment.workspaceId, req.user.id);

    let tokenBalance = '0';
    let availableBudget = '0';
    let completedMask = '0';
    let revoked = false;
    if (deployment.vaultAddress) {
      const artifact = loadVaultArtifact();
      const [bal, avail, mask, rev] = await Promise.all([
        this.chain.publicClient.readContract({ address: deployment.vaultAddress as Address, abi: artifact.abi, functionName: 'tokenBalance' }),
        this.chain.publicClient.readContract({ address: deployment.vaultAddress as Address, abi: artifact.abi, functionName: 'availableBudget' }),
        this.chain.publicClient.readContract({ address: deployment.vaultAddress as Address, abi: artifact.abi, functionName: 'completedMask' }),
        this.chain.publicClient.readContract({ address: deployment.vaultAddress as Address, abi: artifact.abi, functionName: 'revoked' }),
      ]);
      tokenBalance = String(bal);
      availableBudget = String(avail);
      completedMask = String(mask);
      revoked = Boolean(rev);
    }

    return jsonSafe({
      deployment,
      chainState: { tokenBalance, availableBudget, completedMask, revoked },
    });
  }

  @Post('deployments/:id/prepare')
  async prepareVault(@Param('id') id: string, @Req() req: any) {
    const dep = await this.prisma.deployment.findUnique({
      where: { id },
      include: { version: true, account: true },
    });
    if (!dep) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Deployment not found' });
    await this.assertMember(dep.workspaceId, req.user.id, true);

    const artifact = loadVaultArtifact();
    const policy = dep.version.policy as any;
    const actions = (policy.actions as any[]).map((a) => ({
      actionId: a.actionId as Hex,
      recipient: a.recipient as Address,
      maxAmount: BigInt(a.maxAmount),
      dependencyMask: BigInt(a.dependencyMask),
    }));

    const data = encodeDeployData({
      abi: artifact.abi,
      bytecode: artifact.bytecode.object as Hex,
      args: [
        policy.account as Address,
        policy.token as Address,
        policy.nativeRequester as Address,
        policy.proposer as Address,
        policy.riskSigner as Address,
        policy.humanApprover as Address,
        Number(policy.signerScheme),
        BigInt(policy.totalBudget),
        BigInt(policy.expiry),
        actions,
      ],
    });

    return { chainId: dep.chainId, data, expectedPolicyHash: dep.policyHash };
  }

  @Post('deployments/:id/reconcile')
  async reconcileVault(@Param('id') id: string, @Body() body: { txHash: string }, @Req() req: any) {
    const dep = await this.prisma.deployment.findUnique({
      where: { id },
      include: { version: true, account: true },
    });
    if (!dep) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Deployment not found' });
    await this.assertMember(dep.workspaceId, req.user.id, true);

    const receipt = await this.chain.publicClient.waitForTransactionReceipt({
      hash: body.txHash as Hex,
    });
    if (receipt.status !== 'success' || !receipt.contractAddress) {
      throw new BadRequestException({ code: 'TX_REVERTED', message: 'Vault deployment reverted' });
    }

    const artifact = loadVaultArtifact();
    const observedHash = (await this.chain.publicClient.readContract({
      address: receipt.contractAddress,
      abi: artifact.abi,
      functionName: 'policyHash',
    })) as Hex;

    if (observedHash.toLowerCase() !== dep.policyHash.toLowerCase()) {
      throw new BadRequestException({
        code: 'E_POLICY_HASH_MISMATCH',
        message: 'Deployed policy differs from compiler output.',
        details: { expected: dep.policyHash, observed: observedHash },
      });
    }

    const updated = await this.prisma.deployment.update({
      where: { id },
      data: {
        vaultAddress: receipt.contractAddress.toLowerCase(),
        deploymentTx: body.txHash.toLowerCase(),
        state: 'VAULT_DEPLOYED',
      },
    });
    return jsonSafe({ deployment: updated });
  }

  private buildVaultManifest(dep: any): PermissionManifest {
    const policy = dep.version.policy as any;
    const vaultAddr = dep.vaultAddress as Address;
    const settleSig =
      'settle((bytes32,bytes32,uint8,address,address,address,uint256,uint256),bytes,(bytes32,bool,uint256,bytes32),bytes,(bytes32,uint256),bytes)';
    const revokeSig = 'revoke()';
    const refundSig = 'refund()';
    const settleSel = toFunctionSelector(settleSig);
    const revokeSel = toFunctionSelector(revokeSig);
    const refundSel = toFunctionSelector(refundSig);

    return {
      account: dep.account.address as Address,
      functions: [
        {
          signature: settleSig,
          selector: settleSel,
          operationName: 'VAULT_SETTLE',
          operationType: keccak256(toBytes('VAULT_SETTLE')),
          target: vaultAddr,
          supportedActions: [
            TxAction.EXECUTE_TIME_DELAY_REQUEST,
            TxAction.SIGN_META_APPROVE,
            TxAction.EXECUTE_META_APPROVE,
          ],
        },
        {
          signature: revokeSig,
          selector: revokeSel,
          operationName: 'VAULT_REVOKE',
          operationType: keccak256(toBytes('VAULT_REVOKE')),
          target: vaultAddr,
          supportedActions: [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE],
        },
        {
          signature: refundSig,
          selector: refundSel,
          operationName: 'VAULT_REFUND',
          operationType: keccak256(toBytes('VAULT_REFUND')),
          target: vaultAddr,
          supportedActions: [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE],
        },
      ],
      roles: [
        {
          roleName: 'PROPOSER_ROLE',
          roleHash: roleHashForName('PROPOSER_ROLE'),
          createIfMissing: true,
          maxWallets: 5n,
          wallets: [policy.nativeRequester as Address],
          permissions: [
            { functionSelector: settleSel, actions: [TxAction.EXECUTE_TIME_DELAY_REQUEST] },
            {
              functionSelector: GUARD_CONTROLLER_FUNCTION_SELECTORS.EXECUTE_WITH_TIMELOCK_SELECTOR,
              actions: [TxAction.EXECUTE_TIME_DELAY_REQUEST],
              isBuiltInHandler: true,
            },
          ],
        },
        {
          roleName: 'APPROVER_ROLE',
          roleHash: roleHashForName('APPROVER_ROLE'),
          createIfMissing: true,
          maxWallets: 5n,
          wallets: [policy.humanApprover as Address],
          permissions: [
            { functionSelector: settleSel, actions: [TxAction.SIGN_META_APPROVE] },
            {
              functionSelector: GUARD_CONTROLLER_FUNCTION_SELECTORS.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR,
              actions: [TxAction.SIGN_META_APPROVE],
              isBuiltInHandler: true,
            },
          ],
        },
        {
          roleName: 'BROADCASTER_ROLE',
          roleHash: NATIVE_ROLE_HASHES.BROADCASTER_ROLE,
          createIfMissing: false,
          wallets: [],
          permissions: [
            { functionSelector: settleSel, actions: [TxAction.EXECUTE_META_APPROVE] },
            { functionSelector: revokeSel, actions: [TxAction.EXECUTE_META_REQUEST_AND_APPROVE] },
            { functionSelector: refundSel, actions: [TxAction.EXECUTE_META_REQUEST_AND_APPROVE] },
          ],
        },
        {
          roleName: 'OWNER_ROLE',
          roleHash: NATIVE_ROLE_HASHES.OWNER_ROLE,
          createIfMissing: false,
          wallets: [],
          permissions: [
            { functionSelector: revokeSel, actions: [TxAction.SIGN_META_REQUEST_AND_APPROVE] },
            { functionSelector: refundSel, actions: [TxAction.SIGN_META_REQUEST_AND_APPROVE] },
          ],
        },
      ],
    };
  }

  @Post('deployments/:id/config/prepare')
  async prepareNativeConfig(
    @Param('id') id: string,
    @Body() body: { kind?: 'guard' | 'role' } | undefined,
    @Req() req: any
  ) {
    const dep = await this.prisma.deployment.findUnique({
      where: { id },
      include: { version: true, account: true },
    });
    if (!dep || !dep.vaultAddress) {
      throw new BadRequestException({ code: 'E_NO_VAULT', message: 'Deploy vault before configuring account' });
    }
    await this.assertMember(dep.workspaceId, req.user.id, true);

    const official = await this.chain.getDeployment();
    const snap = await inspectAccount(
      this.chain.publicClient,
      baseSepolia,
      dep.account.address as Address,
      dep.account.owner as Address
    );
    const manifest = this.buildVaultManifest(dep);
    const plan = await materializeConfig(
      this.chain.publicClient,
      baseSepolia,
      official,
      manifest,
      snap,
      dep.account.owner as Address
    );

    const gc = new GuardController(
      this.chain.publicClient,
      undefined,
      dep.account.address as Address,
      baseSepolia,
      dep.account.owner as Address
    );
    const signer = new MetaTransactionSigner(
      this.chain.publicClient,
      undefined,
      dep.account.address as Address,
      baseSepolia
    );

    const ownerAddr = dep.account.owner as Address;
    const dl = await metaTxDeadlineFor(this.chain.publicClient, 600n);
    const kind = body?.kind;

    let guard: any = null;
    if (!kind || kind === 'guard') {
      if (plan.guardActions.length > 0) {
        const guardMeta = await gc.createMetaTxParams(
          dep.account.address as Address,
          GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_META_SELECTOR,
          TxAction.SIGN_META_REQUEST_AND_APPROVE,
          dl,
          0n,
          ownerAddr
        );
        const guardTx = MetaTransactionBuilder.createTxParams(
          ownerAddr,
          dep.account.address as Address,
          0n,
          3_000_000n,
          GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_CONFIG_BATCH,
          GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
          plan.guardExecParams
        );
        const guardUnsigned = await signer.createUnsignedMetaTransactionForNew(guardTx, guardMeta);
        const guardTypedData = await signer.buildTypedData(guardUnsigned);
        guard = { unsignedMetaTx: guardUnsigned, typedData: guardTypedData, actionsCount: plan.guardActions.length };
      } else {
        guard = { actionsCount: 0 };
      }
    }

    let role: any = null;
    if (!kind || kind === 'role') {
      if (plan.roleActions.length > 0) {
        const roleMeta = await gc.createMetaTxParams(
          dep.account.address as Address,
          RUNTIME_RBAC_FUNCTION_SELECTORS.ROLE_CONFIG_BATCH_META_SELECTOR,
          TxAction.SIGN_META_REQUEST_AND_APPROVE,
          dl,
          0n,
          ownerAddr
        );
        const roleTx = MetaTransactionBuilder.createTxParams(
          ownerAddr,
          dep.account.address as Address,
          0n,
          5_000_000n,
          RUNTIME_RBAC_OPERATION_TYPES.ROLE_CONFIG_BATCH,
          RUNTIME_RBAC_FUNCTION_SELECTORS.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
          plan.roleExecParams
        );
        const roleUnsigned = await signer.createUnsignedMetaTransactionForNew(roleTx, roleMeta);
        const roleTypedData = await signer.buildTypedData(roleUnsigned);
        role = { unsignedMetaTx: roleUnsigned, typedData: roleTypedData, actionsCount: plan.roleActions.length };
      } else {
        role = { actionsCount: 0 };
      }
    }

    return jsonSafe({ guard, role });
  }

  @Post('deployments/:id/config/submit')
  async submitNativeConfig(
    @Param('id') id: string,
    @Body() body: { kind: 'guard' | 'role'; signedMetaTx: any; submitOnly?: boolean },
    @Req() req: any
  ) {
    const dep = await this.prisma.deployment.findUnique({
      where: { id },
      include: { version: true, account: true },
    });
    if (!dep || !dep.vaultAddress) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Deployment or vault not found' });
    }
    await this.assertMember(dep.workspaceId, req.user.id, true);
    if (!this.chain.broadcasterWallet) {
      throw new BadRequestException({ code: 'NO_BROADCASTER', message: 'Broadcaster key not configured' });
    }

    const acctAddr = dep.account.address as Address;
    const broadcasterAddr = this.chain.getBroadcasterAddress();
    const revived = jsonSafe(body.signedMetaTx);
    // Convert stringified bigints back to BigInt for viem
    const toMetaTx = (m: any) => ({
      ...m,
      txRecord: {
        ...m.txRecord,
        txId: BigInt(m.txRecord.txId),
        releaseTime: BigInt(m.txRecord.releaseTime),
        params: {
          ...m.txRecord.params,
          value: BigInt(m.txRecord.params.value),
          gasLimit: BigInt(m.txRecord.params.gasLimit),
        },
        payment: {
          ...m.txRecord.payment,
          nativeTokenAmount: BigInt(m.txRecord.payment.nativeTokenAmount),
          erc20TokenAmount: BigInt(m.txRecord.payment.erc20TokenAmount),
        },
      },
      params: {
        ...m.params,
        chainId: BigInt(m.params.chainId),
        nonce: BigInt(m.params.nonce),
        deadline: BigInt(m.params.deadline),
        maxGasPrice: BigInt(m.params.maxGasPrice),
      },
    });
    const metaTx = toMetaTx(revived);

    let hash: Hex;
    if (body.kind === 'guard') {
      const gcB = new GuardController(this.chain.publicClient, this.chain.broadcasterWallet, acctAddr, baseSepolia, broadcasterAddr);
      const res = await gcB.guardConfigBatchRequestAndApprove(metaTx, { from: broadcasterAddr });
      hash = res.hash;
    } else {
      const rbacB = new RuntimeRBAC(this.chain.publicClient, this.chain.broadcasterWallet, acctAddr, baseSepolia, broadcasterAddr);
      const res = await rbacB.roleConfigBatchRequestAndApprove(metaTx, { from: broadcasterAddr });
      hash = res.hash;
    }

    if (body.submitOnly === true) return { txHash: hash };
    await waitForCompletedExecution(this.chain.publicClient, hash, {
      address: acctAddr,
      abi: ALL_ERROR_ABI,
    });

    return { ok: true, txHash: hash };
  }

  @Post('deployments/:id/verify')
  async verifyDeployment(@Param('id') id: string, @Req() req: any) {
    const dep = await this.prisma.deployment.findUnique({
      where: { id },
      include: { version: true, account: true, bindings: true },
    });
    if (!dep || !dep.vaultAddress) {
      throw new BadRequestException({ code: 'E_NO_VAULT', message: 'Vault not deployed yet' });
    }
    await this.assertMember(dep.workspaceId, req.user.id);

    const manifest = this.buildVaultManifest(dep);
    const report = await verifyConfiguration(
      this.chain.publicClient,
      baseSepolia,
      manifest,
      dep.account.owner as Address
    );

    if (report.ok) {
      await this.prisma.$transaction(async (tx) => {
        await tx.deployment.update({
          where: { id },
          data: { state: 'ACTIVE', verifiedAt: new Date() },
        });
        for (const b of dep.bindings) {
          await tx.agent.update({ where: { id: b.agentId }, data: { lifecycle: 'READY' } });
        }
      });
    }

    return jsonSafe(report);
  }

  @Get('deployments/:id/vault-state')
  async getVaultState(@Param('id') id: string, @Req() req: any) {
    const dep = await this.prisma.deployment.findUnique({
      where: { id },
      include: { version: true, account: true },
    });
    if (!dep || !dep.vaultAddress) {
      throw new BadRequestException({ code: 'E_NO_VAULT', message: 'Vault not deployed yet' });
    }
    await this.assertMember(dep.workspaceId, req.user.id);

    const artifact = loadVaultArtifact();
    const policy = dep.version.policy as any;
    const tokenAddr = policy?.token as Address | undefined;
    if (!tokenAddr || !isAddress(tokenAddr)) {
      throw new BadRequestException({ code: 'INVALID_POLICY_TOKEN', message: 'Deployment policy missing valid token address' });
    }
    const erc20Abi = [
      {
        type: 'function',
        name: 'balanceOf',
        stateMutability: 'view',
        inputs: [{ name: 'account', type: 'address' }],
        outputs: [{ name: '', type: 'uint256' }],
      },
    ] as const;

    const [tokenBalance, availableBudget, revoked, accountTokenBalance] = await Promise.all([
      this.chain.publicClient.readContract({
        address: dep.vaultAddress as Address,
        abi: artifact.abi,
        functionName: 'tokenBalance',
      }) as Promise<bigint>,
      this.chain.publicClient.readContract({
        address: dep.vaultAddress as Address,
        abi: artifact.abi,
        functionName: 'availableBudget',
      }) as Promise<bigint>,
      this.chain.publicClient.readContract({
        address: dep.vaultAddress as Address,
        abi: artifact.abi,
        functionName: 'revoked',
      }) as Promise<boolean>,
      this.chain.publicClient.readContract({
        address: tokenAddr,
        abi: erc20Abi,
        functionName: 'balanceOf',
        args: [dep.account.address as Address],
      }) as Promise<bigint>,
    ]);

    return {
      vaultAddress: dep.vaultAddress,
      tokenAddress: tokenAddr,
      tokenBalance: tokenBalance.toString(),
      availableBudget: availableBudget.toString(),
      revoked,
      accountTokenBalance: accountTokenBalance.toString(),
    };
  }

  @Post('deployments/:id/fund/prepare')
  async prepareFund(@Param('id') id: string, @Body() body: { amount: string }, @Req() req: any) {
    const dep = await this.prisma.deployment.findUnique({
      where: { id },
      include: { version: true, account: true },
    });
    if (!dep || !dep.vaultAddress) {
      throw new BadRequestException({ code: 'E_NO_VAULT', message: 'Vault not deployed yet' });
    }
    await this.assertMember(dep.workspaceId, req.user.id, true);
    const amount = z.string().regex(/^[1-9][0-9]*$/).parse(body.amount);
    const policy = dep.version.policy as any;
    const tokenAddr = policy?.token as Address | undefined;
    if (!tokenAddr || !isAddress(tokenAddr)) {
      throw new BadRequestException({ code: 'INVALID_POLICY_TOKEN', message: 'Deployment policy missing valid token address' });
    }
    const data = encodeFunctionData({
      abi: [
        {
          type: 'function',
          name: 'transfer',
          stateMutability: 'nonpayable',
          inputs: [
            { name: 'to', type: 'address' },
            { name: 'amount', type: 'uint256' },
          ],
          outputs: [{ name: '', type: 'bool' }],
        },
      ],
      functionName: 'transfer',
      args: [dep.vaultAddress as Address, BigInt(amount)],
    });
    return { chainId: dep.chainId, to: tokenAddr, data, value: '0', amount };
  }

  @Post('deployments/:id/fund/reconcile')
  async reconcileFund(@Param('id') id: string, @Body() body: { txHash: string }, @Req() req: any) {
    const dep = await this.prisma.deployment.findUnique({ where: { id }, include: { version: true } });
    if (!dep || !dep.vaultAddress) {
      throw new BadRequestException({ code: 'E_NO_VAULT', message: 'Vault not deployed yet' });
    }
    await this.assertMember(dep.workspaceId, req.user.id, true);
    const receipt = await this.chain.publicClient.waitForTransactionReceipt({ hash: body.txHash as Hex });
    if (receipt.status !== 'success') {
      throw new BadRequestException({ code: 'TX_REVERTED', message: 'Funding transaction reverted' });
    }
    const token = (dep.version.policy as { token: string }).token;
    const transfers = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs });
    if (!transfers.some(event => event.address.toLowerCase() === token.toLowerCase() &&
      event.args.to.toLowerCase() === dep.vaultAddress!.toLowerCase() && event.args.value > 0n)) {
      throw new BadRequestException({ code: 'NO_TRANSFER', message: 'No transfer to this vault was confirmed.' });
    }
    return this.getVaultState(id, req);
  }

  private async prepareOwnerVaultAdmin(dep: any, fnSig: 'revoke()' | 'refund()', opName: 'VAULT_REVOKE' | 'VAULT_REFUND') {
    const acctAddr = dep.account.address as Address;
    const ownerAddr = dep.account.owner as Address;
    const gc = new GuardController(this.chain.publicClient, undefined as any, acctAddr, baseSepolia, ownerAddr);
    const metaSigner = new MetaTransactionSigner(this.chain.publicClient, undefined as any, acctAddr, baseSepolia);
    const dl = await metaTxDeadlineFor(this.chain.publicClient, 600n);
    const mp = await gc.createMetaTxParams(
      acctAddr,
      GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
      TxAction.SIGN_META_REQUEST_AND_APPROVE,
      dl,
      0n,
      ownerAddr
    );
    const tp = MetaTransactionBuilder.createTxParams(
      ownerAddr,
      dep.vaultAddress as Address,
      0n,
      300_000n,
      keccak256(toBytes(opName)),
      toFunctionSelector(fnSig),
      '0x'
    );
    const unsignedMetaTx = await metaSigner.createUnsignedMetaTransactionForNew(tp, mp);
    const typedData = await metaSigner.buildTypedData(unsignedMetaTx);
    return jsonSafe({ unsignedMetaTx, typedData });
  }

  private async executeOwnerVaultAdmin(dep: any, signedMetaTx: any, submitOnly = false) {
    if (!this.chain.broadcasterWallet) {
      throw new BadRequestException({ code: 'NO_BROADCASTER', message: 'Broadcaster key not configured' });
    }
    const acctAddr = dep.account.address as Address;
    const broadcasterAddr = this.chain.getBroadcasterAddress();
    const artifact = loadVaultArtifact();
    const gcB = new GuardController(
      this.chain.publicClient,
      this.chain.broadcasterWallet,
      acctAddr,
      baseSepolia,
      broadcasterAddr
    );
    const m = signedMetaTx;
    const revivedBig = {
      ...m,
      txRecord: {
        ...m.txRecord,
        txId: BigInt(m.txRecord.txId),
        releaseTime: BigInt(m.txRecord.releaseTime),
        params: {
          ...m.txRecord.params,
          value: BigInt(m.txRecord.params.value),
          gasLimit: BigInt(m.txRecord.params.gasLimit),
        },
        payment: {
          ...m.txRecord.payment,
          nativeTokenAmount: BigInt(m.txRecord.payment.nativeTokenAmount),
          erc20TokenAmount: BigInt(m.txRecord.payment.erc20TokenAmount),
        },
      },
      params: {
        ...m.params,
        chainId: BigInt(m.params.chainId),
        nonce: BigInt(m.params.nonce),
        deadline: BigInt(m.params.deadline),
        maxGasPrice: BigInt(m.params.maxGasPrice),
      },
    };
    const res = await gcB.requestAndApproveExecution(revivedBig, { from: broadcasterAddr });
    if (submitOnly) return res.hash;
    await waitForCompletedExecution(this.chain.publicClient, res.hash, {
      address: acctAddr,
      abi: [...ALL_ERROR_ABI, ...artifact.abi],
    });
    return res.hash;
  }

  @Post('deployments/:id/relay-confirm')
  async confirmRelay(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const { hash, kind } = z.object({
      hash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
      kind: z.enum(['guard', 'role', 'revoke', 'refund']),
    }).parse(body);
    const dep = await this.prisma.deployment.findUnique({ where: { id }, include: { account: true } });
    if (!dep?.vaultAddress) throw new NotFoundException('Deployment or vault not found');
    await this.assertMember(dep.workspaceId, req.user.id, true);
    const artifact = loadVaultArtifact();
    const operationType = kind === 'guard'
      ? GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_CONFIG_BATCH
      : kind === 'role' ? RUNTIME_RBAC_OPERATION_TYPES.ROLE_CONFIG_BATCH : undefined;
    const receipt = await waitForCompletedExecution(this.chain.publicClient, hash as Hex, {
      address: dep.account.address as Address,
      abi: [...ALL_ERROR_ABI, ...artifact.abi],
      operationType,
    }).catch(error => {
      if (error instanceof ConfirmedRevert || error instanceof InnerTransactionFailedError) {
        throw new BadRequestException({ code: 'TX_REVERTED', message: transactionMessage(error) });
      }
      throw error;
    });
    if (kind === 'revoke' || kind === 'refund') {
      const events = parseEventLogs({
        abi: artifact.abi, eventName: kind === 'revoke' ? 'VaultRevoked' : 'Refunded',
        logs: receipt.logs.filter(log => log.address.toLowerCase() === dep.vaultAddress!.toLowerCase()),
      });
      if (!events.length) throw new BadRequestException({ code: 'NO_VAULT_EVENT', message: 'The expected vault event was absent from the receipt.' });
    }
    if (kind === 'revoke') {
      const revoked = await this.chain.publicClient.readContract({
        address: dep.vaultAddress as Address, abi: artifact.abi, functionName: 'revoked',
      });
      if (!revoked) throw new BadRequestException('Vault revocation has not been confirmed.');
      await this.prisma.deployment.update({ where: { id }, data: { state: 'REVOKED' } });
    }
    return { ok: true, txHash: hash };
  }

  @Post('deployments/:id/revoke/prepare')
  async prepareRevoke(@Param('id') id: string, @Req() req: any) {
    const dep = await this.prisma.deployment.findUnique({ where: { id }, include: { account: true } });
    if (!dep || !dep.vaultAddress) throw new BadRequestException({ code: 'E_NO_VAULT', message: 'Vault not deployed' });
    await this.assertMember(dep.workspaceId, req.user.id, true);
    return this.prepareOwnerVaultAdmin(dep, 'revoke()', 'VAULT_REVOKE');
  }

  @Post('deployments/:id/revoke/reconcile')
  async reconcileRevoke(@Param('id') id: string, @Body() body: { signedMetaTx: any; submitOnly?: boolean }, @Req() req: any) {
    const dep = await this.prisma.deployment.findUnique({ where: { id }, include: { account: true } });
    if (!dep || !dep.vaultAddress) throw new BadRequestException({ code: 'E_NO_VAULT', message: 'Vault not deployed' });
    await this.assertMember(dep.workspaceId, req.user.id, true);
    const txHash = await this.executeOwnerVaultAdmin(dep, body.signedMetaTx, body.submitOnly === true);
    if (body.submitOnly === true) return { txHash };
    await this.prisma.deployment.update({ where: { id }, data: { state: 'REVOKED' } });
    return { ok: true, txHash };
  }

  @Post('deployments/:id/refund/prepare')
  async prepareRefund(@Param('id') id: string, @Req() req: any) {
    const dep = await this.prisma.deployment.findUnique({ where: { id }, include: { account: true } });
    if (!dep || !dep.vaultAddress) throw new BadRequestException({ code: 'E_NO_VAULT', message: 'Vault not deployed' });
    await this.assertMember(dep.workspaceId, req.user.id, true);
    return this.prepareOwnerVaultAdmin(dep, 'refund()', 'VAULT_REFUND');
  }

  @Post('deployments/:id/refund/reconcile')
  async reconcileRefund(@Param('id') id: string, @Body() body: { signedMetaTx: any; submitOnly?: boolean }, @Req() req: any) {
    const dep = await this.prisma.deployment.findUnique({ where: { id }, include: { account: true } });
    if (!dep || !dep.vaultAddress) throw new BadRequestException({ code: 'E_NO_VAULT', message: 'Vault not deployed' });
    await this.assertMember(dep.workspaceId, req.user.id, true);
    const txHash = await this.executeOwnerVaultAdmin(dep, body.signedMetaTx, body.submitOnly === true);
    if (body.submitOnly === true) return { txHash };
    return { ok: true, txHash };
  }

  @Get('versions/:id/artifacts')
  async getVersionArtifacts(@Param('id') versionId: string, @Req() req: any) {
    const version = await this.prisma.version.findUnique({
      where: { id: versionId },
      include: { workflow: true, compilerArtifacts: true },
    });
    if (!version) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Version not found' });
    await this.assertMember(version.workflow.workspaceId, req.user.id);
    return jsonSafe({ versionId: version.id, artifacts: version.compilerArtifacts });
  }

  @Get('activations')
  async listActivations(@Query('workspaceId') workspaceId: string, @Query('workflowId') workflowId: string | undefined, @Req() req: any) {
    await this.assertMember(workspaceId, req.user.id);
    const activations = await this.prisma.activation.findMany({
      where: {
        workspaceId,
        ...(workflowId ? { version: { workflowId } } : {}),
      },
      include: {
        version: { include: { workflow: { select: { id: true, name: true, slug: true } } } },
        runs: { orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, status: true, mode: true, createdAt: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return jsonSafe({ activations });
  }

  @Post('activations')
  async createActivation(@Body() body: unknown, @Req() req: any) {
    const parsed = createActivationSchema.parse(body);
    const version = await this.prisma.version.findUnique({
      where: { id: parsed.versionId },
      include: { workflow: true },
    });
    if (!version) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Version not found' });
    await this.assertMember(version.workflow.workspaceId, req.user.id, true);

    if (version.protectedProfile !== 'NONE' && !parsed.deploymentId) {
      throw new BadRequestException({ code: 'E_DEPLOYMENT_REQUIRED', message: 'Protected workflow activation requires a verified deployment' });
    }

    const plan = version.executionPlan as unknown as CompiledGraphPlan;
    const triggerKind = version.schemaVersion === 3 ? plan.triggerKind : 'trigger.agent';

    const activation = await this.prisma.activation.create({
      data: {
        workspaceId: version.workflow.workspaceId,
        versionId: version.id,
        triggerKind,
        triggerConfig: jsonSafe(parsed.triggerConfig),
        deploymentId: parsed.deploymentId ?? null,
        enabled: parsed.enabled,
      },
    });
    return jsonSafe({ activation });
  }

  @Patch('activations/:id')
  async toggleActivation(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const parsed = toggleActivationSchema.parse(body);
    const act = await this.prisma.activation.findUnique({ where: { id } });
    if (!act) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Activation not found' });
    await this.assertMember(act.workspaceId, req.user.id, true);
    const activation = await this.prisma.activation.update({
      where: { id },
      data: { enabled: parsed.enabled, revision: { increment: 1 } },
    });
    return jsonSafe({ activation });
  }
}
