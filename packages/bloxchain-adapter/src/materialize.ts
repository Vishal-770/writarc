import { waitForCompletedExecution } from './reconcile.js';
import {
  ALL_ERROR_ABI,
  createBitmapFromActions,
  encodeAddFunctionToRole,
  encodeAddTargetToWhitelist,
  encodeAddWallet,
  encodeCreateRole,
  encodeRegisterFunction,
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  GUARD_CONTROLLER_OPERATION_TYPES,
  GuardConfigActionType,
  guardConfigBatchExecutionParams,
  GuardController,
  MetaTransactionBuilder,
  MetaTransactionSigner,
  metaTxDeadlineFor,
  resolveHandlerForSelectors,
  RoleConfigActionType,
  roleConfigBatchExecutionParams,
  RUNTIME_RBAC_FUNCTION_SELECTORS,
  RUNTIME_RBAC_OPERATION_TYPES,
  RuntimeRBAC,
  type GuardConfigAction,
  type MetaTransaction,
  type RoleConfigAction,
} from '@bloxchain/sdk';
import type { Address, Chain, Hash, PublicClient, WalletClient } from 'viem';
import type { ResolvedBloxchainDeployment } from './catalog.js';
import type {
  AccountSnapshot,
  PermissionManifest,
  VerificationMismatch,
  VerificationReport,
} from './manifest.js';

export interface MaterializedConfigPlan {
  guardActions: GuardConfigAction[];
  roleActions: RoleConfigAction[];
  guardExecParams: `0x${string}`;
  roleExecParams: `0x${string}`;
}

export async function materializeConfig(
  publicClient: PublicClient,
  chain: Chain,
  deployment: ResolvedBloxchainDeployment,
  manifest: PermissionManifest,
  snapshot: AccountSnapshot,
  readAs: Address
): Promise<MaterializedConfigPlan> {
  const gc = new GuardController(publicClient, undefined, manifest.account, chain, readAs);
  const existingFunctions = new Set(snapshot.supportedFunctions.map((s) => s.toLowerCase()));
  const existingRoles = new Set(snapshot.supportedRoles.map((r) => r.toLowerCase()));

  const guardActions: GuardConfigAction[] = [];
  for (const fn of manifest.functions) {
    const selLower = fn.selector.toLowerCase();
    const alreadyRegistered = existingFunctions.has(selLower);
    if (!alreadyRegistered) {
      existingFunctions.add(selLower);
      guardActions.push({
        actionType: GuardConfigActionType.REGISTER_FUNCTION,
        data: encodeRegisterFunction(
          publicClient,
          deployment.guardControllerDefinitions,
          fn.signature,
          fn.operationName,
          fn.supportedActions
        ),
      });
    }
    const existingTargets = alreadyRegistered
      ? (await gc.getFunctionWhitelistTargets(fn.selector, readAs)).map((t) => t.toLowerCase())
      : [];
    if (!existingTargets.includes(fn.target.toLowerCase())) {
      guardActions.push({
        actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST,
        data: encodeAddTargetToWhitelist(
          publicClient,
          deployment.guardControllerDefinitions,
          fn.selector,
          fn.target
        ),
      });
    }
  }

  const roleActions: RoleConfigAction[] = [];
  for (const role of manifest.roles) {
    if (role.createIfMissing && !existingRoles.has(role.roleHash.toLowerCase())) {
      roleActions.push({
        actionType: RoleConfigActionType.CREATE_ROLE,
        data: encodeCreateRole(
          publicClient,
          deployment.runtimeRBACDefinitions,
          role.roleName,
          role.maxWallets ?? 5n
        ),
      });
    }
    for (const wallet of role.wallets) {
      const alreadyHas =
        !role.createIfMissing || existingRoles.has(role.roleHash.toLowerCase())
          ? await gc.hasRole(role.roleHash, wallet)
          : false;
      if (!alreadyHas) {
        roleActions.push({
          actionType: RoleConfigActionType.ADD_WALLET,
          data: encodeAddWallet(publicClient, deployment.runtimeRBACDefinitions, role.roleHash, wallet),
        });
      }
    }
    const existingRolePerms = existingRoles.has(role.roleHash.toLowerCase())
      ? await gc.getActiveRolePermissions(role.roleHash, readAs)
      : [];
    const existingSelectorsForRole = new Set(
      existingRolePerms.map((p: any) => String(p.functionSelector).toLowerCase())
    );
    for (const perm of role.permissions) {
      if (existingSelectorsForRole.has(perm.functionSelector.toLowerCase())) {
        continue;
      }
      const handlerForSelectors = perm.isBuiltInHandler
        ? await resolveHandlerForSelectors(gc, perm.functionSelector)
        : undefined;

      roleActions.push({
        actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
        data: encodeAddFunctionToRole(publicClient, deployment.runtimeRBACDefinitions, role.roleHash, {
          functionSelector: perm.functionSelector,
          grantedActionsBitmap: createBitmapFromActions(perm.actions),
          ...(handlerForSelectors ? { handlerForSelectors } : {}),
        }),
      });
    }
  }

  const guardExecParams = guardConfigBatchExecutionParams(
    publicClient,
    deployment.guardControllerDefinitions,
    guardActions
  );
  const roleExecParams = roleConfigBatchExecutionParams(
    publicClient,
    deployment.runtimeRBACDefinitions,
    roleActions
  );

  return {
    guardActions,
    roleActions,
    guardExecParams,
    roleExecParams,
  };
}

export async function applyConfiguration(
  publicClient: PublicClient,
  ownerWallet: WalletClient,
  broadcasterWallet: WalletClient,
  chain: Chain,
  accountAddress: Address,
  plan: MaterializedConfigPlan
): Promise<{ guardTxHash: Hash; roleTxHash: Hash }> {
  const ownerAddress = ownerWallet.account!.address;
  const broadcasterAddress = broadcasterWallet.account!.address;

  const gcOwner = new GuardController(publicClient, ownerWallet, accountAddress, chain, ownerAddress);
  const gcBroadcaster = new GuardController(publicClient, broadcasterWallet, accountAddress, chain, broadcasterAddress);
  const rbacBroadcaster = new RuntimeRBAC(publicClient, broadcasterWallet, accountAddress, chain, broadcasterAddress);
  const ownerSigner = new MetaTransactionSigner(publicClient, ownerWallet, accountAddress, chain);

  // Step 1: Guard config batch (register functions + whitelist targets)
  const guardDeadline = await metaTxDeadlineFor(publicClient, 600n);
  const guardMetaParams = await gcOwner.createMetaTxParams(
    accountAddress,
    GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_META_SELECTOR,
    3, // TxAction.SIGN_META_REQUEST_AND_APPROVE
    guardDeadline,
    0n,
    ownerAddress
  );
  const guardTxParams = MetaTransactionBuilder.createTxParams(
    ownerAddress,
    accountAddress,
    0n,
    3_000_000n,
    GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_CONFIG_BATCH,
    GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
    plan.guardExecParams
  );
  const guardUnsigned = await ownerSigner.createUnsignedMetaTransactionForNew(guardTxParams, guardMetaParams);
  const guardSigned: MetaTransaction = await ownerSigner.signMetaTransactionWithWallet(guardUnsigned);
  const guardRes = await gcBroadcaster.guardConfigBatchRequestAndApprove(guardSigned, {
    from: broadcasterAddress,
  });
  await waitForCompletedExecution(publicClient, guardRes.hash, {
    address: accountAddress,
    abi: ALL_ERROR_ABI,
  });

  // Step 2: Role config batch (create roles + add wallets + grant permissions)
  const roleDeadline = await metaTxDeadlineFor(publicClient, 600n);
  const roleMetaParams = await gcOwner.createMetaTxParams(
    accountAddress,
    RUNTIME_RBAC_FUNCTION_SELECTORS.ROLE_CONFIG_BATCH_META_SELECTOR,
    3, // TxAction.SIGN_META_REQUEST_AND_APPROVE
    roleDeadline,
    0n,
    ownerAddress
  );
  const roleTxParams = MetaTransactionBuilder.createTxParams(
    ownerAddress,
    accountAddress,
    0n,
    5_000_000n,
    RUNTIME_RBAC_OPERATION_TYPES.ROLE_CONFIG_BATCH,
    RUNTIME_RBAC_FUNCTION_SELECTORS.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
    plan.roleExecParams
  );
  const roleUnsigned = await ownerSigner.createUnsignedMetaTransactionForNew(roleTxParams, roleMetaParams);
  const roleSigned: MetaTransaction = await ownerSigner.signMetaTransactionWithWallet(roleUnsigned);
  const roleRes = await rbacBroadcaster.roleConfigBatchRequestAndApprove(roleSigned, {
    from: broadcasterAddress,
  });
  await waitForCompletedExecution(publicClient, roleRes.hash, {
    address: accountAddress,
    abi: ALL_ERROR_ABI,
  });

  return {
    guardTxHash: guardRes.hash,
    roleTxHash: roleRes.hash,
  };
}

export async function verifyConfiguration(
  publicClient: PublicClient,
  chain: Chain,
  manifest: PermissionManifest,
  readAs: Address
): Promise<VerificationReport> {
  const block = await publicClient.getBlock({ blockTag: 'latest' });
  const gc = new GuardController(publicClient, undefined, manifest.account, chain, readAs);
  const mismatches: VerificationMismatch[] = [];

  for (const fn of manifest.functions) {
    try {
      const schema = await gc.getFunctionSchema(fn.selector, readAs);
      const expectedBitmap = createBitmapFromActions(fn.supportedActions);
      if (Number(schema.supportedActionsBitmap) !== expectedBitmap) {
        mismatches.push({
          area: 'schema',
          expected: String(expectedBitmap),
          observed: String(schema.supportedActionsBitmap),
          detail: `Action bitmap mismatch for ${fn.signature} (${fn.selector})`,
        });
      }
    } catch (err) {
      mismatches.push({
        area: 'schema',
        expected: fn.selector,
        observed: 'missing',
        detail: `Function schema missing for ${fn.signature}: ${err instanceof Error ? err.message : String(err)}`,
      });
    }

    const targets = await gc.getFunctionWhitelistTargets(fn.selector, readAs);
    if (!targets.some((t) => t.toLowerCase() === fn.target.toLowerCase())) {
      mismatches.push({
        area: 'whitelist',
        expected: fn.target,
        observed: targets.join(','),
        detail: `Target ${fn.target} not whitelisted for ${fn.selector}`,
      });
    }
  }

  for (const role of manifest.roles) {
    for (const wallet of role.wallets) {
      const has = await gc.hasRole(role.roleHash, wallet);
      if (!has) {
        mismatches.push({
          area: 'wallet',
          expected: `${wallet} in ${role.roleName}`,
          observed: 'false',
          detail: `Wallet ${wallet} missing role ${role.roleName} (${role.roleHash})`,
        });
      }
    }

    const perms = await gc.getActiveRolePermissions(role.roleHash, readAs);
    for (const expectedPerm of role.permissions) {
      const match = perms.find(
        (p: any) => p.functionSelector?.toLowerCase() === expectedPerm.functionSelector.toLowerCase()
      );
      const expectedBitmap = createBitmapFromActions(expectedPerm.actions);
      if (!match) {
        mismatches.push({
          area: 'permission',
          expected: `${expectedPerm.functionSelector}:${expectedBitmap}`,
          observed: 'missing',
          detail: `Role ${role.roleName} missing permission for ${expectedPerm.functionSelector}`,
        });
      } else if (Number(match.grantedActionsBitmap) !== expectedBitmap) {
        mismatches.push({
          area: 'permission',
          expected: String(expectedBitmap),
          observed: String(match.grantedActionsBitmap),
          detail: `Role ${role.roleName} bitmap mismatch for ${expectedPerm.functionSelector}`,
        });
      }
    }
  }

  return {
    ok: mismatches.length === 0,
    account: manifest.account,
    blockNumber: block.number,
    blockHash: block.hash,
    mismatches,
  };
}
