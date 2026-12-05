import 'dotenv/config';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createPublicClient,
  createWalletClient,
  encodeAbiParameters,
  http,
  keccak256,
  toBytes,
  toFunctionSelector,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { GuardController, TxStatus } from '@bloxchain/sdk';
import { compile } from '../packages/compiler/src/index.js';
import {
  applyConfiguration,
  buildApproval,
  buildCancelApproval,
  createRequest,
  deployAccount,
  inspectAccount,
  materializeConfig,
  NATIVE_ROLE_HASHES,
  readRequest,
  resolveDeployment,
  roleHashForName,
  signApprovalWithWallet,
  submitApproval,
  submitCancelApproval,
  verifyConfiguration,
  type PermissionManifest,
} from '../packages/bloxchain-adapter/src/index.js';
import { GUARD_CONTROLLER_FUNCTION_SELECTORS, GuardController, TxAction, TxStatus } from '@bloxchain/sdk';

const RPC_URL = process.env.BASE_SEPOLIA_RPC_URL!;
const TOKEN_ADDRESS = '0x693e2b15488998243ad64255cba0e1f58bd7786c' as Address;
const VAULT1_ADDRESS = '0x1adf1fb094b85f686a71b1c15f9d12902e9918c3' as Address;

const ownerAcc = privateKeyToAccount(process.env.OWNER_PRIVATE_KEY as Hex);
const recoveryAcc = privateKeyToAccount(process.env.RECOVERY_PRIVATE_KEY as Hex);
const proposerAcc = privateKeyToAccount(process.env.PROPOSER_PRIVATE_KEY as Hex);
const approverAcc = privateKeyToAccount(process.env.APPROVER_PRIVATE_KEY as Hex);
const broadcasterAcc = privateKeyToAccount(process.env.BROADCASTER_PRIVATE_KEY as Hex);
const riskAcc = privateKeyToAccount(process.env.RISK_PRIVATE_KEY as Hex);

const pc = createPublicClient({ chain: baseSepolia, transport: http(RPC_URL) });
const ownerWallet = createWalletClient({ account: ownerAcc, chain: baseSepolia, transport: http(RPC_URL) });
const proposerWallet = createWalletClient({ account: proposerAcc, chain: baseSepolia, transport: http(RPC_URL) });
const approverWallet = createWalletClient({ account: approverAcc, chain: baseSepolia, transport: http(RPC_URL) });
const broadcasterWallet = createWalletClient({ account: broadcasterAcc, chain: baseSepolia, transport: http(RPC_URL) });

async function main() {
  console.log('=== Bloxchain Security: Multi-Deployment Isolation + Native Cancellation (Base Sepolia) ===');
  const dep = await resolveDeployment(pc, 84532);

  // Deploy a fresh BasicAccount with cancel + settle permissions enabled
  const acctDeploy = await deployAccount(pc, ownerWallet, baseSepolia, dep, {
    initialOwner: ownerAcc.address,
    broadcaster: broadcasterAcc.address,
    recovery: recoveryAcc.address,
    timeLockPeriodSec: 86400n,
  });
  const ACCOUNT_ADDRESS = acctDeploy.accountAddress;
  console.log('Fresh BasicAccount:', ACCOUNT_ADDRESS, 'tx:', acctDeploy.txHash);

  // 1. Deploy Vault 2 on the SAME BasicAccount (0x5680e7Cb...)
  const expiryStr = (Math.floor(Date.now() / 1000) + 86400).toString();
  const compiled = compile({
    schemaVersion: 1,
    chainId: 84532,
    account: ACCOUNT_ADDRESS,
    token: TOKEN_ADDRESS,
    actors: {
      requester: proposerAcc.address,
      proposer: { address: proposerAcc.address, scheme: 'eoa' },
      reviewer: riskAcc.address,
      approver: approverAcc.address,
    },
    totalBudget: '10000000',
    expiry: expiryStr,
    actions: [
      { id: 'A', recipient: '0x3333333333333333333333333333333333333333', maxAmount: '10000000', requires: [] },
    ],
  });
  if (!compiled.ok) throw new Error(`Compile failed: ${JSON.stringify(compiled)}`);

  const vaultArtifact = JSON.parse(
    fs.readFileSync(path.resolve('contracts/out/WorkflowVault.sol/WorkflowVault.json'), 'utf8')
  );
  let vault2Address = process.env.VAULT2_ADDRESS as Address | undefined;
  let deployHash = 'reused';
  if (!vault2Address) {
    const deployHashTx = await ownerWallet.deployContract({
      account: ownerAcc,
      chain: baseSepolia,
      abi: vaultArtifact.abi,
      bytecode: vaultArtifact.bytecode.object as Hex,
      args: [
        compiled.value.canonicalPolicy.account,
        compiled.value.canonicalPolicy.token,
        compiled.value.canonicalPolicy.nativeRequester,
        compiled.value.canonicalPolicy.proposer,
        compiled.value.canonicalPolicy.riskSigner,
        compiled.value.canonicalPolicy.humanApprover,
        compiled.value.canonicalPolicy.signerScheme,
        compiled.value.canonicalPolicy.totalBudget,
        compiled.value.canonicalPolicy.expiry,
        compiled.value.canonicalPolicy.actions,
      ],
    });
    const deployReceipt = await pc.waitForTransactionReceipt({ hash: deployHashTx });
    vault2Address = deployReceipt.contractAddress!;
    deployHash = deployHashTx;
    console.log('Vault 2 deployed:', vault2Address, 'tx:', deployHash);
  } else {
    console.log('Reusing Vault 2:', vault2Address);
  }

  // 2. Materialize & Apply Vault 1 + Vault 2 config onto BasicAccount
  const settleSig =
    'settle((bytes32,bytes32,uint8,address,address,address,uint256,uint256),bytes,(bytes32,bool,uint256,bytes32),bytes,(bytes32,uint256),bytes)';
  const settleSel = toFunctionSelector(settleSig);
  const settleOp = keccak256(toBytes('VAULT_SETTLE'));
  const makeManifest = (target: Address): PermissionManifest => ({
    account: ACCOUNT_ADDRESS,
    functions: [
      {
        signature: settleSig,
        selector: settleSel,
        operationName: 'VAULT_SETTLE',
        operationType: settleOp,
        target,
        supportedActions: [
          TxAction.EXECUTE_TIME_DELAY_REQUEST,
          TxAction.SIGN_META_APPROVE,
          TxAction.EXECUTE_META_APPROVE,
          TxAction.SIGN_META_CANCEL,
          TxAction.EXECUTE_META_CANCEL,
        ],
      },
    ],
    roles: [
      {
        roleName: 'PROPOSER_ROLE',
        roleHash: roleHashForName('PROPOSER_ROLE'),
        createIfMissing: true,
        maxWallets: 4n,
        wallets: [proposerAcc.address],
        permissions: [
          { functionSelector: settleSel, actions: [TxAction.EXECUTE_TIME_DELAY_REQUEST] },
          {
            functionSelector: GUARD_CONTROLLER_FUNCTION_SELECTORS.EXECUTE_WITH_TIMELOCK_SELECTOR,
            actions: [TxAction.EXECUTE_TIME_DELAY_REQUEST],
            isBuiltInHandler: true,
          },
        ],
      },
      {
        roleName: 'APPROVER_ROLE',
        roleHash: roleHashForName('APPROVER_ROLE'),
        createIfMissing: true,
        maxWallets: 4n,
        wallets: [approverAcc.address],
        permissions: [
          { functionSelector: settleSel, actions: [TxAction.SIGN_META_APPROVE] },
          {
            functionSelector: GUARD_CONTROLLER_FUNCTION_SELECTORS.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR,
            actions: [TxAction.SIGN_META_APPROVE],
            isBuiltInHandler: true,
          },
        ],
      },
      {
        roleName: 'OWNER_ROLE',
        roleHash: NATIVE_ROLE_HASHES.OWNER_ROLE,
        createIfMissing: false,
        wallets: [],
        permissions: [
          { functionSelector: settleSel, actions: [TxAction.SIGN_META_CANCEL] },
          {
            functionSelector: GUARD_CONTROLLER_FUNCTION_SELECTORS.CANCEL_TIMELOCK_EXECUTION_META_SELECTOR,
            actions: [TxAction.SIGN_META_CANCEL],
            isBuiltInHandler: true,
          },
        ],
      },
      {
        roleName: 'BROADCASTER_ROLE',
        roleHash: NATIVE_ROLE_HASHES.BROADCASTER_ROLE,
        createIfMissing: false,
        wallets: [],
        permissions: [
          { functionSelector: settleSel, actions: [TxAction.EXECUTE_META_APPROVE, TxAction.EXECUTE_META_CANCEL] },
        ],
      },
    ],
  });

  const manifest1 = makeManifest(VAULT1_ADDRESS);
  const snap0 = await inspectAccount(pc, baseSepolia, ACCOUNT_ADDRESS, ownerAcc.address);
  const planV1 = await materializeConfig(pc, baseSepolia, dep, manifest1, snap0, ownerAcc.address);
  const appliedV1 = await applyConfiguration(pc, ownerWallet, broadcasterWallet, baseSepolia, ACCOUNT_ADDRESS, planV1);
  console.log('Applied Vault 1 config:', appliedV1);

  const manifest2 = makeManifest(vault2Address);
  const snapBefore = await inspectAccount(pc, baseSepolia, ACCOUNT_ADDRESS, ownerAcc.address);
  const plan1 = await materializeConfig(pc, baseSepolia, dep, manifest2, snapBefore, ownerAcc.address);
  console.log('Plan 1 for Vault 2:', { guardActions: plan1.guardActions.length, roleActions: plan1.roleActions.length });
  const applied =
    plan1.guardActions.length > 0 || plan1.roleActions.length > 0
      ? await applyConfiguration(pc, ownerWallet, broadcasterWallet, baseSepolia, ACCOUNT_ADDRESS, plan1)
      : { guardTxHash: 'skipped-empty', roleTxHash: 'skipped-empty' };
  console.log('Applied Vault 2 config:', applied);

  const snapAfter = await inspectAccount(pc, baseSepolia, ACCOUNT_ADDRESS, ownerAcc.address);
  const verified = await verifyConfiguration(pc, baseSepolia, manifest2, ownerAcc.address);
  assert.equal(verified.ok, true, `Verify failed: ${JSON.stringify(verified, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))}`);

  // Idempotency check: re-materializing Vault 2 should emit 0 guard actions
  const plan2 = await materializeConfig(pc, baseSepolia, dep, manifest2, snapAfter, ownerAcc.address);
  assert.equal(plan2.guardActions.length, 0, `Expected 0 guardActions on repeat materialize, got ${plan2.guardActions.length}`);

  // Read back whitelist targets for settle(...) and confirm BOTH Vault 1 & Vault 2 are present
  const gc = new GuardController(pc, undefined, ACCOUNT_ADDRESS, baseSepolia, ownerAcc.address);
  const targets = (await gc.getFunctionWhitelistTargets(settleSel, ownerAcc.address)).map((t) => t.toLowerCase());
  assert.ok(targets.includes(VAULT1_ADDRESS.toLowerCase()), 'Vault 1 missing from whitelist after Vault 2 config!');
  assert.ok(targets.includes(vault2Address.toLowerCase()), 'Vault 2 missing from whitelist!');
  console.log('Multi-deployment isolation verified: both Vault 1 & Vault 2 whitelisted, repeat materialize = 0 actions.');

  // 3. Native Bloxchain Cancellation + Post-Cancel Settlement Rejection
  const dummyParams = encodeAbiParameters(
    [
      {
        type: 'tuple',
        components: [
          { name: 'policyHash', type: 'bytes32' },
          { name: 'intentHash', type: 'bytes32' },
          { name: 'signerScheme', type: 'uint8' },
          { name: 'recipient', type: 'address' },
          { name: 'token', type: 'address' },
          { name: 'sender', type: 'address' },
          { name: 'actionIndex', type: 'uint256' },
          { name: 'amount', type: 'uint256' },
        ],
      },
      { type: 'bytes' },
      {
        type: 'tuple',
        components: [
          { name: 'intentHash', type: 'bytes32' },
          { name: 'approved', type: 'bool' },
          { name: 'reviewedAt', type: 'uint256' },
          { name: 'reasonHash', type: 'bytes32' },
        ],
      },
      { type: 'bytes' },
      {
        type: 'tuple',
        components: [
          { name: 'intentHash', type: 'bytes32' },
          { name: 'approvedAt', type: 'uint256' },
        ],
      },
      { type: 'bytes' },
    ],
    [
      {
        policyHash: compiled.value.policyHash,
        intentHash: keccak256(toBytes('cancel-test-intent')),
        signerScheme: 0,
        recipient: '0x3333333333333333333333333333333333333333',
        token: TOKEN_ADDRESS,
        sender: ACCOUNT_ADDRESS,
        actionIndex: 0n,
        amount: 1_000_000n,
      },
      '0x',
      {
        intentHash: keccak256(toBytes('cancel-test-intent')),
        approved: true,
        reviewedAt: 0n,
        reasonHash: keccak256(toBytes('ok')),
      },
      '0x',
      {
        intentHash: keccak256(toBytes('cancel-test-intent')),
        approvedAt: 0n,
      },
      '0x',
    ]
  );

  let reqTxId: bigint;
  let reqTxHash = 'reused';
  if (process.env.PENDING_TX_ID) {
    reqTxId = BigInt(process.env.PENDING_TX_ID);
    console.log('Reusing pending txId:', reqTxId.toString());
  } else {
    const req = await createRequest(pc, proposerWallet, baseSepolia, {
      account: ACCOUNT_ADDRESS,
      target: vault2Address,
      value: 0n,
      gasLimit: 500_000n,
      operationType: settleOp,
      selector: settleSel,
      params: dummyParams,
    });
    reqTxId = req.txId;
    reqTxHash = req.txHash;
    console.log('Created pending txId:', reqTxId.toString(), 'tx:', reqTxHash);
  }

  const cancelUnsigned = await buildCancelApproval(pc, baseSepolia, ACCOUNT_ADDRESS, reqTxId, ownerAcc.address);
  assert.equal(cancelUnsigned.txId, reqTxId);
  assert.equal(cancelUnsigned.unsignedMetaTx.params.action, TxAction.SIGN_META_CANCEL);
  const cancelSigned = await signApprovalWithWallet(pc, ownerWallet, baseSepolia, ACCOUNT_ADDRESS, cancelUnsigned);
  const cancelTxHash = await submitCancelApproval(pc, broadcasterWallet, baseSepolia, ACCOUNT_ADDRESS, cancelSigned);
  await pc.waitForTransactionReceipt({ hash: cancelTxHash });
  console.log('Cancelled txId via cancelTimeLockExecutionWithMetaTx:', reqTxId.toString(), 'tx:', cancelTxHash);

  const recAfterCancel = await readRequest(pc, baseSepolia, ACCOUNT_ADDRESS, reqTxId, ownerAcc.address);
  assert.equal(recAfterCancel.status, TxStatus.CANCELLED);

  // Verify cancelled txId cannot subsequently settle
  const approveUnsigned = await buildApproval(pc, baseSepolia, ACCOUNT_ADDRESS, reqTxId, approverAcc.address);
  const approveSigned = await signApprovalWithWallet(pc, approverWallet, baseSepolia, ACCOUNT_ADDRESS, approveUnsigned);
  await assert.rejects(
    () => submitApproval(pc, broadcasterWallet, baseSepolia, ACCOUNT_ADDRESS, approveSigned),
    (err: any) =>
      err?.errorName === 'TransactionStatusMismatch' ||
      /TransactionStatusMismatch|revert|Execution/i.test(String(err?.message ?? err?.userMessage ?? err)),
  );
  console.log('Verified cancelled txId cannot settle (rejected on-chain).');
  console.log(
    JSON.stringify(
      {
        vault2Address,
        deployHash,
        guardTxHash: applied.guardTxHash,
        roleTxHash: applied.roleTxHash,
        cancelRequestTxId: reqTxId.toString(),
        createRequestHash: reqTxHash,
        cancelMetaTxHash: cancelTxHash,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
