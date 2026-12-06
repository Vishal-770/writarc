import {
  GuardController,
  TxStatus,
  txIdFromReceipt,
  type TxRecord,
} from '@bloxchain/sdk';
import type { Address, Chain, Hash, Hex, PublicClient, WalletClient } from 'viem';

export interface FrozenCall {
  account: Address;
  target: Address;
  value: bigint;
  selector: Hex;
  params: Hex;
  gasLimit: bigint;
  operationType: Hex;
}

export interface NativeRequestResult {
  txId: bigint;
  txHash: Hash;
  record: TxRecord;
}

export async function createRequest(
  publicClient: PublicClient,
  proposerWallet: WalletClient,
  chain: Chain,
  call: FrozenCall
): Promise<NativeRequestResult> {
  const from = proposerWallet.account!.address;
  const gc = new GuardController(publicClient, proposerWallet, call.account, chain, from);

  const res = await gc.executeWithTimeLock(
    call.target,
    call.value,
    call.selector,
    call.params,
    call.gasLimit,
    call.operationType,
    { from }
  );

  const receipt = await res.wait();
  if (receipt.status !== 'success') {
    throw new Error(`executeWithTimeLock reverted: ${res.hash}`);
  }

  const txId = txIdFromReceipt(receipt, { address: call.account });
  if (txId === undefined) {
    throw new Error(`No TransactionEvent found in receipt ${res.hash}`);
  }

  const record = await gc.getTransaction(txId, from);
  return {
    txId,
    txHash: res.hash,
    record,
  };
}

export async function readRequest(
  publicClient: PublicClient,
  chain: Chain,
  accountAddress: Address,
  txId: bigint,
  readAs: Address
): Promise<TxRecord> {
  const gc = new GuardController(publicClient, undefined, accountAddress, chain, readAs);
  return gc.getTransaction(txId, readAs);
}

export async function cancelRequest(
  publicClient: PublicClient,
  ownerWallet: WalletClient,
  chain: Chain,
  accountAddress: Address,
  txId: bigint
): Promise<Hash> {
  const from = ownerWallet.account!.address;
  const gc = new GuardController(publicClient, ownerWallet, accountAddress, chain, from);
  const res = await gc.cancelTimeLockExecution(txId, { from });
  const receipt = await res.wait();
  if (receipt.status !== 'success') {
    throw new Error(`cancelTimeLockExecution reverted: ${res.hash}`);
  }
  const record = await gc.getTransaction(txId, from);
  if (Number(record.status) !== TxStatus.CANCELLED) {
    throw new Error(`Cancellation has not been confirmed. Check transaction ${res.hash}.`);
  }
  return res.hash;
}
