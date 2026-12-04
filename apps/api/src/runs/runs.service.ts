import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  encodeFunctionData,
  hashTypedData,
  keccak256,
  parseEventLogs,
  stringToHex,
  toBytes,
  toFunctionSelector,
  type Address,
  type Hex,
} from 'viem';
import { baseSepolia } from 'viem/chains';
import { TxStatus } from '@bloxchain/sdk';
import { buildApproval, reconcile, submitApproval } from '@gwc/bloxchain-adapter';
import {
  buildVaultDomain,
  HUMAN_APPROVAL_EIP712_TYPES,
  INTENT_EIP712_TYPES,
  RISK_APPROVAL_EIP712_TYPES,
} from '@gwc/policy-ir';
import {
  claimNextJob,
  completeJob,
  decryptEnvelope,
  deriveRunStatus,
  encryptEnvelope,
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

  private async processJob(job: { id: string; kind: string; resourceId: string }) {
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

    const dep = ar.run.deployment;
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
    const dep = op.actionRun.run.deployment;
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
    const dep = op.actionRun.run.deployment;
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
          workspaceId: op.actionRun.run.deployment.workspaceId,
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
          workspaceId: op.actionRun.run.deployment.workspaceId,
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
    if (!run) return;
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
}
