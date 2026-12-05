# Bloxchain Protocol PoC Feedback (`@bloxchain/sdk@2.0.2`, `@bloxchain/contracts@2.0.0`)

1. **Bug in `@bloxchain/sdk@2.0.2` `ROLES` constants (`dist/types/lib.index.js`):**
   - `ROLES.OWNER_ROLE`, `ROLES.BROADCASTER_ROLE`, and `ROLES.RECOVERY_ROLE` wrap `viem`'s `keccak256(...)` return value (already a `0x`-prefixed hex string) in `toHex(...)`, producing a 66-byte ASCII-hex string (`0x3078...`, `bytes66`) instead of `bytes32`.
   - Passing `ROLES.BROADCASTER_ROLE` into `encodeAddFunctionToRole` fails with `AbiEncodingBytesSizeMismatchError: Size of bytes "0x3078..." (bytes66) does not match expected size (bytes32)`.
   - **Workaround:** Compute `keccak256(toBytes('BROADCASTER_ROLE'))` directly instead of using `ROLES.BROADCASTER_ROLE`.

2. **ESM-only package export (`@bloxchain/sdk@2.0.2`):**
   - `package.json` declares `"type": "module"` and `"exports"` with only `"import"` conditions (no `"require"`). Standard CommonJS Node projects (`npm init -y`) fail at runtime with `ERR_PACKAGE_PATH_NOT_EXPORTED`.
   - **Workaround:** Set `"type": "module"` in `package.json`.

3. **Dual-selector permission model (`_validateExecutionAndHandlerPermissions`):**
   - Granting a custom role permission on a target selector (e.g., `payRoutine` or `payReviewed`) is not enough on its own: the role must also be granted the corresponding `TxAction` on the `GuardController` handler selector (`requestAndApproveExecution`, `executeWithTimeLock`, `approveTimeLockExecution`, `approveTimeLockExecutionWithMetaTx`, `cancelTimeLockExecutionWithMetaTx`), and `BROADCASTER_ROLE` must be granted `EXECUTE_META_*` on each custom execution selector.
   - Using `resolveHandlerForSelectors(...)` from `@bloxchain/sdk` for built-in handler selectors avoids `HandlerForSelectorMismatch`.

4. **No meta-tx path for delayed request creation (`executeWithTimeLock`):**
   - `GuardController` supports meta-txs for `requestAndApproveExecution`, `approveTimeLockExecutionWithMetaTx`, and `cancelTimeLockExecutionWithMetaTx`, but delayed request creation (`executeWithTimeLock`) is a direct call (`msg.sender`). Consequently, the `proposer` wallet needs a small amount of native ETH for gas when creating reviewed/time-locked requests.

5. **Pre-flight simulation in `BaseStateMachine.executeWriteContract`:**
   - All SDK write methods run `simulateContract` before `writeContract`, which catches invalid signatures (`InvalidVValue`, `InvalidSignature`) before broadcast. To submit a mined reverted transaction for negative testing, call `walletClient.writeContract` directly with an explicit `gas` limit.

6. **Meta-tx approval bypasses `releaseTime` by design:**
   - `approveTimeLockExecutionWithMetaTx` intentionally does not enforce `releaseTime` (allowing immediate `review-before-settle` approval by a separate `approver` role), whereas `approveTimeLockExecution(txId)` enforces `BeforeReleaseTime`.

7. **Multi-deployment target whitelisting on the same `BasicAccount`:**
   - When deploying multiple `WorkflowVault` contracts under one `BasicAccount`, `GuardController.executeGuardConfigBatch` reverts if `ADD_TARGET_TO_WHITELIST` is emitted for a `(selector, target)` pair already whitelisted. Calling `getFunctionWhitelistTargets(selector, readAs)` during planning avoids duplicate whitelist actions.

## Official Sponsor Feedback Submission
- Submit via Particle CS / Bloxchain Protocol feedback form: https://forms.gle/DKkTisEkeEeh7nay7
