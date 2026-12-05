import {
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  GuardController,
  MetaTransactionSigner,
  metaTxDeadlineFor,
  TxAction,
  type MetaTransaction,
  type MetaTxTypedData,
} from '@bloxchain/sdk';
import type { Address, Chain, Hash, PublicClient, WalletClient } from 'viem';

export interface PreparedNativeApproval {
  txId: bigint;
  unsignedMetaTx: MetaTransaction;
  typedData: MetaTxTypedData;
}

export async function buildApproval(
  publicClient: PublicClient,
  chain: Chain,
  accountAddress: Address,
  txId: bigint,
  humanAddress: Address,
  ttlSeconds = 600n
): Promise<PreparedNativeApproval> {
  const gc = new GuardController(publicClient, undefined, accountAddress, chain, humanAddress);
  const signer = new MetaTransactionSigner(publicClient, undefined, accountAddress, chain);

  const deadline = await metaTxDeadlineFor(publicClient, ttlSeconds);
  const metaParams = await gc.createMetaTxParams(
    accountAddress,
    GUARD_CONTROLLER_FUNCTION_SELECTORS.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR,
    TxAction.SIGN_META_APPROVE,
    deadline,
    0n,
    humanAddress
  );

  const unsignedMetaTx = await signer.createUnsignedMetaTransactionForExisting(txId, metaParams);
  const typedData = await signer.buildTypedData(unsignedMetaTx);

  return {
    txId,
    unsignedMetaTx,
    typedData,
  };
}

export async function signApprovalWithWallet(
  publicClient: PublicClient,
  humanWallet: WalletClient,
  chain: Chain,
  accountAddress: Address,
  prepared: PreparedNativeApproval
): Promise<MetaTransaction> {
  const signer = new MetaTransactionSigner(publicClient, humanWallet, accountAddress, chain);
  return signer.signMetaTransactionWithWallet(prepared.unsignedMetaTx);
}

export async function submitApproval(
  publicClient: PublicClient,
  broadcasterWallet: WalletClient,
  chain: Chain,
  accountAddress: Address,
  signedMetaTx: MetaTransaction
): Promise<Hash> {
  const from = broadcasterWallet.account!.address;
  const gc = new GuardController(publicClient, broadcasterWallet, accountAddress, chain, from);
  const res = await gc.approveTimeLockExecutionWithMetaTx(signedMetaTx, { from });
  return res.hash;
}

export async function buildCancelApproval(
  publicClient: PublicClient,
  chain: Chain,
  accountAddress: Address,
  txId: bigint,
  signerAddress: Address,
  ttlSeconds = 600n
): Promise<PreparedNativeApproval> {
  const gc = new GuardController(publicClient, undefined, accountAddress, chain, signerAddress);
  const signer = new MetaTransactionSigner(publicClient, undefined, accountAddress, chain);
  const deadline = await metaTxDeadlineFor(publicClient, ttlSeconds);
  const metaParams = await gc.createMetaTxParams(
    accountAddress,
    GUARD_CONTROLLER_FUNCTION_SELECTORS.CANCEL_TIMELOCK_EXECUTION_META_SELECTOR,
    TxAction.SIGN_META_CANCEL,
    deadline,
    0n,
    signerAddress
  );
  const unsignedMetaTx = await signer.createUnsignedMetaTransactionForExisting(txId, metaParams);
  const typedData = await signer.buildTypedData(unsignedMetaTx);
  return { txId, unsignedMetaTx, typedData };
}

export async function submitCancelApproval(
  publicClient: PublicClient,
  broadcasterWallet: WalletClient,
  chain: Chain,
  accountAddress: Address,
  signedMetaTx: MetaTransaction
): Promise<Hash> {
  const from = broadcasterWallet.account!.address;
  const gc = new GuardController(publicClient, broadcasterWallet, accountAddress, chain, from);
  const res = await gc.cancelTimeLockExecutionWithMetaTx(signedMetaTx, { from });
  return res.hash;
}
