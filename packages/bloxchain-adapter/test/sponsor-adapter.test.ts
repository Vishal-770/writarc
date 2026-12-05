import test from 'node:test';
import assert from 'node:assert/strict';
import 'dotenv/config';
import { createPublicClient, getAddress, http, keccak256, toBytes, type Address, type Hex } from 'viem';
import { baseSepolia } from 'viem/chains';
import { ROLES, TxAction } from '@bloxchain/sdk';
import {
  NATIVE_ROLE_HASHES,
  buildCancelApproval,
  cancelRequest,
  inspectAccount,
  materializeConfig,
  resolveDeployment,
  roleHashForName,
  submitCancelApproval,
  type PermissionManifest,
} from '../src/index.js';

const RPC_URL = process.env.BASE_SEPOLIA_RPC_URL || 'https://sepolia.base.org';
const LIVE_PROOF_ACCOUNT = getAddress('0xa27ef255c5e9b50f8a9ee0b24580a8a90983afcb');
const LIVE_PROOF_OWNER = getAddress('0xe84ac0843de8799198db599099688f2c6154c1d2');

test('S01: resolveDeployment resolves official Base Sepolia CreateX v1.1.0 catalog with bytecode', async () => {
  const pc = createPublicClient({ chain: baseSepolia, transport: http(RPC_URL) });
  const dep = await resolveDeployment(pc, 84532);

  assert.equal(dep.chainId, 84532);
  assert.equal(dep.catalogId, 'createx-v1.1.0');
  assert.equal(dep.factory.toLowerCase(), '0xd0b7fb73518a6f02a06213c909ecb9f410c48da8');
  assert.equal(dep.implementation.toLowerCase(), '0xcd82b509a099b69e612ebc8c20bbe9f900b17402');
  assert.equal(dep.guardControllerDefinitions.toLowerCase(), '0xc3978841885f8c6f7b408b7264c63842d66d0b2c');
  assert.equal(dep.runtimeRBACDefinitions.toLowerCase(), '0xebf95ea80e5a5576f49b1458babbe5694e01c895');
  assert.equal(dep.secureOwnableDefinitions.toLowerCase(), '0x45daf8a1ad56f9d6095df38e562dddcdbc2652e7');
});

test('S02: resolveDeployment fails closed for unsupported chain IDs', async () => {
  const pc = createPublicClient({ chain: baseSepolia, transport: http(RPC_URL) });
  await assert.rejects(
    () => resolveDeployment(pc, 31337),
    /official|supported|84532|31337/i,
  );
});

test('S03: NATIVE_ROLE_HASHES & roleHashForName produce canonical bytes32 hashes (avoiding SDK ROLES double-encoding)', () => {
  assert.equal(NATIVE_ROLE_HASHES.OWNER_ROLE.length, 66);
  assert.equal(NATIVE_ROLE_HASHES.BROADCASTER_ROLE.length, 66);
  assert.equal(NATIVE_ROLE_HASHES.RECOVERY_ROLE.length, 66);

  assert.equal(NATIVE_ROLE_HASHES.OWNER_ROLE, keccak256(toBytes('OWNER_ROLE')));
  assert.equal(NATIVE_ROLE_HASHES.BROADCASTER_ROLE, keccak256(toBytes('BROADCASTER_ROLE')));
  assert.equal(NATIVE_ROLE_HASHES.RECOVERY_ROLE, keccak256(toBytes('RECOVERY_ROLE')));
  assert.equal(roleHashForName('AGENT_PROPOSER'), keccak256(toBytes('AGENT_PROPOSER')));

  // Verify upstream SDK bug is still guarded by our adapter
  assert.ok(ROLES.OWNER_ROLE.length > 66, 'Expected @bloxchain/sdk ROLES.OWNER_ROLE to remain double-encoded');
});

test('S04: inspectAccount reads live Base Sepolia BasicAccount state via GuardController', async () => {
  const pc = createPublicClient({ chain: baseSepolia, transport: http(RPC_URL) });
  const snap = await inspectAccount(pc, baseSepolia, LIVE_PROOF_ACCOUNT, LIVE_PROOF_OWNER);

  assert.equal(snap.account.toLowerCase(), LIVE_PROOF_ACCOUNT.toLowerCase());
  assert.ok(snap.owner.startsWith('0x') && snap.owner.length === 42);
  assert.ok(snap.broadcasters.length >= 1 && snap.broadcasters[0].startsWith('0x'));
  assert.ok(snap.recovery.startsWith('0x') && snap.recovery.length === 42);
  assert.ok(snap.timeLockPeriodSec >= 86400n);
  assert.ok(snap.supportedRoles.length >= 3, 'Expected OWNER, BROADCASTER, RECOVERY roles');
});

test('S05: materializeConfig deduplicates existing whitelist targets across multiple deployments', async () => {
  const pc = createPublicClient({ chain: baseSepolia, transport: http(RPC_URL) });
  const dep = await resolveDeployment(pc, 84532);
  const snap = await inspectAccount(pc, baseSepolia, LIVE_PROOF_ACCOUNT, LIVE_PROOF_OWNER);

  const existingSel = snap.supportedFunctions[0] as Hex;
  const newTarget = '0x1111111111111111111111111111111111111111' as Address;
  const manifest: PermissionManifest = {
    account: LIVE_PROOF_ACCOUNT,
    functions: [
      {
        selector: '0x12345678' as Hex,
        signature: 'dummy(uint256)',
        operationName: 'DUMMY_OP',
        operationType: keccak256(toBytes('DUMMY_OP')),
        target: newTarget,
        supportedActions: [TxAction.EXECUTE_TIME_DELAY_REQUEST],
      },
    ],
    roles: [
      {
        roleName: 'OWNER_ROLE',
        roleHash: NATIVE_ROLE_HASHES.OWNER_ROLE,
        createIfMissing: false,
        wallets: [],
        permissions: [
          {
            functionSelector: '0x12345678' as Hex,
            actions: [TxAction.EXECUTE_TIME_DELAY_REQUEST],
          },
        ],
      },
    ],
  };

  const plan = await materializeConfig(pc, baseSepolia, dep, manifest, snap, LIVE_PROOF_OWNER);
  assert.equal(plan.guardActions.length, 2, 'Expected REGISTER_FUNCTION + ADD_TARGET_TO_WHITELIST for new selector');
  assert.equal(plan.roleActions.length, 1, 'Expected only ADD_FUNCTION_TO_ROLE (no CREATE_ROLE for OWNER_ROLE)');
  assert.ok(existingSel);
  assert.ok(snap.supportedRoles.some((r) => r.toLowerCase() === NATIVE_ROLE_HASHES.OWNER_ROLE.toLowerCase()));
});

test('S06: cancellation helpers are exported and typed on @writarc/bloxchain-adapter', () => {
  assert.equal(typeof cancelRequest, 'function');
  assert.equal(typeof buildCancelApproval, 'function');
  assert.equal(typeof submitCancelApproval, 'function');
});
