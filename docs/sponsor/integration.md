# Bloxchain Protocol Integration Architecture (Writarc V3)

Writarc V3 integrates **Bloxchain Protocol** (`@bloxchain/sdk@2.0.2`, `@bloxchain/contracts@2.0.0`) as its mandatory on-chain governance kernel on **Base Sepolia (`84532`)**. Every protected financial settlement (`chain.protectedPayment` -> `WorkflowVault`) executes through an officially cloned `BasicAccount` (`BasicFactory.cloneBlox`) governed by `GuardController` and `RuntimeRBAC`.

## 1. End-to-End Flow

```
V3 Graph (chain.protectedPayment)
  │
  ▼  packages/compiler
Canonical Policy + PermissionManifest (selectors, targets, roles, TxActions)
  │
  ▼  packages/bloxchain-adapter
1. resolveDeployment(pc, 84532)       ──► official-deployed-addresses.json (CreateX v1.1.0) + getCode check
2. deployAccount(BasicFactory)        ──► BasicFactory.cloneBlox(owner, broadcaster, recovery, timeLockPeriodSec)
3. materializeConfig(...)             ──► GuardConfigBatch + RoleConfigBatch (idempotent target deduplication)
4. createRequest(...)                 ──► P calls GuardController.executeWithTimeLock(vault, settle, ...)
5. buildApproval + signApproval       ──► H (EOA or 2-of-2 DKLs23 MPC) signs EIP-712 Bloxchain meta-tx
6. submitApproval(...)                ──► B submits approveTimeLockExecutionWithMetaTx
7. reconcile(...)                     ──► Waits for receipt + parses inner TxStatus (COMPLETED vs FAILED)
8. cancelRequest / submitCancelApproval ► O cancels directly or via cancelTimeLockExecutionWithMetaTx
```

## 2. Separation of Duties & Two-Layer Enforcement

1. **Bloxchain Native Layer (`BasicAccount` / `GuardController` / `RuntimeRBAC`):**
   - `BasicAccount` is the sole `onlyAccount` caller permitted to invoke `WorkflowVault.settle(...)`, `revoke()`, and `refund(...)`.
   - `OWNER_ROLE` (`O`): configures guard schemas, target whitelists, and roles; signs `revoke()` / `refund()` meta-transactions.
   - `AGENT_PROPOSER` (`P`): calls `executeWithTimeLock` to propose settlement transactions.
   - `HUMAN_APPROVER` (`H`): signs EIP-712 `SIGN_META_APPROVE` meta-transactions (either via browser wallet or 2-of-2 DKLs23 MPC co-signing).
   - `BROADCASTER_ROLE` (`B`): relays `EXECUTE_META_APPROVE` and `EXECUTE_META_REQUEST_AND_APPROVE` transactions to Base Sepolia.
2. **Application Financial Compiler Layer (`WorkflowVault.sol`):**
   - Enforces immutable `policyHash`, topological `dependsOnMask` dependencies, per-action/per-workflow token caps, and EIP-712 signatures from `P` (Agent Proposer), `R` (Risk Signer), and `H` (Human Approver).

## 3. Honest Semantics: `review-before-settle` vs Waiting Timelock

- `approveTimeLockExecutionWithMetaTx` executes immediately when the `BROADCASTER_ROLE` submits a valid `SIGN_META_APPROVE` signature from `HUMAN_APPROVER`. It does **not** enforce `releaseTime` waiting delay on-chain.
- Writarc accurately describes this as **review-before-settle** governance (multi-party separation of duties + explicit human/MPC approval before settlement), whereas direct `approveTimeLockExecution(txId)` enforces `BeforeReleaseTime(releaseTime, block.timestamp)`.

## 4. Known SDK Constraints & Guarded Workarounds

- **`ROLES` Double-Encoding (`@bloxchain/sdk@2.0.2`):** `ROLES.OWNER_ROLE`, `BROADCASTER_ROLE`, and `RECOVERY_ROLE` encode `bytes66` instead of `bytes32`. `packages/bloxchain-adapter/src/manifest.ts` defines `NATIVE_ROLE_HASHES` using `keccak256(toBytes(...))`.
- **Multi-Deployment Target Deduplication:** `materializeConfig` in `packages/bloxchain-adapter/src/materialize.ts` queries `GuardController.getFunctionWhitelistTargets(selector, readAs)` for already-registered selectors so adding a second `WorkflowVault` to an existing `BasicAccount` never reverts on duplicate target whitelisting.
- **`chain.governedCall` (`WorkflowCallGate.sol`):** Tested locally in Foundry (4/4 passing), **not** deployed on Base Sepolia; `chain.governedCall` remains disabled (`implemented: false`) until deployed and proven through an official `BasicAccount` on Base Sepolia.
