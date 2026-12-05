import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { stableStringify } from '@writarc/compiler';
import { type CompiledGraphPlan } from '@writarc/policy-ir';
import { decodeEventLog, keccak256, stringToHex, toEventSignature, type Address } from 'viem';
import { ChainService } from '../chain/chain.service.js';
import { getEnv } from '../env.js';
import { PrismaService } from '../prisma.service.js';

function jsonSafe(obj: unknown): any {
  return JSON.parse(JSON.stringify(obj, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
}

@Injectable()
export class EventsService implements OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly chain: ChainService
  ) {}

  onModuleInit() {
    const intervalMs = getEnv().EVENTS_POLL_INTERVAL_MS;
    this.timer = setInterval(() => {
      void this.pollAll().catch(() => undefined);
    }, intervalMs);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async pollAll() {
    if (this.busy) return;
    this.busy = true;
    try {
      const activations = await this.prisma.activation.findMany({
        where: { enabled: true, triggerKind: 'trigger.blockchainEvent' },
        include: { version: true },
      });
      if (activations.length === 0) return;

      const targetChainId = getEnv().CHAIN_ID;
      const chainId = await this.chain.getCachedChainId();
      if (chainId !== targetChainId) return;
      if (!(await this.chain.hasEventBudgetRemaining())) return;

      // Shared block polling & per-cycle block/log caches to minimize Alchemy CU usage
      const latestBlock = await this.chain.rpcCall('low', 10, () => this.chain.publicClient.getBlockNumber());
      const blockCache = new Map<bigint, any>();
      const logsCache = new Map<string, any[]>();

      for (const act of activations) {
        await this.prisma
          .$transaction(
            async (tx) => {
              const lockRows = await tx.$queryRaw<Array<{ locked: boolean }>>`
                SELECT pg_try_advisory_xact_lock(hashtext(${`event-act:${act.id}`})) AS locked
              `;
              if (!lockRows[0]?.locked) return;
              await this.pollActivation(act, { latestBlock, blockCache, logsCache }).catch(() => undefined);
            },
            { timeout: 60000 }
          )
          .catch(() => undefined);
      }
    } finally {
      this.busy = false;
    }
  }

  async pollActivation(
    act: any,
    shared?: { latestBlock: bigint; blockCache: Map<bigint, any>; logsCache: Map<string, any[]> }
  ): Promise<{ processedLogs: number; runsCreated: number; fromBlock?: string; toBlock?: string }> {
    const plan = act.version.executionPlan as unknown as CompiledGraphPlan;
    const trigNode = plan.nodes.find((n) => n.id === plan.triggerNodeId);
    if (!trigNode) return { processedLogs: 0, runsCreated: 0 };

    const cfg = trigNode.config as Record<string, any>;
    const targetChainId = getEnv().CHAIN_ID;
    const rev = await this.prisma.contractRevision.findUnique({
      where: { id: String(cfg.contractRevisionId ?? '') },
    });
    if (!rev || rev.chainId !== targetChainId) return { processedLogs: 0, runsCreated: 0 };

    const abiItem = (rev.abi as any[]).find(
      (i) => i.type === 'event' && !i.anonymous && toEventSignature(i) === cfg.eventSignature
    );
    if (!abiItem) return { processedLogs: 0, runsCreated: 0 };

    const getCachedBlock = async (blockNumber: bigint) => {
      if (shared?.blockCache.has(blockNumber)) return shared.blockCache.get(blockNumber);
      const blk = await this.chain.rpcCall('low', 20, () =>
        this.chain.publicClient.getBlock({ blockNumber })
      );
      shared?.blockCache.set(blockNumber, blk);
      return blk;
    };

    const defaultConfirmations = getEnv().CHAIN_CONFIRMATIONS;
    const confirmations = BigInt(Math.max(1, Number(cfg.confirmations ?? defaultConfirmations)));
    const latest =
      shared?.latestBlock ??
      (await this.chain.rpcCall('low', 10, () => this.chain.publicClient.getBlockNumber()));
    if (latest <= confirmations) return { processedLogs: 0, runsCreated: 0 };
    const safeHead = latest - confirmations;

    let fromBlock: bigint;
    if (act.cursorBlock !== null && act.cursorBlock !== undefined) {
      const cursorBlk = BigInt(act.cursorBlock);
      const blk = await getCachedBlock(cursorBlk);
      if (act.cursorHash && blk.hash !== act.cursorHash) {
        // Reorg detected: rewind to latest matching checkpoint
        const checkpoints = await this.prisma.eventCheckpoint.findMany({
          where: { activationId: act.id },
          orderBy: { blockNumber: 'desc' },
          take: 10,
        });
        let rewindBlock = cursorBlk > 10n ? cursorBlk - 10n : 0n;
        for (const cp of checkpoints) {
          const cpBlk = await getCachedBlock(cp.blockNumber);
          if (cpBlk.hash === cp.blockHash) {
            rewindBlock = cp.blockNumber;
            break;
          }
        }
        await this.prisma.eventInbox.updateMany({
          where: { activationId: act.id, blockNumber: { gt: rewindBlock } },
          data: { status: 'ORPHANED' },
        });
        fromBlock = rewindBlock + 1n;
      } else {
        fromBlock = cursorBlk + 1n;
      }
    } else {
      fromBlock = cfg.startBlock ? BigInt(cfg.startBlock) : safeHead;
    }

    if (fromBlock > safeHead) return { processedLogs: 0, runsCreated: 0 };
    const maxBatch = BigInt(getEnv().EVENTS_BATCH_BLOCKS);
    const toBlock = fromBlock + maxBatch - 1n < safeHead ? fromBlock + maxBatch - 1n : safeHead;

    const indexedArgs =
      cfg.indexedFilter && typeof cfg.indexedFilter === 'object' && Object.keys(cfg.indexedFilter).length > 0
        ? (cfg.indexedFilter as Record<string, unknown>)
        : undefined;

    // Grouped event query: share raw eth_getLogs per (address, fromBlock, toBlock) when no indexedFilter
    const groupKey = !indexedArgs ? `${rev.address.toLowerCase()}:${fromBlock}:${toBlock}` : '';
    let logs: any[];
    if (groupKey && shared?.logsCache.has(groupKey)) {
      const rawLogs = shared.logsCache.get(groupKey)!;
      logs = rawLogs.filter((l) => {
        try {
          decodeEventLog({ abi: [abiItem], data: l.data, topics: l.topics });
          return true;
        } catch {
          return false;
        }
      });
    } else if (groupKey && shared) {
      const rawLogs = await this.chain.rpcCall('low', 60, () =>
        this.chain.publicClient.getLogs({
          address: rev.address as Address,
          fromBlock,
          toBlock,
        })
      );
      shared.logsCache.set(groupKey, rawLogs);
      logs = rawLogs.filter((l) => {
        try {
          decodeEventLog({ abi: [abiItem], data: l.data, topics: l.topics });
          return true;
        } catch {
          return false;
        }
      });
    } else {
      logs = await this.chain.rpcCall('low', 60, () =>
        this.chain.publicClient.getLogs({
          address: rev.address as Address,
          event: abiItem,
          ...(indexedArgs ? { args: indexedArgs } : {}),
          fromBlock,
          toBlock,
        })
      );
    }

    const sortedLogs = [...logs].sort((a, b) => {
      const bnDiff = Number((a.blockNumber ?? 0n) - (b.blockNumber ?? 0n));
      if (bnDiff !== 0) return bnDiff;
      const txDiff = (a.transactionIndex ?? 0) - (b.transactionIndex ?? 0);
      if (txDiff !== 0) return txDiff;
      return (a.logIndex ?? 0) - (b.logIndex ?? 0);
    });

    let runsCreated = 0;
    for (const log of sortedLogs) {
      if (!log.transactionHash || log.logIndex === undefined || log.blockNumber === undefined || !log.blockHash) {
        continue;
      }
      const existing = await this.prisma.eventInbox.findUnique({
        where: {
          activationId_chainId_txHash_logIndex: {
            activationId: act.id,
            chainId: targetChainId,
            txHash: log.transactionHash,
            logIndex: log.logIndex,
          },
        },
      });
      if (existing) continue;

      const dec = decodeEventLog({
        abi: [abiItem],
        data: log.data,
        topics: log.topics,
      }) as unknown as { args: unknown };

      const payload = jsonSafe({
        args: dec.args,
        eventSignature: cfg.eventSignature,
        emitter: rev.address,
        chainId: targetChainId,
        blockNumber: log.blockNumber.toString(),
        blockHash: log.blockHash,
        transactionHash: log.transactionHash,
        transactionIndex: log.transactionIndex ?? 0,
        logIndex: log.logIndex,
        removed: false,
      });
      const inputHash = keccak256(stringToHex(stableStringify(payload)));
      const idempotencyKey = `event:${log.transactionHash}:${log.logIndex}`;

      const isProtected = act.version.protectedProfile === 'FINANCIAL_V1';
      let dep: any = null;
      if (isProtected) {
        dep = act.deploymentId
          ? await this.prisma.deployment.findUnique({
              where: { id: act.deploymentId },
              include: { account: true, bindings: true, run: true },
            })
          : await this.prisma.deployment.findFirst({
              where: { versionId: act.versionId, state: 'ACTIVE' },
              include: { account: true, bindings: true, run: true },
              orderBy: { createdAt: 'desc' },
            });
        if (!dep || dep.state !== 'ACTIVE' || !dep.vaultAddress || dep.run) {
          // One-run-per-vault: record ignored event and do not allocate another run
          await this.prisma.eventInbox.create({
            data: {
              activationId: act.id,
              chainId: targetChainId,
              txHash: log.transactionHash!,
              logIndex: log.logIndex!,
              blockNumber: log.blockNumber!,
              blockHash: log.blockHash!,
              decoded: payload,
              status: 'IGNORED_CONSUMED',
            },
          });
          continue;
        }
      }

      await this.prisma.$transaction(async (tx) => {
        const run = await tx.run.create({
          data: {
            workspaceId: act.workspaceId,
            versionId: act.versionId,
            activationId: act.id,
            deploymentId: dep?.id ?? null,
            mode: 'LIVE',
            triggerKind: 'trigger.blockchainEvent',
            initiatedBy: `event:${rev.address}`,
            input: payload,
            inputHash,
            invocationHash: inputHash,
            idempotencyKey,
            status: isProtected ? 'WAITING' : 'QUEUED',
            expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
          },
        });
        await tx.eventInbox.create({
          data: {
            activationId: act.id,
            chainId: targetChainId,
            txHash: log.transactionHash!,
            logIndex: log.logIndex!,
            blockNumber: log.blockNumber!,
            blockHash: log.blockHash!,
            decoded: payload,
            status: 'PROCESSED',
            runId: run.id,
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
              status: isTrigger ? (isProtected ? 'WAITING_AGENT' : 'READY') : 'PENDING',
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
        if (triggerNodeRunId && isProtected && dep) {
          const proposerBinding = dep.bindings.find((b: any) => b.role === 'PROPOSER');
          if (proposerBinding) {
            const deploymentHash = keccak256(stringToHex(`${dep.chainId}:${dep.account.address}:${dep.vaultAddress}:${dep.policyHash}`));
            const authInput = jsonSafe({ chainId: dep.chainId, deploymentHash, inputHash, activationId: act.id, versionId: act.versionId });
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
          }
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
      });
      runsCreated += 1;
    }

    const toBlkInfo = await getCachedBlock(toBlock);
    await this.prisma.$transaction(async (tx) => {
      await tx.activation.update({
        where: { id: act.id },
        data: { cursorBlock: toBlock, cursorHash: toBlkInfo.hash },
      });
      await tx.eventCheckpoint.upsert({
        where: { activationId_blockNumber: { activationId: act.id, blockNumber: toBlock } },
        create: { activationId: act.id, blockNumber: toBlock, blockHash: toBlkInfo.hash },
        update: { blockHash: toBlkInfo.hash },
      });
    });

    return {
      processedLogs: sortedLogs.length,
      runsCreated,
      fromBlock: fromBlock.toString(),
      toBlock: toBlock.toString(),
    };
  }
}
