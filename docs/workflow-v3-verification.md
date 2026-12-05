# Writarc V3 Workflow Architecture — Verification Matrix (W01–W56)

Generated from actual repository builds, Vitest suites, Foundry tests, and live local API/RPC verification runs.

## Commands Executed
- `PATH="$HOME/.foundry/bin:$PATH" pnpm test:contracts` -> **19/19 PASS** (`GuardedProbeTest` 5, `PolicyHashTest` 1, `SettlementTest` 8, `InvariantTest` 1 [256 fuzz runs], `WorkflowCallGateTest` 4)
- `pnpm test:compiler` -> **11/11 PASS** (`compiler.test.ts` 7, `v3-compiler.test.ts` 4)
- `pnpm --filter @writarc/runtime test` -> **3/3 PASS** (`v3-handlers.test.ts` 3)
- `pnpm --filter @writarc/mpc-participant test` -> **4/4 PASS** (`standalone-mpc.test.ts` 4)
- `npx tsx scripts/stage4-verify.ts` -> **PASS** (SIWE, email verification/outbox, MCP stdio `initialize`/`tools/list`/`tools/call`, token rotation, revocation)
- `npx tsx scripts/stage-a-verify.ts` -> **PASS** (V3 blank workflow, optimistic lock `409`, compile, publish without vault, 5 artifacts, manual run `COMPLETED`, idempotency `409`, repeated run)
- `npx tsx scripts/stage-b-verify.ts` -> **PASS** (`TASK_EXECUTOR` connector pairing, `trigger.agent`, dual-prompt `agent.task` `PROMPT_A` & `PROMPT_B`, schema mismatch `400`, downstream mapping, `COMPLETED`)
- `npx tsx scripts/stage-c-verify.ts` -> **PASS** (SSRF origin blocks, Base Sepolia `TestToken` import + `symbol()`/`decimals()`/`getLogs`, `logic.if` + `flow.wait` + `flow.stop` skip + `chain.read` `COMPLETED`)
- `pnpm --filter @writarc/web exec tsc --noEmit && pnpm --filter @writarc/web build` -> **PASS**

## Provider & Environment Inventory
- **Claude Code:** Installed (`/home/vishal/.local/bin/claude`, `2.1.319`); MCP stdio server verified directly via `@writarc/agent-connector`.
- **Codex / Antigravity CLI:** `NOT_INSTALLED` on host; documented as unavailable/untested locally.
- **Gmail SMTP:** `GMAIL_ENABLED=false` locally (no credentials in `.env`); outbox persistence and `skipped_disabled` status verified.

## 56 Acceptance Requirements (W01–W56)

| ID | Status | Evidence / File & Test Reference |
|---|---|---|
| W01 | **PASS** | `apps/web/src/components/studio/v3-studio.tsx`, `scripts/stage-a-verify.ts` |
| W02 | **PASS** | `packages/compiler/src/v3.ts`, `packages/compiler/test/v3-compiler.test.ts` |
| W03 | **PASS** | `packages/compiler/src/v3.ts` (`stableStringify`), `v3-compiler.test.ts` |
| W04 | **PASS** | `packages/policy-ir/src/v3.ts` (`resolveSafePath`, `resolveBinding`), `v3-compiler.test.ts`, `v3-handlers.test.ts` |
| W05 | **PASS** | `apps/api/src/policies/policies.controller.ts` (`E_REVISION_CONFLICT`), `scripts/stage-a-verify.ts` |
| W06 | **PASS** | `apps/api/src/policies/policies.controller.ts`, `apps/web/src/components/studio/v3-studio.tsx` |
| W07 | **PASS** | `apps/api/src/runs/runs.controller.ts` (`POST /activations/:id/invoke`), `scripts/stage-a-verify.ts` |
| W08 | **PASS** | `apps/api/src/runs/runs.controller.ts` (`POST /activations/:id/agent-invoke`), `scripts/stage-b-verify.ts` |
| W09 | **PASS** | `apps/api/src/runs/runs.controller.ts` (`E_PROTECTED_PATH_REQUIRED`, `verifyTypedData` on `deployments/:id/invoke`) |
| W10 | **PASS** | `packages/database/prisma/schema.prisma` (`Run.deploymentId @unique`), `apps/api/src/runs/runs.controller.ts` (`409 E_RUN_EXISTS`) |
| W11 | **PASS** | `apps/api/src/runs/runs.service.ts` (`dispatchV3AgentTask`), `scripts/stage-b-verify.ts` (`PROMPT_A` vs `PROMPT_B`) |
| W12 | **PASS** | `examples/custom-agent-runner.ts`, `packages/agent-connector/src/mcp.ts` (`complete_agent_task`), `scripts/stage-b-verify.ts`, `scripts/stage4-verify.ts` |
| W13 | **PASS** | `apps/api/src/agents/agents.controller.ts`, `apps/api/src/runs/runs.controller.ts` (`TASK_STALE_LEASE`) |
| W14 | **PASS** | `apps/api/src/runs/runs.controller.ts` (`OUTPUT_SCHEMA_MISMATCH`), `scripts/stage-b-verify.ts` |
| W15 | **PASS** | `packages/agent-connector/src/mcp.ts` (scoped tools only, no raw sign/shell/key export) |
| W16 | **PASS** | `packages/agent-connector/src/cli.ts` (no `--private-key` CLI arg), `scripts/stage4-verify.ts`, `scripts/stage-b-verify.ts` |
| W17 | **PASS** | `packages/runtime/src/v3.ts` (`logicIfHandler`, `logicSwitchHandler`), `v3-handlers.test.ts`, `scripts/stage-c-verify.ts` |
| W18 | **PASS** | `packages/compiler/src/v3.ts` (`AMBIGUOUS_MERGE_WAIT_ALL`), `packages/runtime/src/v3.ts` (`dataMergeHandler`), `v3-handlers.test.ts` |
| W19 | **PASS** | `packages/runtime/src/v3.ts` (`dataSetHandler`, `dataFilterHandler`, `dataOutputHandler`), `v3-handlers.test.ts` |
| W20 | **PASS** | `apps/api/src/runs/runs.service.ts` (`flow.wait` + `EXECUTE_V3_NODE_RESUME`), `scripts/stage-c-verify.ts` |
| W21 | **PASS** | `packages/runtime/src/v3.ts` (`flowStopHandler`), `scripts/stage-c-verify.ts` |
| W22 | **PASS** | `apps/api/src/connections/connections.controller.ts` (`assertSafeHttpsOrigin`, `safeHttpRead`), `scripts/stage-c-verify.ts` |
| W23 | **PASS** | `apps/api/src/contracts/contracts.controller.ts`, `apps/api/src/runs/runs.service.ts`, `scripts/stage-c-verify.ts` |
| W24 | **PASS** | `apps/api/src/contracts/contracts.controller.ts` (`NO_CONTRACT_CODE`), `scripts/stage-c-verify.ts` |
| W25 | **PASS** | `apps/api/src/contracts/contracts.controller.ts` (`simulate`), `scripts/stage-c-verify.ts` |
| W26 | **PASS** | `apps/api/src/events/events.service.ts` (`pollActivation`, `EventInbox`), `contracts.controller.ts` (`test-event`) |
| W27 | **PASS** | `apps/api/src/events/events.service.ts` (confirmations depth, enabled check, event signature filter) |
| W28 | **PASS** | `apps/api/src/events/events.service.ts` (`EventInbox` unique `(activationId, chainId, txHash, logIndex)`, 100-block RPC bound) |
| W29 | **PASS** | `apps/api/src/events/events.service.ts` (`EventCheckpoint` hash check & `ORPHANED` rewind) |
| W30 | **PASS** | `apps/api/src/contracts/contracts.controller.ts` (`test-event` read-only bounded sample), `scripts/stage-c-verify.ts` |
| W31 | **PASS** | `packages/compiler/src/roles.ts`, `apps/api/src/runs/runs.controller.ts` (`PROPOSAL_CAP_EXCEEDED`) |
| W32 | **PASS** | `contracts/test/Settlement.t.sol` (`testV07_V08_WrongSignerOrRiskDeniedReverts`) |
| W33 | **PASS** | `packages/compiler/src/v3.ts`, `contracts/src/WorkflowVault.sol` |
| W34 | **PASS** | `contracts/test/Settlement.t.sol` (`testV03_SequentialBBeforeAReverts`) |
| W35 | **PASS** | `contracts/test/Settlement.t.sol` (`testV04_IndependentBFirstSucceeds`) |
| W36 | **PASS** | `contracts/test/GuardedProbe.t.sol`, `docs/sponsor/proof.md` (`N01–N07`) |
| W37 | **PASS** | `contracts/test/Settlement.t.sol` (`testV05_ReplayReverts`, `testV10_ActionCapExceededReverts`), `Invariant.t.sol` |
| W38 | **PASS** | `packages/bloxchain-adapter/src/reconcile.ts`, `apps/api/src/runs/runs.service.ts` (`handleReconcileTx`) |
| W39 | **PASS** | `contracts/test/Settlement.t.sol` (`testV12_V13_RevokeBlocksSettleAndRefundsToAccount`) |
| W40 | **PASS** | `apps/api/src/policies/policies.controller.ts` (`E_MPC_UNVERIFIED`), `packages/compiler/src/roles.ts` |
| W41 | **PASS** | `packages/mpc-participant/test/standalone-mpc.test.ts` (4/4 PASS) |
| W42 | **PASS** | `packages/mpc-participant/test/standalone-mpc.test.ts` (`TYPED_INTENT_DIGEST_MISMATCH`, `409 SESSION_REPLAYED`, `410 SESSION_EXPIRED`) |
| W43 | **PASS** | `packages/mpc-participant/src/cli.ts` (`requireTypedIntent: true`), `standalone-mpc.test.ts` |
| W44 | **PASS** | `packages/agent-connector/src/cli.ts`, `packages/database/prisma/schema.prisma` (no keys/shares/plaintext tokens in DB) |
| W45 | **PASS** | `apps/web/src/components/studio/v3-studio.tsx` (`TEST` mode label, no signing/writes) |
| W46 | **PASS** | `apps/api/src/*` (`assertMember` workspace guards across workflows, contracts, connections, agents, runs) |
| W47 | **PASS (Local Outbox)** | `apps/api/src/runs/runs.service.ts` (`skipped_disabled`), `scripts/stage4-verify.ts`; live Gmail SMTP **NOT RUN** (`GMAIL_ENABLED=false`) |
| W48 | **NOT RUN (Browser Wallet)** | Automated headless browser lacks MetaMask/Rabby extension; backend/on-chain settlement proven in `stage2-e2e` / `stage3-e2e` |
| W49 | **PASS (Claude MCP) / DEFERRED (Codex/AGY)** | Claude Code installed (`2.1.319`); `@writarc/agent-connector` MCP stdio verified (`stage4-verify.ts`); Codex & Antigravity CLIs `NOT_INSTALLED` |
| W50 | **PASS (Foundry)** | `contracts/src/WorkflowCallGate.sol`, `contracts/test/WorkflowCallGate.t.sol` (`testW50_ValidGovernedCallExecutesAndEmits`); Base Sepolia deploy **DEFERRED** until sponsor RBAC batch proof |
| W51 | **PASS (Foundry)** | `contracts/test/WorkflowCallGate.t.sol` (`testW51_RejectsNonAccountWrongCalldataWrongSignerReplayAndRevoke`, `testW51_RevokeBlocksExecution`) |
| W52 | **PASS (Foundry)** | `contracts/test/WorkflowCallGate.t.sol` (`testW52_TargetRevertDoesNotMarkExecuted`) |
| W53 | **PASS** | `packages/compiler/src/v3.ts` (`MIXED_PROTECTED_PROFILES`), `apps/api/src/policies/policies.controller.ts` |
| W54 | **PASS** | `packages/compiler/test/v3-compiler.test.ts` (`W54 (Stage D): V3 graph with chain.protectedPayment lowers to identical v1 policyHash`) |
| W55 | **PASS** | `apps/web` (`tsc --noEmit` + `next build` 15 routes), responsive shadcn/ui Sidebar shell |
| W56 | **PASS** | `0001_init`..`0005_v3_stage_c_contracts_http_events` applied cleanly on PostgreSQL 18.6; local API/Web/MPC processes running |
