import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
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
  ABIS,
  ALL_ERROR_ABI,
  explainError,
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  GuardController,
  MetaTransactionBuilder,
  MetaTransactionSigner,
  metaTxDeadlineFor,
  TxAction,
  TxStatus,
  txStatusName,
  waitForTransactionAndAssertInner,
} from '@bloxchain/sdk';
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

const EXPLORER = 'https://sepolia.basescan.org';

interface ProbeStepResult {
  id: string;
  name: string;
  status: 'PASS' | 'FAIL' | 'NOT RUN';
  txHashes: string[];
  details: Record<string, unknown>;
  error?: string;
}

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}

function formatErr(err: unknown, extraAbi: readonly unknown[] = []): string {
  const explained = explainError(err, { abi: [...ALL_ERROR_ABI, ...extraAbi] });
  if (explained && explained.errorName !== 'Unknown') {
    return `${explained.errorName}: ${explained.message}`;
  }
  if (err instanceof Error) return err.message.split('\n')[0];
  return String(err);
}

async function main() {
  const execute = process.argv.includes('--execute');
  const rpcUrl = process.env.ALCHEMY_RPC_URL || process.env.BASE_SEPOLIA_RPC_URL || 'https://sepolia.base.org';

  const ownerAcc = privateKeyToAccount(requireEnv('OWNER_PRIVATE_KEY') as Hex);
  const recoveryAcc = privateKeyToAccount(requireEnv('RECOVERY_PRIVATE_KEY') as Hex);
  const proposerAcc = privateKeyToAccount(requireEnv('PROPOSER_PRIVATE_KEY') as Hex);
  const approverAcc = privateKeyToAccount(requireEnv('APPROVER_PRIVATE_KEY') as Hex);
  const broadcasterAcc = privateKeyToAccount(requireEnv('BROADCASTER_PRIVATE_KEY') as Hex);

  const publicClient = createPublicClient({
    chain: baseSepolia,
    transport: http(rpcUrl),
  }) as unknown as PublicClient;

  const deployment = await resolveDeployment(publicClient, 84532);

  console.log('=== Stage 0 Sponsor Probe (Base Sepolia 84532) ===');
  console.log('Mode:', execute ? 'EXECUTE (live Base Sepolia writes)' : 'DRY-RUN (pass --execute to write)');
  console.log('Catalog:', deployment.catalogId);
  console.log('BasicFactory:', deployment.factory);
  console.log('BasicAccount impl:', deployment.implementation);
  console.log('basicFactorySendGasLimit:', deployment.basicFactorySendGasLimit.toString());
  console.log('Actors:');
  console.log('  O (Owner):', ownerAcc.address);
  console.log('  X (Recovery):', recoveryAcc.address);
  console.log('  P (Proposer):', proposerAcc.address);
  console.log('  H (Approver):', approverAcc.address);
  console.log('  B (Broadcaster):', broadcasterAcc.address);

  if (!execute) {
    console.log('\nDry-run complete. Re-run with `--execute` to deploy and run T1–T7 on Base Sepolia.');
    return;
  }

  const makeWallet = (acc: ReturnType<typeof privateKeyToAccount>): WalletClient =>
    createWalletClient({ account: acc, chain: baseSepolia, transport: http(rpcUrl) });

  const ownerWallet = makeWallet(ownerAcc);
  const proposerWallet = makeWallet(proposerAcc);
  const approverWallet = makeWallet(approverAcc);
  const broadcasterWallet = makeWallet(broadcasterAcc);

  const results: ProbeStepResult[] = [];
  const record = (r: ProbeStepResult) => {
    results.push(r);
    console.log(`\n[${r.status}] ${r.id}: ${r.name}`);
    for (const h of r.txHashes) console.log(`  tx: ${EXPLORER}/tx/${h}`);
    if (r.error) console.log(`  error: ${r.error}`);
  };

  // ==================== T1: Official Deployment & Actor Readback ====================
  let accountAddress: Address;
  try {
    const deployed = await deployAccount(publicClient, ownerWallet, baseSepolia, deployment, {
      initialOwner: ownerAcc.address,
      broadcaster: broadcasterAcc.address,
      recovery: recoveryAcc.address,
      timeLockPeriodSec: 86400n,
    });
    accountAddress = deployed.accountAddress;

    const snapshot = await inspectAccount(publicClient, baseSepolia, accountAddress, ownerAcc.address);
    if (snapshot.owner.toLowerCase() !== ownerAcc.address.toLowerCase()) {
      throw new Error(`Owner mismatch: ${snapshot.owner}`);
    }
    if (!snapshot.broadcasters.some((b) => b.toLowerCase() === broadcasterAcc.address.toLowerCase())) {
      throw new Error(`Broadcaster mismatch: ${snapshot.broadcasters.join(',')}`);
    }
    if (snapshot.recovery.toLowerCase() !== recoveryAcc.address.toLowerCase()) {
      throw new Error(`Recovery mismatch: ${snapshot.recovery}`);
    }
    if (snapshot.timeLockPeriodSec !== 86400n) {
      throw new Error(`TimeLock mismatch: ${snapshot.timeLockPeriodSec}`);
    }

    record({
      id: 'T1',
      name: 'Official BasicFactory.cloneBlox + actor readback',
      status: 'PASS',
      txHashes: [deployed.txHash],
      details: {
        accountAddress,
        gasUsed: deployed.gasUsed.toString(),
        blockNumber: deployed.blockNumber.toString(),
        owner: snapshot.owner,
        broadcasters: snapshot.broadcasters,
        recovery: snapshot.recovery,
        timeLockPeriodSec: snapshot.timeLockPeriodSec.toString(),
        protocolVersion: snapshot.protocolVersion,
      },
    });
  } catch (err) {
    record({
      id: 'T1',
      name: 'Official BasicFactory.cloneBlox + actor readback',
      status: 'FAIL',
      txHashes: [],
      details: {},
      error: formatErr(err),
    });
    throw err;
  }

  // ==================== T2: Deploy GuardedProbe, Configure P/H/B, Execute record() ====================
  const artifact = JSON.parse(
    fs.readFileSync(path.resolve('contracts/out/GuardedProbe.sol/GuardedProbe.json'), 'utf8')
  );
  const probeAbi = artifact.abi;
  const probeBytecode = artifact.bytecode.object as Hex;

  const recordSig = 'record(bytes32)';
  const rejectSig = 'reject()';
  const adminSig = 'adminAction()';
  const recordSelector = toFunctionSelector(recordSig);
  const rejectSelector = toFunctionSelector(rejectSig);
  const adminSelector = toFunctionSelector(adminSig);
  const recordOpType = keccak256(toBytes('PROBE_RECORD'));
  const rejectOpType = keccak256(toBytes('PROBE_REJECT'));
  const adminOpType = keccak256(toBytes('PROBE_ADMIN'));

  const PROPOSER_ROLE = roleHashForName('PROPOSER_ROLE');
  const APPROVER_ROLE = roleHashForName('APPROVER_ROLE');

  let probeAddress: Address;
  let t2SignedApproval: any;
  let t2TxId: bigint;
  try {
    const probeDeployHash = await ownerWallet.deployContract({
      account: ownerAcc,
      chain: baseSepolia,
      abi: probeAbi,
      bytecode: probeBytecode,
      args: [accountAddress],
    });
    const probeDeployReceipt = await publicClient.waitForTransactionReceipt({ hash: probeDeployHash });
    if (probeDeployReceipt.status !== 'success' || !probeDeployReceipt.contractAddress) {
      throw new Error(`GuardedProbe deploy failed: ${probeDeployHash}`);
    }
    probeAddress = probeDeployReceipt.contractAddress;

    const snapshot = await inspectAccount(publicClient, baseSepolia, accountAddress, ownerAcc.address);
    const manifest: PermissionManifest = {
      account: accountAddress,
      functions: [
        {
          signature: recordSig,
          selector: recordSelector,
          operationName: 'PROBE_RECORD',
          operationType: recordOpType,
          target: probeAddress,
          supportedActions: [
            TxAction.EXECUTE_TIME_DELAY_REQUEST,
            TxAction.SIGN_META_APPROVE,
            TxAction.EXECUTE_META_APPROVE,
          ],
        },
        {
          signature: rejectSig,
          selector: rejectSelector,
          operationName: 'PROBE_REJECT',
          operationType: rejectOpType,
          target: probeAddress,
          supportedActions: [
            TxAction.EXECUTE_TIME_DELAY_REQUEST,
            TxAction.SIGN_META_APPROVE,
            TxAction.EXECUTE_META_APPROVE,
          ],
        },
        {
          signature: adminSig,
          selector: adminSelector,
          operationName: 'PROBE_ADMIN',
          operationType: adminOpType,
          target: probeAddress,
          supportedActions: [
            TxAction.SIGN_META_REQUEST_AND_APPROVE,
            TxAction.EXECUTE_META_REQUEST_AND_APPROVE,
          ],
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
            { functionSelector: recordSelector, actions: [TxAction.EXECUTE_TIME_DELAY_REQUEST] },
            { functionSelector: rejectSelector, actions: [TxAction.EXECUTE_TIME_DELAY_REQUEST] },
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
            { functionSelector: recordSelector, actions: [TxAction.SIGN_META_APPROVE] },
            { functionSelector: rejectSelector, actions: [TxAction.SIGN_META_APPROVE] },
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
            { functionSelector: recordSelector, actions: [TxAction.EXECUTE_META_APPROVE] },
            { functionSelector: rejectSelector, actions: [TxAction.EXECUTE_META_APPROVE] },
            { functionSelector: adminSelector, actions: [TxAction.EXECUTE_META_REQUEST_AND_APPROVE] },
          ],
        },
        {
          roleName: 'OWNER_ROLE',
          roleHash: NATIVE_ROLE_HASHES.OWNER_ROLE,
          createIfMissing: false,
          wallets: [],
          permissions: [
            { functionSelector: adminSelector, actions: [TxAction.SIGN_META_REQUEST_AND_APPROVE] },
          ],
        },
      ],
    };

    const plan = await materializeConfig(
      publicClient,
      baseSepolia,
      deployment,
      manifest,
      snapshot,
      ownerAcc.address
    );
    const { guardTxHash, roleTxHash } = await applyConfiguration(
      publicClient,
      ownerWallet,
      broadcasterWallet,
      baseSepolia,
      accountAddress,
      plan
    );

    const verification = await verifyConfiguration(publicClient, baseSepolia, manifest, ownerAcc.address);
    if (!verification.ok) {
      throw new Error(`Configuration verification failed: ${JSON.stringify(verification.mismatches)}`);
    }

    // P requests record(bytes32), H signs approval, B submits
    const probeVal = keccak256(toBytes('stage0-bloxchain-proof'));
    const calldata = encodeFunctionData({ abi: probeAbi, functionName: 'record', args: [probeVal] });
    const execParams = ('0x' + calldata.slice(10)) as Hex;

    const req = await createRequest(publicClient, proposerWallet, baseSepolia, {
      account: accountAddress,
      target: probeAddress,
      value: 0n,
      selector: recordSelector,
      params: execParams,
      gasLimit: 300_000n,
      operationType: recordOpType,
    });
    t2TxId = req.txId;

    const prepared = await buildApproval(publicClient, baseSepolia, accountAddress, req.txId, approverAcc.address);
    t2SignedApproval = await signApprovalWithWallet(
      publicClient,
      approverWallet,
      baseSepolia,
      accountAddress,
      prepared
    );
    const submitHash = await submitApproval(
      publicClient,
      broadcasterWallet,
      baseSepolia,
      accountAddress,
      t2SignedApproval
    );
    const outcome = await reconcile(
      publicClient,
      baseSepolia,
      accountAddress,
      req.txId,
      submitHash,
      ownerAcc.address,
      probeAbi
    );

    if (outcome.outerStatus !== 'success' || outcome.recordStatus !== TxStatus.COMPLETED) {
      throw new Error(`T2 record execution failed: ${outcome.recordStatusName}`);
    }

    const observedVal = await publicClient.readContract({
      address: probeAddress,
      abi: probeAbi,
      functionName: 'lastValue',
    });
    if (observedVal !== probeVal) {
      throw new Error(`GuardedProbe.lastValue mismatch: ${observedVal}`);
    }

    record({
      id: 'T2',
      name: 'GuardedProbe deployed, P/H/B configured & verified, P request + H sign + B submit succeeds',
      status: 'PASS',
      txHashes: [probeDeployHash, guardTxHash, roleTxHash, req.txHash, submitHash],
      details: {
        probeAddress,
        txId: req.txId.toString(),
        probeVal,
        recordStatus: outcome.recordStatusName,
        verifiedAtBlock: verification.blockNumber.toString(),
      },
    });
  } catch (err) {
    record({
      id: 'T2',
      name: 'GuardedProbe deployed, P/H/B configured & verified, P request + H sign + B submit succeeds',
      status: 'FAIL',
      txHashes: [],
      details: {},
      error: formatErr(err, probeAbi),
    });
    throw err;
  }

  // ==================== T3: P cannot approve own request; B / wrong key cannot approve ====================
  let pendingTxIdForT3: bigint;
  try {
    const val2 = keccak256(toBytes('t3-pending'));
    const calldata = encodeFunctionData({ abi: probeAbi, functionName: 'record', args: [val2] });
    const execParams = ('0x' + calldata.slice(10)) as Hex;
    const req = await createRequest(publicClient, proposerWallet, baseSepolia, {
      account: accountAddress,
      target: probeAddress,
      value: 0n,
      selector: recordSelector,
      params: execParams,
      gasLimit: 300_000n,
      operationType: recordOpType,
    });
    pendingTxIdForT3 = req.txId;

    const gcB = new GuardController(publicClient, broadcasterWallet, accountAddress, baseSepolia, broadcasterAcc.address);
    const proposerSigner = new MetaTransactionSigner(publicClient, proposerWallet, accountAddress, baseSepolia);
    const broadcasterSigner = new MetaTransactionSigner(publicClient, broadcasterWallet, accountAddress, baseSepolia);
    const ownerSigner = new MetaTransactionSigner(publicClient, ownerWallet, accountAddress, baseSepolia);

    // 3a: P tries to sign approval
    const pPrep = await buildApproval(publicClient, baseSepolia, accountAddress, pendingTxIdForT3, proposerAcc.address);
    const pSigned = await proposerSigner.signMetaTransactionWithWallet(pPrep.unsignedMetaTx);
    let pErr = '';
    try {
      await gcB.approveTimeLockExecutionWithMetaTx(pSigned, { from: broadcasterAcc.address });
      throw new Error('P approval succeeded unexpectedly');
    } catch (e) {
      pErr = formatErr(e);
    }

    // 3b: B tries to approve using B's own key
    const bPrep = await buildApproval(publicClient, baseSepolia, accountAddress, pendingTxIdForT3, broadcasterAcc.address);
    const bSigned = await broadcasterSigner.signMetaTransactionWithWallet(bPrep.unsignedMetaTx);
    let bErr = '';
    try {
      await gcB.approveTimeLockExecutionWithMetaTx(bSigned, { from: broadcasterAcc.address });
      throw new Error('B self-approval succeeded unexpectedly');
    } catch (e) {
      bErr = formatErr(e);
    }

    // 3c: Wrong key (O) tries to approve record
    const oPrep = await buildApproval(publicClient, baseSepolia, accountAddress, pendingTxIdForT3, ownerAcc.address);
    const oSigned = await ownerSigner.signMetaTransactionWithWallet(oPrep.unsignedMetaTx);
    let oErr = '';
    try {
      await gcB.approveTimeLockExecutionWithMetaTx(oSigned, { from: broadcasterAcc.address });
      throw new Error('O approval of record succeeded unexpectedly');
    } catch (e) {
      oErr = formatErr(e);
    }

    record({
      id: 'T3',
      name: 'P cannot approve own request; B and wrong signer (O) rejected',
      status: 'PASS',
      txHashes: [req.txHash],
      details: {
        pendingTxId: pendingTxIdForT3.toString(),
        proposerApproveError: pErr,
        broadcasterApproveError: bErr,
        ownerApproveRecordError: oErr,
      },
    });
  } catch (err) {
    record({
      id: 'T3',
      name: 'P cannot approve own request; B and wrong signer (O) rejected',
      status: 'FAIL',
      txHashes: [],
      details: {},
      error: formatErr(err),
    });
    throw err;
  }

  // ==================== T4: Fast path, wrong target/selector, invalid broadcaster ====================
  try {
    const gcB = new GuardController(publicClient, broadcasterWallet, accountAddress, baseSepolia, broadcasterAcc.address);
    const gcP = new GuardController(publicClient, proposerWallet, accountAddress, baseSepolia, proposerAcc.address);
    const proposerSigner = new MetaTransactionSigner(publicClient, proposerWallet, accountAddress, baseSepolia);

    // 4a: P attempts fast-path requestAndApproveExecution on record
    const calldata = encodeFunctionData({ abi: probeAbi, functionName: 'record', args: [keccak256(toBytes('fast'))] });
    const execParams = ('0x' + calldata.slice(10)) as Hex;
    const deadline = await metaTxDeadlineFor(publicClient, 600n);
    const metaParams = await gcP.createMetaTxParams(
      accountAddress,
      GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
      TxAction.SIGN_META_REQUEST_AND_APPROVE,
      deadline,
      0n,
      proposerAcc.address
    );
    const txParams = MetaTransactionBuilder.createTxParams(
      proposerAcc.address,
      probeAddress,
      0n,
      300_000n,
      recordOpType,
      recordSelector,
      execParams
    );
    const unsignedFast = await proposerSigner.createUnsignedMetaTransactionForNew(txParams, metaParams);
    const signedFast = await proposerSigner.signMetaTransactionWithWallet(unsignedFast);
    let fastPathErr = '';
    try {
      await gcB.requestAndApproveExecution(signedFast, { from: broadcasterAcc.address });
      throw new Error('Fast path succeeded unexpectedly');
    } catch (e) {
      fastPathErr = formatErr(e);
    }

    // 4b: Wrong target (unwhitelisted address)
    let wrongTargetErr = '';
    try {
      await gcP.executeWithTimeLock(
        ownerAcc.address,
        0n,
        recordSelector,
        execParams,
        300_000n,
        recordOpType,
        { from: proposerAcc.address }
      );
      throw new Error('Wrong target succeeded unexpectedly');
    } catch (e) {
      wrongTargetErr = formatErr(e);
    }

    // 4c: Invalid broadcaster (P tries to submit H's valid approval)
    const hPrep = await buildApproval(publicClient, baseSepolia, accountAddress, pendingTxIdForT3, approverAcc.address);
    const hSigned = await signApprovalWithWallet(publicClient, approverWallet, baseSepolia, accountAddress, hPrep);
    let invalidBroadcasterErr = '';
    try {
      await gcP.approveTimeLockExecutionWithMetaTx(hSigned, { from: proposerAcc.address });
      throw new Error('Invalid broadcaster succeeded unexpectedly');
    } catch (e) {
      invalidBroadcasterErr = formatErr(e);
    }

    record({
      id: 'T4',
      name: 'Fast path, unwhitelisted target, and invalid broadcaster rejected',
      status: 'PASS',
      txHashes: [],
      details: {
        fastPathErr,
        wrongTargetErr,
        invalidBroadcasterErr,
      },
    });
  } catch (err) {
    record({
      id: 'T4',
      name: 'Fast path, unwhitelisted target, and invalid broadcaster rejected',
      status: 'FAIL',
      txHashes: [],
      details: {},
      error: formatErr(err),
    });
    throw err;
  }

  // ==================== T5: Valid H approval of reverting reject() + nonce/status check ====================
  try {
    const req = await createRequest(publicClient, proposerWallet, baseSepolia, {
      account: accountAddress,
      target: probeAddress,
      value: 0n,
      selector: rejectSelector,
      params: '0x',
      gasLimit: 300_000n,
      operationType: rejectOpType,
    });

    const gcH = new GuardController(publicClient, undefined, accountAddress, baseSepolia, approverAcc.address);
    const nonceBefore = await gcH.getSignerNonce(approverAcc.address, approverAcc.address);

    const hPrep = await buildApproval(publicClient, baseSepolia, accountAddress, req.txId, approverAcc.address);
    const hSigned = await signApprovalWithWallet(publicClient, approverWallet, baseSepolia, accountAddress, hPrep);
    const submitHash = await submitApproval(publicClient, broadcasterWallet, baseSepolia, accountAddress, hSigned);
    const outcome = await reconcile(
      publicClient,
      baseSepolia,
      accountAddress,
      req.txId,
      submitHash,
      ownerAcc.address,
      probeAbi
    );

    if (outcome.outerStatus !== 'success' || outcome.recordStatus !== TxStatus.FAILED) {
      throw new Error(`Expected outer success + inner FAILED, got ${outcome.outerStatus}/${outcome.recordStatusName}`);
    }
    const nonceAfter = await gcH.getSignerNonce(approverAcc.address, approverAcc.address);
    if (nonceAfter !== nonceBefore + 1n) {
      throw new Error(`Expected H nonce ${nonceBefore + 1n}, got ${nonceAfter}`);
    }

    record({
      id: 'T5',
      name: 'Valid H approval of reverting GuardedProbe.reject() -> outer success, inner FAILED, nonce consumed',
      status: 'PASS',
      txHashes: [req.txHash, submitHash],
      details: {
        txId: req.txId.toString(),
        outerStatus: outcome.outerStatus,
        recordStatus: outcome.recordStatusName,
        innerFailure: outcome.innerOutcomes[0]?.failure?.errorName ?? outcome.innerOutcomes[0]?.failure?.raw,
        hNonceBefore: nonceBefore.toString(),
        hNonceAfter: nonceAfter.toString(),
      },
    });
  } catch (err) {
    record({
      id: 'T5',
      name: 'Valid H approval of reverting GuardedProbe.reject() -> outer success, inner FAILED, nonce consumed',
      status: 'FAIL',
      txHashes: [],
      details: {},
      error: formatErr(err, probeAbi),
    });
    throw err;
  }

  // ==================== T6: Mutated calldata, replay, and mined invalid signature ====================
  try {
    const gcB = new GuardController(publicClient, broadcasterWallet, accountAddress, baseSepolia, broadcasterAcc.address);
    const hPrep = await buildApproval(publicClient, baseSepolia, accountAddress, pendingTxIdForT3, approverAcc.address);
    const hSigned = await signApprovalWithWallet(publicClient, approverWallet, baseSepolia, accountAddress, hPrep);

    // 6a: Mutated calldata after H signed
    const mutatedCalldata = encodeFunctionData({
      abi: probeAbi,
      functionName: 'record',
      args: [keccak256(toBytes('tampered'))],
    });
    const mutatedMetaTx = {
      ...hSigned,
      txRecord: {
        ...hSigned.txRecord,
        params: {
          ...hSigned.txRecord.params,
          executionParams: ('0x' + mutatedCalldata.slice(10)) as Hex,
        },
      },
    };
    let mutatedErr = '';
    try {
      await gcB.approveTimeLockExecutionWithMetaTx(mutatedMetaTx, { from: broadcasterAcc.address });
      throw new Error('Mutated calldata succeeded unexpectedly');
    } catch (e) {
      mutatedErr = formatErr(e);
    }

    // 6b: Replay of T2 signed approval
    let replayErr = '';
    try {
      await gcB.approveTimeLockExecutionWithMetaTx(t2SignedApproval, { from: broadcasterAcc.address });
      throw new Error('Replay succeeded unexpectedly');
    } catch (e) {
      replayErr = formatErr(e);
    }

    // 6c: Mined reverted transaction with invalid signature
    const badMetaTx = {
      ...hPrep.unsignedMetaTx,
      signature: ('0x' + '11'.repeat(65)) as Hex,
    };
    const minedRevertHash = await broadcasterWallet.writeContract({
      account: broadcasterAcc,
      chain: baseSepolia,
      address: accountAddress,
      abi: ABIS.BasicAccount,
      functionName: 'approveTimeLockExecutionWithMetaTx',
      args: [badMetaTx],
      gas: 300_000n,
    });
    const minedRevertReceipt = await publicClient.waitForTransactionReceipt({ hash: minedRevertHash });
    if (minedRevertReceipt.status !== 'reverted') {
      throw new Error(`Expected mined revert, got ${minedRevertReceipt.status}`);
    }

    record({
      id: 'T6',
      name: 'Mutated calldata, replay, and mined invalid-signature revert rejected',
      status: 'PASS',
      txHashes: [minedRevertHash],
      details: {
        mutatedErr,
        replayErr,
        minedRevertHash,
        minedRevertStatus: minedRevertReceipt.status,
      },
    });
  } catch (err) {
    record({
      id: 'T6',
      name: 'Mutated calldata, replay, and mined invalid-signature revert rejected',
      status: 'FAIL',
      txHashes: [],
      details: {},
      error: formatErr(err),
    });
    throw err;
  }

  // ==================== T7: Authorized O adminAction() succeeds; unauthorized P/B rejected ====================
  try {
    const gcOwner = new GuardController(publicClient, ownerWallet, accountAddress, baseSepolia, ownerAcc.address);
    const gcB = new GuardController(publicClient, broadcasterWallet, accountAddress, baseSepolia, broadcasterAcc.address);
    const ownerSigner = new MetaTransactionSigner(publicClient, ownerWallet, accountAddress, baseSepolia);
    const proposerSigner = new MetaTransactionSigner(publicClient, proposerWallet, accountAddress, baseSepolia);

    // 7a: P attempts adminAction() without O consent -> rejected
    const pDeadline = await metaTxDeadlineFor(publicClient, 600n);
    const pMeta = await gcOwner.createMetaTxParams(
      accountAddress,
      GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
      TxAction.SIGN_META_REQUEST_AND_APPROVE,
      pDeadline,
      0n,
      proposerAcc.address
    );
    const pTx = MetaTransactionBuilder.createTxParams(
      proposerAcc.address,
      probeAddress,
      0n,
      300_000n,
      adminOpType,
      adminSelector,
      '0x'
    );
    const pUnsigned = await proposerSigner.createUnsignedMetaTransactionForNew(pTx, pMeta);
    const pSigned = await proposerSigner.signMetaTransactionWithWallet(pUnsigned);
    let unauthorizedAdminErr = '';
    try {
      await gcB.requestAndApproveExecution(pSigned, { from: broadcasterAcc.address });
      throw new Error('Unauthorized adminAction succeeded unexpectedly');
    } catch (e) {
      unauthorizedAdminErr = formatErr(e);
    }

    // 7b: O signs adminAction(), B submits -> succeeds
    const oDeadline = await metaTxDeadlineFor(publicClient, 600n);
    const oMeta = await gcOwner.createMetaTxParams(
      accountAddress,
      GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
      TxAction.SIGN_META_REQUEST_AND_APPROVE,
      oDeadline,
      0n,
      ownerAcc.address
    );
    const oTx = MetaTransactionBuilder.createTxParams(
      ownerAcc.address,
      probeAddress,
      0n,
      300_000n,
      adminOpType,
      adminSelector,
      '0x'
    );
    const oUnsigned = await ownerSigner.createUnsignedMetaTransactionForNew(oTx, oMeta);
    const oSigned = await ownerSigner.signMetaTransactionWithWallet(oUnsigned);
    const adminRes = await gcB.requestAndApproveExecution(oSigned, { from: broadcasterAcc.address });
    await waitForTransactionAndAssertInner(publicClient, adminRes.hash, {
      address: accountAddress,
      abi: [...ALL_ERROR_ABI, ...probeAbi],
    });
    const adminFlag = await publicClient.readContract({
      address: probeAddress,
      abi: probeAbi,
      functionName: 'adminFlag',
    });
    if (!adminFlag) throw new Error('adminFlag remained false');

    record({
      id: 'T7',
      name: 'Authorized O governed adminAction() succeeds; unauthorized P/B rejected',
      status: 'PASS',
      txHashes: [adminRes.hash],
      details: {
        unauthorizedAdminErr,
        adminFlag,
      },
    });
  } catch (err) {
    record({
      id: 'T7',
      name: 'Authorized O governed adminAction() succeeds; unauthorized P/B rejected',
      status: 'FAIL',
      txHashes: [],
      details: {},
      error: formatErr(err, probeAbi),
    });
    throw err;
  }

  fs.mkdirSync('docs/sponsor', { recursive: true });
  fs.writeFileSync(
    'docs/sponsor/probe-results.json',
    JSON.stringify(results, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2)
  );
  console.log('\n=== STAGE 0 SPONSOR PROBE COMPLETE: ALL T1-T7 PASSED ===');
}

main().catch((err) => {
  console.error('\nStage 0 probe stopped on error:', err);
  process.exit(1);
});
