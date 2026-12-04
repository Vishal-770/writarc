import {
  ALL_ERROR_ABI,
  GuardController,
  readInnerOutcomes,
  txStatusName,
  type InnerTxOutcome,
} from '@bloxchain/sdk';
import type { Address, Chain, Hash, PublicClient, TransactionReceipt } from 'viem';

export interface NativeOutcome {
  txHash: Hash;
  outerStatus: TransactionReceipt['status'];
  blockNumber: bigint;
  gasUsed: bigint;
  innerOutcomes: InnerTxOutcome[];
  recordStatus: number;
  recordStatusName: string;
}

export async function reconcile(
  publicClient: PublicClient,
  chain: Chain,
  accountAddress: Address,
  txId: bigint,
  txHash: Hash,
  readAs: Address,
  extraAbi: readonly unknown[] = []
): Promise<NativeOutcome> {
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  const innerOutcomes = readInnerOutcomes(receipt, {
    address: accountAddress,
    abi: [...ALL_ERROR_ABI, ...extraAbi],
  });

  const gc = new GuardController(publicClient, undefined, accountAddress, chain, readAs);
  const rec = await gc.getTransaction(txId, readAs);
  const recordStatus = Number(rec.status);

  return {
    txHash,
    outerStatus: receipt.status,
    blockNumber: receipt.blockNumber,
    gasUsed: receipt.gasUsed,
    innerOutcomes,
    recordStatus,
    recordStatusName: txStatusName(recordStatus),
  };
}
