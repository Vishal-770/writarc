import { transactionMessage } from '@writarc/policy-ir/transaction-message';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  decodeEventLog,
  decodeFunctionResult,
  encodeFunctionData,
  isAddress,
  keccak256,
  stringToHex,
  toEventSelector,
  toEventSignature,
  toFunctionSelector,
  toFunctionSignature,
  type Abi,
  type Address,
  type Hex,
} from 'viem';
import { z } from 'zod';
import { SessionGuard } from '../auth/guards.js';
import { ChainService } from '../chain/chain.service.js';
import { getEnv } from '../env.js';
import { PrismaService } from '../prisma.service.js';

function jsonSafe(obj: unknown): any {
  return JSON.parse(JSON.stringify(obj, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
}

const createContractSchema = z.object({
  workspaceId: z.string().uuid(),
  name: z.string().min(1).max(80),
  description: z.string().max(500).default(''),
  address: z.string().refine((v) => isAddress(v), 'Invalid contract address'),
  abi: z.array(z.record(z.unknown())).min(1).max(500),
});

const newRevisionSchema = z.object({
  address: z.string().refine((v) => isAddress(v), 'Invalid contract address').optional(),
  abi: z.array(z.record(z.unknown())).min(1).max(500),
});

const testReadSchema = z.object({
  revisionId: z.string().uuid().optional(),
  signature: z.string().min(1).max(256),
  args: z.array(z.unknown()).default([]),
});

const simulateSchema = z.object({
  revisionId: z.string().uuid().optional(),
  signature: z.string().min(1).max(256),
  caller: z.string().refine((v) => isAddress(v), 'Invalid caller address'),
  args: z.array(z.unknown()).default([]),
});

const testEventSchema = z.object({
  revisionId: z.string().uuid().optional(),
  eventSignature: z.string().min(1).max(256),
  fromBlock: z.string().regex(/^[0-9]+$/).optional(),
  toBlock: z.string().regex(/^[0-9]+$/).optional(),
});

export function parseContractAbiDescriptors(abi: Abi) {
  const functions: any[] = [];
  const events: any[] = [];
  const seenSigs = new Set<string>();

  for (const item of abi as any[]) {
    if (item.type === 'function') {
      const sig = toFunctionSignature(item);
      if (seenSigs.has(`fn:${sig}`)) continue;
      seenSigs.add(`fn:${sig}`);
      functions.push({
        name: item.name,
        signature: sig,
        selector: toFunctionSelector(item),
        stateMutability: item.stateMutability ?? 'nonpayable',
        inputs: item.inputs ?? [],
        outputs: item.outputs ?? [],
      });
    } else if (item.type === 'event') {
      if (item.anonymous) continue;
      const sig = toEventSignature(item);
      if (seenSigs.has(`ev:${sig}`)) continue;
      seenSigs.add(`ev:${sig}`);
      events.push({
        name: item.name,
        signature: sig,
        topic0: toEventSelector(item),
        inputs: item.inputs ?? [],
      });
    }
  }
  return { functions, events };
}

@Controller()
@UseGuards(SessionGuard)
export class ContractsController {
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

  @Get('contracts')
  async list(@Query('workspaceId') workspaceId: string, @Req() req: any) {
    await this.assertMember(workspaceId, req.user.id);
    const contracts = await this.prisma.contractConnection.findMany({
      where: { workspaceId, archivedAt: null },
      include: {
        revisions: { orderBy: { revision: 'desc' }, take: 1 },
      },
      orderBy: { updatedAt: 'desc' },
    });
    return jsonSafe({ contracts });
  }

  @Post('contracts')
  async create(@Body() body: unknown, @Req() req: any) {
    const parsed = createContractSchema.parse(body);
    await this.assertMember(parsed.workspaceId, req.user.id, true);

    const abiJson = JSON.stringify(parsed.abi);
    if (Buffer.byteLength(abiJson, 'utf8') > 262_144) {
      throw new BadRequestException({ code: 'ABI_TOO_LARGE', message: 'ABI exceeds 256 KiB limit' });
    }

    const address = parsed.address.toLowerCase() as Address;
    const [bytecode, block] = await Promise.all([
      this.chain.publicClient.getCode({ address }),
      this.chain.publicClient.getBlock({ blockTag: 'latest' }),
    ]);

    if (!bytecode || bytecode === '0x') {
      throw new BadRequestException({
        code: 'NO_CONTRACT_CODE',
        message: `No deployed bytecode found at ${address} on Base Sepolia`,
      });
    }

    const abiHash = keccak256(stringToHex(abiJson));
    const observedCodeHash = keccak256(bytecode);
    const { functions, events } = parseContractAbiDescriptors(parsed.abi as unknown as Abi);

    const created = await this.prisma.$transaction(async (tx) => {
      const conn = await tx.contractConnection.create({
        data: {
          workspaceId: parsed.workspaceId,
          name: parsed.name,
          description: parsed.description,
        },
      });
      const rev = await tx.contractRevision.create({
        data: {
          connectionId: conn.id,
          revision: 1,
          chainId: getEnv().CHAIN_ID,
          address,
          abi: jsonSafe(parsed.abi),
          abiHash,
          observedCodeHash,
          observedBlock: block.number,
          functions: jsonSafe(functions),
          events: jsonSafe(events),
          verification: 'CODE_PRESENT',
        },
      });
      const updated = await tx.contractConnection.update({
        where: { id: conn.id },
        data: { currentRevisionId: rev.id },
        include: { revisions: true },
      });
      return updated;
    });

    return jsonSafe({ contract: created });
  }

  @Get('contracts/:id')
  async getOne(@Param('id') id: string, @Req() req: any) {
    const contract = await this.prisma.contractConnection.findUnique({
      where: { id },
      include: { revisions: { orderBy: { revision: 'desc' } } },
    });
    if (!contract) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Contract not found' });
    await this.assertMember(contract.workspaceId, req.user.id);
    return jsonSafe({ contract });
  }

  @Post('contracts/:id/revisions')
  async addRevision(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const conn = await this.prisma.contractConnection.findUnique({
      where: { id },
      include: { revisions: { orderBy: { revision: 'desc' }, take: 1 } },
    });
    if (!conn) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Contract not found' });
    await this.assertMember(conn.workspaceId, req.user.id, true);

    const parsed = newRevisionSchema.parse(body);
    const address = (parsed.address ?? conn.revisions[0]?.address ?? '').toLowerCase() as Address;
    if (!isAddress(address)) throw new BadRequestException({ code: 'INVALID_ADDRESS', message: 'Invalid address' });

    const [bytecode, block] = await Promise.all([
      this.chain.publicClient.getCode({ address }),
      this.chain.publicClient.getBlock({ blockTag: 'latest' }),
    ]);
    if (!bytecode || bytecode === '0x') {
      throw new BadRequestException({ code: 'NO_CONTRACT_CODE', message: 'No code at address' });
    }

    const abiJson = JSON.stringify(parsed.abi);
    const abiHash = keccak256(stringToHex(abiJson));
    const observedCodeHash = keccak256(bytecode);
    const { functions, events } = parseContractAbiDescriptors(parsed.abi as unknown as Abi);
    const nextRevNo = (conn.revisions[0]?.revision ?? 0) + 1;

    const rev = await this.prisma.$transaction(async (tx) => {
      const r = await tx.contractRevision.create({
        data: {
          connectionId: conn.id,
          revision: nextRevNo,
          chainId: getEnv().CHAIN_ID,
          address,
          abi: jsonSafe(parsed.abi),
          abiHash,
          observedCodeHash,
          observedBlock: block.number,
          functions: jsonSafe(functions),
          events: jsonSafe(events),
          verification: 'CODE_PRESENT',
        },
      });
      await tx.contractConnection.update({
        where: { id: conn.id },
        data: { currentRevisionId: r.id },
      });
      return r;
    });

    return jsonSafe({ revision: rev });
  }

  @Post('contracts/:id/test-read')
  async testRead(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const conn = await this.prisma.contractConnection.findUnique({
      where: { id },
      include: { revisions: { orderBy: { revision: 'desc' } } },
    });
    if (!conn) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Contract not found' });
    await this.assertMember(conn.workspaceId, req.user.id);

    const parsed = testReadSchema.parse(body);
    const rev = parsed.revisionId
      ? conn.revisions.find((r) => r.id === parsed.revisionId)
      : conn.revisions[0];
    if (!rev) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Contract revision not found' });

    const fnDesc = (rev.functions as any[]).find((f) => f.signature === parsed.signature);
    if (!fnDesc || !['view', 'pure'].includes(fnDesc.stateMutability)) {
      throw new BadRequestException({
        code: 'INVALID_READ_FUNCTION',
        message: 'Function must be a view/pure function in the contract ABI',
      });
    }

    const exactAbiItem = (rev.abi as any[]).find(
      (i) => i.type === 'function' && toFunctionSignature(i) === fnDesc.signature
    );
    if (!exactAbiItem) {
      throw new BadRequestException({ code: 'UNKNOWN_FUNCTION', message: 'Exact ABI item not found' });
    }
    const singleAbi = [exactAbiItem] as unknown as Abi;

    const block = await this.chain.publicClient.getBlock({ blockTag: 'latest' });
    const data = encodeFunctionData({
      abi: singleAbi,
      functionName: fnDesc.name,
      args: parsed.args,
    });
    const callRes = await this.chain.publicClient.call({
      to: rev.address as Address,
      data,
      blockNumber: block.number,
    });
    const decoded = decodeFunctionResult({
      abi: singleAbi,
      functionName: fnDesc.name,
      data: (callRes.data ?? '0x') as Hex,
    });

    return jsonSafe({
      contractAddress: rev.address,
      signature: fnDesc.signature,
      result: decoded,
      blockNumber: block.number.toString(),
      blockHash: block.hash,
    });
  }

  @Post('contracts/:id/simulate')
  async simulate(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const conn = await this.prisma.contractConnection.findUnique({
      where: { id },
      include: { revisions: { orderBy: { revision: 'desc' } } },
    });
    if (!conn) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Contract not found' });
    await this.assertMember(conn.workspaceId, req.user.id);

    const parsed = simulateSchema.parse(body);
    const rev = parsed.revisionId
      ? conn.revisions.find((r) => r.id === parsed.revisionId)
      : conn.revisions[0];
    if (!rev) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Contract revision not found' });

    const fnDesc = (rev.functions as any[]).find((f) => f.signature === parsed.signature);
    if (!fnDesc) {
      throw new BadRequestException({ code: 'UNKNOWN_FUNCTION', message: 'Signature not found in ABI' });
    }

    const exactAbiItem = (rev.abi as any[]).find(
      (i) => i.type === 'function' && toFunctionSignature(i) === fnDesc.signature
    );
    if (!exactAbiItem) {
      throw new BadRequestException({ code: 'UNKNOWN_FUNCTION', message: 'Exact ABI item not found' });
    }
    const singleAbi = [exactAbiItem] as unknown as Abi;

    const block = await this.chain.publicClient.getBlock({ blockTag: 'latest' });
    const calldata = encodeFunctionData({
      abi: singleAbi,
      functionName: fnDesc.name,
      args: parsed.args,
    });
    const calldataHash = keccak256(calldata);

    try {
      const callRes = await this.chain.publicClient.call({
        account: parsed.caller as Address,
        to: rev.address as Address,
        data: calldata,
        blockNumber: block.number,
      });
      let decoded: unknown = callRes.data ?? '0x';
      if ((fnDesc.outputs ?? []).length > 0 && callRes.data) {
        decoded = decodeFunctionResult({
          abi: singleAbi,
          functionName: fnDesc.name,
          data: callRes.data,
        });
      }
      return jsonSafe({
        success: true,
        simulationKind: 'target-only',
        target: rev.address,
        caller: parsed.caller.toLowerCase(),
        calldataHash,
        blockNumber: block.number.toString(),
        blockHash: block.hash,
        result: decoded,
      });
    } catch (err: any) {
      return jsonSafe({
        success: false,
        simulationKind: 'target-only',
        target: rev.address,
        caller: parsed.caller.toLowerCase(),
        calldataHash,
        blockNumber: block.number.toString(),
        blockHash: block.hash,
        revert: transactionMessage(err, 'The simulation reverted. Review the call arguments.'),
      });
    }
  }

  @Post('contracts/:id/test-event')
  async testEvent(@Param('id') id: string, @Body() body: unknown, @Req() req: any) {
    const conn = await this.prisma.contractConnection.findUnique({
      where: { id },
      include: { revisions: { orderBy: { revision: 'desc' } } },
    });
    if (!conn) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Contract not found' });
    await this.assertMember(conn.workspaceId, req.user.id);

    const parsed = testEventSchema.parse(body);
    const rev = parsed.revisionId
      ? conn.revisions.find((r) => r.id === parsed.revisionId)
      : conn.revisions[0];
    if (!rev) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Contract revision not found' });

    const evDesc = (rev.events as any[]).find((e) => e.signature === parsed.eventSignature);
    if (!evDesc) {
      throw new BadRequestException({ code: 'INVALID_ABI_EVENT', message: 'Event signature not in ABI' });
    }

    const latest = await this.chain.publicClient.getBlockNumber();
    const toBlock = parsed.toBlock ? BigInt(parsed.toBlock) : latest;
    const fromBlock = parsed.fromBlock ? BigInt(parsed.fromBlock) : toBlock > 100n ? toBlock - 100n : 0n;
    if (toBlock < fromBlock || toBlock - fromBlock > 200n) {
      throw new BadRequestException({ code: 'RPC_RANGE_ERROR', message: 'Historical sample range max 200 blocks' });
    }

    const abiItem = (rev.abi as any[]).find(
      (i) => i.type === 'event' && !i.anonymous && toEventSignature(i) === evDesc.signature
    );
    const rawLogs = await this.chain.publicClient.getLogs({
      address: rev.address as Address,
      event: abiItem,
      fromBlock,
      toBlock,
    });

    const decodedLogs = rawLogs.slice(0, 25).map((log) => {
      const dec = decodeEventLog({
        abi: [abiItem],
        data: log.data,
        topics: log.topics,
      }) as unknown as { args: unknown };
      return {
        eventSignature: evDesc.signature,
        emitter: rev.address,
        blockNumber: log.blockNumber?.toString(),
        blockHash: log.blockHash,
        transactionHash: log.transactionHash,
        logIndex: log.logIndex,
        args: dec.args,
      };
    });

    return jsonSafe({
      fromBlock: fromBlock.toString(),
      toBlock: toBlock.toString(),
      count: rawLogs.length,
      logs: decodedLogs,
    });
  }

  @Post('contracts/:id/archive')
  async archive(@Param('id') id: string, @Req() req: any) {
    const conn = await this.prisma.contractConnection.findUnique({ where: { id } });
    if (!conn) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Contract not found' });
    await this.assertMember(conn.workspaceId, req.user.id, true);
    const updated = await this.prisma.contractConnection.update({
      where: { id },
      data: { archivedAt: new Date() },
    });
    return jsonSafe({ contract: updated });
  }
}
