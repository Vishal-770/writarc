import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  hashTypedData,
  http,
  keccak256,
  toBytes,
  toFunctionSelector,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import {
  ALL_ERROR_ABI,
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  GuardController,
  MetaTransactionBuilder,
  MetaTransactionSigner,
  metaTxDeadlineFor,
  TxAction,
  TxStatus,
  waitForTransactionAndAssertInner,
} from '@bloxchain/sdk';
import {
  buildVaultDomain,
  HUMAN_APPROVAL_EIP712_TYPES,
  INTENT_EIP712_TYPES,
  RISK_APPROVAL_EIP712_TYPES,
} from '../packages/policy-ir/src/index.js';
import { compile } from '../packages/compiler/src/index.js';
import {
  applyConfiguration,
  buildApproval,
  createRequest,
  deployAccount,
  inspectAccount,
  materializeConfig,
  NATIVE_ROLE_HASHES,
  reconcile,
  resolveDeployment,
  roleHashForName,
  signApprovalWithWallet,
  submitApproval,
  verifyConfiguration,
  type PermissionManifest,
} from '../packages/bloxchain-adapter/src/index.js';

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

async function main() {
  const execute = process.argv.includes('--execute');
  const rpcUrl = process.env.ALCHEMY_RPC_URL || process.env.BASE_SEPOLIA_RPC_URL || 'https://sepolia.base.org';

  const ownerAcc = privateKeyToAccount(requireEnv('OWNER_PRIVATE_KEY') as Hex);
  const recoveryAcc = privateKeyToAccount(requireEnv('RECOVERY_PRIVATE_KEY') as Hex);
  const proposerAcc = privateKeyToAccount(requireEnv('PROPOSER_PRIVATE_KEY') as Hex);
  const riskAcc = privateKeyToAccount(requireEnv('RISK_PRIVATE_KEY') as Hex);
  const approverAcc = privateKeyToAccount(requireEnv('APPROVER_PRIVATE_KEY') as Hex);
  const broadcasterAcc = privateKeyToAccount(requireEnv('BROADCASTER_PRIVATE_KEY') as Hex);

  const publicClient = createPublicClient({
    chain: baseSepolia,
    transport: http(rpcUrl),
  }) as unknown as PublicClient;

  const deployment = await resolveDeployment(publicClient, 84532);
  console.log('=== Stage 1 End-to-End Verification (Base Sepolia 84532) ===');
  console.log('Mode:', execute ? 'EXECUTE' : 'DRY-RUN');
  if (!execute) {
    console.log('Re-run with --execute to deploy TestToken, BasicAccount, and both WorkflowVaults.');
    return;
  }

  const makeWallet = (acc: ReturnType<typeof privateKeyToAccount>): WalletClient =>
    createWalletClient({ account: acc, chain: baseSepolia, transport: http(rpcUrl) });

  const ownerWallet = makeWallet(ownerAcc);
  const proposerWallet = makeWallet(proposerAcc);
  const riskWallet = makeWallet(riskAcc);
  const approverWallet = makeWallet(approverAcc);
  const broadcasterWallet = makeWallet(broadcasterAcc);

  // 1. Deploy fresh BasicAccount for Stage 1
  const acctDeploy = await deployAccount(publicClient, ownerWallet, baseSepolia, deployment, {
    initialOwner: ownerAcc.address,
    broadcaster: broadcasterAcc.address,
    recovery: recoveryAcc.address,
    timeLockPeriodSec: 86400n,
  });
  const accountAddress = acctDeploy.accountAddress;
  console.log('BasicAccount:', accountAddress, 'tx:', acctDeploy.txHash);

  // 2. Deploy TestToken (6 decimals)
  const tokenArtifact = JSON.parse(
    fs.readFileSync(path.resolve('contracts/out/TestToken.sol/TestToken.json'), 'utf8')
  );
  const tokenDeployHash = await ownerWallet.deployContract({
    account: ownerAcc,
    chain: baseSepolia,
    abi: tokenArtifact.abi,
    bytecode: tokenArtifact.bytecode.object as Hex,
    args: ['TestUSDC', 'TUSDC', 6],
  });
  const tokenReceipt = await publicClient.waitForTransactionReceipt({ hash: tokenDeployHash });
  const tokenAddress = tokenReceipt.contractAddress!;
  console.log('TestToken:', tokenAddress, 'tx:', tokenDeployHash);

  // 3. Compile sequential & independent policies with live account & token
  const recipA = '0x3333333333333333333333333333333333333333' as Address;
  const recipB = '0x4444444444444444444444444444444444444444' as Address;
  const block = await publicClient.getBlock({ blockTag: 'latest' });
  const expiryStr = (block.timestamp + 86400n).toString();

  const makeSource = (bRequires: string[]) => ({
    schemaVersion: 1 as const,
    chainId: 84532,
    account: accountAddress,
    token: tokenAddress,
    actors: {
      requester: proposerAcc.address,
      proposer: { address: proposerAcc.address, scheme: 'eoa' as const },
      reviewer: riskAcc.address,
      approver: approverAcc.address,
    },
    totalBudget: '70000000',
    expiry: expiryStr,
    actions: [
      { id: 'A', recipient: recipA, maxAmount: '20000000', requires: [] },
      { id: 'B', recipient: recipB, maxAmount: '50000000', requires: bRequires },
    ],
  });

  const seqCompiled = compile(makeSource(['A']));
  const indCompiled = compile(makeSource([]));
  if (!seqCompiled.ok || !indCompiled.ok) throw new Error('Compilation failed');

  console.log('Sequential policyHash:', seqCompiled.value.policyHash);
  console.log('Independent policyHash:', indCompiled.value.policyHash);

  // 4. Deploy both WorkflowVaults using identical bytecode
  const vaultArtifact = JSON.parse(
    fs.readFileSync(path.resolve('contracts/out/WorkflowVault.sol/WorkflowVault.json'), 'utf8')
  );
  const deployVault = async (compiled: typeof seqCompiled.value) => {
    const hash = await ownerWallet.deployContract({
      account: ownerAcc,
      chain: baseSepolia,
      abi: vaultArtifact.abi,
      bytecode: vaultArtifact.bytecode.object as Hex,
      args: [
        compiled.canonicalPolicy.account,
        compiled.canonicalPolicy.token,
        compiled.canonicalPolicy.nativeRequester,
        compiled.canonicalPolicy.proposer,
        compiled.canonicalPolicy.riskSigner,
        compiled.canonicalPolicy.humanApprover,
        compiled.canonicalPolicy.signerScheme,
        compiled.canonicalPolicy.totalBudget,
        compiled.canonicalPolicy.expiry,
        compiled.canonicalPolicy.actions,
      ],
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    const addr = receipt.contractAddress!;
    const onChainHash = await publicClient.readContract({
      address: addr,
      abi: vaultArtifact.abi,
      functionName: 'policyHash',
    });
    if ((onChainHash as Hex).toLowerCase() !== compiled.policyHash.toLowerCase()) {
      throw new Error(`ABI parity mismatch! expected ${compiled.policyHash}, got ${onChainHash}`);
    }
    return { address: addr, txHash: hash };
  };

  const vaultSeq = await deployVault(seqCompiled.value);
  const vaultInd = await deployVault(indCompiled.value);
  console.log('Vault Sequential:', vaultSeq.address, 'tx:', vaultSeq.txHash);
  console.log('Vault Independent:', vaultInd.address, 'tx:', vaultInd.txHash);

  // 5. Configure BasicAccount for both vaults (settle, revoke, refund)
  const settleSig =
    'settle((bytes32,bytes32,uint8,address,address,address,uint256,uint256),bytes,(bytes32,bool,uint256,bytes32),bytes,(bytes32,uint256),bytes)';
  const revokeSig = 'revoke()';
  const refundSig = 'refund()';
  const settleSel = toFunctionSelector(settleSig);
  const revokeSel = toFunctionSelector(revokeSig);
  const refundSel = toFunctionSelector(refundSig);
  const settleOp = keccak256(toBytes('VAULT_SETTLE'));
  const revokeOp = keccak256(toBytes('VAULT_REVOKE'));
  const refundOp = keccak256(toBytes('VAULT_REFUND'));

  const PROPOSER_ROLE = roleHashForName('PROPOSER_ROLE');
  const APPROVER_ROLE = roleHashForName('APPROVER_ROLE');

  const snapshot = await inspectAccount(publicClient, baseSepolia, accountAddress, ownerAcc.address);
  const manifest: PermissionManifest = {
    account: accountAddress,
    functions: [
      {
        signature: settleSig,
        selector: settleSel,
        operationName: 'VAULT_SETTLE',
        operationType: settleOp,
        target: vaultSeq.address,
        supportedActions: [
          TxAction.EXECUTE_TIME_DELAY_REQUEST,
          TxAction.SIGN_META_APPROVE,
          TxAction.EXECUTE_META_APPROVE,
        ],
      },
      {
        signature: settleSig,
        selector: settleSel,
        operationName: 'VAULT_SETTLE',
        operationType: settleOp,
        target: vaultInd.address,
        supportedActions: [
          TxAction.EXECUTE_TIME_DELAY_REQUEST,
          TxAction.SIGN_META_APPROVE,
          TxAction.EXECUTE_META_APPROVE,
        ],
      },
      {
        signature: revokeSig,
        selector: revokeSel,
        operationName: 'VAULT_REVOKE',
        operationType: revokeOp,
        target: vaultInd.address,
        supportedActions: [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE],
      },
      {
        signature: refundSig,
        selector: refundSel,
        operationName: 'VAULT_REFUND',
        operationType: refundOp,
        target: vaultInd.address,
        supportedActions: [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE],
      },
    ],
    roles: [
      {
        roleName: 'PROPOSER_ROLE',
        roleHash: PROPOSER_ROLE,
        createIfMissing: true,
        maxWallets: 5n,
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
        roleHash: APPROVER_ROLE,
        createIfMissing: true,
        maxWallets: 5n,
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
        roleName: 'BROADCASTER_ROLE',
        roleHash: NATIVE_ROLE_HASHES.BROADCASTER_ROLE,
        createIfMissing: false,
        wallets: [],
        permissions: [
          { functionSelector: settleSel, actions: [TxAction.EXECUTE_META_APPROVE] },
          { functionSelector: revokeSel, actions: [TxAction.EXECUTE_META_REQUEST_AND_APPROVE] },
          { functionSelector: refundSel, actions: [TxAction.EXECUTE_META_REQUEST_AND_APPROVE] },
        ],
      },
      {
        roleName: 'OWNER_ROLE',
        roleHash: NATIVE_ROLE_HASHES.OWNER_ROLE,
        createIfMissing: false,
        wallets: [],
        permissions: [
          { functionSelector: revokeSel, actions: [TxAction.SIGN_META_REQUEST_AND_APPROVE] },
          { functionSelector: refundSel, actions: [TxAction.SIGN_META_REQUEST_AND_APPROVE] },
        ],
      },
    ],
  };

  const plan = await materializeConfig(publicClient, baseSepolia, deployment, manifest, snapshot, ownerAcc.address);
  const { guardTxHash, roleTxHash } = await applyConfiguration(
    publicClient,
    ownerWallet,
    broadcasterWallet,
    baseSepolia,
    accountAddress,
    plan
  );
  const ver = await verifyConfiguration(publicClient, baseSepolia, manifest, ownerAcc.address);
  if (!ver.ok) throw new Error(`Verify failed: ${JSON.stringify(ver.mismatches)}`);
  console.log('Configured BasicAccount OK:', { guardTxHash, roleTxHash });

  // 6. Mint TestToken to both vaults
  const mint1 = await ownerWallet.writeContract({
    account: ownerAcc,
    chain: baseSepolia,
    address: tokenAddress,
    abi: tokenArtifact.abi,
    functionName: 'mint',
    args: [vaultSeq.address, 70_000_000n],
  });
  await publicClient.waitForTransactionReceipt({ hash: mint1 });
  const mint2 = await ownerWallet.writeContract({
    account: ownerAcc,
    chain: baseSepolia,
    address: tokenAddress,
    abi: tokenArtifact.abi,
    functionName: 'mint',
    args: [vaultInd.address, 70_000_000n],
  });
  await publicClient.waitForTransactionReceipt({ hash: mint2 });

  // Helper to sign P/R/H and run native P -> H -> B settle
  const runAction = async (
    vaultAddr: Address,
    compiled: typeof seqCompiled.value,
    actionIndex: number,
    recipient: Address,
    amount: bigint
  ) => {
    const runId = (await publicClient.readContract({
      address: vaultAddr,
      abi: vaultArtifact.abi,
      functionName: 'runId',
    })) as Hex;
    const deadline = compiled.canonicalPolicy.expiry - 60n;
    const domain = buildVaultDomain(84532, vaultAddr);
    const intent = {
      policyHash: compiled.policyHash,
      runId,
      actionIndex,
      account: accountAddress,
      token: tokenAddress,
      recipient,
      amount,
      deadline,
    };
    const intentHash = hashTypedData({
      domain,
      types: INTENT_EIP712_TYPES,
      primaryType: 'Intent',
      message: intent,
    });
    const proposerSig = await proposerWallet.signTypedData({
      account: proposerAcc,
      domain,
      types: INTENT_EIP712_TYPES,
      primaryType: 'Intent',
      message: intent,
    });
    const riskApproval = {
      intentHash,
      allowed: true,
      deadline,
      evidenceHash: keccak256(toBytes('stage1-ok')),
    };
    const riskSig = await riskWallet.signTypedData({
      account: riskAcc,
      domain,
      types: RISK_APPROVAL_EIP712_TYPES,
      primaryType: 'RiskApproval',
      message: riskApproval,
    });
    const humanApproval = {
      intentHash,
      deadline,
    };
    const humanSig = await approverWallet.signTypedData({
      account: approverAcc,
      domain,
      types: HUMAN_APPROVAL_EIP712_TYPES,
      primaryType: 'HumanApproval',
      message: humanApproval,
    });

    const calldata = encodeFunctionData({
      abi: vaultArtifact.abi,
      functionName: 'settle',
      args: [intent, proposerSig, riskApproval, riskSig, humanApproval, humanSig],
    });
    const execParams = ('0x' + calldata.slice(10)) as Hex;

    const req = await createRequest(publicClient, proposerWallet, baseSepolia, {
      account: accountAddress,
      target: vaultAddr,
      value: 0n,
      selector: settleSel,
      params: execParams,
      gasLimit: 500_000n,
      operationType: settleOp,
    });
    const prep = await buildApproval(publicClient, baseSepolia, accountAddress, req.txId, approverAcc.address);
    const signed = await signApprovalWithWallet(publicClient, approverWallet, baseSepolia, accountAddress, prep);
    const submitHash = await submitApproval(publicClient, broadcasterWallet, baseSepolia, accountAddress, signed);
    const outcome = await reconcile(
      publicClient,
      baseSepolia,
      accountAddress,
      req.txId,
      submitHash,
      ownerAcc.address,
      vaultArtifact.abi
    );
    return { reqTxHash: req.txHash, submitHash, outcome };
  };

  // 7. Sequential: B before A MUST FAIL (MissingDependency)
  const seqBFirst = await runAction(vaultSeq.address, seqCompiled.value, 1, recipB, 50_000_000n);
  if (seqBFirst.outcome.recordStatus !== TxStatus.FAILED) {
    throw new Error(`Expected sequential B-before-A to fail, got ${seqBFirst.outcome.recordStatusName}`);
  }
  console.log('Sequential B-before-A rejected as expected:', seqBFirst.outcome.innerOutcomes[0]?.failure?.errorName, 'tx:', seqBFirst.submitHash);

  // 8. Sequential: A then B MUST SUCCEED
  const seqA = await runAction(vaultSeq.address, seqCompiled.value, 0, recipA, 20_000_000n);
  if (seqA.outcome.recordStatus !== TxStatus.COMPLETED) throw new Error('seqA failed');
  const seqB = await runAction(vaultSeq.address, seqCompiled.value, 1, recipB, 50_000_000n);
  if (seqB.outcome.recordStatus !== TxStatus.COMPLETED) throw new Error('seqB failed');
  console.log('Sequential A then B settled OK:', { seqA: seqA.submitHash, seqB: seqB.submitHash });

  // 9. Independent: B first MUST SUCCEED
  const indB = await runAction(vaultInd.address, indCompiled.value, 1, recipB, 50_000_000n);
  if (indB.outcome.recordStatus !== TxStatus.COMPLETED) throw new Error('indB failed');
  console.log('Independent B-first settled OK:', indB.submitHash);

  // 10. Revoke & Refund remaining 20_000_000 from vaultInd -> accountAddress
  const gcOwner = new GuardController(publicClient, ownerWallet, accountAddress, baseSepolia, ownerAcc.address);
  const gcB = new GuardController(publicClient, broadcasterWallet, accountAddress, baseSepolia, broadcasterAcc.address);
  const ownerSigner = new MetaTransactionSigner(publicClient, ownerWallet, accountAddress, baseSepolia);

  const runOwnerAdmin = async (sel: Hex, op: Hex) => {
    const dl = await metaTxDeadlineFor(publicClient, 600n);
    const mp = await gcOwner.createMetaTxParams(
      accountAddress,
      GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
      TxAction.SIGN_META_REQUEST_AND_APPROVE,
      dl,
      0n,
      ownerAcc.address
    );
    const tp = MetaTransactionBuilder.createTxParams(
      ownerAcc.address,
      vaultInd.address,
      0n,
      300_000n,
      op,
      sel,
      '0x'
    );
    const u = await ownerSigner.createUnsignedMetaTransactionForNew(tp, mp);
    const s = await ownerSigner.signMetaTransactionWithWallet(u);
    const res = await gcB.requestAndApproveExecution(s, { from: broadcasterAcc.address });
    await waitForTransactionAndAssertInner(publicClient, res.hash, {
      address: accountAddress,
      abi: [...ALL_ERROR_ABI, ...vaultArtifact.abi],
    });
    return res.hash;
  };

  const revokeHash = await runOwnerAdmin(revokeSel, revokeOp);
  const refundHash = await runOwnerAdmin(refundSel, refundOp);
  const acctTokenBal = (await publicClient.readContract({
    address: tokenAddress,
    abi: tokenArtifact.abi,
    functionName: 'balanceOf',
    args: [accountAddress],
  })) as bigint;
  if (acctTokenBal !== 20_000_000n) {
    throw new Error(`Expected refunded balance 20000000 at BasicAccount, got ${acctTokenBal}`);
  }
  console.log('Revoke & Refund to BasicAccount OK:', { revokeHash, refundHash, acctTokenBal: acctTokenBal.toString() });

  fs.mkdirSync('docs/security', { recursive: true });
  fs.writeFileSync(
    'docs/security/stage1-results.json',
    JSON.stringify(
      {
        accountAddress,
        accountDeployTx: acctDeploy.txHash,
        tokenAddress,
        tokenDeployTx: tokenDeployHash,
        vaultSeq: { ...vaultSeq, policyHash: seqCompiled.value.policyHash },
        vaultInd: { ...vaultInd, policyHash: indCompiled.value.policyHash },
        configTxs: { guardTxHash, roleTxHash },
        seqBFirstReject: {
          txHash: seqBFirst.submitHash,
          errorName: seqBFirst.outcome.innerOutcomes[0]?.failure?.errorName,
        },
        seqASettle: seqA.submitHash,
        seqBSettle: seqB.submitHash,
        indBSettle: indB.submitHash,
        revokeHash,
        refundHash,
        refundedBalance: acctTokenBal.toString(),
      },
      null,
      2
    )
  );
  console.log('=== STAGE 1 BASE SEPOLIA E2E COMPLETE ===');
}

main().catch((err) => {
  console.error('Stage 1 E2E failed:', err);
  process.exit(1);
});
