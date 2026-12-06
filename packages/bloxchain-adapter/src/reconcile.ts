import {
  ALL_ERROR_ABI,
  TxStatus,
  assertInnerSuccess,
  GuardController,
  readInnerOutcomes,
  txStatusName,
  type InnerTxOutcome,
} from '@bloxchain/sdk';
import type { Address, Chain, Hash, Hex, PublicClient, TransactionReceipt } from 'viem';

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

/** A receipt may succeed even when the guarded call failed or is still pending. */
export function executionState(outcome: NativeOutcome, txId: bigint) {
  const events = outcome.innerOutcomes.filter(event => event.txId === txId);
  if (outcome.outerStatus !== 'success' || outcome.recordStatus === TxStatus.FAILED ||
      events.some(event => event.status === TxStatus.FAILED)) return 'failed';
  if (outcome.recordStatus === TxStatus.CANCELLED || events.some(event => event.status === TxStatus.CANCELLED)) return 'cancelled';
  return outcome.recordStatus === TxStatus.COMPLETED ? 'confirmed' : 'pending';
}

export class ConfirmedRevert extends Error {}

export async function waitForCompletedExecution(
  client: PublicClient, hash: Hash, options: { address: Address; abi: readonly unknown[]; operationType?: Hex },
) {
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new ConfirmedRevert('The transaction reverted.');
  const events = assertInnerSuccess(receipt, { ...options, failOnCancelled: true });
  if (!events.some(event => event.status === TxStatus.COMPLETED &&
    (!options.operationType || event.operationType.toLowerCase() === options.operationType.toLowerCase()))) {
    throw new Error('Inner execution has not been confirmed. Check the existing transaction.');
  }
  return receipt;
}
