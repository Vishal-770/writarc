# Writarc V3 Final Compliance Matrix

**Date:** 2026-12-05  
**Classifications:** `VERIFIED`, `IMPLEMENTED BUT NOT VERIFIED`, `PARTIAL`, `BLOCKED`, `NOT APPLICABLE`.

## 1. Security & Authentication

| Requirement | Implementation | Verification | Status |
|---|---|---|---|
| Agent wallet ownership (`POST /v1/agent-pairings/prove`) | `apps/api/src/agents/agents.controller.ts` (`AGENT_PAIRING_TYPES`, `recoverTypedDataAddress`, atomic `updateMany`) | `apps/api/test/phase1-security.test.ts` | **VERIFIED** |
| Financial invocation proof (`POST /v1/deployments/:id/invoke` & V3 `AUTHORIZE_INVOCATION`) | `apps/api/src/runs/runs.controller.ts`, `packages/agent-connector/src/tasks.ts` | `apps/api/test/phase1-security.test.ts` | **VERIFIED** |
| Workspace isolation (`GET /v1/signers/:id`, `/wallets/*`, `/runs/*`, `/workflows/*`, `/contracts/*`) | `apps/api/src/signers/signers.controller.ts`, `wallets.controller.ts`, `runs.controller.ts`, `policies.controller.ts` | `apps/api/test/phase1-security.test.ts`, `v3-unified-integration.test.ts` | **VERIFIED** |
| Connector `EVALUATE_RISK` no auto-approve | `packages/agent-connector/src/tasks.ts` (`RISK_DECISION_REQUIRED`) | `apps/api/test/phase1-security.test.ts` | **VERIFIED** |

## 2. Unified V3 Execution Engine & Node Library

| Node / Component | Frontend | Backend & Runtime | Compiler | Tests / Status |
|---|---|---|---|---|
| `trigger.manual` | `ManualTriggerConfigForm` | `invokeActivation` + `manualTriggerHandler` | `compileGraph` | **VERIFIED** |
| `trigger.agent` | `ManualTriggerConfigForm` | `agentInvokeActivation` + `agentTriggerHandler` | `compileGraph` | **VERIFIED** |
| `trigger.blockchainEvent` | Contract/Event selector (`v3-studio.tsx`) | `EventsService` (`getLogs`, `args` filter, reorg rewind, `AUTHORIZE_INVOCATION`) | `compileGraph` | **VERIFIED** (Base Sepolia `test-event` & unit/API); live protected event trigger **IMPLEMENTED BUT NOT VERIFIED** on testnet |
| `agent.task` | `AgentTaskConfigForm` | `dispatchV3AgentTask` + `completeTask` + MCP `complete_agent_task` + Claude `-p` adapter | `compileGraph` | **VERIFIED** (MCP & SDK); Claude `-p` adapter **IMPLEMENTED BUT NOT VERIFIED** (requires API key); Codex/Antigravity headless **BLOCKED** (CLIs not installed, interactive MCP available) |
| `agent.propose` | `AgentTaskConfigForm` | `PROPOSE_ACTION` cap validation + `v3-protected-bridge.test.ts` | `linkedPaymentNodeId` downstream check | **VERIFIED** |
| `data.set`, `data.filter`, `data.output` | Typed forms (`v3-studio.tsx`) | `packages/runtime/src/v3.ts`, keyed multi-output aggregation | `compileGraph` | **VERIFIED** |
| `logic.if`, `logic.switch`, `data.merge` | `LogicIfConfigForm` + dynamic Switch cases + Merge selector | `packages/runtime/src/v3.ts` (`wait-all` / `selected-branch`) | Dynamic Switch port bindings & transitive `AMBIGUOUS_MERGE_WAIT_ALL` | **VERIFIED** |
| `flow.wait`, `flow.stop` | `FlowWaitConfigForm`, `FlowStopConfigForm` | `EXECUTE_V3_NODE_RESUME` durable timer + whole-run stop cancellation | `compileGraph` | **VERIFIED** |
| `http.read` | Connection selector + path (`v3-studio.tsx`) | `safeHttpRead` (SSRF + no-redirect) + `error-port` routing | `compileGraph` | **VERIFIED** |
| `chain.balance`, `chain.read`, `chain.simulate` | Typed forms + Contract Hub ABI selector | `RunsService` exact `toFunctionSignature` overload resolution | `compileGraph` | **VERIFIED** (overload encoding fixed & built) |
| `chain.protectedPayment` | `chain.protectedPayment` form + `FinancialPolicyDialog` | `RunsService.dispatchV3ProtectedPayment` -> `ActionRun` + 6 substages + `handleReconcileTx` V3 bridge | `FINANCIAL_V1` lowering (`v3-compiler.test.ts`) | **VERIFIED** (V3 `TEST` preview + V1 Base Sepolia settlement proofs); live V3 `LIVE` Base Sepolia run **IMPLEMENTED BUT NOT VERIFIED** |
| `chain.governedCall` | Disabled in picker | Disabled (`implemented: false`) | Disabled (`NODE_UNAVAILABLE`) | **BLOCKED (Stage E)** — `WorkflowCallGate.sol` passes 4 Foundry tests, deferred pending live Base Sepolia Bloxchain RBAC batch proof |
| `notify.email` | Subject/message form (`v3-studio.tsx`) | `executeNotifyEmail` + Gmail App Password SMTP outbox | `compileGraph` | **VERIFIED** (outbox + `skipped_disabled`); live SMTP **IMPLEMENTED BUT NOT VERIFIED** (`GMAIL_ENABLED=false`) |

## 3. Wallets, MPC, Studio & Pages

| Feature | Implementation | Status |
|---|---|---|
| `/wallets`, `/runs`, `/deployments`, `/connections` | `apps/web/src/app/{wallets,runs,deployments,connections}/page.tsx`, `app-shell.tsx` | **VERIFIED** (Next.js production build + API integration tests) |
| V3 Studio enhancements | Duplicate, Test Node, Pin Output, Import/Export JSON, `Errors` tab, `error-port` Settings, `FinancialPolicyDialog`, typed node forms | **VERIFIED** (`next build` exit 0) |
| 2-of-2 DKLs23 MPC | `packages/mpc-participant/`, `apps/api/src/signers/signers.controller.ts` | **VERIFIED** (`4/4` `standalone-mpc.test.ts` + Base Sepolia MPC settlement proof) |
