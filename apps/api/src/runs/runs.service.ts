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
  type Abi,
  type Address,
  type Hex,
} from 'viem';
import { baseSepolia } from 'viem/chains';
import { safeHttpRead } from '../connections/connections.controller.js';
import { TxStatus } from '@bloxchain/sdk';
import { buildApproval, reconcile, submitApproval } from '@gwc/bloxchain-adapter';
import {
  buildVaultDomain,
  HUMAN_APPROVAL_EIP712_TYPES,
  INTENT_EIP712_TYPES,
  RISK_APPROVAL_EIP712_TYPES,
} from '@gwc/policy-ir';
import { stableStringify } from '@gwc/compiler';
import {
  resolveBinding,
  type Binding,
  type CompiledGraphPlan,
  type Json,
  type NodeOutcome,
} from '@gwc/policy-ir';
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
} from '@gwc/runtime';
import { ChainService } from '../chain/chain.service.js';
import { getEnv } from '../env.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PrismaService } from '../prisma.service.js';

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
  private busy = false;
  private readonly workerId = `worker-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;

  constructor(
    private readonly prisma: PrismaService,
    private readonly chain: ChainService,
    private readonly notifications: NotificationsService
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.tick();
    }, 1500);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      const job = await claimNextJob(this.prisma, this.workerId);
      if (!job) return;
      try {
        await this.processJob(job);
        await completeJob(this.prisma, job.id, job.fence, this.workerId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (job.attempts >= job.maxAttempts) {
          await markJobDead(this.prisma, job.id, job.fence, this.workerId, msg);
        } else {
          await rescheduleJob(this.prisma, job.id, job.fence, this.workerId, msg, 3000);
        }
      }
    } finally {
      this.busy = false;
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
    const amountStr = inputAmounts[ar.actionId];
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

    const txHash = await submitApproval(
      this.chain.publicClient,
      this.chain.broadcasterWallet,
      baseSepolia,
      dep.account.address as Address,
      metaTx
    );

    const bAddr = this.chain.getBroadcasterAddress().toLowerCase();
    await this.prisma.$transaction(async (tx) => {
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

    const outcome = await reconcile(
      this.chain.publicClient,
      baseSepolia,
      dep.account.address as Address,
      BigInt(op.nativeId.toString()),
      attempt.txHash as Hex,
      dep.account.owner as Address,
      vaultAbi
    );

    const settleNode = op.actionRun.nodeRuns.find((n) => n.kind === 'chain.settle');
    const succeeded = outcome.outerStatus === 'success' && outcome.recordStatus === TxStatus.COMPLETED;

    await this.prisma.$transaction(async (tx) => {
      await tx.txAttempt.update({
        where: { id: attempt.id },
        data: {
          status: succeeded ? 'CONFIRMED' : 'FAILED',
          blockNumber: outcome.blockNumber,
          receiptStatus: outcome.outerStatus,
        },
      });
      await tx.nativeOperation.update({
        where: { id: op.id },
        data: {
          nativeStatusRaw: outcome.recordStatus,
          status: succeeded ? 'COMPLETED' : 'FAILED',
        },
      });
      await tx.actionRun.update({
        where: { id: op.actionRunId },
        data: {
          status: succeeded ? 'SETTLED' : 'FAILED',
          completedTx: succeeded ? attempt.txHash : null,
        },
      });
      if (settleNode) {
        await tx.nodeRun.update({
          where: { id: settleNode.id },
          data: {
            status: succeeded ? 'DONE' : 'FAILED',
            endedAt: new Date(),
            outputRef: { txHash: attempt.txHash, nativeStatus: outcome.recordStatusName },
            errorCode: succeeded ? null : outcome.innerOutcomes[0]?.failure?.errorName ?? 'NATIVE_EXECUTION_FAILED',
          },
        });
      }
    });

    if (succeeded) {
      await this.unlockReadyDependents(op.actionRun.runId);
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
      await this.notifications
        .enqueueWorkspaceEvent({
          workspaceId: op.actionRun.run.workspaceId,
          eventType: 'WORKFLOW_FAILURE',
          payload: {
            runId: op.actionRun.runId,
            actionIndex: op.actionRun.actionIndex,
            error: outcome.innerOutcomes[0]?.failure?.errorName ?? 'NATIVE_EXECUTION_FAILED',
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
    const actionRuns = await this.prisma.actionRun.findMany({ where: { runId } });
    const status = deriveRunStatus(actionRuns.map((a) => a.status as ActionStatus));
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

    // Durable timer node (flow.wait)
    if (nr.kind === 'flow.wait' && !isResume) {
      const cfg = compiledNode.config as Record<string, any>;
      const wakeAt =
        cfg.mode === 'timestamp' && cfg.untilIso
          ? new Date(cfg.untilIso)
          : new Date(Date.now() + Math.min(Number(cfg.durationSeconds ?? 5), 86400) * 1000);
      await this.prisma.$transaction(async (tx) => {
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
    try {
      if (nr.kind === 'flow.wait' && isResume) {
        outcome = {
          state: 'succeeded',
          output: { input: upstreamOutputs, resumedAt: new Date().toISOString() },
          activePorts: ['out'],
        };
      } else if (nr.kind === 'http.read') {
        outcome = await this.executeHttpRead(nr.run.workspaceId, compiledNode.config as any);
      } else if (nr.kind === 'chain.balance') {
        outcome = await this.executeChainBalance(compiledNode.config as any, upstreamOutputs);
      } else if (nr.kind === 'chain.read') {
        outcome = await this.executeChainRead(compiledNode.config as any, upstreamOutputs);
      } else if (nr.kind === 'chain.simulate') {
        outcome = await this.executeChainSimulate(compiledNode.config as any, upstreamOutputs);
      } else if (nr.kind === 'notify.email') {
        outcome = await this.executeNotifyEmail(nr.run.workspaceId, nr.run.id, nr.nodeId, compiledNode.config as any, upstreamOutputs);
      } else {
        const handler = getV3NodeHandler(nr.kind, nr.kindVersion);
        if (!handler) {
          throw new Error(`No V3 handler registered for ${nr.kind} v${nr.kindVersion}`);
        }
        outcome = await handler.execute(
          {
            runId: nr.run.id,
            versionId: nr.run.versionId!,
            graphHash: nr.run.version.graphHash ?? nr.run.version.semanticHash,
            planHash: nr.run.version.planHash ?? nr.run.version.semanticHash,
            mode: (nr.run.mode as 'LIVE' | 'TEST') ?? 'LIVE',
            initiatedBy: nr.run.initiatedBy ?? 'unknown',
            receivedAt: nr.run.createdAt.toISOString(),
            triggerInput: nr.run.input as Json,
            upstreamOutputs,
            incomingPorts,
          },
          compiledNode.config
        );
      }
    } catch (err) {
      outcome = {
        state: 'failed',
        code: 'HANDLER_EXCEPTION',
        message: err instanceof Error ? err.message : String(err),
        retryable: false,
      };
    }

    const endedAt = new Date();
    const inputHash = keccak256(stringToHex(stableStringify(upstreamOutputs)));

    await this.prisma.$transaction(async (tx) => {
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
          await tx.run.update({
            where: { id: nr.run.id },
            data: { output: jsonSafe(outcome.output) },
          });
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

      const allNodeRuns = await tx.nodeRun.findMany({ where: { runId: nr.run.id } });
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

  async completeV3AgentTask(nodeRunId: string, output: Json) {
    const nr = await this.prisma.nodeRun.findUnique({
      where: { id: nodeRunId },
      include: { run: true },
    });
    if (!nr) return;

    const endedAt = new Date();
    const inputHash = keccak256(stringToHex(stableStringify(nr.inputRef ?? {})));
    const outputHash = keccak256(stringToHex(stableStringify(output)));

    await this.prisma.$transaction(async (tx) => {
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
          outputPorts: ['out'],
          endedAt,
        },
      });

      const outgoingEdges = await tx.edgeState.findMany({
        where: { runId: nr.runId, fromNodeId: nr.nodeId },
      });
      const touchedTargets = new Set<string>();
      for (const edge of outgoingEdges) {
        await tx.edgeState.update({
          where: { id: edge.id },
          data: { state: 'ACTIVE', payload: jsonSafe(output) },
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
        await tx.nodeRun.update({ where: { id: targetNr.id }, data: { status: 'READY' } });
        await tx.job.create({
          data: {
            kind: 'EXECUTE_V3_NODE',
            resourceId: targetNr.id,
            dedupeKey: `v3:${nr.runId}:${targetNodeId}:1`,
            state: 'READY',
          },
        });
      }

      await tx.run.update({ where: { id: nr.runId }, data: { status: 'RUNNING' } });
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
    const block = await this.chain.publicClient.getBlock({ blockTag: 'latest' });
    const data = encodeFunctionData({ abi: rev.abi as unknown as Abi, functionName: fnDesc.name, args });
    const callRes = await this.chain.publicClient.call({ to: rev.address as Address, data, blockNumber: block.number });
    const decoded = decodeFunctionResult({ abi: rev.abi as unknown as Abi, functionName: fnDesc.name, data: (callRes.data ?? '0x') as Hex });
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
    const args: unknown[] = [];
    for (const a of (cfg.args ?? []) as Binding[]) {
      const r = resolveBinding(a, upstreamOutputs);
      if (!r.ok) return { state: 'failed', code: r.code, message: r.message, retryable: false };
      args.push(r.value);
    }
    const block = await this.chain.publicClient.getBlock({ blockTag: 'latest' });
    const calldata = encodeFunctionData({ abi: rev.abi as unknown as Abi, functionName: fnDesc.name, args });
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
          revert: err?.shortMessage ?? err?.message ?? 'Reverted',
        }),
        activePorts: ['out'],
      };
    }
  }

  private async executeNotifyEmail(
    workspaceId: string,
    runId: string,
    nodeId: string,
    cfg: Record<string, any>,
    upstreamOutputs: Record<string, Record<string, Json>>
  ): Promise<NodeOutcome<Json>> {
    const msgRes = resolveBinding(cfg.messageBinding, upstreamOutputs);
    const bodyText = msgRes.ok ? String(msgRes.value ?? '') : '';
    await this.notifications.enqueueWorkspaceEvent({
      workspaceId,
      eventType: 'SETTLEMENT_SUCCESS',
      payload: { runId, nodeId, subject: cfg.subject, message: bodyText },
      dedupeKey: `v3:email:${runId}:${nodeId}`,
    });
    return {
      state: 'succeeded',
      output: {
        notificationId: `v3:email:${runId}:${nodeId}`,
        status: process.env.GMAIL_ENABLED === 'true' ? 'queued' : 'skipped_disabled',
        queuedAt: new Date().toISOString(),
      },
      activePorts: ['out'],
    };
  }
}
