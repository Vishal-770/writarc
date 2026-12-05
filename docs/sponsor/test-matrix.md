# Bloxchain Sponsor & V3 Verification Matrix

Every requirement distinguishes **Local Test**, **Live RPC Readback**, **Actual Base Sepolia Tx**, and **Manual Verification**.

## 1. Bloxchain Sponsor Acceptance Matrix (`S01–S30` Coverage)

| Req ID | Requirement | Implementation Files | Test Case / Proof | Actual Result | Verification Type |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **S01** | Official `createx-v1.1.0` catalog resolution + bytecode check | `packages/bloxchain-adapter/src/catalog.ts` | `sponsor-adapter.test.ts` (`S01`) | **PASS** (verified `BasicFactory`, `BasicAccount`, Definitions) | Live RPC Readback |
| **S02** | Fail-closed on non-official chain IDs | `packages/bloxchain-adapter/src/catalog.ts` | `sponsor-adapter.test.ts` (`S02`) | **PASS** (throws on `31337`) | Local Test |
| **S03** | Canonical `bytes32` role hashes (guarding `@bloxchain/sdk@2.0.2` `ROLES` `bytes66` bug) | `packages/bloxchain-adapter/src/manifest.ts` | `sponsor-adapter.test.ts` (`S03`) | **PASS** (`keccak256(toBytes(...))`) | Local Test |
| **S04** | Read live `BasicAccount` state via `GuardController` | `packages/bloxchain-adapter/src/account.ts` | `sponsor-adapter.test.ts` (`S04`) | **PASS** (`0xa27Ef255...AFCB`) | Live RPC Readback |
| **S05** | `BasicFactory.cloneBlox` deployment & verification | `packages/bloxchain-adapter/src/account.ts` | `T1` (`0x8b30efc8...`), `verify-bloxchain-security.ts` (`0x9a427146...`) | **PASS** (`0x1A5f926D...4cd8`) | Actual Base Sepolia Tx |
| **S06** | Unauthorized requester rejected | `GuardController` / `RuntimeRBAC` | `Settlement.t.sol` (`testV02`), `T4` (`NoPermission`) | **PASS** | Local + Base Sepolia Tx |
| **S07** | Unauthorized approver / self-approve rejected | `GuardController` / `WorkflowVault.sol` | `T3` (`SignerNotAuthorized` for `P`, `B`, `O`), `testV07_V08` | **PASS** | Local + Base Sepolia Tx |
| **S08** | Unauthorized broadcaster rejected | `GuardController` / `RuntimeRBAC` | `T4` (`NoPermission(0xbFDd...97c2)`) | **PASS** | Base Sepolia RPC / Tx |
| **S09** | Unwhitelisted / wrong target rejected | `GuardController` | `T4` (`TargetNotWhitelisted`) | **PASS** | Base Sepolia RPC / Tx |
| **S10** | Wrong function selector / fast-path `requestAndApproveExecution` rejected | `GuardController` | `T4` (`NoPermission`), `materialize.ts` | **PASS** | Base Sepolia RPC / Tx |
| **S11** | Modified calldata rejected | `GuardController` | `T6` (`MetaTxRecordMismatchStoredTx(4)`) | **PASS** | Base Sepolia RPC / Tx |
| **S12** | Signature replay rejected | `GuardController` / `WorkflowVault.sol` | `T6` (`TransactionStatusMismatch`), `testV05_ReplayReverts` | **PASS** | Local + Base Sepolia Tx |
| **S13** | Mined invalid-signature tx reverts | `GuardController` | `T6` (`0xa696828b...` reverted) | **PASS** | Actual Base Sepolia Tx |
| **S14** | Inner execution failure (`TxStatus.FAILED`) captured distinctly from outer receipt | `packages/bloxchain-adapter/src/reconcile.ts` | `T5` (`0x0099aa82...`), Stage 1 (`0x1da85edb...` `MissingDependency`) | **PASS** | Actual Base Sepolia Tx |
| **S15** | Native Bloxchain cancellation (`SIGN_META_CANCEL` + `cancelTimeLockExecutionWithMetaTx`) | `packages/bloxchain-adapter/src/approval.ts`, `request.ts` | `verify-bloxchain-security.ts` (`txId=5`: `0x3bc30849...` -> cancel `0xf7221c13...`) | **PASS** (`TxStatus.CANCELLED`) | Actual Base Sepolia Tx |
| **S16** | Cancelled operation cannot subsequently settle | `GuardController` | `verify-bloxchain-security.ts` (`txId=5` approve rejected `TransactionStatusMismatch`) | **PASS** | Live Base Sepolia Call |
| **S17** | Multiple deployment isolation + idempotent `materializeConfig` | `packages/bloxchain-adapter/src/materialize.ts` | `verify-bloxchain-security.ts` (Vault 1 `0x1adf...` + Vault 2 `0x0951...`, repeat = 0 actions) | **PASS** (`0xda7e2866...`, `0x797a7d77...`) | Actual Base Sepolia Tx |
| **S18** | Genuine V3 Dual-Payment Path (`trigger.agent -> agent.task -> agent.propose -> payA -> payB -> data.output`) | `packages/compiler/src/v3.ts`, `apps/api/src/runs/runs.service.ts` | `scripts/verify-v3-base-sepolia.ts` Part 1 (`0x6c74772a...`) | **PASS** (`txA`: `0xf77e6e42...`, `txB`: `0x75186fcf...`) | Actual Base Sepolia Tx |
| **S19** | Unified V3 with 2-of-2 DKLs23 MPC (`M = 0x3507c794...`) | `packages/mpc-participant/src/*`, `apps/api/src/runs/runs.service.ts` | `scripts/verify-v3-base-sepolia.ts` Part 2 (`0x23b22b94...`) | **PASS** (`txMpc`: `0x904e6259...`) | Actual Base Sepolia Tx |
| **S20** | Governed `revoke()` & `refund()` back to `BasicAccount` | `contracts/src/WorkflowVault.sol` | Stage 1 (`0x91dace54...`, `0x18a5035f...`), `Settlement.t.sol` (`testV12_V13`) | **PASS** | Local + Base Sepolia Tx |

## 2. V3 Runtime, Compiler, Contract & MPC Suites

| Suite | Command | Scope & Coverage | Result | Type |
| :--- | :--- | :--- | :--- | :--- |
| **Foundry Contracts** | `pnpm test:contracts` | `PolicyHashTest` (1), `GuardedProbeTest` (5), `WorkflowCallGateTest` (4), `SettlementTest` (8), `InvariantTest` (256 fuzz runs) | **19/19 PASS** | Local Test |
| **Compiler (V1 + V3)** | `pnpm test:compiler` | `compiler.test.ts` (7) + `v3-compiler.test.ts` (6) | **13/13 PASS** | Local Test |
| **V3 Runtime Unit** | `pnpm test:runtime` | `v3-handlers.test.ts`: `trigger.manual`, `trigger.agent`, `trigger.blockchainEvent`, `data.set`, `data.filter`, `data.merge` (`wait-all` & `selected-branch`), `data.output`, `logic.if` (`true`/`false`), `logic.switch` (case/`default`), `flow.stop` (`branch`/`run`/`failed`) | **5/5 PASS** | Local Test |
| **V3 API & Exhaustive Runtime** | `pnpm test:api:v3` | `v3-unified-integration.test.ts` + `v3-protected-bridge.test.ts` + `v3-runtime-exhaustive.test.ts` (parallel merge, conditional skip, `flow.wait` + cancel, error-port routing, manual retry) | **PASS** | Local Test (PostgreSQL `governance_test`) |
| **API Security** | `pnpm test:api:security` | `phase1-security.test.ts` (SIWE, CSRF, workspace isolation, SSRF) | **PASS** | Local Test |
| **2-of-2 DKLs23 MPC** | `pnpm test:mpc` | `standalone-mpc.test.ts` (DKG, joint sign, typed-intent verification, replay/TTL rejection) | **4/4 PASS** | Local Test |
| **Bloxchain Adapter Sponsor** | `pnpm --filter @writarc/bloxchain-adapter test` | `sponsor-adapter.test.ts` (`S01–S06`) | **6/6 PASS** | Local + Live RPC Readback |
| **`WorkflowCallGate` (`chain.governedCall`)** | Local Foundry only | Not deployed on Base Sepolia; `chain.governedCall` kept `implemented: false` | **DISABLED ON TESTNET** | N/A |
| **Sponsor Feedback Form** | `https://forms.gle/DKkTisEkeEeh7nay7` | Technical findings documented in `FEEDBACK.md` | **MANUAL PENDING** | Manual Verification |
