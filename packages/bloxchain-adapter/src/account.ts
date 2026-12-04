import {
  BasicFactory,
  GuardController,
} from '@bloxchain/sdk';
import type { Address, Chain, Hash, PublicClient, WalletClient } from 'viem';
import type { ResolvedBloxchainDeployment } from './catalog.js';
import type { AccountSnapshot } from './manifest.js';

export interface DeployAccountParams {
  initialOwner: Address;
  broadcaster: Address;
  recovery: Address;
  timeLockPeriodSec: bigint;
}

export interface DeployAccountResult {
  accountAddress: Address;
  txHash: Hash;
  gasUsed: bigint;
  blockNumber: bigint;
}

export async function deployAccount(
  publicClient: PublicClient,
  ownerWallet: WalletClient,
  chain: Chain,
  deployment: ResolvedBloxchainDeployment,
  params: DeployAccountParams
): Promise<DeployAccountResult> {
  const factory = new BasicFactory(
    publicClient,
    ownerWallet,
    deployment.factory,
    chain,
    deployment.basicFactorySendGasLimit
  );

  const res = await factory.cloneBlox(
    {
      initialOwner: params.initialOwner,
      broadcaster: params.broadcaster,
      recovery: params.recovery,
      timeLockPeriodSec: params.timeLockPeriodSec,
    },
    { from: params.initialOwner }
  );

  const receipt = await res.wait();
  if (receipt.status !== 'success') {
    throw new Error(`BasicFactory.cloneBlox reverted: ${res.hash}`);
  }

  const accountAddress = factory.cloneAddressFromReceipt(receipt);
  if (!accountAddress) {
    throw new Error(`No BloxCloned event found in receipt ${res.hash}`);
  }

  const isClone = await factory.isClone(accountAddress);
  if (!isClone) {
    throw new Error(`Factory isClone(${accountAddress}) returned false`);
  }

  return {
    accountAddress,
    txHash: res.hash,
    gasUsed: receipt.gasUsed,
    blockNumber: receipt.blockNumber,
  };
}

export async function inspectAccount(
  publicClient: PublicClient,
  chain: Chain,
  accountAddress: Address,
  readAs: Address
): Promise<AccountSnapshot> {
  const block = await publicClient.getBlock({ blockTag: 'latest' });
  const gc = new GuardController(publicClient, undefined, accountAddress, chain, readAs);

  const [
    owner,
    broadcasters,
    recovery,
    timeLockPeriodSec,
    initialized,
    protocolVersion,
    supportedRoles,
    supportedFunctions,
  ] = await Promise.all([
    gc.owner(),
    gc.getBroadcasters(),
    gc.getRecovery(),
    gc.getTimeLockPeriodSec(),
    gc.initialized(),
    gc.protocolVersion(),
    gc.getSupportedRoles(readAs),
    gc.getSupportedFunctions(readAs),
  ]);

  return {
    account: accountAddress,
    blockNumber: block.number,
    blockHash: block.hash,
    owner,
    broadcasters,
    recovery,
    timeLockPeriodSec,
    initialized,
    protocolVersion,
    supportedRoles,
    supportedFunctions,
  };
}
