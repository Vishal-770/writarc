import { transactionMessage } from '@writarc/policy-ir/transaction-message';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  decodeFunctionResult,
  encodeFunctionData,
  hashTypedData,
  isAddress,
  keccak256,
  parseEventLogs,
  stringToHex,
  toBytes,
  toFunctionSelector,
  toFunctionSignature,
  type Abi,
  type Address,
  type Hex,
} from 'viem';
import { baseSepolia } from 'viem/chains';
import { safeHttpRead } from '../connections/connections.controller.js';
import { buildApproval, executionState, reconcile, submitApproval } from '@writarc/bloxchain-adapter';
import {
  buildVaultDomain,
  HUMAN_APPROVAL_EIP712_TYPES,
  INTENT_EIP712_TYPES,
  RISK_APPROVAL_EIP712_TYPES,
} from '@writarc/policy-ir';
import { stableStringify } from '@writarc/compiler';
import {
  getNodeDefinition,
  resolveBinding,
  type Binding,
  type CompiledGraphPlan,
  type Json,
  type NodeOutcome,
} from '@writarc/policy-ir';
import {
  claimNextJob,
  completeJob,
  decryptEnvelope,
  deriveRunStatus,
  encryptEnvelope,
  getV3NodeHandler,
  markJobDead,
  rescheduleJob,
  type ActionStatus,
} from '@writarc/runtime';
import { ChainService } from '../chain/chain.service.js';
import { getEnv } from '../env.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma.service.js';

class AwaitingConfirmation extends Error {}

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

@Injectable()
export class RunsService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private activeWorkers = 0;
  private shuttingDown = false;
  private readonly inFlight = new Set<Promise<void>>();
  private readonly workerId = `worker-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;

  constructor(
    private readonly prisma: PrismaService,
    private readonly chain: ChainService,
    private readonly notifications: NotificationsService
  ) {}

  onModuleInit() {
    const intervalMs = getEnv().RUNS_POLL_INTERVAL_MS;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
  }

  async onModuleDestroy() {
    this.shuttingDown = true;
    if (this.timer) clearInterval(this.timer);
    if (this.inFlight.size > 0) {
      await Promise.allSettled([...this.inFlight]);
    }
  }

  private async tick() {
    if (this.shuttingDown) return;
    await this.sweepExpiredAgentTasks().catch(() => undefined);
    const maxConcurrency = getEnv().RUNS_WORKER_CONCURRENCY;
    const leaseSeconds = getEnv().TASK_LEASE_TTL_SECONDS;
    while (!this.shuttingDown && this.activeWorkers < maxConcurrency) {
      const job = await claimNextJob(this.prisma, this.workerId, leaseSeconds);
      if (!job) break;
      this.activeWorkers += 1;
      const p = (async () => {
        try {
          await this.processJob(job);
          await completeJob(this.prisma, job.id, job.fence, this.workerId);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (err instanceof AwaitingConfirmation) {
            // Re-read the same broadcast hash after RPC outages or a pending native record.
            await this.prisma.job.updateMany({
              where: { id: job.id, fence: job.fence, leaseOwner: this.workerId, state: 'LEASED' },
              data: { state: 'READY', attempts: 0, leaseUntil: null, leaseOwner: null,
                availableAt: new Date(Date.now() + 30_000), lastError: msg.slice(0, 500) },
            });
          } else if (job.attempts >= job.maxAttempts) {
            await markJobDead(this.prisma, job.id, job.fence, this.workerId, msg);
          } else {
            await rescheduleJob(this.prisma, job.id, job.fence, this.workerId, msg, 3000);
          }
        } finally {
          this.activeWorkers = Math.max(0, this.activeWorkers - 1);
        }
      })();
      this.inFlight.add(p);
      void p.finally(() => this.inFlight.delete(p));
    }
  }

  private async sweepExpiredAgentTasks() {
    const now = new Date();
    const expired = await this.prisma.agentTask.findMany({
      where: {
        status: { in: ['PENDING', 'LEASED'] },
        deadline: { lt: now },
        kind: { in: ['EXECUTE_AGENT_TASK', 'PROPOSE_ACTION'] },
      },
      include: { nodeRun: true },
      take: 10,
    });
    for (const t of expired) {
      const claimed = await this.prisma.agentTask.updateMany({
        where: { id: t.id, status: { in: ['PENDING', 'LEASED'] }, deadline: { lt: now } },
        data: { status: 'FAILED', failureCode: 'TASK_TIMEOUT' },
      });
      if (claimed.count === 1) {
        await this.failV3Node(
          t.nodeRunId,
          t.nodeRun.runId,
          t.nodeRun.nodeId,
          t.nodeRun.attempts || 1,
          0n,
          t.input,
          'TASK_TIMEOUT',
          'Agent task exceeded deadline'
        );
      }
    }
  }

  private async processJob(job: { id: string; kind: string; resourceId: string; fence: bigint }) {
    if (job.kind === 'PREPARE_INTENT') {
      await this.handlePrepareIntent(job.resourceId);
      return;
    }
    if (job.kind === 'SUBMIT_NATIVE_APPROVAL') {
      await this.handleSubmitNativeApproval(job.resourceId);
      return;
    }
    if (job.kind === 'RECONCILE_TX') {
      await this.handleReconcileTx(job.resourceId);
      return;
    }
    if (job.kind === 'EXECUTE_V3_NODE' || job.kind === 'EXECUTE_V3_NODE_RESUME') {
      await this.handleExecuteV3Node(job.resourceId, job.fence, job.kind === 'EXECUTE_V3_NODE_RESUME');
      return;
    }
  }

  private async handlePrepareIntent(actionRunId: string) {
    const ar = await this.prisma.actionRun.findUnique({
      where: { id: actionRunId },
      include: {
        run: {
          include: {
            deployment: {
              include: {
                version: true,
                account: true,
                bindings: true,
              },
            },
          },
        },
        nodeRuns: true,
      },
    });
    if (!ar || ar.status !== 'READY') return;

    const dep = ar.run.deployment!;
    const policy = dep.version.policy as any;
    const actionPolicy = (policy.actions as any[])[ar.actionIndex];
    const inputAmounts = (ar.run.input as Record<string, string>) ?? {};
    let amountStr = inputAmounts[ar.actionId];
    if (!amountStr) {
      const parentV3 = await this.prisma.nodeRun.findFirst({
        where: { actionRunId: ar.id, kind: 'chain.protectedPayment' },
      });
      amountStr = (parentV3?.inputRef as any)?.amountBaseUnits;
    }
    if (!amountStr) throw new Error(`Missing requested amount for action ${ar.actionId}`);

    const vaultAddr = dep.vaultAddress as Address;
    const domain = buildVaultDomain(dep.chainId, vaultAddr);
    const deadline = BigInt(policy.expiry) - 60n;
    const intent = {
      policyHash: dep.policyHash as Hex,
      runId: ar.run.chainRunId as Hex,
      actionIndex: ar.actionIndex,
      account: dep.account.address as Address,
      token: policy.token as Address,
      recipient: actionPolicy.recipient as Address,
      amount: BigInt(amountStr),
      deadline,
    };
    const intentHash = hashTypedData({
      domain,
      types: INTENT_EIP712_TYPES,
      primaryType: 'Intent',
      message: intent,
    });

    const proposerBinding = dep.bindings.find((b) => b.role === 'PROPOSER');
    if (!proposerBinding) throw new Error('Missing PROPOSER binding');

    const prepNode = ar.nodeRuns.find((n) => n.kind === 'intent.prepare');
    if (!prepNode) throw new Error('Missing intent.prepare NodeRun');

    const taskInput = jsonSafe({
      chainId: dep.chainId,
      vaultAddress: vaultAddr,
      intent,
      intentHash,
    });
    const inputHash = keccak256(stringToHex(JSON.stringify(taskInput)));

    await this.prisma.$transaction(async (tx) => {
      const createdIntent = await tx.intent.create({
        data: {
          actionRunId: ar.id,
          intentHash,
          typedFields: jsonSafe(intent),
          typedDataHash: intentHash,
          proposerAddress: proposerBinding.signerAddress,
          deadline: new Date(Number(deadline) * 1000),
          state: 'PREPARED',
        },
      });
      await tx.actionRun.update({
        where: { id: ar.id },
        data: { status: 'WAITING_PROPOSER', activeIntentId: createdIntent.id },
      });
      await tx.nodeRun.update({
        where: { id: prepNode.id },
        data: { status: 'WAITING', startedAt: new Date() },
      });
      await tx.agentTask.deleteMany({
        where: { nodeRunId: prepNode.id, status: { in: ['FAILED', 'CANCELLED'] } },
      });
      await tx.agentTask.create({
        data: {
          nodeRunId: prepNode.id,
          agentId: proposerBinding.agentId,
          profileId: proposerBinding.profileId,
          kind: 'SIGN_INTENT',
          input: taskInput,
          inputHash,
          status: 'PENDING',
          deadline: new Date(Number(deadline) * 1000),
        },
      });
    });

    await this.refreshRunStatus(ar.runId);
  }

  async withBroadcasterNonceLock<T>(
    chainId: number,
    broadcasterAddress: string,
    fn: (tx: any) => Promise<T>
  ): Promise<T> {
    const key = `broadcaster-nonce:${chainId}:${broadcasterAddress.toLowerCase()}`;
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
        return fn(tx);
      },
      { timeout: 60000 }
    );
  }

  private async handleSubmitNativeApproval(nativeOpId: string) {
    const op = await this.prisma.nativeOperation.findUnique({
      where: { id: nativeOpId },
      include: {
        actionRun: { include: { run: { include: { deployment: { include: { account: true } } } } } },
        intent: { include: { approvals: { where: { kind: 'NATIVE', status: 'SIGNED' } } } },
      },
    });
    if (!op || op.status !== 'APPROVAL_SIGNED') return;
    const approval = op.intent.approvals[0];
    if (!approval?.signatureCiphertext) throw new Error('Missing signed native approval');
    if (!this.chain.broadcasterWallet) throw new Error('Broadcaster key not configured');

    const env = getEnv();
    const dep = op.actionRun.run.deployment!;
    const signedRaw = decryptEnvelope(
      approval.signatureCiphertext,
      env.PAYLOAD_ENCRYPTION_KEY,
      `${dep.workspaceId}:${approval.id}:native_approval:v1`
    );
    const parsedMetaTx = JSON.parse(signedRaw);
    const metaTx = {
      ...parsedMetaTx,
      txRecord: {
        ...parsedMetaTx.txRecord,
        txId: BigInt(parsedMetaTx.txRecord.txId),
        releaseTime: BigInt(parsedMetaTx.txRecord.releaseTime),
        params: {
          ...parsedMetaTx.txRecord.params,
          value: BigInt(parsedMetaTx.txRecord.params.value),
          gasLimit: BigInt(parsedMetaTx.txRecord.params.gasLimit),
        },
        payment: {
          ...parsedMetaTx.txRecord.payment,
          nativeTokenAmount: BigInt(parsedMetaTx.txRecord.payment.nativeTokenAmount),
          erc20TokenAmount: BigInt(parsedMetaTx.txRecord.payment.erc20TokenAmount),
        },
      },
      params: {
        ...parsedMetaTx.params,
        chainId: BigInt(parsedMetaTx.params.chainId),
        nonce: BigInt(parsedMetaTx.params.nonce),
        deadline: BigInt(parsedMetaTx.params.deadline),
        maxGasPrice: BigInt(parsedMetaTx.params.maxGasPrice),
      },
    };

    const bAddr = this.chain.getBroadcasterAddress().toLowerCase();
    await this.withBroadcasterNonceLock(dep.chainId, bAddr, async (tx) => {
      const latestOp = await tx.nativeOperation.findUnique({ where: { id: op.id } });
      if (!latestOp || latestOp.status !== 'APPROVAL_SIGNED') return;

      const txHash = await submitApproval(
        this.chain.publicClient,
        this.chain.broadcasterWallet!,
        baseSepolia,
        dep.account.address as Address,
        metaTx
      );

      await tx.txAttempt.create({
        data: {
          nativeOperationId: op.id,
          kind: 'BROADCASTER_SUBMIT',
          chainId: dep.chainId,
          signer: bAddr,
          nonce: approval.nonce ?? 0,
          txHash: txHash.toLowerCase(),
          status: 'SUBMITTED',
        },
      });
      await tx.nativeOperation.update({
        where: { id: op.id },
        data: { status: 'SUBMITTED' },
      });
      await tx.actionRun.update({
        where: { id: op.actionRunId },
        data: { status: 'CONFIRMING' },
      });
      await tx.job.create({
        data: {
          kind: 'RECONCILE_TX',
          resourceId: op.id,
          dedupeKey: `reconcile:${op.id}:${txHash.toLowerCase()}`,
          state: 'READY',
        },
      });
    });
  }

  private async handleReconcileTx(nativeOpId: string) {
    const op = await this.prisma.nativeOperation.findUnique({
      where: { id: nativeOpId },
      include: {
        actionRun: {
          include: {
            run: { include: { deployment: { include: { account: true, version: true } } } },
            nodeRuns: true,
          },
        },
        txAttempts: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    if (!op || !op.nativeId || op.txAttempts.length === 0) return;

    const attempt = op.txAttempts[0];
    const dep = op.actionRun.run.deployment!;
    const vaultAbi = loadVaultAbi();

    const nativeId = BigInt(op.nativeId.toString());
    const outcome = await this.chain.rpcCall('high', 56, () =>
      reconcile(
        this.chain.publicClient,
        baseSepolia,
        dep.account.address as Address,
        nativeId,
        attempt.txHash as Hex,
        dep.account.owner as Address,
        vaultAbi
      )
    ).catch(cause => { throw new AwaitingConfirmation('Waiting for the transaction receipt or native record.', { cause }); });

    const settleNode = op.actionRun.nodeRuns.find((n) => n.kind === 'chain.settle');
    const state = executionState(outcome, nativeId);
    if (state === 'pending') throw new AwaitingConfirmation('Waiting for native execution confirmation.');
    const succeeded = state === 'confirmed';
    const terminalStatus = state === 'cancelled' ? 'CANCELLED' : 'FAILED';
    const failureCode = state === 'cancelled' ? 'NATIVE_EXECUTION_CANCELLED' :
      outcome.innerOutcomes.find(event => event.txId === nativeId && event.failure)?.failure?.errorName ?? 'NATIVE_EXECUTION_FAILED';

    await this.prisma.$transaction(async (tx) => {
      await tx.txAttempt.update({
        where: { id: attempt.id },
        data: {
          status: succeeded ? 'CONFIRMED' : terminalStatus,
          blockNumber: outcome.blockNumber,
          receiptStatus: outcome.outerStatus,
        },
      });
      await tx.nativeOperation.update({
        where: { id: op.id },
        data: {
          nativeStatusRaw: outcome.recordStatus,
          status: succeeded ? 'COMPLETED' : terminalStatus,
        },
      });
      await tx.actionRun.update({
        where: { id: op.actionRunId },
        data: {
          status: succeeded ? 'SETTLED' : terminalStatus,
          completedTx: succeeded ? attempt.txHash : null,
        },
      });
      if (settleNode) {
        await tx.nodeRun.update({
          where: { id: settleNode.id },
          data: {
            status: succeeded ? 'DONE' : terminalStatus,
            endedAt: new Date(),
            outputRef: { txHash: attempt.txHash, nativeStatus: outcome.recordStatusName },
            errorCode: succeeded ? null : failureCode,
          },
        });
      }
    });

    if (succeeded) {
      await this.unlockReadyDependents(op.actionRun.runId);
      const parentV3 = await this.prisma.nodeRun.findFirst({
        where: { actionRunId: op.actionRunId, kind: 'chain.protectedPayment' },
      });
      if (parentV3) {
        const parentInput = (parentV3.inputRef as Record<string, any>) ?? {};
        const policyObj = (dep.version.policy as Record<string, any>) ?? {};
        const actionPolicy = ((policyObj.actions as any[]) ?? [])[op.actionRun.actionIndex] ?? {};
        await this.completeV3NodeAndAdvance(parentV3.id, {
          policyHash: dep.policyHash,
          runId: op.actionRun.run.chainRunId ?? op.actionRun.runId,
          actionId: op.actionRun.actionId,
          actionIndex: op.actionRun.actionIndex,
          amountBaseUnits: parentInput.amountBaseUnits ?? '0',
          token: policyObj.token ?? '',
          recipient: actionPolicy.recipient ?? '',
          intentHash: parentInput.intentHash ?? null,
          nativeOperationId: op.id,
          txHash: attempt.txHash,
          blockNumber: outcome.blockNumber?.toString() ?? null,
          settled: true,
        });
      }
      await this.notifications
        .enqueueWorkspaceEvent({
          workspaceId: op.actionRun.run.workspaceId,
          eventType: 'SETTLEMENT_SUCCESS',
          payload: {
            runId: op.actionRun.runId,
            actionIndex: op.actionRun.actionIndex,
            txHash: attempt.txHash,
          },
          dedupeKey: `settled:${op.actionRunId}:${attempt.txHash}`,
        })
        .catch(() => undefined);
    } else {
      const parentV3 = await this.prisma.nodeRun.findFirst({
        where: { actionRunId: op.actionRunId, kind: 'chain.protectedPayment' },
      });
      if (parentV3) {
        const errCode = failureCode;
        await this.failV3Node(
          parentV3.id,
          op.actionRun.runId,
          parentV3.nodeId,
          parentV3.attempts || 1,
          0n,
          parentV3.inputRef ?? {},
          errCode,
          `Protected settlement failed (${errCode})`
        );
      }
      await this.notifications
        .enqueueWorkspaceEvent({
          workspaceId: op.actionRun.run.workspaceId,
          eventType: 'WORKFLOW_FAILURE',
          payload: {
            runId: op.actionRun.runId,
            actionIndex: op.actionRun.actionIndex,
            error: failureCode,
          },
          dedupeKey: `failed:${op.actionRunId}:${attempt.txHash}`,
        })
        .catch(() => undefined);
    }
    await this.refreshRunStatus(op.actionRun.runId);
  }

  async unlockReadyDependents(runId: string) {
    const run = await this.prisma.run.findUnique({
      where: { id: runId },
      include: {
        deployment: { include: { version: true } },
        actionRuns: { orderBy: { actionIndex: 'asc' } },
      },
    });
    if (!run || !run.deployment) return;
    if (run.deployment.version.schemaVersion === 3) {
      // V3 DAG edge progression handles downstream protectedPayment nodes
      return;
    }
    const ir = run.deployment.version.normalizedIr as any;
    let completedMask = 0n;
    for (const ar of run.actionRuns) {
      if (ar.status === 'SETTLED') {
        completedMask |= 1n << BigInt(ar.actionIndex);
      }
    }

    for (const ar of run.actionRuns) {
      if (ar.status !== 'BLOCKED') continue;
      const actionDef = (ir.actions as any[])[ar.actionIndex];
      const reqMask = BigInt(actionDef.dependencyMask);
      if ((completedMask & reqMask) === reqMask) {
        await this.prisma.$transaction(async (tx) => {
          await tx.actionRun.update({ where: { id: ar.id }, data: { status: 'READY' } });
          await tx.job.create({
            data: {
              kind: 'PREPARE_INTENT',
              resourceId: ar.id,
              dedupeKey: `prepare:${ar.id}`,
              state: 'READY',
            },
          });
        });
      }
    }
  }

  async refreshRunStatus(runId: string) {
    const run = await this.prisma.run.findUnique({
      where: { id: runId },
      include: { version: true, nodeRuns: true, actionRuns: true },
    });
    if (!run) return;
    if (run.version?.schemaVersion === 3) {
      const topNodes = run.nodeRuns.filter((n) => !n.nodeId.includes('/'));
      if (topNodes.some((n) => n.status === 'FAILED')) {
        await this.prisma.run.update({ where: { id: runId }, data: { status: 'FAILED' } });
        return;
      }
      if (topNodes.length > 0 && topNodes.every((n) => ['SUCCEEDED', 'SKIPPED', 'CANCELLED'].includes(n.status))) {
        await this.prisma.run.update({ where: { id: runId }, data: { status: 'COMPLETED' } });
        return;
      }
      if (topNodes.some((n) => ['WAITING', 'WAITING_AGENT', 'WAITING_TIMER', 'WAITING_HUMAN', 'WAITING_MPC'].includes(n.status))) {
        await this.prisma.run.update({ where: { id: runId }, data: { status: 'WAITING' } });
        return;
      }
      await this.prisma.run.update({ where: { id: runId }, data: { status: 'RUNNING' } });
      return;
    }
    const status = deriveRunStatus(run.actionRuns.map((a) => a.status as ActionStatus));
    await this.prisma.run.update({ where: { id: runId }, data: { status } });
  }

  private async handleExecuteV3Node(nodeRunId: string, fence: bigint, isResume = false) {
    const nr = await this.prisma.nodeRun.findUnique({
      where: { id: nodeRunId },
      include: {
        run: {
          include: {
            version: true,
            edgeStates: true,
            nodeRuns: true,
          },
        },
      },
    });
    if (!nr || !nr.run.version) return;
    const runVersion = nr.run.version;
    if (nr.run.status === 'CANCELLED' || nr.run.status === 'STOPPED' || nr.run.status === 'FAILED') {
      await this.prisma.nodeRun.update({
        where: { id: nr.id },
        data: { status: 'CANCELLED', endedAt: new Date() },
      });
      return;
    }

    const plan = nr.run.version.executionPlan as unknown as CompiledGraphPlan;
    const compiledNode = plan.nodes.find((n) => n.id === nr.nodeId);
    if (!compiledNode) {
      throw new Error(`Compiled node "${nr.nodeId}" missing from executionPlan`);
    }

    // Build upstreamOutputs from ACTIVE incoming edges & incomingPorts map for data.merge
    const upstreamOutputs: Record<string, Record<string, Json>> = {};
    const incomingPorts: Record<string, { state: string; payload: Json }> = {};
    for (const edge of nr.run.edgeStates) {
      if (edge.toNodeId === nr.nodeId) {
        incomingPorts[edge.toPort] = { state: edge.state, payload: (edge.payload ?? null) as Json };
      }
      if (edge.state === 'ACTIVE' && edge.payload !== null) {
        if (!upstreamOutputs[edge.fromNodeId]) upstreamOutputs[edge.fromNodeId] = {};
        upstreamOutputs[edge.fromNodeId][edge.fromPort] = edge.payload as Json;
      }
    }
    // Also make all previously succeeded ancestor outputs available for ancestor ref bindings
    for (const otherNr of nr.run.nodeRuns) {
      if (otherNr.status === 'SUCCEEDED' && otherNr.outputRef !== null && compiledNode.requiredAncestors.includes(otherNr.nodeId)) {
        if (!upstreamOutputs[otherNr.nodeId]) upstreamOutputs[otherNr.nodeId] = {};
        const ports = Array.isArray(otherNr.outputPorts) ? (otherNr.outputPorts as string[]) : ['out'];
        for (const p of ports) {
          if (upstreamOutputs[otherNr.nodeId][p] === undefined) {
            upstreamOutputs[otherNr.nodeId][p] = otherNr.outputRef as Json;
          }
        }
      }
    }

    // External BYOA agent task nodes (agent.task / agent.propose)
    if (nr.kind === 'agent.task' || nr.kind === 'agent.propose') {
      await this.dispatchV3AgentTask(nr, compiledNode, upstreamOutputs, fence);
      return;
    }

    // Protected Financial Payment (bridges V3 DAG into proven ActionRun + 6-stage Bloxchain pipeline)
    if (nr.kind === 'chain.protectedPayment') {
      await this.dispatchV3ProtectedPayment(nr, compiledNode, upstreamOutputs, fence);
      return;
    }

    // Durable timer node (flow.wait)
    if (nr.kind === 'flow.wait' && !isResume) {
      const cfg = compiledNode.config as Record<string, any>;
      const wakeAt =
        cfg.mode === 'timestamp' && cfg.untilIso
          ? new Date(cfg.untilIso)
          : new Date(Date.now() + Math.min(Number(cfg.durationSeconds ?? 5), 86400) * 1000);
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`run-advance:${nr.run.id}`}))`;
        await tx.nodeRun.update({
          where: { id: nr.id },
          data: { status: 'WAITING_TIMER', attempts: nr.attempts + 1, startedAt: nr.startedAt ?? new Date() },
        });
        await tx.job.create({
          data: {
            kind: 'EXECUTE_V3_NODE_RESUME',
            resourceId: nr.id,
            dedupeKey: `v3:wait:${nr.id}:${nr.attempts + 1}`,
            state: 'READY',
            availableAt: wakeAt,
          },
        });
        await tx.run.update({ where: { id: nr.run.id }, data: { status: 'WAITING' } });
      });
      return;
    }

    const attemptNo = nr.attempts + 1;
    const startedAt = new Date();
    await this.prisma.nodeRun.update({
      where: { id: nr.id },
      data: {
        status: 'RUNNING',
        attempts: attemptNo,
        startedAt: nr.startedAt ?? startedAt,
        inputRef: jsonSafe(upstreamOutputs),
      },
    });
    if (nr.run.status === 'QUEUED' || nr.run.status === 'WAITING') {
      await this.prisma.run.update({ where: { id: nr.run.id }, data: { status: 'RUNNING' } });
    }

    let outcome: NodeOutcome<Json>;
    const timeoutMs = Math.max(500, Math.min(300_000, Number(compiledNode.settings?.timeoutMs ?? 30_000)));
    const executeBody = async (): Promise<NodeOutcome<Json>> => {
      if (nr.kind === 'flow.wait' && isResume) {
        return {
          state: 'succeeded',
          output: { input: upstreamOutputs, resumedAt: new Date().toISOString() },
          activePorts: ['out'],
        };
      }
      if (nr.kind === 'http.read') {
        return this.executeHttpRead(nr.run.workspaceId, compiledNode.config as any);
      }
      if (nr.kind === 'chain.balance') {
        return this.executeChainBalance(compiledNode.config as any, upstreamOutputs);
      }
      if (nr.kind === 'chain.read') {
        return this.executeChainRead(compiledNode.config as any, upstreamOutputs);
      }
      if (nr.kind === 'chain.simulate') {
        return this.executeChainSimulate(compiledNode.config as any, upstreamOutputs);
      }
      if (nr.kind === 'notify.email') {
        return this.executeNotifyEmail(
          nr.run.workspaceId,
          nr.run.id,
          nr.nodeId,
          nr.run.mode ?? 'LIVE',
          compiledNode.config as any,
          upstreamOutputs
        );
      }
      const handler = getV3NodeHandler(nr.kind, nr.kindVersion);
      if (!handler) {
        throw new Error(`No V3 handler registered for ${nr.kind} v${nr.kindVersion}`);
      }
      return handler.execute(
        {
          runId: nr.run.id,
          versionId: nr.run.versionId!,
          graphHash: runVersion.graphHash ?? runVersion.semanticHash,
          planHash: runVersion.planHash ?? runVersion.semanticHash,
          mode: (nr.run.mode as 'LIVE' | 'TEST') ?? 'LIVE',
          initiatedBy: nr.run.initiatedBy ?? 'unknown',
          receivedAt: nr.run.createdAt.toISOString(),
          triggerInput: nr.run.input as Json,
          upstreamOutputs,
          incomingPorts,
        },
        compiledNode.config
      );
    };

    try {
      let timeoutHandle: NodeJS.Timeout | undefined;
      outcome = await Promise.race([
        executeBody(),
        new Promise<NodeOutcome<Json>>((resolve) => {
          timeoutHandle = setTimeout(() => {
            resolve({
              state: 'failed',
              code: 'NODE_TIMEOUT',
              message: `Node timed out after ${timeoutMs}ms`,
              retryable: true,
            });
          }, timeoutMs);
        }),
      ]).finally(() => {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      });
    } catch (err) {
      outcome = {
        state: 'failed',
        code: 'HANDLER_EXCEPTION',
        message: nr.kind.startsWith('chain.') ? transactionMessage(err) : err instanceof Error ? err.message : String(err),
        retryable: false,
      };
    }

    const endedAt = new Date();
    const inputHash = keccak256(stringToHex(stableStringify(upstreamOutputs)));
    const maxAttempts = Math.max(1, Math.min(5, Number(compiledNode.settings?.maxAttempts ?? 1)));
    const backoffMs = Math.max(500, Number(compiledNode.settings?.retryBackoffMs ?? 1000));
    const nodeDef = getNodeDefinition(nr.kind, nr.kindVersion);
    const useErrorPort =
      compiledNode.settings?.onError === 'error-port' && nodeDef?.allowedErrorMode === 'error-port';

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`run-advance:${nr.run.id}`}))`;
      const latestNr = await tx.nodeRun.findUnique({ where: { id: nr.id }, include: { run: true } });
      if (
        !latestNr ||
        latestNr.status !== 'RUNNING' ||
        latestNr.attempts !== attemptNo ||
        ['CANCELLED', 'STOPPED', 'FAILED'].includes(latestNr.run.status)
      ) {
        return;
      }
      if (outcome.state === 'succeeded') {
        const outputHash = keccak256(stringToHex(stableStringify(outcome.output)));
        await tx.nodeAttempt.create({
          data: {
            nodeRunId: nr.id,
            attemptNo,
            fence,
            inputHash,
            outputHash,
            inputData: jsonSafe(upstreamOutputs),
            outputData: jsonSafe(outcome.output),
            status: 'SUCCEEDED',
            startedAt,
            endedAt,
          },
        });
        await tx.nodeRun.update({
          where: { id: nr.id },
          data: {
            status: 'SUCCEEDED',
            outputRef: jsonSafe(outcome.output),
            outputPorts: jsonSafe(outcome.activePorts),
            endedAt,
          },
        });

        if (nr.kind === 'data.output') {
          const prevOut =
            nr.run.output && typeof nr.run.output === 'object' && !Array.isArray(nr.run.output)
              ? (nr.run.output as Record<string, unknown>)
              : {};
          await tx.run.update({
            where: { id: nr.run.id },
            data: { output: jsonSafe({ ...prevOut, [nr.nodeId]: outcome.output }) },
          });
        }

        if (nr.kind === 'flow.stop' && (compiledNode.config as any)?.scope === 'run') {
          const stopResult = (compiledNode.config as any)?.result === 'failed' ? 'FAILED' : 'STOPPED';
          const nonTerminal = await tx.nodeRun.findMany({
            where: {
              runId: nr.run.id,
              id: { not: nr.id },
              status: { in: ['PENDING', 'READY', 'WAITING', 'WAITING_AGENT', 'WAITING_TIMER'] },
            },
          });
          const nonTerminalIds = nonTerminal.map((n) => n.id);
          if (nonTerminalIds.length > 0) {
            await tx.nodeRun.updateMany({
              where: { id: { in: nonTerminalIds } },
              data: { status: 'CANCELLED', endedAt },
            });
            await tx.job.updateMany({
              where: {
                resourceId: { in: nonTerminalIds },
                kind: { in: ['EXECUTE_V3_NODE', 'EXECUTE_V3_NODE_RESUME'] },
                state: 'READY',
              },
              data: { state: 'DEAD', lastError: 'Run stopped by flow.stop' },
            });
            await tx.agentTask.updateMany({
              where: { nodeRunId: { in: nonTerminalIds }, status: { in: ['PENDING', 'LEASED'] } },
              data: { status: 'CANCELLED' },
            });
          }
          await tx.edgeState.updateMany({
            where: { runId: nr.run.id, state: 'UNKNOWN' },
            data: { state: 'INACTIVE' },
          });
          await tx.run.update({
            where: { id: nr.run.id },
            data: {
              status: stopResult,
              ...(stopResult === 'FAILED'
                ? { error: jsonSafe({ code: 'FLOW_STOP_FAILED', message: (compiledNode.config as any)?.reason ?? 'Stopped', nodeId: nr.nodeId }) }
                : {}),
            },
          });
          return;
        }

        const outgoingEdges = await tx.edgeState.findMany({
          where: { runId: nr.run.id, fromNodeId: nr.nodeId },
        });
        const touchedTargets = new Set<string>();
        for (const edge of outgoingEdges) {
          const isActive = outcome.activePorts.includes(edge.fromPort);
          await tx.edgeState.update({
            where: { id: edge.id },
            data: {
              state: isActive ? 'ACTIVE' : 'INACTIVE',
              payload: isActive ? jsonSafe(outcome.output) : null,
            },
          });
          touchedTargets.add(edge.toNodeId);
        }

        for (const targetNodeId of touchedTargets) {
          const incoming = await tx.edgeState.findMany({
            where: { runId: nr.run.id, toNodeId: targetNodeId },
          });
          if (incoming.some((e) => e.state === 'UNKNOWN')) continue;

          const targetNr = await tx.nodeRun.findUnique({
            where: { runId_nodeId: { runId: nr.run.id, nodeId: targetNodeId } },
          });
          if (!targetNr || targetNr.status !== 'PENDING') continue;

          const targetPlanNode = plan.nodes.find((pn) => pn.id === targetNodeId);
          const isSelectedMerge =
            targetNr.kind === 'data.merge' &&
            (targetPlanNode?.config as any)?.mode === 'selected-branch';
          const shouldRun = isSelectedMerge
            ? incoming.some((e) => e.state === 'ACTIVE')
            : incoming.every((e) => e.state === 'ACTIVE');

          if (shouldRun) {
            await tx.nodeRun.update({
              where: { id: targetNr.id },
              data: { status: 'READY' },
            });
            await tx.job.create({
              data: {
                kind: 'EXECUTE_V3_NODE',
                resourceId: targetNr.id,
                dedupeKey: `v3:${nr.run.id}:${targetNodeId}:1`,
                state: 'READY',
              },
            });
          } else {
            await tx.nodeRun.update({
              where: { id: targetNr.id },
              data: { status: 'SKIPPED', endedAt },
            });
            // Mark outgoing edges of skipped node as INACTIVE
            await tx.edgeState.updateMany({
              where: { runId: nr.run.id, fromNodeId: targetNodeId, state: 'UNKNOWN' },
              data: { state: 'INACTIVE' },
            });
          }
        }
      } else if (outcome.state === 'failed') {
        await tx.nodeAttempt.create({
          data: {
            nodeRunId: nr.id,
            attemptNo,
            fence,
            inputHash,
            inputData: jsonSafe(upstreamOutputs),
            status: 'FAILED',
            errorCode: outcome.code,
            errorMessage: outcome.message,
            startedAt,
            endedAt,
          },
        });

        if (attemptNo < maxAttempts && nr.kind !== 'chain.protectedPayment') {
          const delayMs = backoffMs * Math.pow(2, attemptNo - 1);
          await tx.nodeRun.update({
            where: { id: nr.id },
            data: { status: 'READY', errorCode: outcome.code },
          });
          await tx.job.create({
            data: {
              kind: 'EXECUTE_V3_NODE',
              resourceId: nr.id,
              dedupeKey: `v3:${nr.run.id}:${nr.nodeId}:${attemptNo + 1}`,
              state: 'READY',
              availableAt: new Date(Date.now() + delayMs),
            },
          });
          return;
        }

        if (useErrorPort) {
          const errorPayload: Json = {
            error: {
              code: outcome.code,
              message: outcome.message,
              nodeId: nr.nodeId,
              attemptNo,
            },
          };
          await tx.nodeRun.update({
            where: { id: nr.id },
            data: {
              status: 'SUCCEEDED',
              errorCode: outcome.code,
              outputRef: jsonSafe(errorPayload),
              outputPorts: ['error'],
              endedAt,
            },
          });
          const outgoingEdges = await tx.edgeState.findMany({
            where: { runId: nr.run.id, fromNodeId: nr.nodeId },
          });
          const touchedTargets = new Set<string>();
          for (const edge of outgoingEdges) {
            const isActive = edge.fromPort === 'error';
            await tx.edgeState.update({
              where: { id: edge.id },
              data: { state: isActive ? 'ACTIVE' : 'INACTIVE', payload: isActive ? jsonSafe(errorPayload) : null },
            });
            touchedTargets.add(edge.toNodeId);
          }
          for (const targetNodeId of touchedTargets) {
            const incoming = await tx.edgeState.findMany({
              where: { runId: nr.run.id, toNodeId: targetNodeId },
            });
            if (incoming.some((e) => e.state === 'UNKNOWN')) continue;
            const targetNr = await tx.nodeRun.findUnique({
              where: { runId_nodeId: { runId: nr.run.id, nodeId: targetNodeId } },
            });
            if (!targetNr || targetNr.status !== 'PENDING') continue;
            const targetPlanNode = plan.nodes.find((pn) => pn.id === targetNodeId);
            const isSelectedMerge =
              targetNr.kind === 'data.merge' && (targetPlanNode?.config as any)?.mode === 'selected-branch';
            const shouldRun = isSelectedMerge
              ? incoming.some((e) => e.state === 'ACTIVE')
              : incoming.every((e) => e.state === 'ACTIVE');
            if (shouldRun) {
              await tx.nodeRun.update({ where: { id: targetNr.id }, data: { status: 'READY' } });
              await tx.job.create({
                data: {
                  kind: 'EXECUTE_V3_NODE',
                  resourceId: targetNr.id,
                  dedupeKey: `v3:${nr.run.id}:${targetNodeId}:1`,
                  state: 'READY',
                },
              });
            } else {
              await tx.nodeRun.update({ where: { id: targetNr.id }, data: { status: 'SKIPPED', endedAt } });
              await tx.edgeState.updateMany({
                where: { runId: nr.run.id, fromNodeId: targetNodeId, state: 'UNKNOWN' },
                data: { state: 'INACTIVE' },
              });
            }
          }
        } else {
          await tx.nodeRun.update({
            where: { id: nr.id },
            data: {
              status: 'FAILED',
              errorCode: outcome.code,
              endedAt,
            },
          });
          await tx.run.update({
            where: { id: nr.run.id },
            data: {
              status: 'FAILED',
              error: jsonSafe({ code: outcome.code, message: outcome.message, nodeId: nr.nodeId }),
            },
          });
        }
      }

      const allNodeRuns = (await tx.nodeRun.findMany({ where: { runId: nr.run.id } })).filter((n) => !n.nodeId.includes('/'));
      const currentRun = await tx.run.findUnique({ where: { id: nr.run.id } });
      if (
        currentRun &&
        currentRun.status !== 'FAILED' &&
        currentRun.status !== 'CANCELLED' &&
        allNodeRuns.every((n) => ['SUCCEEDED', 'SKIPPED', 'FAILED', 'CANCELLED'].includes(n.status))
      ) {
        await tx.run.update({
          where: { id: nr.run.id },
          data: { status: 'COMPLETED' },
        });
      }
    });
  }

  private async dispatchV3AgentTask(
    nr: any,
    compiledNode: any,
    upstreamOutputs: Record<string, Record<string, Json>>,
    fence: bigint
  ) {
    const cfg = compiledNode.config as Record<string, any>;
    const agentId = String(cfg.agentId ?? '');
    const agent = await this.prisma.agent.findUnique({
      where: { id: agentId },
      include: { profiles: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!agent || agent.workspaceId !== nr.run.workspaceId || agent.lifecycle === 'DISABLED') {
      await this.failV3Node(nr.id, nr.run.id, nr.nodeId, nr.attempts + 1, fence, upstreamOutputs, 'AGENT_UNAVAILABLE', 'Assigned agent not found or disabled');
      return;
    }
    const profile = agent.profiles[0];
    if (!profile) {
      await this.failV3Node(nr.id, nr.run.id, nr.nodeId, nr.attempts + 1, fence, upstreamOutputs, 'AGENT_PROFILE_MISSING', 'Agent has no active profile');
      return;
    }

    const mappedInput: Record<string, Json> = {};
    const bindingEntries = Object.entries((compiledNode.bindings ?? {}) as Record<string, Binding>);
    if (bindingEntries.length > 0) {
      for (const [k, b] of bindingEntries) {
        const res = resolveBinding(b, upstreamOutputs);
        if (!res.ok) {
          await this.failV3Node(nr.id, nr.run.id, nr.nodeId, nr.attempts + 1, fence, upstreamOutputs, res.code, res.message);
          return;
        }
        mappedInput[k] = res.value;
      }
    } else {
      Object.assign(mappedInput, upstreamOutputs);
    }

    const profileInstructions = String((profile.config as any)?.instructions ?? '');
    const nodeInstructions = String(cfg.instructions ?? '');
    const combinedInstructions = [profileInstructions, nodeInstructions].filter(Boolean).join('\n\n');
    const isPropose = nr.kind === 'agent.propose';
    const taskKind = isPropose ? 'PROPOSE_ACTION' : 'EXECUTE_AGENT_TASK';
    const outputSchema = isPropose
      ? {
          type: 'object',
          properties: {
            amountBaseUnits: { type: 'string', pattern: '^[1-9][0-9]*$' },
            reason: { type: 'string', minLength: 1, maxLength: 1000 },
          },
          required: ['amountBaseUnits', 'reason'],
          additionalProperties: false,
        }
      : cfg.outputSchema;

    const taskPayload = {
      nodeId: nr.nodeId,
      kind: nr.kind,
      graphHash: nr.run.version.graphHash ?? nr.run.version.semanticHash,
      instructions: combinedInstructions,
      input: mappedInput,
      outputSchema,
      toolAllowlist: cfg.toolAllowlist ?? [],
      maxOutputBytes: cfg.maxOutputBytes ?? 16384,
      ...(isPropose
        ? {
            maxAmountBaseUnits: cfg.maxAmountBaseUnits,
            recipient: cfg.recipient ?? null,
            linkedPaymentNodeId: cfg.linkedPaymentNodeId ?? null,
          }
        : {}),
    };
    const inputHash = keccak256(stringToHex(stableStringify(taskPayload)));
    const deadline = new Date(Date.now() + (compiledNode.settings?.timeoutMs ?? 120_000));

    await this.prisma.$transaction(async (tx) => {
      await tx.nodeRun.update({
        where: { id: nr.id },
        data: {
          status: 'WAITING_AGENT',
          attempts: nr.attempts + 1,
          startedAt: nr.startedAt ?? new Date(),
          inputRef: jsonSafe(taskPayload),
        },
      });
      await tx.agentTask.deleteMany({
        where: { nodeRunId: nr.id, status: { in: ['FAILED', 'CANCELLED'] } },
      });
      await tx.agentTask.create({
        data: {
          nodeRunId: nr.id,
          agentId: agent.id,
          profileId: profile.id,
          kind: taskKind,
          input: jsonSafe(taskPayload),
          inputHash,
          status: 'PENDING',
          deadline,
        },
      });
      await tx.run.update({
        where: { id: nr.run.id },
        data: { status: 'WAITING' },
      });
    });
  }

  private async dispatchV3ProtectedPayment(
    nr: any,
    compiledNode: any,
    upstreamOutputs: Record<string, Record<string, Json>>,
    fence: bigint
  ) {
    const cfg = compiledNode.config as Record<string, any>;
    const actionId = String(cfg.actionId ?? '');
    const attemptNo = nr.attempts + 1;

    let amountBaseUnits = '';
    if (cfg.amountBinding) {
      const res = resolveBinding(cfg.amountBinding as Binding, upstreamOutputs);
      if (!res.ok) {
        await this.failV3Node(nr.id, nr.run.id, nr.nodeId, attemptNo, fence, upstreamOutputs, res.code, res.message);
        return;
      }
      amountBaseUnits = String(res.value ?? '');
    } else if ((nr.run.input as Record<string, any>)?.[actionId]) {
      amountBaseUnits = String((nr.run.input as Record<string, any>)[actionId]);
    } else if ((nr.run.input as Record<string, any>)?.amountBaseUnits) {
      amountBaseUnits = String((nr.run.input as Record<string, any>).amountBaseUnits);
    } else {
      amountBaseUnits = String(cfg.maxAmountBaseUnits ?? '');
    }

    if (!/^[1-9][0-9]*$/.test(amountBaseUnits)) {
      await this.failV3Node(nr.id, nr.run.id, nr.nodeId, attemptNo, fence, upstreamOutputs, 'INVALID_AMOUNT', `Invalid amountBaseUnits "${amountBaseUnits}"`);
      return;
    }
    const amt = BigInt(amountBaseUnits);
    const maxCap = BigInt(String(cfg.maxAmountBaseUnits ?? '0'));
    if (amt <= 0n || amt > maxCap) {
      await this.failV3Node(nr.id, nr.run.id, nr.nodeId, attemptNo, fence, upstreamOutputs, 'ACTION_CAP_EXCEEDED', `Requested amount ${amt} exceeds node cap ${maxCap}`);
      return;
    }

    if (nr.run.mode === 'TEST') {
      await this.completeV3NodeAndAdvance(nr.id, {
        previewOnly: true,
        actionId,
        recipient: cfg.recipient,
        amountBaseUnits,
        txHash: '0xPREVIEW_ONLY',
        status: 'PREVIEW_ONLY',
      });
      return;
    }

    const run = await this.prisma.run.findUnique({
      where: { id: nr.run.id },
      include: {
        deployment: { include: { version: true, account: true, bindings: true } },
        actionRuns: true,
      },
    });
    const dep = run?.deployment;
    if (!dep || dep.state !== 'ACTIVE' || !dep.vaultAddress || !dep.version.policy) {
      await this.failV3Node(nr.id, nr.run.id, nr.nodeId, attemptNo, fence, upstreamOutputs, 'DEPLOYMENT_UNVERIFIED', 'Active verified financial deployment required');
      return;
    }
    const policy = dep.version.policy as any;
    const actionHash = keccak256(toBytes(actionId)).toLowerCase();
    const policyActions = (policy.actions as any[]) ?? [];
    const actionIdx = policyActions.findIndex(
      (a) => a.id === actionId || (typeof a.actionId === 'string' && a.actionId.toLowerCase() === actionHash)
    );
    const actionPolicy = actionIdx >= 0 ? policyActions[actionIdx] : undefined;
    if (!actionPolicy) {
      await this.failV3Node(nr.id, nr.run.id, nr.nodeId, attemptNo, fence, upstreamOutputs, 'UNKNOWN_ACTION', `Action ${actionId} missing from compiled policy`);
      return;
    }
    if (amt > BigInt(actionPolicy.maxAmount)) {
      await this.failV3Node(nr.id, nr.run.id, nr.nodeId, attemptNo, fence, upstreamOutputs, 'POLICY_CAP_EXCEEDED', `Amount ${amt} exceeds compiled policy cap ${actionPolicy.maxAmount}`);
      return;
    }
    const reqMask = BigInt(actionPolicy.dependencyMask ?? '0');
    let completedMask = 0n;
    for (const existingAr of run.actionRuns) {
      if (existingAr.status === 'SETTLED') completedMask |= 1n << BigInt(existingAr.actionIndex);
    }
    if ((completedMask & reqMask) !== reqMask) {
      await this.failV3Node(nr.id, nr.run.id, nr.nodeId, attemptNo, fence, upstreamOutputs, 'MISSING_DEPENDENCY', `On-chain dependency mask ${reqMask} not satisfied (completed ${completedMask})`);
      return;
    }

    const subStages = [
      'intent.prepare',
      'agent.riskReview',
      'approval.intent',
      'blox.request',
      'approval.native',
      'chain.settle',
    ];

    const createdAr = await this.prisma.$transaction(async (tx) => {
      const ar = await tx.actionRun.create({
        data: {
          runId: nr.run.id,
          actionIndex: actionPolicy.index ?? actionIdx,
          actionId,
          status: 'READY',
        },
      });
      await tx.nodeRun.update({
        where: { id: nr.id },
        data: {
          actionRunId: ar.id,
          status: 'WAITING',
          attempts: attemptNo,
          startedAt: nr.startedAt ?? new Date(),
          inputRef: jsonSafe({ amountBaseUnits, riskPrompt: cfg.riskPrompt ?? null, upstreamOutputs }),
        },
      });
      for (const stage of subStages) {
        await tx.nodeRun.upsert({
          where: { runId_nodeId: { runId: nr.run.id, nodeId: `${actionId}/${stage}` } },
          update: { actionRunId: ar.id },
          create: {
            runId: nr.run.id,
            actionRunId: ar.id,
            nodeId: `${actionId}/${stage}`,
            kind: stage,
            status: 'PENDING',
          },
        });
      }
      await tx.job.create({
        data: {
          kind: 'PREPARE_INTENT',
          resourceId: ar.id,
          dedupeKey: `prepare:${ar.id}`,
          state: 'READY',
        },
      });
      await tx.run.update({ where: { id: nr.run.id }, data: { status: 'WAITING' } });
      return ar;
    });
    void createdAr;
  }

  async completeV3AgentTask(nodeRunId: string, output: Json) {
    await this.completeV3NodeAndAdvance(nodeRunId, output);
  }

  async completeV3NodeAndAdvance(nodeRunId: string, output: Json, activePorts: string[] = ['out']) {
    const nr = await this.prisma.nodeRun.findUnique({
      where: { id: nodeRunId },
      include: { run: { include: { version: true } } },
    });
    if (!nr) return;

    const plan = nr.run.version?.executionPlan as unknown as CompiledGraphPlan | undefined;
    const endedAt = new Date();
    const inputHash = keccak256(stringToHex(stableStringify(nr.inputRef ?? {})));
    const outputHash = keccak256(stringToHex(stableStringify(output)));

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`run-advance:${nr.runId}`}))`;
      await tx.nodeAttempt.create({
        data: {
          nodeRunId: nr.id,
          attemptNo: nr.attempts || 1,
          fence: 0n,
          inputHash,
          outputHash,
          inputData: jsonSafe(nr.inputRef ?? {}),
          outputData: jsonSafe(output),
          status: 'SUCCEEDED',
          startedAt: nr.startedAt ?? endedAt,
          endedAt,
        },
      });
      await tx.nodeRun.update({
        where: { id: nr.id },
        data: {
          status: 'SUCCEEDED',
          outputRef: jsonSafe(output),
          outputPorts: jsonSafe(activePorts),
          endedAt,
        },
      });

      const outgoingEdges = await tx.edgeState.findMany({
        where: { runId: nr.runId, fromNodeId: nr.nodeId },
      });
      const touchedTargets = new Set<string>();
      for (const edge of outgoingEdges) {
        const isActive = activePorts.includes(edge.fromPort);
        await tx.edgeState.update({
          where: { id: edge.id },
          data: { state: isActive ? 'ACTIVE' : 'INACTIVE', payload: isActive ? jsonSafe(output) : null },
        });
        touchedTargets.add(edge.toNodeId);
      }

      for (const targetNodeId of touchedTargets) {
        const incoming = await tx.edgeState.findMany({
          where: { runId: nr.runId, toNodeId: targetNodeId },
        });
        if (incoming.some((e) => e.state === 'UNKNOWN')) continue;
        const targetNr = await tx.nodeRun.findUnique({
          where: { runId_nodeId: { runId: nr.runId, nodeId: targetNodeId } },
        });
        if (!targetNr || targetNr.status !== 'PENDING') continue;

        const targetPlanNode = plan?.nodes?.find((pn) => pn.id === targetNodeId);
        const isSelectedMerge =
          targetNr.kind === 'data.merge' && (targetPlanNode?.config as any)?.mode === 'selected-branch';
        const shouldRun = isSelectedMerge
          ? incoming.some((e) => e.state === 'ACTIVE')
          : incoming.every((e) => e.state === 'ACTIVE');

        if (shouldRun) {
          await tx.nodeRun.update({ where: { id: targetNr.id }, data: { status: 'READY' } });
          await tx.job.create({
            data: {
              kind: 'EXECUTE_V3_NODE',
              resourceId: targetNr.id,
              dedupeKey: `v3:${nr.runId}:${targetNodeId}:1`,
              state: 'READY',
            },
          });
        } else {
          await tx.nodeRun.update({ where: { id: targetNr.id }, data: { status: 'SKIPPED', endedAt } });
          await tx.edgeState.updateMany({
            where: { runId: nr.runId, fromNodeId: targetNodeId, state: 'UNKNOWN' },
            data: { state: 'INACTIVE' },
          });
        }
      }

      const topNodes = (await tx.nodeRun.findMany({ where: { runId: nr.runId } })).filter((n) => !n.nodeId.includes('/'));
      const currentRun = await tx.run.findUnique({ where: { id: nr.runId } });
      if (
        currentRun &&
        currentRun.status !== 'FAILED' &&
        currentRun.status !== 'CANCELLED' &&
        topNodes.every((n) => ['SUCCEEDED', 'SKIPPED'].includes(n.status))
      ) {
        await tx.run.update({ where: { id: nr.runId }, data: { status: 'COMPLETED' } });
      } else if (
        currentRun &&
        currentRun.status !== 'FAILED' &&
        currentRun.status !== 'CANCELLED'
      ) {
        await tx.run.update({ where: { id: nr.runId }, data: { status: 'RUNNING' } });
      }
    });
  }

  async failV3Node(
    nodeRunId: string,
    runId: string,
    nodeId: string,
    attemptNo: number,
    fence: bigint,
    inputData: unknown,
    code: string,
    message: string
  ) {
    const endedAt = new Date();
    const inputHash = keccak256(stringToHex(stableStringify(inputData ?? {})));
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`run-advance:${runId}`}))`;
      await tx.nodeAttempt.create({
        data: {
          nodeRunId,
          attemptNo,
          fence,
          inputHash,
          inputData: jsonSafe(inputData ?? {}),
          status: 'FAILED',
          errorCode: code,
          errorMessage: message,
          startedAt: endedAt,
          endedAt,
        },
      });
      await tx.nodeRun.update({
        where: { id: nodeRunId },
        data: { status: 'FAILED', errorCode: code, endedAt },
      });
      await tx.run.update({
        where: { id: runId },
        data: { status: 'FAILED', error: jsonSafe({ code, message, nodeId }) },
      });
    });
  }

  private async executeHttpRead(workspaceId: string, cfg: Record<string, any>): Promise<NodeOutcome<Json>> {
    const conn = await this.prisma.apiConnection.findUnique({
      where: { id: String(cfg.connectionId ?? '') },
    });
    if (!conn || conn.workspaceId !== workspaceId || conn.revokedAt) {
      return { state: 'failed', code: 'CONNECTION_UNAVAILABLE', message: 'API connection missing or revoked', retryable: false };
    }
    const env = getEnv();
    const token =
      conn.authType === 'BEARER' && conn.credentialCiphertext
        ? decryptEnvelope(conn.credentialCiphertext, env.PAYLOAD_ENCRYPTION_KEY, `${conn.workspaceId}:api_conn:${conn.name}`)
        : undefined;
    try {
      const res = await safeHttpRead({
        origin: conn.origin,
        path: String(cfg.path ?? '/'),
        authHeader: token ? `Bearer ${token}` : undefined,
        timeoutMs: Number(cfg.timeoutMs ?? 10_000),
        maxBytes: Number(cfg.maxBytes ?? 262_144),
      });
      return { state: 'succeeded', output: jsonSafe(res), activePorts: ['out'] };
    } catch (err) {
      return {
        state: 'failed',
        code: 'HTTP_READ_FAILED',
        message: err instanceof Error ? err.message : String(err),
        retryable: false,
      };
    }
  }

  private async executeChainBalance(cfg: Record<string, any>, upstreamOutputs: Record<string, Record<string, Json>>): Promise<NodeOutcome<Json>> {
    const addrRes = resolveBinding(cfg.addressBinding, upstreamOutputs);
    if (!addrRes.ok) return { state: 'failed', code: addrRes.code, message: addrRes.message, retryable: false };
    const addr = String(addrRes.value);
    if (!isAddress(addr)) return { state: 'failed', code: 'INVALID_ADDRESS', message: `Invalid address "${addr}"`, retryable: false };

    const block = await this.chain.publicClient.getBlock({ blockTag: 'latest' });
    if (cfg.assetKind === 'erc20') {
      const tokenAddr = String(cfg.tokenAddress ?? '');
      if (!isAddress(tokenAddr)) return { state: 'failed', code: 'INVALID_TOKEN', message: 'Invalid ERC20 tokenAddress', retryable: false };
      const bal = (await this.chain.publicClient.readContract({
        address: tokenAddr as Address,
        abi: [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] }],
        functionName: 'balanceOf',
        args: [addr as Address],
        blockNumber: block.number,
      })) as bigint;
      return {
        state: 'succeeded',
        output: {
          address: addr.toLowerCase(),
          asset: tokenAddr.toLowerCase(),
          balanceBaseUnits: bal.toString(),
          decimals: Number(cfg.decimals ?? 6),
          blockNumber: block.number.toString(),
          blockHash: block.hash,
          observedAt: new Date().toISOString(),
        },
        activePorts: ['out'],
      };
    }
    const bal = await this.chain.publicClient.getBalance({ address: addr as Address, blockNumber: block.number });
    return {
      state: 'succeeded',
      output: {
        address: addr.toLowerCase(),
        asset: 'ETH',
        balanceBaseUnits: bal.toString(),
        decimals: 18,
        blockNumber: block.number.toString(),
        blockHash: block.hash,
        observedAt: new Date().toISOString(),
      },
      activePorts: ['out'],
    };
  }

  private async executeChainRead(cfg: Record<string, any>, upstreamOutputs: Record<string, Record<string, Json>>): Promise<NodeOutcome<Json>> {
    const rev = await this.prisma.contractRevision.findUnique({ where: { id: String(cfg.contractRevisionId ?? '') } });
    if (!rev) return { state: 'failed', code: 'CONTRACT_NOT_FOUND', message: 'Contract revision not found', retryable: false };
    const fnDesc = (rev.functions as any[]).find((f) => f.signature === cfg.signature);
    if (!fnDesc || !['view', 'pure'].includes(fnDesc.stateMutability)) {
      return { state: 'failed', code: 'INVALID_READ_FUNCTION', message: 'Signature must be view/pure in ABI', retryable: false };
    }
    const args: unknown[] = [];
    for (const a of (cfg.args ?? []) as Binding[]) {
      const r = resolveBinding(a, upstreamOutputs);
      if (!r.ok) return { state: 'failed', code: r.code, message: r.message, retryable: false };
      args.push(r.value);
    }
    const exactAbiItem = (rev.abi as any[]).find(
      (i) => i.type === 'function' && toFunctionSignature(i) === fnDesc.signature
    );
    if (!exactAbiItem) {
      return { state: 'failed', code: 'UNKNOWN_FUNCTION', message: 'Exact ABI item not found', retryable: false };
    }
    const singleAbi = [exactAbiItem] as unknown as Abi;
    const block = await this.chain.publicClient.getBlock({ blockTag: 'latest' });
    const data = encodeFunctionData({ abi: singleAbi, functionName: fnDesc.name, args });
    const callRes = await this.chain.publicClient.call({ to: rev.address as Address, data, blockNumber: block.number });
    const decoded = decodeFunctionResult({ abi: singleAbi, functionName: fnDesc.name, data: (callRes.data ?? '0x') as Hex });
    return {
      state: 'succeeded',
      output: jsonSafe({ contractAddress: rev.address, signature: fnDesc.signature, result: decoded, blockNumber: block.number.toString(), blockHash: block.hash }),
      activePorts: ['out'],
    };
  }

  private async executeChainSimulate(cfg: Record<string, any>, upstreamOutputs: Record<string, Record<string, Json>>): Promise<NodeOutcome<Json>> {
    const rev = await this.prisma.contractRevision.findUnique({ where: { id: String(cfg.contractRevisionId ?? '') } });
    if (!rev) return { state: 'failed', code: 'CONTRACT_NOT_FOUND', message: 'Contract revision not found', retryable: false };
    const fnDesc = (rev.functions as any[]).find((f) => f.signature === cfg.signature);
    if (!fnDesc) return { state: 'failed', code: 'UNKNOWN_FUNCTION', message: 'Function signature not in ABI', retryable: false };
    const exactAbiItem = (rev.abi as any[]).find(
      (i) => i.type === 'function' && toFunctionSignature(i) === fnDesc.signature
    );
    if (!exactAbiItem) {
      return { state: 'failed', code: 'UNKNOWN_FUNCTION', message: 'Exact ABI item not found', retryable: false };
    }
    const singleAbi = [exactAbiItem] as unknown as Abi;
    const args: unknown[] = [];
    for (const a of (cfg.args ?? []) as Binding[]) {
      const r = resolveBinding(a, upstreamOutputs);
      if (!r.ok) return { state: 'failed', code: r.code, message: r.message, retryable: false };
      args.push(r.value);
    }
    const block = await this.chain.publicClient.getBlock({ blockTag: 'latest' });
    const calldata = encodeFunctionData({ abi: singleAbi, functionName: fnDesc.name, args });
    const calldataHash = keccak256(calldata);
    try {
      const callRes = await this.chain.publicClient.call({
        account: cfg.caller as Address,
        to: rev.address as Address,
        data: calldata,
        blockNumber: block.number,
      });
      return {
        state: 'succeeded',
        output: jsonSafe({
          success: true,
          simulationKind: 'target-only',
          target: rev.address,
          caller: String(cfg.caller).toLowerCase(),
          calldataHash,
          blockNumber: block.number.toString(),
          blockHash: block.hash,
          result: callRes.data ?? '0x',
        }),
        activePorts: ['out'],
      };
    } catch (err: any) {
      return {
        state: 'succeeded',
        output: jsonSafe({
          success: false,
          simulationKind: 'target-only',
          target: rev.address,
          caller: String(cfg.caller).toLowerCase(),
          calldataHash,
          blockNumber: block.number.toString(),
          blockHash: block.hash,
          revert: transactionMessage(err, 'The simulation reverted. Review the call arguments.'),
        }),
        activePorts: ['out'],
      };
    }
  }

  private async executeNotifyEmail(
    workspaceId: string,
    runId: string,
    nodeId: string,
    mode: string,
    cfg: Record<string, any>,
    upstreamOutputs: Record<string, Record<string, Json>>
  ): Promise<NodeOutcome<Json>> {
    const msgRes = resolveBinding(cfg.messageBinding, upstreamOutputs);
    if (!msgRes.ok) {
      return { state: 'failed', code: msgRes.code, message: msgRes.message, retryable: false };
    }
    const bodyText = String(msgRes.value ?? '');
    if (mode === 'TEST') {
      return {
        state: 'succeeded',
        output: {
          notificationId: `v3:email:${runId}:${nodeId}`,
          status: 'preview_skipped',
          previewOnly: true,
          queuedAt: new Date().toISOString(),
        },
        activePorts: ['out'],
      };
    }
    const gmailStatus = this.notifications.getGmailStatus();
    const eventType =
      cfg.eventType === 'WORKFLOW_FAILURE' || cfg.eventType === 'APPROVAL_REQUIRED'
        ? cfg.eventType
        : 'SETTLEMENT_SUCCESS';
    await this.notifications.enqueueWorkspaceEvent({
      workspaceId,
      eventType,
      payload: { runId, nodeId, subject: cfg.subject, message: bodyText },
      dedupeKey: `v3:email:${runId}:${nodeId}`,
    });
    return {
      state: 'succeeded',
      output: {
        notificationId: `v3:email:${runId}:${nodeId}`,
        status: gmailStatus.configured ? 'queued' : 'skipped_disabled',
        queuedAt: new Date().toISOString(),
      },
      activePorts: ['out'],
    };
  }

  async cancelV3Run(runId: string) {
    const run = await this.prisma.run.findUnique({
      where: { id: runId },
      include: {
        nodeRuns: true,
        actionRuns: { include: { nativeOperations: true } },
      },
    });
    if (!run) return null;

    const submittedOps = run.actionRuns.flatMap((a) => a.nativeOperations).filter((op) => op.status === 'SUBMITTED');
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`run-advance:${runId}`}))`;
      await tx.run.update({ where: { id: runId }, data: { status: 'CANCELLED' } });
      const cancelIds = run.nodeRuns
        .filter((n) => ['PENDING', 'READY', 'WAITING', 'WAITING_AGENT', 'WAITING_TIMER'].includes(n.status))
        .map((n) => n.id);
      if (cancelIds.length > 0) {
        await tx.nodeRun.updateMany({ where: { id: { in: cancelIds } }, data: { status: 'CANCELLED', endedAt: now } });
        await tx.job.updateMany({
          where: {
            resourceId: { in: cancelIds },
            kind: { in: ['EXECUTE_V3_NODE', 'EXECUTE_V3_NODE_RESUME'] },
            state: 'READY',
          },
          data: { state: 'DEAD', lastError: 'Run cancelled' },
        });
        await tx.agentTask.updateMany({
          where: { nodeRunId: { in: cancelIds }, status: { in: ['PENDING', 'LEASED'] } },
          data: { status: 'CANCELLED' },
        });
      }
      await tx.edgeState.updateMany({
        where: { runId, state: 'UNKNOWN' },
        data: { state: 'INACTIVE' },
      });
    });

    return {
      ok: true,
      runId,
      status: 'CANCELLED',
      submittedOperationsCount: submittedOps.length,
      warning:
        submittedOps.length > 0
          ? `${submittedOps.length} already-submitted on-chain operation(s) remain under reconciliation and cannot be cancelled off-chain.`
          : null,
    };
  }

  async retryV3Node(runId: string, nodeId: string) {
    const nr = await this.prisma.nodeRun.findUnique({
      where: { runId_nodeId: { runId, nodeId } },
      include: { run: true },
    });
    if (!nr) return { ok: false, code: 'NODE_NOT_FOUND', message: 'NodeRun not found' };
    if (nr.kind === 'chain.protectedPayment' || nr.actionRunId) {
      return {
        ok: false,
        code: 'PROTECTED_RETRY_FORBIDDEN',
        message: 'Protected financial actions cannot be blindly retried; reconcile existing operations or deploy a new policy.',
      };
    }
    if (nr.status !== 'FAILED') {
      return { ok: false, code: 'NOT_FAILED', message: `Node status is ${nr.status}, expected FAILED` };
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`run-advance:${runId}`}))`;
      await tx.nodeRun.update({ where: { id: nr.id }, data: { status: 'READY', errorCode: null } });
      await tx.run.update({ where: { id: runId }, data: { status: 'RUNNING', error: undefined } });
      await tx.job.create({
        data: {
          kind: 'EXECUTE_V3_NODE',
          resourceId: nr.id,
          dedupeKey: `v3:${runId}:${nodeId}:manual-retry:${Date.now()}`,
          state: 'READY',
        },
      });
    });
    return { ok: true, runId, nodeId, status: 'READY' };
  }

  async testV3Node(
    workspaceId: string,
    node: { id: string; kind: string; version?: number; config: Record<string, any> },
    upstreamOutputs: Record<string, Record<string, Json>>,
    triggerInput: Json
  ): Promise<NodeOutcome<Json>> {
    const kind = node.kind;
    if (kind === 'http.read') return this.executeHttpRead(workspaceId, node.config);
    if (kind === 'chain.balance') return this.executeChainBalance(node.config, upstreamOutputs);
    if (kind === 'chain.read') return this.executeChainRead(node.config, upstreamOutputs);
    if (kind === 'chain.simulate') return this.executeChainSimulate(node.config, upstreamOutputs);
    if (kind === 'chain.protectedPayment') {
      return {
        state: 'succeeded',
        output: {
          previewOnly: true,
          actionId: String(node.config?.actionId ?? ''),
          recipient: String(node.config?.recipient ?? ''),
          maxAmountBaseUnits: String(node.config?.maxAmountBaseUnits ?? '0'),
          status: 'PREVIEW_ONLY',
        },
        activePorts: ['out'],
      };
    }
    if (kind === 'agent.task' || kind === 'agent.propose' || kind === 'notify.email') {
      return {
        state: 'succeeded',
        output: {
          previewOnly: true,
          kind,
          config: jsonSafe(node.config),
          resolvedUpstream: jsonSafe(upstreamOutputs),
        },
        activePorts: ['out'],
      };
    }
    const handler = getV3NodeHandler(kind, node.version ?? 1);
    if (!handler) {
      return { state: 'failed', code: 'UNKNOWN_NODE', message: `No handler for ${kind}`, retryable: false };
    }
    return handler.execute(
      {
        runId: 'test-node-preview',
        versionId: 'draft-preview',
        graphHash: '0x0',
        planHash: '0x0',
        mode: 'TEST',
        initiatedBy: 'test-node',
        receivedAt: new Date().toISOString(),
        triggerInput,
        upstreamOutputs,
        incomingPorts: {},
      },
      node.config
    );
  }
}
