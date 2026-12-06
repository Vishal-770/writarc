import fs from 'node:fs';
import path from 'node:path';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import {
  encodeFunctionData,
  keccak256,
  recoverTypedDataAddress,
  stringToHex,
  toBytes,
  toFunctionSelector,
  type Address,
  type Hex,
} from 'viem';
import { baseSepolia } from 'viem/chains';
import { buildApproval, readRequest } from '@writarc/bloxchain-adapter';
import {
  buildVaultDomain,
  HUMAN_APPROVAL_EIP712_TYPES,
  INTENT_EIP712_TYPES,
  RISK_APPROVAL_EIP712_TYPES,
} from '@writarc/policy-ir';
import { stableStringify } from '@writarc/compiler';
import { validateRestrictedSchema, type CompiledGraphPlan, type Json } from '@writarc/policy-ir';
import { decryptEnvelope, encryptEnvelope } from '@writarc/runtime';
import { AgentTokenGuard, SessionGuard } from '../auth/guards.js';
import { sha256Hex } from '../auth/auth.service.js';
import { ChainService } from '../chain/chain.service.js';
import { getEnv } from '../env.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma.service.js';
import { RunsService } from './runs.service.js';

function jsonSafe(obj: unknown): any {
  return JSON.parse(JSON.stringify(obj, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
}

function loadVaultAbi() {
  const candidates = [
    path.resolve('contracts/out/WorkflowVault.sol/WorkflowVault.json'),
    path.resolve('../../contracts/out/WorkflowVault.sol/WorkflowVault.json'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8')).abi;
  }
  throw new Error('WorkflowVault.json not found');
}

const invokeSchema = z.object({
  amounts: z.record(z.string().regex(/^[1-9][0-9]*$/)),
  idempotencyKey: z.string().min(1).max(128),
  nonce: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  deadline: z.string().regex(/^[0-9]+$/),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
});

const invokeActivationSchema = z.object({
  input: z.record(z.unknown()).default({}),
  idempotencyKey: z.string().min(1).max(128),
  mode: z.enum(['LIVE', 'TEST']).default('LIVE'),
  deploymentId: z.string().uuid().optional(),
  invocationProof: z
    .object({
      nonce: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
      deadline: z.string().regex(/^[0-9]+$/),
      signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
    })
    .optional(),
});

@Controller()
export class RunsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chain: ChainService,
    private readonly runs: RunsService,
    private readonly notifications: NotificationsService
  ) {}

  private async checkAgentInvokeRateLimit(activationId: string, agentId: string, db: any = this.prisma) {
    const limit = getEnv().AGENT_INVOKE_RATE_LIMIT_PER_MIN;
    const cutoff = new Date(Date.now() - 60_000);
    const recentCount = await db.run.count({
      where: {
        activationId,
        callerAgentId: agentId,
        createdAt: { gte: cutoff },
      },
    });
    if (recentCount >= limit) {
      throw new HttpException(
        { code: 'RATE_LIMITED', message: `Agent invocation rate limit (${limit}/min) exceeded` },
        HttpStatus.TOO_MANY_REQUESTS
      );
    }
  }

  @Post('deployments/:id/invoke')
  @HttpCode(202)
  @UseGuards(AgentTokenGuard)
  async invoke(@Param('id') deploymentId: string, @Body() body: unknown, @Req() req: any) {
    if (!req.agentScopes.includes('workflow:invoke')) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Missing workflow:invoke scope' });
    }
    const parsed = invokeSchema.parse(body);

    const dep = await this.prisma.deployment.findUnique({
      where: { id: deploymentId },
      include: { version: true, account: true, bindings: { include: { agent: true } }, run: true },
    });
    if (!dep || dep.state !== 'ACTIVE' || !dep.vaultAddress) {
      throw new BadRequestException({ code: 'E_NOT_ACTIVE', message: 'Deployment is not ACTIVE' });
    }
    if (dep.version.schemaVersion === 3) {
      throw new BadRequestException({
        code: 'E_V3_USE_ACTIVATION',
        message: 'V3 workflows must be invoked through /v1/activations/:id/agent-invoke',
      });
    }
    if (dep.workspaceId !== req.agent.workspaceId) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Deployment not found' });
    }
    const proposerBinding = dep.bindings.find((b) => b.role === 'PROPOSER');
    if (!proposerBinding || proposerBinding.agentId !== req.agent.id) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Agent not bound as PROPOSER' });
    }

    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    if (BigInt(parsed.deadline) < nowSec) {
      throw new BadRequestException({ code: 'INVOCATION_EXPIRED', message: 'Invocation signature deadline expired' });
    }

    const sortedAmounts = Object.keys(parsed.amounts)
      .sort()
      .map((k) => `${k}:${parsed.amounts[k]}`)
      .join(',');
    const inputHash = keccak256(stringToHex(`${parsed.idempotencyKey}:${sortedAmounts}`));

    const expectedRequester = (proposerBinding.agent?.nativeAddress || proposerBinding.signerAddress).toLowerCase();
    const host = req?.get?.('host') ?? req?.headers?.host;
    const proto = req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http';
    const requestOrigin = host ? `${proto}://${host}` : `http://${getEnv().API_HOST}:${getEnv().API_PORT}`;
    const deploymentHash = keccak256(
      stringToHex(`${dep.chainId}:${dep.account.address}:${dep.vaultAddress}:${dep.policyHash}`)
    );

    let recoveredInvoker: Address;
    try {
      recoveredInvoker = await recoverTypedDataAddress({
        domain: {
          name: 'GovernedAgentConnector',
          version: '1',
          chainId: dep.chainId,
          salt: keccak256(toBytes(requestOrigin)),
        },
        types: {
          InvokeWorkflow: [
            { name: 'deploymentHash', type: 'bytes32' },
            { name: 'inputHash', type: 'bytes32' },
            { name: 'nonce', type: 'bytes32' },
            { name: 'deadline', type: 'uint256' },
          ],
        },
        primaryType: 'InvokeWorkflow',
        message: {
          deploymentHash,
          inputHash,
          nonce: parsed.nonce as Hex,
          deadline: BigInt(parsed.deadline),
        },
        signature: parsed.signature as Hex,
      });
    } catch {
      throw new ForbiddenException({ code: 'INVALID_INVOCATION_PROOF', message: 'Malformed invocation signature' });
    }
    if (recoveredInvoker.toLowerCase() !== expectedRequester) {
      throw new ForbiddenException({
        code: 'INVALID_INVOCATION_PROOF',
        message: `Invocation signer ${recoveredInvoker} does not match expected proposer ${expectedRequester}`,
      });
    }

    if (dep.run) {
      if (dep.run.idempotencyKey === parsed.idempotencyKey && dep.run.inputHash === inputHash) {
        return {
          ok: true,
          runId: dep.run.id,
          deploymentId: dep.id,
          chainRunId: dep.run.chainRunId,
          status: dep.run.status,
          accepted: true,
        };
      }
      throw new ConflictException({ code: 'E_RUN_EXISTS', message: 'Single run per deployment already exists' });
    }

    const vaultAbi = loadVaultAbi();
    const chainRunId = (await this.chain.publicClient.readContract({
      address: dep.vaultAddress as Address,
      abi: vaultAbi,
      functionName: 'runId',
    })) as Hex;

    const ir = dep.version.normalizedIr as any;
    const plan = dep.version.executionPlan as any;
    const actions = ir.actions as any[];

    let totalRequested = 0n;
    for (const a of actions) {
      const amtStr = parsed.amounts[a.id];
      if (!amtStr) {
        throw new BadRequestException({ code: 'E_AMOUNT', message: `Missing amount for action ${a.id}` });
      }
      const amt = BigInt(amtStr);
      if (amt <= 0n || amt > BigInt(a.maxAmount)) {
        throw new BadRequestException({ code: 'E_AMOUNT', message: `Amount for ${a.id} exceeds cap` });
      }
      totalRequested += amt;
    }
    if (totalRequested > BigInt(ir.totalBudget)) {
      throw new BadRequestException({ code: 'E_AMOUNT', message: 'Total requested exceeds policy budget' });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const run = await tx.run.create({
        data: {
          deploymentId: dep.id,
          workspaceId: dep.workspaceId,
          chainRunId,
          callerAgentId: req.agent.id,
          input: parsed.amounts,
          inputHash,
          invocationHash: sha256Hex(parsed.signature),
          idempotencyKey: parsed.idempotencyKey,
          status: 'ACTIVE',
          expiresAt: new Date(Number(ir.expiry) * 1000),
        },
      });

      const actionRunMap = new Map<string, string>();
      for (const a of actions) {
        const isRoot = BigInt(a.dependencyMask) === 0n;
        const ar = await tx.actionRun.create({
          data: {
            runId: run.id,
            actionIndex: a.index,
            actionId: a.id,
            status: isRoot ? 'READY' : 'BLOCKED',
          },
        });
        actionRunMap.set(a.id, ar.id);
        if (isRoot) {
          await tx.job.create({
            data: {
              kind: 'PREPARE_INTENT',
              resourceId: ar.id,
              dedupeKey: `prepare:${ar.id}`,
              state: 'READY',
            },
          });
        }
      }

      for (const node of plan.nodes as any[]) {
        await tx.nodeRun.create({
          data: {
            runId: run.id,
            actionRunId: node.actionId ? actionRunMap.get(node.actionId) : null,
            nodeId: node.nodeId,
            kind: node.kind,
            status: node.kind === 'trigger.agent' ? 'DONE' : 'PENDING',
          },
        });
      }

      return run;
    });

    return {
      ok: true,
      runId: created.id,
      deploymentId: dep.id,
      chainRunId: created.chainRunId,
      status: created.status,
      accepted: true,
    };
  }

  @Post('activations/:id/agent-invoke')
  @HttpCode(202)
  @UseGuards(AgentTokenGuard)
  async agentInvokeActivation(@Param('id') activationId: string, @Body() body: unknown, @Req() req: any) {
    if (!req.agentScopes.includes('workflow:invoke')) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Missing workflow:invoke scope' });
    }
    const parsed = invokeActivationSchema.parse(body);
    const activation = await this.prisma.activation.findUnique({
      where: { id: activationId },
      include: { version: { include: { workflow: true } } },
    });
    if (!activation || activation.workspaceId !== req.agent.workspaceId) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Activation not found' });
    }
    if (!activation.enabled) {
      throw new BadRequestException({ code: 'ACTIVATION_DISABLED', message: 'Activation is disabled' });
    }
    if (activation.version.protectedProfile === 'CUSTOM_GATE') {
      throw new BadRequestException({
        code: 'E_UNSUPPORTED_PROFILE',
        message: 'CUSTOM_GATE profile requires Stage E',
      });
    }

    const plan = activation.version.executionPlan as unknown as CompiledGraphPlan;
    const trig = plan.nodes.find((n) => n.id === plan.triggerNodeId);
    if (!trig || trig.kind !== 'trigger.agent') {
      throw new BadRequestException({
        code: 'INVALID_TRIGGER_KIND',
        message: 'Activation does not use trigger.agent',
      });
    }
    const allowedAgents: string[] = (trig?.config as any)?.allowedAgentIds ?? [];
    if (allowedAgents.length === 0 || !allowedAgents.includes(req.agent.id)) {
      throw new ForbiddenException({
        code: 'AGENT_SCOPE_DENIED',
        message: 'Agent is not explicitly listed in trigger.agent allowedAgentIds',
      });
    }
    const callerIdentity = `agent:${req.agent.id}`;
    const inputHash = keccak256(stringToHex(stableStringify(parsed.input)));

    let dep: any = null;
    let chainRunId: Hex | null = null;
    let requiresDeferredAuth = false;

    if (activation.version.protectedProfile === 'FINANCIAL_V1') {
      const targetDepId = parsed.deploymentId ?? activation.deploymentId;
      dep = targetDepId
        ? await this.prisma.deployment.findUnique({
            where: { id: targetDepId },
            include: { account: true, bindings: { include: { agent: true } }, run: true },
          })
        : await this.prisma.deployment.findFirst({
            where: { versionId: activation.versionId, state: 'ACTIVE' },
            include: { account: true, bindings: { include: { agent: true } }, run: true },
            orderBy: { createdAt: 'desc' },
          });
      if (!dep || dep.workspaceId !== activation.workspaceId || dep.versionId !== activation.versionId || dep.state !== 'ACTIVE' || !dep.vaultAddress) {
        throw new BadRequestException({ code: 'DEPLOYMENT_UNVERIFIED', message: 'Active verified financial deployment required' });
      }
      const proposerBinding = dep.bindings.find((b: any) => b.role === 'PROPOSER');
      if (!proposerBinding) {
        throw new BadRequestException({ code: 'MISSING_PROPOSER', message: 'Deployment missing PROPOSER binding' });
      }
      if (dep.run) {
        if (dep.run.idempotencyKey === parsed.idempotencyKey && dep.run.inputHash === inputHash) {
          return jsonSafe({ ok: true, runId: dep.run.id, status: dep.run.status, accepted: true, deduplicated: true });
        }
        throw new ConflictException({ code: 'E_RUN_EXISTS', message: 'Single run per deployment already exists' });
      }
      if (parsed.invocationProof) {
        if (BigInt(parsed.invocationProof.deadline) < BigInt(Math.floor(Date.now() / 1000))) {
          throw new BadRequestException({ code: 'INVOCATION_EXPIRED', message: 'Invocation proof expired' });
        }
        const host = req?.get?.('host') ?? req?.headers?.host;
        const proto = req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http';
        const requestOrigin = host ? `${proto}://${host}` : `http://${getEnv().API_HOST}:${getEnv().API_PORT}`;
        const deploymentHash = keccak256(stringToHex(`${dep.chainId}:${dep.account.address}:${dep.vaultAddress}:${dep.policyHash}`));
        const expectedRequester = (proposerBinding.agent?.nativeAddress || proposerBinding.signerAddress).toLowerCase();
        let recovered: Address;
        try {
          recovered = await recoverTypedDataAddress({
            domain: { name: 'GovernedAgentConnector', version: '1', chainId: dep.chainId, salt: keccak256(toBytes(requestOrigin)) },
            types: { InvokeWorkflow: [{ name: 'deploymentHash', type: 'bytes32' }, { name: 'inputHash', type: 'bytes32' }, { name: 'nonce', type: 'bytes32' }, { name: 'deadline', type: 'uint256' }] },
            primaryType: 'InvokeWorkflow',
            message: { deploymentHash, inputHash, nonce: parsed.invocationProof.nonce as Hex, deadline: BigInt(parsed.invocationProof.deadline) },
            signature: parsed.invocationProof.signature as Hex,
          });
        } catch {
          throw new ForbiddenException({ code: 'INVALID_INVOCATION_PROOF', message: 'Malformed invocation proof' });
        }
        if (recovered.toLowerCase() !== expectedRequester) {
          throw new ForbiddenException({ code: 'INVALID_INVOCATION_PROOF', message: 'Invocation signer does not match PROPOSER' });
        }
      } else {
        requiresDeferredAuth = true;
      }
      const vaultAbi = loadVaultAbi();
      chainRunId = (await this.chain.publicClient.readContract({
        address: dep.vaultAddress as Address,
        abi: vaultAbi,
        functionName: 'runId',
      })) as Hex;
    }

    const existingInv = await this.prisma.invocation.findUnique({
      where: {
        activationId_callerIdentity_idempotencyKey: {
          activationId,
          callerIdentity,
          idempotencyKey: parsed.idempotencyKey,
        },
      },
      include: { run: true },
    });
    if (existingInv) {
      if (existingInv.inputHash === inputHash) {
        return jsonSafe({
          ok: true,
          runId: existingInv.runId,
          status: existingInv.run.status,
          accepted: true,
          deduplicated: true,
        });
      }
      throw new ConflictException({
        code: 'IDP_CONFLICT',
        message: 'Idempotency key already used with different input',
      });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`agent-invoke:${activationId}:${req.agent.id}`}))`;
      await this.checkAgentInvokeRateLimit(activationId, req.agent.id, tx);
      const run = await tx.run.create({
        data: {
          workspaceId: activation.workspaceId,
          versionId: activation.versionId,
          activationId: activation.id,
          deploymentId: dep?.id ?? null,
          chainRunId,
          callerAgentId: req.agent.id,
          mode: 'LIVE',
          triggerKind: plan.triggerKind,
          initiatedBy: `agent:${req.agent.id}`,
          input: jsonSafe(parsed.input),
          inputHash,
          invocationHash: parsed.invocationProof ? sha256Hex(parsed.invocationProof.signature) : inputHash,
          idempotencyKey: parsed.idempotencyKey,
          status: requiresDeferredAuth ? 'WAITING' : 'QUEUED',
          expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
        },
      });
      await tx.invocation.create({
        data: {
          workspaceId: activation.workspaceId,
          activationId: activation.id,
          callerIdentity,
          idempotencyKey: parsed.idempotencyKey,
          inputHash,
          runId: run.id,
          mode: 'LIVE',
        },
      });
      let triggerNodeRunId: string | null = null;
      for (const node of plan.nodes) {
        const isTrigger = node.id === plan.triggerNodeId;
        const nr = await tx.nodeRun.create({
          data: {
            runId: run.id,
            nodeId: node.id,
            kind: node.kind,
            kindVersion: node.version,
            status: isTrigger ? (requiresDeferredAuth ? 'WAITING_AGENT' : 'READY') : 'PENDING',
          },
        });
        if (isTrigger) triggerNodeRunId = nr.id;
      }
      for (const edge of plan.edges) {
        await tx.edgeState.create({
          data: {
            runId: run.id,
            edgeId: edge.id,
            fromNodeId: edge.from,
            fromPort: edge.fromPort,
            toNodeId: edge.to,
            toPort: edge.toPort,
            state: 'UNKNOWN',
          },
        });
      }
      if (triggerNodeRunId && requiresDeferredAuth && dep) {
        const proposerBinding = dep.bindings.find((b: any) => b.role === 'PROPOSER');
        const deploymentHash = keccak256(stringToHex(`${dep.chainId}:${dep.account.address}:${dep.vaultAddress}:${dep.policyHash}`));
        const authInput = jsonSafe({ chainId: dep.chainId, deploymentHash, inputHash, activationId: activation.id, versionId: activation.versionId });
        await tx.agentTask.create({
          data: {
            nodeRunId: triggerNodeRunId,
            agentId: proposerBinding.agentId,
            profileId: proposerBinding.profileId,
            kind: 'AUTHORIZE_INVOCATION',
            input: authInput,
            inputHash: keccak256(stringToHex(stableStringify(authInput))),
            status: 'PENDING',
            deadline: new Date(Date.now() + 15 * 60 * 1000),
          },
        });
      } else if (triggerNodeRunId) {
        await tx.job.create({
          data: {
            kind: 'EXECUTE_V3_NODE',
            resourceId: triggerNodeRunId,
            dedupeKey: `v3:${run.id}:${plan.triggerNodeId}:1`,
            state: 'READY',
          },
        });
      }
      return run;
    });

    return jsonSafe({
      ok: true,
      runId: created.id,
      status: created.status,
      accepted: true,
    });
  }

  @Post('activations/:id/invoke')
  @HttpCode(202)
  @UseGuards(SessionGuard)
  async invokeActivation(@Param('id') activationId: string, @Body() body: unknown, @Req() req: any) {
    const parsed = invokeActivationSchema.parse(body);
    const activation = await this.prisma.activation.findUnique({
      where: { id: activationId },
      include: { version: { include: { workflow: true } } },
    });
    if (!activation) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Activation not found' });
    }
    const member = await this.prisma.membership.findUnique({
      where: { workspaceId_userId: { workspaceId: activation.workspaceId, userId: req.user.id } },
    });
    if (!member || member.status !== 'ACTIVE') {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Activation not found' });
    }
    if (!activation.enabled && parsed.mode === 'LIVE') {
      throw new BadRequestException({ code: 'ACTIVATION_DISABLED', message: 'Activation is disabled' });
    }
    if (activation.version.protectedProfile === 'CUSTOM_GATE') {
      throw new BadRequestException({
        code: 'E_UNSUPPORTED_PROFILE',
        message: 'CUSTOM_GATE profile requires Stage E',
      });
    }

    const plan = activation.version.executionPlan as unknown as CompiledGraphPlan;
    const trig = plan.nodes.find((n) => n.id === plan.triggerNodeId);
    if (parsed.mode === 'LIVE' && (!trig || (trig.kind !== 'trigger.manual' && trig.kind !== 'trigger.agent'))) {
      throw new BadRequestException({
        code: 'INVALID_TRIGGER_KIND',
        message: 'Manual invocation requires a trigger.manual or trigger.agent workflow',
      });
    }
    const callerIdentity = `user:${req.user.id}`;
    const inputHash = keccak256(stringToHex(stableStringify(parsed.input)));

    let dep: any = null;
    let chainRunId: Hex | null = null;
    let requiresDeferredAuth = false;

    if (activation.version.protectedProfile === 'FINANCIAL_V1' && parsed.mode === 'LIVE') {
      const targetDepId = parsed.deploymentId ?? activation.deploymentId;
      dep = targetDepId
        ? await this.prisma.deployment.findUnique({
            where: { id: targetDepId },
            include: { account: true, bindings: { include: { agent: true } }, run: true },
          })
        : await this.prisma.deployment.findFirst({
            where: { versionId: activation.versionId, state: 'ACTIVE' },
            include: { account: true, bindings: { include: { agent: true } }, run: true },
            orderBy: { createdAt: 'desc' },
          });
      if (!dep || dep.workspaceId !== activation.workspaceId || dep.versionId !== activation.versionId || dep.state !== 'ACTIVE' || !dep.vaultAddress) {
        throw new BadRequestException({ code: 'DEPLOYMENT_UNVERIFIED', message: 'Active verified financial deployment required' });
      }
      const proposerBinding = dep.bindings.find((b: any) => b.role === 'PROPOSER');
      if (!proposerBinding) {
        throw new BadRequestException({ code: 'MISSING_PROPOSER', message: 'Deployment missing PROPOSER binding' });
      }
      if (dep.run) {
        if (dep.run.idempotencyKey === parsed.idempotencyKey && dep.run.inputHash === inputHash) {
          return jsonSafe({ ok: true, runId: dep.run.id, status: dep.run.status, accepted: true, deduplicated: true });
        }
        throw new ConflictException({ code: 'E_RUN_EXISTS', message: 'Single run per deployment already exists' });
      }
      if (parsed.invocationProof) {
        if (BigInt(parsed.invocationProof.deadline) < BigInt(Math.floor(Date.now() / 1000))) {
          throw new BadRequestException({ code: 'INVOCATION_EXPIRED', message: 'Invocation proof expired' });
        }
        const host = req?.get?.('host') ?? req?.headers?.host;
        const proto = req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http';
        const requestOrigin = host ? `${proto}://${host}` : `http://${getEnv().API_HOST}:${getEnv().API_PORT}`;
        const deploymentHash = keccak256(stringToHex(`${dep.chainId}:${dep.account.address}:${dep.vaultAddress}:${dep.policyHash}`));
        const expectedRequester = (proposerBinding.agent?.nativeAddress || proposerBinding.signerAddress).toLowerCase();
        let recovered: Address;
        try {
          recovered = await recoverTypedDataAddress({
            domain: { name: 'GovernedAgentConnector', version: '1', chainId: dep.chainId, salt: keccak256(toBytes(requestOrigin)) },
            types: { InvokeWorkflow: [{ name: 'deploymentHash', type: 'bytes32' }, { name: 'inputHash', type: 'bytes32' }, { name: 'nonce', type: 'bytes32' }, { name: 'deadline', type: 'uint256' }] },
            primaryType: 'InvokeWorkflow',
            message: { deploymentHash, inputHash, nonce: parsed.invocationProof.nonce as Hex, deadline: BigInt(parsed.invocationProof.deadline) },
            signature: parsed.invocationProof.signature as Hex,
          });
        } catch {
          throw new ForbiddenException({ code: 'INVALID_INVOCATION_PROOF', message: 'Malformed invocation proof' });
        }
        if (recovered.toLowerCase() !== expectedRequester) {
          throw new ForbiddenException({ code: 'INVALID_INVOCATION_PROOF', message: 'Invocation signer does not match PROPOSER' });
        }
      } else {
        requiresDeferredAuth = true;
      }
      const vaultAbi = loadVaultAbi();
      chainRunId = (await this.chain.publicClient.readContract({
        address: dep.vaultAddress as Address,
        abi: vaultAbi,
        functionName: 'runId',
      })) as Hex;
    }

    const existingInv = await this.prisma.invocation.findUnique({
      where: {
        activationId_callerIdentity_idempotencyKey: {
          activationId,
          callerIdentity,
          idempotencyKey: parsed.idempotencyKey,
        },
      },
      include: { run: true },
    });
    if (existingInv) {
      if (existingInv.inputHash === inputHash) {
        return jsonSafe({
          ok: true,
          runId: existingInv.runId,
          status: existingInv.run.status,
          accepted: true,
          deduplicated: true,
        });
      }
      throw new ConflictException({
        code: 'IDP_CONFLICT',
        message: 'Idempotency key already used with different input',
      });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const run = await tx.run.create({
        data: {
          workspaceId: activation.workspaceId,
          versionId: activation.versionId,
          activationId: activation.id,
          deploymentId: dep?.id ?? null,
          chainRunId,
          mode: parsed.mode,
          triggerKind: plan.triggerKind,
          initiatedBy: req.user.walletAddress,
          input: jsonSafe(parsed.input),
          inputHash,
          invocationHash: parsed.invocationProof ? sha256Hex(parsed.invocationProof.signature) : inputHash,
          idempotencyKey: parsed.idempotencyKey,
          status: requiresDeferredAuth ? 'WAITING' : 'QUEUED',
          expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
        },
      });

      await tx.invocation.create({
        data: {
          workspaceId: activation.workspaceId,
          activationId: activation.id,
          callerIdentity,
          idempotencyKey: parsed.idempotencyKey,
          inputHash,
          runId: run.id,
          mode: parsed.mode,
        },
      });

      let triggerNodeRunId: string | null = null;
      for (const node of plan.nodes) {
        const isTrigger = node.id === plan.triggerNodeId;
        const nr = await tx.nodeRun.create({
          data: {
            runId: run.id,
            nodeId: node.id,
            kind: node.kind,
            kindVersion: node.version,
            status: isTrigger ? (requiresDeferredAuth ? 'WAITING_AGENT' : 'READY') : 'PENDING',
          },
        });
        if (isTrigger) triggerNodeRunId = nr.id;
      }

      for (const edge of plan.edges) {
        await tx.edgeState.create({
          data: {
            runId: run.id,
            edgeId: edge.id,
            fromNodeId: edge.from,
            fromPort: edge.fromPort,
            toNodeId: edge.to,
            toPort: edge.toPort,
            state: 'UNKNOWN',
          },
        });
      }

      if (triggerNodeRunId && requiresDeferredAuth && dep) {
        const proposerBinding = dep.bindings.find((b: any) => b.role === 'PROPOSER');
        const deploymentHash = keccak256(stringToHex(`${dep.chainId}:${dep.account.address}:${dep.vaultAddress}:${dep.policyHash}`));
        const authInput = jsonSafe({ chainId: dep.chainId, deploymentHash, inputHash, activationId: activation.id, versionId: activation.versionId });
        await tx.agentTask.create({
          data: {
            nodeRunId: triggerNodeRunId,
            agentId: proposerBinding.agentId,
            profileId: proposerBinding.profileId,
            kind: 'AUTHORIZE_INVOCATION',
            input: authInput,
            inputHash: keccak256(stringToHex(stableStringify(authInput))),
            status: 'PENDING',
            deadline: new Date(Date.now() + 15 * 60 * 1000),
          },
        });
      } else if (triggerNodeRunId) {
        await tx.job.create({
          data: {
            kind: 'EXECUTE_V3_NODE',
            resourceId: triggerNodeRunId,
            dedupeKey: `v3:${run.id}:${plan.triggerNodeId}:1`,
            state: 'READY',
          },
        });
      }

      return run;
    });

    return jsonSafe({
      ok: true,
      runId: created.id,
      status: created.status,
      accepted: true,
    });
  }

  @Get('runs')
  @UseGuards(SessionGuard)
  async listRuns(
    @Query('workspaceId') workspaceId: string,
    @Query('workflowId') workflowId: string | undefined,
    @Query('status') status: string | undefined,
    @Req() req: any
  ) {
    const member = await this.prisma.membership.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: req.user.id } },
    });
    if (!member || member.status !== 'ACTIVE') {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workspace not found' });
    }
    const runs = await this.prisma.run.findMany({
      where: {
        workspaceId,
        ...(status ? { status } : {}),
        ...(workflowId
          ? {
              OR: [
                { version: { workflowId } },
                { deployment: { version: { workflowId } } },
              ],
            }
          : {}),
      },
      include: {
        version: { include: { workflow: { select: { id: true, name: true, slug: true } } } },
        deployment: { include: { version: { include: { workflow: { select: { id: true, name: true, slug: true } } } } } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return jsonSafe({ runs });
  }

  @Get('public/workflows')
  async listPublicWorkflows() {
    const workflows = await this.prisma.workflow.findMany({
      where: { isPublic: true, archivedAt: null },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        name: true,
        description: true,
        updatedAt: true,
        versions: {
          orderBy: { versionNo: 'desc' },
          select: {
            id: true,
            versionNo: true,
            protectedProfile: true,
            runs: {
              orderBy: { createdAt: 'desc' },
              take: 20,
              select: { id: true, mode: true, status: true, triggerKind: true, createdAt: true },
            },
          },
        },
      },
    });
    return jsonSafe({ workflows });
  }

  @Get('runs/:id')
  async getRun(@Param('id') id: string) {
    const run = await this.prisma.run.findUnique({
      where: { id },
      include: {
        version: { include: { workflow: true } },
        deployment: { include: { version: { include: { workflow: true } }, account: true } },
        actionRuns: {
          orderBy: { actionIndex: 'asc' },
          include: {
            intents: {
              include: {
                riskReview: true,
                approvals: true,
              },
            },
            nativeOperations: { include: { txAttempts: true } },
          },
        },
        nodeRuns: {
          include: {
            nodeAttempts: { orderBy: { attemptNo: 'asc' } },
            agentTasks: {
              select: {
                id: true,
                kind: true,
                status: true,
                failureCode: true,
                generation: true,
                deadline: true,
                agentId: true,
                createdAt: true,
                updatedAt: true,
              },
              orderBy: { createdAt: 'asc' },
            },
          },
        },
        edgeStates: true,
      },
    });
    if (!run) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Run not found' });
    const intentIds = run.actionRuns.flatMap((ar) => ar.intents.map((i) => i.id));
    const signingSessions =
      intentIds.length > 0
        ? await this.prisma.signingSession.findMany({
            where: { intentId: { in: intentIds } },
            select: {
              id: true,
              intentId: true,
              signerProfileId: true,
              status: true,
              attemptNo: true,
              keyEpoch: true,
              deadline: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'asc' },
          })
        : [];
    const enrichedRun = {
      ...run,
      actionRuns: run.actionRuns.map((ar) => ({
        ...ar,
        intents: ar.intents.map((it) => ({
          ...it,
          signingSessions: signingSessions.filter((s) => s.intentId === it.id),
        })),
      })),
    };
    return jsonSafe({ run: enrichedRun });
  }

  @Post('runs/:id/cancel')
  @UseGuards(SessionGuard)
  async cancelRun(@Param('id') id: string, @Req() req: any) {
    const run = await this.prisma.run.findUnique({ where: { id } });
    if (!run) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Run not found' });
    const member = await this.prisma.membership.findUnique({
      where: { workspaceId_userId: { workspaceId: run.workspaceId, userId: req.user.id } },
    });
    if (!member || member.status !== 'ACTIVE') {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Run not found' });
    }
    const res = await this.runs.cancelV3Run(id);
    return jsonSafe(res);
  }

  @Post('runs/:id/retry')
  @UseGuards(SessionGuard)
  async retryRunNode(@Param('id') id: string, @Body() body: { nodeId: string }, @Req() req: any) {
    const run = await this.prisma.run.findUnique({ where: { id } });
    if (!run) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Run not found' });
    const member = await this.prisma.membership.findUnique({
      where: { workspaceId_userId: { workspaceId: run.workspaceId, userId: req.user.id } },
    });
    if (!member || member.status !== 'ACTIVE') {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Run not found' });
    }
    const res = await this.runs.retryV3Node(id, String(body?.nodeId ?? ''));
    if (!res.ok) {
      throw new BadRequestException({ code: res.code, message: res.message });
    }
    return jsonSafe(res);
  }

  @Post('runs/test-node')
  @UseGuards(SessionGuard)
  async testNode(
    @Body()
    body: {
      workspaceId: string;
      node: { id: string; kind: string; version?: number; config: Record<string, any> };
      upstreamOutputs?: Record<string, Record<string, Json>>;
      triggerInput?: Json;
    },
    @Req() req: any
  ) {
    const member = await this.prisma.membership.findUnique({
      where: { workspaceId_userId: { workspaceId: body.workspaceId, userId: req.user.id } },
    });
    if (!member || member.status !== 'ACTIVE') {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workspace not found' });
    }
    const outcome = await this.runs.testV3Node(
      body.workspaceId,
      body.node,
      body.upstreamOutputs ?? {},
      body.triggerInput ?? {}
    );
    return jsonSafe({ previewOnly: true, outcome });
  }

  @Post('tasks/:id/complete')
  @UseGuards(AgentTokenGuard)
  async completeTask(
    @Param('id') id: string,
    @Body() body: { generation: number; attemptToken: string; inputHash: string; result: Record<string, any> },
    @Req() req: any
  ) {
    const task = await this.prisma.agentTask.findUnique({
      where: { id },
      include: {
        nodeRun: {
          include: {
            actionRun: {
              include: {
                intents: true,
                run: {
                  include: {
                    deployment: { include: { version: true, account: true, bindings: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!task || task.agentId !== req.agent.id) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'Task not found' });
    }
    if (task.status !== 'LEASED' || task.generation !== body.generation || task.attemptTokenHash !== sha256Hex(body.attemptToken)) {
      throw new ConflictException({ code: 'TASK_STALE_LEASE', message: 'Invalid or stale task lease' });
    }
    const now = new Date();
    if (task.leaseUntil && task.leaseUntil < now) {
      throw new ConflictException({ code: 'TASK_LEASE_EXPIRED', message: 'Task lease has expired' });
    }
    if (task.deadline < now) {
      throw new ConflictException({ code: 'TASK_EXPIRED', message: 'Task deadline has passed' });
    }

    const completeScope = `task:complete/${task.kind}`;
    if (!req.agentScopes.includes(completeScope)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: `Missing scope ${completeScope}` });
    }

    if (task.kind === 'AUTHORIZE_INVOCATION') {
      const taskInput = (task.input as Record<string, any>) ?? {};
      const res = body.result ?? {};
      if (!res.signature || !res.nonce || !res.deadline) {
        throw new BadRequestException({ code: 'INVALID_INVOCATION_PROOF', message: 'nonce, deadline, and signature are required' });
      }
      if (BigInt(res.deadline) < BigInt(Math.floor(Date.now() / 1000))) {
        throw new BadRequestException({ code: 'INVOCATION_EXPIRED', message: 'Invocation proof expired' });
      }
      const nrRun = await this.prisma.run.findUnique({
        where: { id: task.nodeRun.runId },
        include: { deployment: { include: { bindings: { include: { agent: true } } } } },
      });
      const proposerBinding = nrRun?.deployment?.bindings.find((b) => b.role === 'PROPOSER');
      if (!proposerBinding) {
        throw new BadRequestException({ code: 'MISSING_PROPOSER', message: 'Missing PROPOSER binding' });
      }
      const host = req?.get?.('host') ?? req?.headers?.host;
      const proto = req?.headers?.['x-forwarded-proto'] || req?.protocol || 'http';
      const requestOrigin = host ? `${proto}://${host}` : `http://${getEnv().API_HOST}:${getEnv().API_PORT}`;
      const expectedRequester = (proposerBinding.agent?.nativeAddress || proposerBinding.signerAddress).toLowerCase();
      const recovered = await recoverTypedDataAddress({
        domain: { name: 'GovernedAgentConnector', version: '1', chainId: Number(taskInput.chainId ?? getEnv().CHAIN_ID), salt: keccak256(toBytes(requestOrigin)) },
        types: { InvokeWorkflow: [{ name: 'deploymentHash', type: 'bytes32' }, { name: 'inputHash', type: 'bytes32' }, { name: 'nonce', type: 'bytes32' }, { name: 'deadline', type: 'uint256' }] },
        primaryType: 'InvokeWorkflow',
        message: {
          deploymentHash: taskInput.deploymentHash as Hex,
          inputHash: taskInput.inputHash as Hex,
          nonce: res.nonce as Hex,
          deadline: BigInt(res.deadline),
        },
        signature: res.signature as Hex,
      });
      if (recovered.toLowerCase() !== expectedRequester) {
        throw new ForbiddenException({ code: 'INVALID_INVOCATION_PROOF', message: 'Recovered signer does not match PROPOSER' });
      }
      await this.prisma.agentTask.update({
        where: { id },
        data: { status: 'COMPLETED', resultHash: sha256Hex(res.signature) },
      });
      await this.runs.completeV3NodeAndAdvance(task.nodeRunId, {
        input: (nrRun?.input ?? {}) as Json,
        invocation: {
          kind: nrRun?.triggerKind === 'trigger.blockchainEvent' ? 'blockchainEvent' : 'manual',
          runId: task.nodeRunId,
          authorizedBy: recovered.toLowerCase(),
          receivedAt: new Date().toISOString(),
        },
      });
      return { ok: true, status: 'COMPLETED' };
    }

    if (task.kind === 'CONNECTION_TEST') {
      await this.prisma.agentTask.update({ where: { id }, data: { status: 'COMPLETED' } });
      return { ok: true };
    }

    if (task.kind === 'EXECUTE_AGENT_TASK' || task.kind === 'PROPOSE_ACTION') {
      const taskInput = (task.input as Record<string, any>) ?? {};
      const maxBytes = Number(taskInput.maxOutputBytes ?? 16384);
      const serialized = JSON.stringify(body.result ?? {});
      if (Buffer.byteLength(serialized, 'utf8') > maxBytes) {
        throw new BadRequestException({
          code: 'OUTPUT_TOO_LARGE',
          message: `Task output exceeds maxOutputBytes (${maxBytes})`,
        });
      }
      if (taskInput.outputSchema) {
        const schemaCheck = validateRestrictedSchema(taskInput.outputSchema as Json, body.result);
        if (!schemaCheck.ok) {
          throw new BadRequestException({
            code: 'OUTPUT_SCHEMA_MISMATCH',
            message: schemaCheck.errors.join('; '),
          });
        }
      }
      if (task.kind === 'PROPOSE_ACTION') {
        const proposed = BigInt(String(body.result?.amountBaseUnits ?? '0'));
        const maxCap = BigInt(String(taskInput.maxAmountBaseUnits ?? '0'));
        if (proposed <= 0n || proposed > maxCap) {
          throw new BadRequestException({
            code: 'PROPOSAL_CAP_EXCEEDED',
            message: `Proposed amount ${proposed} exceeds maxAmountBaseUnits ${maxCap}`,
          });
        }
      }
      const resultHash = keccak256(stringToHex(stableStringify(body.result ?? {})));
      await this.prisma.agentTask.update({
        where: { id },
        data: {
          status: 'COMPLETED',
          resultHash,
          resultRef: jsonSafe(body.result),
        },
      });
      await this.runs.completeV3AgentTask(task.nodeRunId, body.result as Json);
      return { ok: true, status: 'COMPLETED', resultHash };
    }

    const env = getEnv();
    const ar = task.nodeRun.actionRun!;
    const dep = ar.run.deployment!;
    const vaultAddr = dep.vaultAddress as Address;
    const intentRec = ar.intents[0];

    if (task.kind === 'SIGN_INTENT') {
      const sig = body.result.signature as Hex;
      const fields = intentRec.typedFields as any;
      const recovered = (
        await recoverTypedDataAddress({
          domain: buildVaultDomain(dep.chainId, vaultAddr),
          types: INTENT_EIP712_TYPES,
          primaryType: 'Intent',
          message: {
            policyHash: fields.policyHash,
            runId: fields.runId,
            actionIndex: Number(fields.actionIndex),
            account: fields.account,
            token: fields.token,
            recipient: fields.recipient,
            amount: BigInt(fields.amount),
            deadline: BigInt(fields.deadline),
          },
          signature: sig,
        })
      ).toLowerCase();

      if (recovered !== intentRec.proposerAddress.toLowerCase()) {
        throw new ForbiddenException({ code: 'WRONG_SIGNER', message: 'Recovered proposer signature mismatch' });
      }

      const riskBinding = dep.bindings.find((b) => b.role === 'RISK_REVIEWER');
      if (!riskBinding) throw new BadRequestException({ code: 'MISSING_RISK', message: 'Missing RISK_REVIEWER binding' });

      const riskNode = await this.prisma.nodeRun.findUnique({
        where: { runId_nodeId: { runId: ar.runId, nodeId: `${ar.actionId}/agent.riskReview` } },
      });
      if (!riskNode) throw new Error('Missing risk NodeRun');

      const riskInput = jsonSafe({
        chainId: dep.chainId,
        vaultAddress: vaultAddr,
        actionId: ar.actionId,
        intent: fields,
        intentHash: intentRec.intentHash,
        deadline: fields.deadline,
      });

      const cipher = encryptEnvelope(sig, env.PAYLOAD_ENCRYPTION_KEY, `${dep.workspaceId}:${intentRec.id}:intent_sig:v1`);
      await this.prisma.$transaction(async (tx) => {
        await tx.agentTask.update({ where: { id }, data: { status: 'COMPLETED' } });
        await tx.nodeRun.update({ where: { id: task.nodeRunId }, data: { status: 'DONE', endedAt: new Date() } });
        await tx.intent.update({ where: { id: intentRec.id }, data: { proposerSigCiphertext: cipher, state: 'SIGNED' } });
        await tx.actionRun.update({ where: { id: ar.id }, data: { status: 'WAITING_RISK' } });
        await tx.nodeRun.update({ where: { id: riskNode.id }, data: { status: 'WAITING', startedAt: new Date() } });
        await tx.agentTask.create({
          data: {
            nodeRunId: riskNode.id,
            agentId: riskBinding.agentId,
            profileId: riskBinding.profileId,
            kind: 'EVALUATE_RISK',
            input: riskInput,
            inputHash: keccak256(stringToHex(JSON.stringify(riskInput))),
            status: 'PENDING',
            deadline: intentRec.deadline,
          },
        });
      });

      await this.runs.refreshRunStatus(ar.runId);
      return { ok: true, nextState: 'WAITING_RISK' };
    }

    if (task.kind === 'EVALUATE_RISK') {
      const decision = body.result.decision as 'approve' | 'deny';
      const reason = String(body.result.reason ?? '');
      const policy = dep.version.policy as any;

      if (decision === 'deny') {
        await this.prisma.$transaction(async (tx) => {
          await tx.agentTask.update({ where: { id }, data: { status: 'COMPLETED' } });
          await tx.nodeRun.update({ where: { id: task.nodeRunId }, data: { status: 'FAILED', endedAt: new Date(), errorCode: 'RISK_DENIED' } });
          await tx.riskReview.create({
            data: {
              intentId: intentRec.id,
              agentTaskId: id,
              decision: 'DENY',
              rationale: reason,
              evidenceHash: keccak256(stringToHex(reason)),
              deadline: intentRec.deadline,
              resultHash: keccak256(stringToHex(`deny:${reason}`)),
            },
          });
          await tx.actionRun.update({ where: { id: ar.id }, data: { status: 'DENIED' } });
        });
        await this.runs.refreshRunStatus(ar.runId);
        const parentV3 = await this.prisma.nodeRun.findFirst({
          where: { actionRunId: ar.id, kind: 'chain.protectedPayment' },
        });
        if (parentV3) {
          await this.runs.failV3Node(parentV3.id, ar.runId, parentV3.nodeId, parentV3.attempts || 1, 0n, parentV3.inputRef ?? {}, 'RISK_DENIED', reason);
        }
        return { ok: true, nextState: 'DENIED' };
      }

      const sig = body.result.signature as Hex;
      const evidenceHash = body.result.evidenceHash as Hex;
      const deadline = BigInt(body.result.deadline);
      const recovered = (
        await recoverTypedDataAddress({
          domain: buildVaultDomain(dep.chainId, vaultAddr),
          types: RISK_APPROVAL_EIP712_TYPES,
          primaryType: 'RiskApproval',
          message: {
            intentHash: intentRec.intentHash as Hex,
            allowed: true,
            deadline,
            evidenceHash,
          },
          signature: sig,
        })
      ).toLowerCase();

      if (recovered !== String(policy.riskSigner).toLowerCase()) {
        throw new ForbiddenException({ code: 'WRONG_SIGNER', message: 'Recovered risk signer mismatch' });
      }

      const appApprovalNode = await this.prisma.nodeRun.findUnique({
        where: { runId_nodeId: { runId: ar.runId, nodeId: `${ar.actionId}/approval.intent` } },
      });
      if (!appApprovalNode) throw new Error('Missing approval.intent NodeRun');

      const approvalId = crypto.randomUUID();
      const cipher = encryptEnvelope(
        JSON.stringify({ evidenceHash, deadline: deadline.toString(), signature: sig }),
        env.PAYLOAD_ENCRYPTION_KEY,
        `${dep.workspaceId}:${intentRec.id}:risk_sig:v1`
      );

      await this.prisma.$transaction(async (tx) => {
        await tx.agentTask.update({ where: { id }, data: { status: 'COMPLETED' } });
        await tx.nodeRun.update({ where: { id: task.nodeRunId }, data: { status: 'DONE', endedAt: new Date() } });
        await tx.riskReview.create({
          data: {
            intentId: intentRec.id,
            agentTaskId: id,
            decision: 'APPROVE',
            rationale: reason,
            evidenceHash,
            deadline: new Date(Number(deadline) * 1000),
            signatureCiphertext: cipher,
            recoveredAddress: recovered,
            resultHash: keccak256(stringToHex(`approve:${evidenceHash}`)),
          },
        });
        await tx.actionRun.update({ where: { id: ar.id }, data: { status: 'WAITING_H_INTENT' } });
        await tx.nodeRun.update({ where: { id: appApprovalNode.id }, data: { status: 'WAITING', startedAt: new Date() } });
        await tx.approval.create({
          data: {
            id: approvalId,
            intentId: intentRec.id,
            kind: 'APPLICATION',
            expectedSigner: String(policy.humanApprover).toLowerCase(),
            typedData: jsonSafe({
              domain: buildVaultDomain(dep.chainId, vaultAddr),
              types: HUMAN_APPROVAL_EIP712_TYPES,
              primaryType: 'HumanApproval',
              message: { intentHash: intentRec.intentHash, deadline: deadline.toString() },
            }),
            digest: intentRec.intentHash,
            deadline: new Date(Number(deadline) * 1000),
            status: 'PENDING',
          },
        });
      });

      await this.runs.refreshRunStatus(ar.runId);
      await this.notifications
        .enqueueWorkspaceEvent({
          workspaceId: dep.workspaceId,
          eventType: 'APPROVAL_REQUIRED',
          payload: {
            runId: ar.runId,
            approvalId,
            stage: 'APPLICATION',
            recipient: (intentRec.typedFields as any)?.recipient,
            amount: (intentRec.typedFields as any)?.amount,
          },
          dedupeKey: `approval:${approvalId}`,
        })
        .catch(() => undefined);
      return { ok: true, nextState: 'WAITING_H_INTENT', approvalId };
    }

    if (task.kind === 'CREATE_NATIVE_REQUEST') {
      const txHash = body.result.txHash as Hex;
      const nativeId = BigInt(body.result.nativeId);
      const acctAddr = dep.account.address as Address;

      const rec = await readRequest(
        this.chain.publicClient,
        baseSepolia,
        acctAddr,
        nativeId,
        dep.account.owner as Address
      );
      if (rec.params.target.toLowerCase() !== vaultAddr.toLowerCase()) {
        throw new BadRequestException({ code: 'NATIVE_REQUEST_MISMATCH', message: 'Target mismatch on-chain' });
      }

      const policy = dep.version.policy as any;
      const humanAddr = String(policy.humanApprover).toLowerCase() as Address;
      const prep = await buildApproval(this.chain.publicClient, baseSepolia, acctAddr, nativeId, humanAddr);

      const nativeOp = await this.prisma.nativeOperation.findFirst({
        where: { actionRunId: ar.id, attemptNo: 1 },
      });
      if (!nativeOp) throw new Error('Missing NativeOperation');

      const nativeApprovalNode = await this.prisma.nodeRun.findUnique({
        where: { runId_nodeId: { runId: ar.runId, nodeId: `${ar.actionId}/approval.native` } },
      });
      if (!nativeApprovalNode) throw new Error('Missing approval.native NodeRun');

      await this.prisma.$transaction(async (tx) => {
        await tx.agentTask.update({ where: { id }, data: { status: 'COMPLETED' } });
        await tx.nodeRun.update({ where: { id: task.nodeRunId }, data: { status: 'DONE', endedAt: new Date() } });
        await tx.nativeOperation.update({
          where: { id: nativeOp.id },
          data: { nativeId: nativeId.toString(), requestTx: txHash.toLowerCase(), status: 'REQUESTED' },
        });
        await tx.actionRun.update({ where: { id: ar.id }, data: { status: 'WAITING_H_NATIVE' } });
        await tx.nodeRun.update({ where: { id: nativeApprovalNode.id }, data: { status: 'WAITING', startedAt: new Date() } });
        await tx.approval.create({
          data: {
            intentId: intentRec.id,
            kind: 'NATIVE',
            expectedSigner: humanAddr,
            nativeOperationId: nativeOp.id,
            typedData: jsonSafe(prep.typedData),
            digest: prep.unsignedMetaTx.message,
            nonce: prep.unsignedMetaTx.params.nonce.toString(),
            deadline: new Date(Number(prep.unsignedMetaTx.params.deadline) * 1000),
            status: 'PENDING',
          },
        });
      });

      await this.runs.refreshRunStatus(ar.runId);
      await this.notifications
        .enqueueWorkspaceEvent({
          workspaceId: dep.workspaceId,
          eventType: 'APPROVAL_REQUIRED',
          payload: {
            runId: ar.runId,
            approvalId: nativeOp.id,
            stage: 'NATIVE',
            nativeId: nativeId.toString(),
          },
          dedupeKey: `approval:native:${nativeOp.id}`,
        })
        .catch(() => undefined);
      return { ok: true, nextState: 'WAITING_H_NATIVE', nativeId: nativeId.toString() };
    }

    throw new BadRequestException({ code: 'UNSUPPORTED_TASK', message: `Unsupported task kind ${task.kind}` });
  }

  @Post('tasks/:id/fail')
  @UseGuards(AgentTokenGuard)
  async failTask(
    @Param('id') id: string,
    @Body() body: { generation: number; attemptToken: string; failureCode: string; message: string },
    @Req() req: any
  ) {
    const task = await this.prisma.agentTask.findUnique({
      where: { id },
      include: { nodeRun: true },
    });
    if (
      !task ||
      task.agentId !== req.agent.id ||
      task.status !== 'LEASED' ||
      task.generation !== body.generation ||
      task.attemptTokenHash !== sha256Hex(body.attemptToken)
    ) {
      throw new ConflictException({ code: 'TASK_STALE_LEASE', message: 'Invalid or stale task lease' });
    }
    await this.prisma.agentTask.update({
      where: { id },
      data: { status: 'FAILED', failureCode: body.failureCode },
    });
    if (task.kind === 'EXECUTE_AGENT_TASK' || task.kind === 'PROPOSE_ACTION') {
      await this.runs.failV3Node(
        task.nodeRunId,
        task.nodeRun.runId,
        task.nodeRun.nodeId,
        task.nodeRun.attempts || 1,
        0n,
        task.input,
        body.failureCode,
        body.message
      );
    }
    return { ok: true };
  }

  // ==================== Human Approvals ====================

  @Get('approvals')
  @UseGuards(SessionGuard)
  async listApprovals(@Query('workspaceId') workspaceId: string, @Req() req: any) {
    const wallet = req.user.walletAddress.toLowerCase();
    const approvals = await this.prisma.approval.findMany({
      where: {
        expectedSigner: wallet,
        intent: { actionRun: { run: { workspaceId } } },
      },
      include: {
        intent: {
          include: {
            riskReview: true,
            actionRun: { include: { run: { include: { deployment: { include: { version: { include: { workflow: true } } } } } } } },
          },
        },
      },
      orderBy: { preparedAt: 'desc' },
    });
    return jsonSafe({ approvals });
  }

  @Get('approvals/:id')
  @UseGuards(SessionGuard)
  async getApproval(@Param('id') id: string, @Req() req: any) {
    const approval = await this.prisma.approval.findUnique({
      where: { id },
      include: {
        intent: {
          include: {
            riskReview: true,
            actionRun: {
              include: {
                nativeOperations: true,
                run: { include: { deployment: { include: { version: { include: { workflow: true } }, account: true } } } },
              },
            },
          },
        },
      },
    });
    if (!approval) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Approval not found' });
    if (approval.expectedSigner !== req.user.walletAddress.toLowerCase()) {
      throw new ForbiddenException({ code: 'WRONG_SIGNER', message: 'Only expected human signer can review' });
    }
    return jsonSafe({ approval });
  }

  @Post('approvals/:id/prepare-signature')
  @UseGuards(SessionGuard)
  async prepareSignature(@Param('id') id: string, @Req() req: any) {
    const approval = await this.prisma.approval.findUnique({
      where: { id },
      include: {
        intent: {
          include: {
            actionRun: {
              include: {
                nativeOperations: true,
                run: { include: { deployment: { include: { account: true } } } },
              },
            },
          },
        },
      },
    });
    if (!approval || approval.status !== 'PENDING') {
      throw new BadRequestException({ code: 'E_APPROVAL', message: 'Approval not pending' });
    }
    if (approval.deadline.getTime() < Date.now()) {
      await this.prisma.approval.update({ where: { id }, data: { status: 'EXPIRED' } });
      throw new ConflictException({ code: 'APPROVAL_EXPIRED', message: 'Approval deadline has expired' });
    }
    if (approval.expectedSigner !== req.user.walletAddress.toLowerCase()) {
      throw new ForbiddenException({ code: 'WRONG_SIGNER', message: 'Wrong wallet' });
    }

    if (approval.kind === 'NATIVE') {
      const dep = approval.intent.actionRun.run.deployment!;
      const nativeOp = approval.intent.actionRun.nativeOperations[0];
      const prep = await buildApproval(
        this.chain.publicClient,
        baseSepolia,
        dep.account.address as Address,
        BigInt(nativeOp.nativeId!.toString()),
        approval.expectedSigner as Address
      );
      await this.prisma.approval.update({
        where: { id },
        data: {
          typedData: jsonSafe(prep.typedData),
          digest: prep.unsignedMetaTx.message,
          nonce: prep.unsignedMetaTx.params.nonce.toString(),
          deadline: new Date(Number(prep.unsignedMetaTx.params.deadline) * 1000),
        },
      });
      return jsonSafe({ typedData: prep.typedData, unsignedMetaTx: prep.unsignedMetaTx });
    }

    return jsonSafe({ typedData: approval.typedData });
  }

  @Post('approvals/:id/signature')
  @UseGuards(SessionGuard)
  async submitHumanSignature(
    @Param('id') id: string,
    @Body() body: { signature: string; unsignedMetaTx?: any },
    @Req() req: any
  ) {
    const approval = await this.prisma.approval.findUnique({
      where: { id },
      include: {
        intent: {
          include: {
            riskReview: true,
            actionRun: {
              include: {
                nativeOperations: true,
                run: {
                  include: {
                    deployment: { include: { version: true, account: true, bindings: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!approval || approval.status !== 'PENDING') {
      throw new BadRequestException({ code: 'E_APPROVAL', message: 'Approval not pending' });
    }
    if (approval.deadline.getTime() < Date.now()) {
      await this.prisma.approval.update({ where: { id }, data: { status: 'EXPIRED' } });
      throw new ConflictException({ code: 'APPROVAL_EXPIRED', message: 'Approval deadline has expired' });
    }
    if (approval.expectedSigner !== req.user.walletAddress.toLowerCase()) {
      throw new ForbiddenException({ code: 'WRONG_SIGNER', message: 'Wrong human wallet' });
    }

    const env = getEnv();
    const ar = approval.intent.actionRun;
    const dep = ar.run.deployment!;
    const sig = body.signature as Hex;

    if (approval.kind === 'APPLICATION') {
      const td = approval.typedData as any;
      const recovered = (
        await recoverTypedDataAddress({
          domain: td.domain,
          types: td.types,
          primaryType: td.primaryType,
          message: {
            intentHash: td.message.intentHash,
            deadline: BigInt(td.message.deadline),
          },
          signature: sig,
        })
      ).toLowerCase();

      if (recovered !== approval.expectedSigner) {
        throw new ForbiddenException({ code: 'WRONG_SIGNER', message: 'Human signature verification failed' });
      }

      const proposerSig = decryptEnvelope(
        approval.intent.proposerSigCiphertext!,
        env.PAYLOAD_ENCRYPTION_KEY,
        `${dep.workspaceId}:${approval.intent.id}:intent_sig:v1`
      ) as Hex;
      const riskRaw = JSON.parse(
        decryptEnvelope(
          approval.intent.riskReview!.signatureCiphertext!,
          env.PAYLOAD_ENCRYPTION_KEY,
          `${dep.workspaceId}:${approval.intent.id}:risk_sig:v1`
        )
      );

      const vaultAbi = loadVaultAbi();
      const fields = approval.intent.typedFields as any;
      const calldata = encodeFunctionData({
        abi: vaultAbi,
        functionName: 'settle',
        args: [
          {
            policyHash: fields.policyHash,
            runId: fields.runId,
            actionIndex: Number(fields.actionIndex),
            account: fields.account,
            token: fields.token,
            recipient: fields.recipient,
            amount: BigInt(fields.amount),
            deadline: BigInt(fields.deadline),
          },
          proposerSig,
          {
            intentHash: approval.intent.intentHash as Hex,
            allowed: true,
            deadline: BigInt(riskRaw.deadline),
            evidenceHash: riskRaw.evidenceHash as Hex,
          },
          riskRaw.signature as Hex,
          {
            intentHash: approval.intent.intentHash as Hex,
            deadline: BigInt(td.message.deadline),
          },
          sig,
        ],
      });
      const execParams = ('0x' + calldata.slice(10)) as Hex;
      const settleSig =
        'settle((bytes32,bytes32,uint8,address,address,address,uint256,uint256),bytes,(bytes32,bool,uint256,bytes32),bytes,(bytes32,uint256),bytes)';
      const settleSel = toFunctionSelector(settleSig);
      const settleOp = keccak256(toBytes('VAULT_SETTLE'));

      const proposerBinding = dep.bindings.find((b) => b.role === 'PROPOSER')!;
      const reqNode = await this.prisma.nodeRun.findUnique({
        where: { runId_nodeId: { runId: ar.runId, nodeId: `${ar.actionId}/blox.request` } },
      });
      const appNode = await this.prisma.nodeRun.findUnique({
        where: { runId_nodeId: { runId: ar.runId, nodeId: `${ar.actionId}/approval.intent` } },
      });

      const frozenCall = {
        account: dep.account.address,
        target: dep.vaultAddress,
        value: '0',
        selector: settleSel,
        params: execParams,
        gasLimit: '500000',
        operationType: settleOp,
      };
      const nativeOpId = crypto.randomUUID();
      const frozenCipher = encryptEnvelope(
        JSON.stringify(frozenCall),
        env.PAYLOAD_ENCRYPTION_KEY,
        `${dep.workspaceId}:${nativeOpId}:frozen_call:v1`
      );
      const sigCipher = encryptEnvelope(
        sig,
        env.PAYLOAD_ENCRYPTION_KEY,
        `${dep.workspaceId}:${approval.id}:app_approval:v1`
      );

      await this.prisma.$transaction(async (tx) => {
        await tx.approval.update({
          where: { id },
          data: { status: 'SIGNED', signedAt: new Date(), signatureCiphertext: sigCipher },
        });
        if (appNode) await tx.nodeRun.update({ where: { id: appNode.id }, data: { status: 'DONE', endedAt: new Date() } });
        await tx.nativeOperation.create({
          data: {
            id: nativeOpId,
            actionRunId: ar.id,
            intentId: approval.intent.id,
            accountId: dep.accountId,
            target: dep.vaultAddress!,
            selector: settleSel,
            calldataHash: keccak256(execParams),
            frozenCallCiphertext: frozenCipher,
            status: 'PREPARED',
            attemptNo: 1,
          },
        });
        await tx.actionRun.update({ where: { id: ar.id }, data: { status: 'WAITING_NATIVE_REQUEST' } });
        if (reqNode) {
          await tx.nodeRun.update({ where: { id: reqNode.id }, data: { status: 'WAITING', startedAt: new Date() } });
          await tx.agentTask.create({
            data: {
              nodeRunId: reqNode.id,
              agentId: proposerBinding.agentId,
              profileId: proposerBinding.profileId,
              kind: 'CREATE_NATIVE_REQUEST',
              input: frozenCall,
              inputHash: keccak256(stringToHex(JSON.stringify(frozenCall))),
              status: 'PENDING',
              deadline: approval.intent.deadline,
            },
          });
        }
      });

      await this.runs.refreshRunStatus(ar.runId);
      return { ok: true, nextState: 'WAITING_NATIVE_REQUEST' };
    }

    // NATIVE approval
    if (!body.unsignedMetaTx) {
      throw new BadRequestException({ code: 'E_APPROVAL', message: 'unsignedMetaTx required for NATIVE approval' });
    }
    const td = approval.typedData as any;
    const recovered = (
      await recoverTypedDataAddress({
        domain: td.domain,
        types: td.types,
        primaryType: td.primaryType,
        message: td.message,
        signature: sig,
      })
    ).toLowerCase();
    if (recovered !== approval.expectedSigner) {
      throw new ForbiddenException({ code: 'WRONG_SIGNER', message: 'Native EIP-712 signature mismatch' });
    }

    const signedMetaTx = { ...body.unsignedMetaTx, signature: sig };
    const sigCipher = encryptEnvelope(
      JSON.stringify(signedMetaTx),
      env.PAYLOAD_ENCRYPTION_KEY,
      `${dep.workspaceId}:${approval.id}:native_approval:v1`
    );
    const nativeOp = ar.nativeOperations[0];
    const nativeNode = await this.prisma.nodeRun.findUnique({
      where: { runId_nodeId: { runId: ar.runId, nodeId: `${ar.actionId}/approval.native` } },
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.approval.update({
        where: { id },
        data: { status: 'SIGNED', signedAt: new Date(), signatureCiphertext: sigCipher },
      });
      if (nativeNode) await tx.nodeRun.update({ where: { id: nativeNode.id }, data: { status: 'DONE', endedAt: new Date() } });
      await tx.nativeOperation.update({ where: { id: nativeOp.id }, data: { status: 'APPROVAL_SIGNED' } });
      await tx.actionRun.update({ where: { id: ar.id }, data: { status: 'SUBMITTING' } });
      await tx.job.create({
        data: {
          kind: 'SUBMIT_NATIVE_APPROVAL',
          resourceId: nativeOp.id,
          dedupeKey: `submit:${nativeOp.id}`,
          state: 'READY',
        },
      });
    });

    await this.runs.refreshRunStatus(ar.runId);
    return { ok: true, nextState: 'SUBMITTING' };
  }

  @Post('approvals/:id/decline')
  @UseGuards(SessionGuard)
  async decline(@Param('id') id: string, @Req() req: any) {
    const approval = await this.prisma.approval.findUnique({
      where: { id },
      include: { intent: { include: { actionRun: true } } },
    });
    if (!approval || approval.expectedSigner !== req.user.walletAddress.toLowerCase()) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Cannot decline this approval' });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.approval.update({ where: { id }, data: { status: 'DECLINED' } });
      await tx.actionRun.update({ where: { id: approval.intent.actionRunId }, data: { status: 'DENIED' } });
    });
    const parentV3 = await this.prisma.nodeRun.findFirst({
      where: { actionRunId: approval.intent.actionRunId, kind: 'chain.protectedPayment' },
    });
    if (parentV3) {
      await this.runs.failV3Node(
        parentV3.id,
        approval.intent.actionRun.runId,
        parentV3.nodeId,
        parentV3.attempts || 1,
        0n,
        parentV3.inputRef ?? {},
        'HUMAN_DECLINED',
        'Human approver declined protected operation'
      );
    }
    await this.runs.refreshRunStatus(approval.intent.actionRun.runId);
    return { ok: true, status: 'DECLINED' };
  }
}
