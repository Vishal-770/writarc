import fs from 'node:fs';
import { createRequire } from 'node:module';
import {
  assertNetworkIsOfficial,
  basicFactorySendGasLimit,
  getOfficialAddress,
  getOfficialBasicMint,
  resolveOfficialNetwork,
  type ResolvedOfficialNetwork,
} from '@bloxchain/sdk';
import type { Address, PublicClient } from 'viem';

const require = createRequire(import.meta.url);

export interface ResolvedBloxchainDeployment {
  chainId: number;
  networkKey: string;
  catalogId: string;
  explorer: string | null | undefined;
  factory: Address;
  implementation: Address;
  guardControllerDefinitions: Address;
  runtimeRBACDefinitions: Address;
  secureOwnableDefinitions: Address;
  basicFactorySendGasLimit: bigint;
  network: ResolvedOfficialNetwork;
}

export async function resolveDeployment(
  publicClient: PublicClient,
  chainId = 84532
): Promise<ResolvedBloxchainDeployment> {
  const officialPath = require.resolve('@bloxchain/contracts/official-deployed-addresses.json');
  const official = JSON.parse(fs.readFileSync(officialPath, 'utf8'));

  const network = resolveOfficialNetwork(official, chainId);
  assertNetworkIsOfficial(network);

  const mint = getOfficialBasicMint(network);
  const sendGasLimit = basicFactorySendGasLimit(network);
  const guardControllerDefinitions = getOfficialAddress(network, 'GuardControllerDefinitions');
  const runtimeRBACDefinitions = getOfficialAddress(network, 'RuntimeRBACDefinitions');
  const secureOwnableDefinitions = getOfficialAddress(network, 'SecureOwnableDefinitions');

  const [factoryCode, implCode] = await Promise.all([
    publicClient.getCode({ address: mint.factory }),
    publicClient.getCode({ address: mint.implementation }),
  ]);

  if (!factoryCode || factoryCode === '0x') {
    throw new Error(`No bytecode at official BasicFactory ${mint.factory} on chain ${chainId}`);
  }
  if (!implCode || implCode === '0x') {
    throw new Error(`No bytecode at official BasicAccount ${mint.implementation} on chain ${chainId}`);
  }

  return {
    chainId,
    networkKey: network.network,
    catalogId: network.catalog ?? 'unknown',
    explorer: network.explorer,
    factory: mint.factory,
    implementation: mint.implementation,
    guardControllerDefinitions,
    runtimeRBACDefinitions,
    secureOwnableDefinitions,
    basicFactorySendGasLimit: sendGasLimit,
    network,
  };
}
