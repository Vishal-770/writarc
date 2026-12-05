# Bloxchain Sponsor API Map (`@bloxchain/sdk@2.0.2`, `@bloxchain/contracts@2.0.0`)

Verified against installed package declarations and Base Sepolia (`84532`) execution.

## 1. Official Catalog & Addresses (`createx-v1.1.0`, Base Sepolia `84532`)
- **Catalog resolution:** `resolveOfficialNetwork(official, 84532)` -> `assertNetworkIsOfficial(network)` -> `getOfficialBasicMint(network)` -> `basicFactorySendGasLimit(network)`
- **`BasicFactory`:** `0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8` (`basicFactorySendGasLimit = 16777216`)
- **`BasicAccount` (implementation):** `0xcD82b509a099B69e612eBC8c20bBe9f900b17402` (`protocolVersion() = "1.1.0"`)
- **`GuardControllerDefinitions`:** `0xc3978841885f8c6f7b408b7264c63842d66d0b2c`
- **`RuntimeRBACDefinitions`:** `0xebf95ea80e5a5576f49b1458babbe5694e01c895`
- **`SecureOwnableDefinitions`:** `0x45daf8a1ad56f9d6095df38e562dddcdbc2652e7`

## 2. Adapter-to-SDK Mapping (`packages/bloxchain-adapter`)

| Adapter Method | Upstream SDK / Contract API | Notes |
| :--- | :--- | :--- |
| `resolveDeployment` | `resolveOfficialNetwork`, `getOfficialBasicMint`, `basicFactorySendGasLimit`, `getOfficialAddress` | Verifies non-empty bytecode via `publicClient.getCode` |
| `deployAccount` | `BasicFactory.cloneBlox` + `cloneAddressFromReceipt` + `isClone` | Self-owned (`from === initialOwner`), `16152485` gas used |
| `inspectAccount` | `GuardController` (`owner`, `getBroadcasters`, `getRecovery`, `getTimeLockPeriodSec`, `initialized`, `protocolVersion`, `getSupportedRoles`, `getSupportedFunctions`) | Role-gated views use `readAs` |
| `materializeConfig` | `encodeRegisterFunction`, `encodeAddTargetToWhitelist`, `getFunctionWhitelistTargets`, `guardConfigBatchExecutionParams`, `encodeCreateRole`, `encodeAddWallet`, `encodeAddFunctionToRole`, `roleConfigBatchExecutionParams`, `resolveHandlerForSelectors`, `createBitmapFromActions` | Built-in handler selectors require `resolveHandlerForSelectors`; deduplicates existing whitelist targets across multiple deployments |
| `applyConfiguration` | `GuardController.guardConfigBatchRequestAndApprove`, `RuntimeRBAC.roleConfigBatchRequestAndApprove`, `waitForTransactionAndAssertInner` | Signed by `O`, submitted by `B` |
| `createRequest` / `cancelRequest` | `GuardController.executeWithTimeLock`, `txIdFromReceipt`, `getTransaction`, `cancelTimeLockExecution` | Called directly by `P` (`createRequest`) or `O` (`cancelRequest`) |
| `buildApproval` / `signApprovalWithWallet` / `buildCancelApproval` | `GuardController.createMetaTxParams`, `MetaTransactionSigner.createUnsignedMetaTransactionForExisting`, `buildTypedData`, `signMetaTransactionWithWallet` | EIP-712 domain `"Bloxchain"`, version `"1.1.0"`, no EIP-191 prefix (`SIGN_META_APPROVE` / `SIGN_META_CANCEL`) |
| `submitApproval` / `submitCancelApproval` | `GuardController.approveTimeLockExecutionWithMetaTx`, `cancelTimeLockExecutionWithMetaTx` | Submitted by `B` (`review-before-settle` immediate execution on meta-tx approval) |
| `reconcile` | `waitForTransactionReceipt`, `readInnerOutcomes`, `GuardController.getTransaction` | Distinguishes outer `receipt.status` from inner `TxStatus` (`COMPLETED` vs `FAILED`) |

## 3. Verified Package Discrepancies / Bugs
- **`ROLES` constants in `@bloxchain/sdk@2.0.2` (`dist/types/lib.index.js`):** `ROLES.OWNER_ROLE`, `ROLES.BROADCASTER_ROLE`, and `ROLES.RECOVERY_ROLE` wrap `viem`'s `keccak256(...)` output in `toHex(...)`, producing `bytes66` instead of `bytes32`. `packages/bloxchain-adapter` computes `keccak256(toBytes(...))` directly (`NATIVE_ROLE_HASHES`).
- **ESM-only export:** `@bloxchain/sdk@2.0.2` exports only `"import"` conditions (`"type": "module"`).
