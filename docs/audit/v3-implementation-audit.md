# Writarc V3 Implementation Audit

**Audit Date:** 2026-12-05  
**Specification:** `WRITARC_WORKFLOW_ARCHITECTURE.md` (Version 3.0)  
**Scope:** Full-stack repository audit (Frontend, NestJS API, Runtime, Compiler, Policy IR, Agent Connector/SDK, MPC Participant, Bloxchain Adapter, Solidity Contracts, Prisma/PostgreSQL). No files were modified outside this report.

---

## Executive Summary

Writarc has a **working V3 non-financial DAG foundation** (blank React Flow canvas, deterministic `compileGraph` compiler, additive Prisma models, durable Postgres job queue, pure/read/logic/wait/stop/email handlers, SSRF-guarded `http.read`, Contract Hub read/simulate/event-test, Base Sepolia `EventsService` poller, and BYOA `agent.task` / `agent.propose` via MCP), alongside a **working V1/V2 action-only financial settlement path** (`WorkflowVault`, `@writarc/bloxchain-adapter`, `ThresholdECDSASigner` / DKLs23 MPC, Foundry proofs, and Base Sepolia proofs).

However, **the V3 graph runtime and the V1/V2 financial pipeline are currently disconnected**:
1. `POST /v1/activations/:id/invoke` and `POST /v1/activations/:id/agent-invoke` explicitly reject `protectedProfile !== 'NONE'` (`E_PROTECTED_PATH_REQUIRED`), while `RunsService.handleExecuteV3Node` has **no handler for `chain.protectedPayment`**.
2. `POST /v1/deployments/:id/invoke` executes the legacy V1/V2 `ActionRun` pipeline (`PREPARE_INTENT` → `SIGN_INTENT` → `EVALUATE_RISK` → `HUMAN_APPROVAL` → `CREATE_NATIVE_REQUEST` → `NATIVE_APPROVAL` → `SUBMIT_NATIVE_APPROVAL` → `RECONCILE_TX`), bypassing V3 graph nodes (`agent.task`, `agent.propose`, `logic.if`, `data.set`, etc.) and hashing `parsed.signature` without `verifyTypedData`.
3. `chain.governedCall` is marked `implemented: false` (`WorkflowCallGate.sol` passes 4 Foundry tests locally, but has no compiler lowering, no runtime handler, no UI, and no Base Sepolia deployment/Bloxchain RBAC proof).

---

## 1. Complete Node Inventory & Compliance Matrix

Classification legend: `COMPLETE`, `PARTIAL`, `MISSING`, `NOT TESTED`, `NOT APPLICABLE`.

### 1.1 Compliance Matrix

| Node Kind (`v1`) | Title | Frontend | Backend | Runtime | Compiler | Blockchain | Testing |
|---|---|---|---|---|---|---|---|
| `trigger.manual` | Manual Trigger | COMPLETE | COMPLETE | COMPLETE | COMPLETE | NOT APPLICABLE | PARTIAL |
| `trigger.agent` | Agent Trigger | PARTIAL | COMPLETE | COMPLETE | COMPLETE | NOT APPLICABLE | PARTIAL |
| `trigger.blockchainEvent` | Blockchain Event Trigger | PARTIAL | PARTIAL | PARTIAL | COMPLETE | PARTIAL | PARTIAL |
| `agent.task` | Agent Task | COMPLETE | COMPLETE | PARTIAL | COMPLETE | NOT APPLICABLE | PARTIAL |
| `agent.propose` | Agent Proposal | PARTIAL | COMPLETE | PARTIAL | PARTIAL | NOT APPLICABLE | PARTIAL |
| `agent.riskReview` *(internal)* | Risk Review *(substage)* | MISSING *(V3)* | PARTIAL *(V1)* | PARTIAL *(V1)* | MISSING *(V3)* | PARTIAL *(V1)* | PARTIAL *(V1)* |
| `data.set` | Edit Fields | COMPLETE | COMPLETE | COMPLETE | COMPLETE | NOT APPLICABLE | COMPLETE |
| `data.filter` | Filter Array | PARTIAL *(JSON)* | COMPLETE | COMPLETE | COMPLETE | NOT APPLICABLE | COMPLETE |
| `data.output` | Output / Return | COMPLETE | COMPLETE | PARTIAL | COMPLETE | NOT APPLICABLE | PARTIAL |
| `data.merge` | Merge | PARTIAL *(JSON)* | COMPLETE | PARTIAL | PARTIAL | NOT APPLICABLE | PARTIAL |
| `logic.if` | IF / Else | COMPLETE | COMPLETE | COMPLETE | COMPLETE | NOT APPLICABLE | COMPLETE |
| `logic.switch` | Switch | PARTIAL *(JSON)* | COMPLETE | COMPLETE | PARTIAL | NOT APPLICABLE | COMPLETE |
| `flow.wait` | Wait | COMPLETE | COMPLETE | PARTIAL | COMPLETE | NOT APPLICABLE | PARTIAL |
| `flow.stop` | Stop / Fail | COMPLETE | COMPLETE | PARTIAL | COMPLETE | NOT APPLICABLE | PARTIAL |
| `http.read` | HTTP Read | PARTIAL *(JSON)* | COMPLETE | PARTIAL | COMPLETE | NOT APPLICABLE | PARTIAL |
| `chain.balance` | Read Balance | PARTIAL *(JSON)* | COMPLETE | COMPLETE | COMPLETE | COMPLETE | NOT TESTED |
| `chain.read` | Contract Read | PARTIAL *(JSON)* | COMPLETE | PARTIAL | COMPLETE | PARTIAL | PARTIAL |
| `chain.simulate` | Transaction Simulation | PARTIAL *(JSON)* | COMPLETE | PARTIAL | COMPLETE | PARTIAL | NOT TESTED |
| `chain.protectedPayment` | Protected Payment | PARTIAL *(JSON)* | MISSING *(V3)* | MISSING *(V3)* | PARTIAL | PARTIAL *(V1)* | PARTIAL *(V1)* |
| `chain.governedCall` | Governed Contract Call | MISSING | MISSING | MISSING | MISSING | PARTIAL *(Foundry)* | PARTIAL *(Foundry)* |
| `notify.email` | Send Email | PARTIAL *(JSON)* | PARTIAL | PARTIAL | COMPLETE | NOT APPLICABLE | PARTIAL |

### 1.2 Per-Node Technical Inventory

1. **`trigger.manual` — Manual Trigger**
   - **Purpose:** Start a published ordinary V3 workflow with schema-validated JSON input.
   - **Parameters:** `inputSchema`, `helpText`, `defaultInput` (`packages/policy-ir/src/v3.ts:592-629`).
   - **Ports:** Inputs `[]`, Outputs `['out']`.
   - **Frontend:** `ManualTriggerConfigForm` + `openRunDialog` in `apps/web/src/components/studio/v3-studio.tsx:860, 664`.
   - **Backend/Runtime:** `RunsController.invokeActivation` (`apps/api/src/runs/runs.controller.ts:357`), `manualTriggerHandler` (`packages/runtime/src/v3.ts:33`). Rejects `protectedProfile !== 'NONE'` (`E_PROTECTED_PATH_REQUIRED`).
   - **Compiler/DB:** `compileGraph` validates single trigger and `inputSchema`; persisted in `Run`, `Invocation`, `NodeRun`, `EdgeState`.
   - **Errors/Tests:** `INVALID_INPUT`, `ACTIVATION_DISABLED`, `IDP_CONFLICT`. Tested in `packages/runtime/test/v3-handlers.test.ts` (PASS).

2. **`trigger.agent` — Agent Trigger**
   - **Purpose:** Allow an authorized external agent to start an ordinary V3 workflow via MCP `invoke_workflow` or `POST /v1/activations/:id/agent-invoke`.
   - **Parameters:** `allowedAgentIds`, `inputSchema`, `defaultInput` (`packages/policy-ir/src/v3.ts:631-667`).
   - **Ports:** Inputs `[]`, Outputs `['out']`.
   - **Frontend:** Shares `ManualTriggerConfigForm` (`v3-studio.tsx:860`); **missing** `allowedAgentIds` selector UI and MCP setup snippet.
   - **Backend/Runtime:** `RunsController.agentInvokeActivation` (`runs.controller.ts:219`) checks `workflow:invoke` scope and `allowedAgentIds`; `agentTriggerHandler` (`packages/runtime/src/v3.ts:66`).
   - **Gaps:** Rejects protected graphs (`E_PROTECTED_PATH_REQUIRED`); no rate-limit enforcement.

3. **`trigger.blockchainEvent` — Blockchain Event Trigger**
   - **Purpose:** Start a workflow when a confirmed log is emitted by a linked Base Sepolia contract.
   - **Parameters:** `contractRevisionId`, `eventSignature`, `confirmations`, `startMode`, `startBlock`, `indexedFilter` (`packages/policy-ir/src/v3.ts:669-703`).
   - **Ports:** Inputs `[]`, Outputs `['out']`.
   - **Frontend:** `GenericStageCConfigForm` (contract dropdown + raw JSON textarea in `v3-studio.tsx:1828`); no event signature picker or indexed filter builder.
   - **Backend/Runtime:** `EventsService.pollActivation` (`apps/api/src/events/events.service.ts:53`) + `blockchainEventTriggerHandler` (`packages/runtime/src/v3.ts:206`).
   - **Gaps:** `indexedFilter` in config is **never applied** to `getLogs` or local filtering; no DB cursor lease/fence (only in-memory `this.busy`); does not check `protectedProfile !== 'NONE'` or lock a financial deployment.

4. **`agent.task` — Agent Task**
   - **Purpose:** Dispatch custom prompt, mapped inputs, and restricted `outputSchema` to a registered BYOA agent.
   - **Parameters:** `agentId`, `instructions`, `outputSchema`, `toolAllowlist`, `maxOutputBytes`.
   - **Ports:** Inputs `['in']`, Outputs `['out']` (`allowedErrorMode: 'error-port'`, **but no `'error'` port exists in `NODE_DEFINITIONS`**, and `RunsService` does not route to error ports).
   - **Frontend:** `AgentTaskConfigForm` (`v3-studio.tsx:874, 1735`).
   - **Backend/Runtime:** `RunsService.dispatchV3AgentTask` (`runs.service.ts:751`) creates `AgentTask(kind: 'EXECUTE_AGENT_TASK')` and sets `NodeRun` to `WAITING_AGENT`. `RunsController.completeTask` (`runs.controller.ts:557`) enforces `maxOutputBytes` and `validateRestrictedSchema`, then calls `completeV3AgentTask` (`runs.service.ts:854`).
   - **Gaps:** `completeV3AgentTask` does not check `data.merge` `wait-all` vs `selected-branch`, nor does it mark `Run` `COMPLETED` if `agent.task` is a terminal node (`touchedTargets.size === 0`). `packages/agent-connector/src/tasks.ts` (`cli.ts runner`) throws `Unsupported task kind: EXECUTE_AGENT_TASK` — only interactive MCP `complete_agent_task` handles it.

5. **`agent.propose` — Agent Proposal**
   - **Purpose:** Have a proposer agent compute a bounded `amountBaseUnits` and `reason`.
   - **Parameters:** `agentId`, `instructions`, `maxAmountBaseUnits`, `recipient`, `linkedPaymentNodeId`.
   - **Frontend/Compiler/Runtime:** Uses `AgentTaskConfigForm`; `RunsController.completeTask` validates `0 < amountBaseUnits <= maxAmountBaseUnits` (`PROPOSAL_CAP_EXCEEDED`).
   - **Gaps:** Compiler does not validate `linkedPaymentNodeId` points to a downstream `chain.protectedPayment` node; `agent-connector` runner does not implement `PROPOSE_ACTION`.

6. **`agent.riskReview` — Risk Review (mandatory internal stage)**
   - **Status:** Exists **only** inside the V1/V2 `ActionRun` pipeline (`EVALUATE_RISK` task in `runs.service.ts` / `runs.controller.ts`). **Not** integrated into V3 `chain.protectedPayment` or V3 Studio inspector.

7. **`data.set` — Edit Fields**
   - **Purpose:** Construct a typed JSON object from literals and upstream `Binding`s (`string`, `uint`, `decimal`, `address`, `boolean`, `json`).
   - **Frontend/Runtime/Compiler:** `FieldMappingForm` (`v3-studio.tsx:1905`), `dataSetHandler` (`packages/runtime/src/v3.ts:99`), `compileGraph` (`packages/compiler/src/v3.ts:175`). Tested in `v3-handlers.test.ts` (PASS).

8. **`data.filter` — Filter Array**
   - **Purpose:** Filter array elements using typed predicates (`eq`, `ne`, `lt`, `lte`, `gt`, `gte`, `exists`, `contains`).
   - **Frontend:** Raw JSON via `GenericStageCConfigForm`.
   - **Runtime/Compiler:** `dataFilterHandler` (`packages/runtime/src/v3.ts:218`). Tested in `v3-handlers.test.ts` (PASS).

9. **`data.output` — Output / Return**
   - **Purpose:** Return structured run result.
   - **Frontend/Runtime:** `FieldMappingForm` (`v3-studio.tsx:889`), `dataOutputHandler` (`packages/runtime/src/v3.ts:156`).
   - **Gaps:** `RunsService` overwrites `run.output` with the last executed `data.output` node instead of keying multiple output nodes by `nodeId`.

10. **`data.merge` — Merge**
    - **Purpose:** Join parallel (`wait-all`) or exclusive (`selected-branch`) branches.
    - **Ports:** Inputs `['in_1', 'in_2', 'in_3', 'in_4']` (`required: false`), Outputs `['out']`.
    - **Frontend:** Raw JSON via `GenericStageCConfigForm`.
    - **Compiler/Runtime:** `compileGraph` checks direct `logic.if`/`logic.switch` siblings for `AMBIGUOUS_MERGE_WAIT_ALL` (does not perform full 128-state exclusive branch proof for transitive paths); `dataMergeHandler` (`packages/runtime/src/v3.ts:316`).

11. **`logic.if` — IF / Else**
    - **Purpose:** Deterministic conditional branch routing.
    - **Ports:** Inputs `['in']`, Outputs `['true', 'false']`.
    - **Frontend/Runtime/Compiler:** `LogicIfConfigForm` (`v3-studio.tsx:905`), `logicIfHandler` (`packages/runtime/src/v3.ts:261`). Tested in `v3-handlers.test.ts` (PASS).

12. **`logic.switch` — Switch**
    - **Purpose:** Route to up to 8 named case ports + `default`.
    - **Frontend:** Custom dynamic handles in `V3FlowNode` (`v3-studio.tsx:202`), config via raw JSON.
    - **Compiler Bug:** `compileGraph` (`packages/compiler/src/v3.ts:541`) checks `srcDef?.outputs.some((p) => p.id === binding.port)` using static `NODE_DEFINITIONS` (which only has `default`), so downstream bindings referencing a dynamic `logic.switch` case port fail compilation with `UNKNOWN_BINDING_PORT`.

13. **`flow.wait` — Wait**
    - **Purpose:** Durably pause a branch (`duration` up to 86400s or `timestamp`).
    - **Frontend/Runtime:** `FlowWaitConfigForm` (`v3-studio.tsx:920`); `RunsService.handleExecuteV3Node` (`runs.service.ts:518`) schedules `EXECUTE_V3_NODE_RESUME` job and sets `WAITING_TIMER`.
    - **Gaps:** No explicit run cancellation handler to cancel pending timer jobs.

14. **`flow.stop` — Stop / Fail**
    - **Purpose:** Explicitly terminate a branch or run (`stopped` or `failed`).
    - **Frontend/Runtime:** `FlowStopConfigForm` (`v3-studio.tsx:934`), `flowStopHandler` (`packages/runtime/src/v3.ts:350`).
    - **Gaps:** `scope: 'run'` returns `activePorts: []` or `failed`, **without cancelling other active/queued parallel `NodeRun`s or `Job`s** in `RunsService`.

15. **`http.read` — HTTP Read**
    - **Purpose:** GET JSON from an owner-approved `ApiConnection` with SSRF blocking.
    - **Frontend:** `GenericStageCConfigForm` (connection selector + JSON).
    - **Backend/Runtime:** `safeHttpRead` (`apps/api/src/connections/connections.controller.ts:86`) + `RunsService.executeHttpRead` (`runs.service.ts:964`). Blocks private/loopback/link-local IPs, disables redirects (`redirect: 'manual'`), enforces `application/json`, `maxBytes`, and `AbortSignal.timeout`.
    - **Gaps:** Does not support query binding interpolation or response JSON Schema validation; `onError: 'error-port'` not wired.

16. **`chain.balance` — Read Balance**
    - **Purpose:** Read native ETH or ERC-20 `balanceOf` at pinned latest block on Base Sepolia.
    - **Frontend:** `GenericStageCConfigForm` (raw JSON).
    - **Runtime:** `RunsService.executeChainBalance` (`runs.service.ts:995`).

17. **`chain.read` — Contract Read**
    - **Purpose:** Call `view`/`pure` ABI function on a `ContractRevision`.
    - **Frontend:** `GenericStageCConfigForm` (contract selector + raw JSON).
    - **Runtime Bug:** `RunsService.executeChainRead` (`runs.service.ts:1056-1058`) passes `fnDesc.name` (not `fnDesc.signature`) to `encodeFunctionData` and `decodeFunctionResult`, breaking overloaded functions.

18. **`chain.simulate` — Transaction Simulation**
    - **Purpose:** Preview `eth_call` outcome/revert via `ContractRevision`.
    - **Frontend:** `GenericStageCConfigForm` (contract selector + raw JSON).
    - **Runtime Bug:** `RunsService.executeChainSimulate` (`runs.service.ts:1078`) passes `fnDesc.name` instead of `fnDesc.signature`, breaking overloaded functions.

19. **`chain.protectedPayment` — Protected Payment**
    - **Purpose:** Bounded ERC-20 settlement via `WorkflowVault` with P/R/H & Bloxchain governance.
    - **Frontend:** `GenericStageCConfigForm` (raw JSON only). **Missing** `graph.financial` header editor, Guard Inspector tab, and expandable 6-stage compound subnodes.
    - **Compiler:** `compileGraph` (`packages/compiler/src/v3.ts:622-693`) lowers `chain.protectedPayment` + `graph.financial` into canonical V1 `policyHash`, `policyAbiHex`, and `permissionManifest`.
    - **Runtime:** **MISSING in V3**. `RunsService.handleExecuteV3Node` has no case for `chain.protectedPayment` and throws `No V3 handler registered for chain.protectedPayment v1`.

20. **`chain.governedCall` — Governed Contract Call**
    - **Status:** Marked `implemented: false` in `NODE_DEFINITIONS` (`packages/policy-ir/src/v3.ts:1225-1239`). `WorkflowCallGate.sol` exists and passes 4 Foundry tests, but compiler lowering, Bloxchain manifest/materialization, runtime handler, and UI are **MISSING**.

21. **`notify.email` — Send Email**
    - **Purpose:** Enqueue plain-text notification to verified workspace email recipients.
    - **Frontend:** `GenericStageCConfigForm` (raw JSON).
    - **Runtime Gaps (`runs.service.ts:1119-1143`):** Silently coerces missing `messageBinding` to `''` instead of failing; hardcodes `eventType: 'SETTLEMENT_SUCCESS'`; checks `process.env.GMAIL_ENABLED === 'true'` instead of `NotificationsService` SMTP config (`GMAIL_USER` + `GMAIL_APP_PASSWORD`); no per-node recipient selection.

---

## 2. Workflow Editor (`apps/web/src/components/studio/v3-studio.tsx`)

- **Working:**
  - Create blank V3 workflow (`apps/web/src/app/page.tsx:241`), full-bleed React Flow canvas (`Background`, `Controls`, `MiniMap`), click-to-add & drag-and-drop from Node Library Sheet, connect/disconnect edges (`onConnect`, `onEdgesDelete`), delete node with `AlertDialog`, Undo/Redo (`undoStack`/`redoStack`), save draft with optimistic locking (`PUT /v1/workflows/:id/draft`), Compile (`POST /v1/workflows/:id/compile`), Publish (`POST /v1/workflows/:id/publish`), Manual Run (`POST /v1/activations/:id/invoke`), Run Timeline Sheet, and Compiler Artifacts Sheet.
- **Missing / Incomplete / Cosmetic:**
  - **No Duplicate Node** action.
  - **No Test Node** button or **Test Whole Workflow** (`PREVIEW_ONLY`) mode.
  - **No Pin Test Data** feature.
  - **No Import / Export** JSON workflow buttons (neither in Studio nor `PoliciesController`).
  - **No Financial Header / Deploy / Guard Inspector** UI in Studio.
  - **Cosmetic/Disabled Control:** In Settings tab (`v3-studio.tsx:1019`), `On Error` is `disabled`; `Timeout (ms)` and `Max Attempts` are editable in UI, **but ignored at runtime** by `RunsService.handleExecuteV3Node`.
  - **No `Errors` tab** in Inspector (only `Params`, `Settings`, `I/O`, `Compile`).
  - **No keyboard shortcuts** (`Delete`, `Ctrl+Z`, `Ctrl+Y`, `Ctrl+C`/`V`).

---

## 3. Workflow Execution Engine

- **V3 Graph Engine (`RunsService.handleExecuteV3Node`, `apps/api/src/runs/runs.service.ts:458-749`):**
  - Uses PostgreSQL `Job` queue with `claimNextJob` (`FOR UPDATE SKIP LOCKED` + `fence` token in `packages/runtime/src/queue.ts`).
  - Resolves `EdgeState` (`UNKNOWN` → `ACTIVE`/`INACTIVE`), propagates outputs via `EdgeState.payload` and `requiredAncestors`, executes parallel branches as separate `EXECUTE_V3_NODE` jobs, skips downstream nodes when required inputs are `INACTIVE`, and supports `data.merge` (`wait-all` vs `selected-branch`).
  - **Gaps:**
    1. **No `chain.protectedPayment` handler** in `handleExecuteV3Node` (V3 graphs cannot execute financial nodes).
    2. **No `POST /v1/runs/:id/cancel` or `POST /v1/runs/:id/retry`** endpoints in `RunsController`.
    3. **No node retry/backoff loop** (`compiledNode.settings.maxAttempts` / `retryBackoffMs` ignored; any failure immediately fails the `Run`).
    4. **No `onError: 'error-port'`** routing.
    5. **Legacy V1/V2 split:** Financial runs still execute exclusively via `POST /v1/deployments/:id/invoke` → `ActionRun` pipeline (`handlePrepareIntent` → `handleSubmitNativeApproval` → `handleReconcileTx`).

---

## 4. Agent Configuration and Connectivity

- **Implemented:**
  - Agent registration (`POST /v1/agents`), pairing code generation (`POST /v1/agents/:id/pairings`), exchange (`POST /v1/agent-pairings/exchange`), owner confirmation (`POST /v1/agents/:id/pairings/:pairingId/confirm`), credential redemption (`POST /v1/agent-pairings/credential`), token rotation (`rotate-token`), installation revocation (`revoke`), profile revisions (`PATCH /v1/agents/:id/profile`), connection test (`POST /v1/agents/:id/test`), heartbeat (`POST /v1/agent/heartbeat`), and task claim/complete/fail (`apps/api/src/agents/agents.controller.ts`, `runs.controller.ts`).
  - Interactive MCP stdio server (`packages/agent-connector/src/mcp.ts`) exposes `connection_status`, `list_workflows`, `inspect_workflow`, `invoke_workflow`, `get_run`, `list_pending_tasks`, `claim_task`, `sign_intent`, `complete_risk_review`, `submit_native_request`, `complete_agent_task`, `report_task_failure`.
  - Custom TypeScript SDK (`packages/agent-sdk/src/client.ts`) and example (`examples/custom-agent-runner.ts`).
- **Critical Gaps & Security Issue:**
  - **SECURITY BUG (`agents.controller.ts:233-258`):** `POST /v1/agent-pairings/prove` **does not cryptographically verify `parsed.signature`** against `candidateAddress`; it only generates `redemptionHandle` and sets `consumedAt`.
  - **Headless Provider Adapters:** **None exist** (`codex exec`, `claude -p`, Antigravity headless) in `packages/agent-connector/src/`.
  - **Local Runner (`packages/agent-connector/src/tasks.ts`):** `executeClaimedTask` only supports `CONNECTION_TEST`, `SIGN_INTENT`, `EVALUATE_RISK` (auto-approves `"Policy bounds verified by connector"` when called from runner!), and `CREATE_NATIVE_REQUEST`. It **throws on `EXECUTE_AGENT_TASK` and `PROPOSE_ACTION`**.
  - **Concurrency:** `AgentProfile.maxConcurrentTasks` is not enforced during `claimTask`.

---

## 5. Wallet Linking and MPC

- **Wallet Lifecycle:**
  - User login/owner wallet (`O`): RainbowKit + Wagmi + SIWE (`apps/web/src/app/login/page.tsx`, `apps/api/src/auth/auth.controller.ts`).
  - Local connector key generation/import: `packages/agent-connector/src/cli.ts` explicitly rejects `--private-key` CLI arg and encrypts local keystore.
  - **Missing:** Dedicated `/v1/wallets` API and `/wallets` UI page for linking/challenging/disabling standalone `WalletLink`s (no `WalletLink` Prisma model exists).
- **MPC (`packages/mpc-participant/src/` & `apps/api/src/signers/`):**
  - **Real 2-of-2 DKLs23:** Uses `@silencelaboratories/dkls-wasm-ll-node` (`KeygenSession`, `SignSession`), AES-256-GCM + `scryptSync` per-party share files, and `verifyTypedIntentContext` (recomputes EIP-712 `Intent` digest on `WorkflowVault`).
  - **Gaps:**
    1. `cli.ts serve` does not wire `onSignConsent` to an interactive TTY/operator consent UI — any HMAC-valid request with matching `typedIntent` signs automatically.
    2. Uses a single shared `hmacSecret` across coordinator and both participants rather than per-peer asymmetric/session keys.
    3. Frontend `/agents/[id]` (`apps/web/src/app/agents/[id]/page.tsx:353-406`) requires manually pasting `publicAddress` and `publicKeyFingerprint` into text inputs rather than driving DKG or verifying a threshold ownership signature in `confirmCeremony`.
    4. `GET /v1/signers/:id` (`signers.controller.ts:158`) lacks workspace membership authorization.
    5. No private keys, seed phrases, or MPC shares are stored in PostgreSQL or returned by APIs.

---

## 6. Contract Hub and Blockchain Nodes

- **Implemented (`apps/api/src/contracts/contracts.controller.ts` & `apps/web/src/app/contracts/page.tsx`):**
  - Import ABI + Base Sepolia address, verifies `getCode` (`NO_CONTRACT_CODE`), 256 KiB ABI cap, parses functions/events with Viem (`toFunctionSignature`, `toFunctionSelector`, `toEventSignature`, `toEventSelector`), creates immutable `ContractRevision`s, and supports `test-read`, `simulate`, and `test-event`.
- **Gaps:**
  - `test-read` and `simulate` in `contracts.controller.ts` and `RunsService` pass `fnDesc.name` instead of `fnDesc.signature`, breaking overloaded functions.
  - No `archive` endpoint or `Contract Hub -> Add Node to Studio` button; no proxy warning UI; no automatic ABI-to-typed-form generator in Studio.
  - `chain.governedCall` is disabled (`implemented: false`).

---

## 7. Governance Compiler (`packages/compiler/src/v3.ts`)

- **Verified:** Deterministic `compileGraph` with Zod validation, cycle detection (Kahn's algorithm), orphan detection, ancestor binding checks, prototype-key rejection, stable canonical JSON (`graphHash`, `planHash`), `chain.protectedPayment` lowering to unchanged V1 `policyHash` / `policyAbiHex` / `permissionManifest` (verified in `v3-compiler.test.ts`), and zero DB/RPC side effects. Ordinary workflows (`protectedProfile: 'NONE'`) require no smart contract deployment.
- **Gaps:**
  - `logic.switch` dynamic case port bindings fail (`UNKNOWN_BINDING_PORT`).
  - `data.merge` `selected-branch` lacks full 128-state exclusive-branch static proof.
  - `agent.propose.linkedPaymentNodeId` is not validated.
  - No lowering for `CUSTOM_GATE` (`WorkflowCallGate`).

---

## 8. Bloxchain and Smart Contracts

- **Verified Solidity & Base Sepolia Proofs:**
  - `WorkflowVault.sol` (337 lines), `GuardedProbe.sol` (40 lines), `TestToken.sol` (22 lines), `CounterRegistry.sol` (26 lines), `WorkflowCallGate.sol` (224 lines).
  - **Foundry Test Run (observed 2026-12-05):** `forge test --root contracts` → **19/19 PASS** (`PolicyHashTest` 1, `SettlementTest` 8, `GuardedProbeTest` 5, `WorkflowCallGateTest` 4, `InvariantTest` 1 with 256 fuzz runs).
  - **Recorded Base Sepolia Proofs (`docs/sponsor/proof.md`, `docs/mpc/proof.md`):**
    - `BasicAccount` (sponsor): `0xa27Ef255c5E9b50F8a9eE0b24580a8A90983AFCB` (`cloneBlox` tx `0x8b30efc8b36347c8513d331c0f44d8e86e068d78c553b8706d4cb68da8e67ad5`).
    - `GuardedProbe`: `0x2ae49560779ba72e238f5d898e9cdce3a8cecb5f` (tests `T1–T7` verifying role separation, `SignerNotAuthorized`, `NoPermission`, `TargetNotWhitelisted`, inner `TxStatus.FAILED` reconciliation).
    - MPC `BasicAccount`: `0x5680e7CbC907671d80461b6d804f0429EEA155fA`, MPC `WorkflowVault` (`signerScheme=1`, `M=0xAF42bB03e92885D34C044C1864396998e5B7b4D3`): `0x42ee353a60a47559675458bcf5920df00c489f90`, MPC settlement tx `0xfd17806b8483c2b54f2cf267f91be2804b3b03cedf8f80fef2063d50d6fc9770`.
  - **Gap:** `WorkflowCallGate.sol` is **not** deployed on Base Sepolia and has **no** Bloxchain RBAC/Guard materialization proof yet.

---

## 9. Backend and Database

- **Prisma Schema (`packages/database/prisma/schema.prisma`, 40 models):**
  - Active V1/V2 + V3 models (`Workflow`, `Version`, `CompilerArtifact`, `Activation`, `Invocation`, `Run`, `NodeRun`, `NodeAttempt`, `EdgeState`, `Job`, `ContractConnection`, `ContractRevision`, `ApiConnection`, `EventCheckpoint`, `EventInbox`, `Agent*`, `Signer*`, `Deployment`, `ActionRun`, `Intent`, `Approval`, `NativeOperation`, `TxAttempt`, `EmailRecipient`, `Outbox`).
  - **Unused/Dead Models:** `AccountSnapshot`, `AgentNonce`, `SignerLock`, `ChainEvent`, `ChainCursor`, `AuditEvent` are defined in `schema.prisma` with no active Prisma queries in `apps/api`.
- **Missing API Routes (vs Section 15.2):** `/v1/wallets/*`, `GET /v1/signers`, `POST /v1/workflows/:id/clone`, `POST /v1/workflows/:id/archive`, `POST /v1/workflows/import`, `GET /v1/workflows/:id/export`, `POST /v1/runs/:id/cancel`, `POST /v1/runs/:id/retry`, `POST /v1/runs/test-node`.
- **Security Findings:**
  1. `POST /v1/agent-pairings/prove` skips cryptographic signature verification.
  2. `POST /v1/deployments/:id/invoke` hashes `parsed.signature` without `verifyTypedData`.
  3. `GET /v1/signers/:id` lacks workspace membership check.
- **Notifications:** `NotificationsService` (`apps/api/src/notifications/notifications.service.ts`) uses Gmail SMTP App Password (`smtp.gmail.com:465`, no OAuth2) with 6-digit recipient verification and outbox dedupe.

---

## 10. Frontend Completeness

- **Implemented Pages:** Overview (`/`), Login (`/login` with RainbowKit + SIWE), Studio (`/studio/[id]`), Agents (`/agents`, `/agents/[id]`), Contracts (`/contracts`), Accounts (`/accounts`, `/accounts/[id]`), Deployments (`/deployments/[id]`), Approvals (`/approvals`, `/approvals/[id]`), Run Detail (`/runs/[id]`), Email Settings (`/settings/email`).
- **Missing Pages/Nav:** No Wallets & Signers (`/wallets`), Executions list (`/runs`), Deployments list (`/deployments`), or HTTP Connections (`/connections`) pages.
- **UX/Build:** Uses shadcn/ui + Tailwind v4 + RainbowKit; `apps/web` TypeScript check and Next.js build pass cleanly (`0` React #418 / Base UI #31 errors observed).

---

## 11. End-to-End User Journey Verification (New User, No Hidden Scripts)

| Step | Journey Step | Status | Where It Succeeds or Breaks |
|---|---|---|---|
| 1–2 | Connect wallet & create workspace | **SUCCEEDS** | RainbowKit + SIWE on `/login`, workspace creation on `/`. |
| 3–4 | Register/connect agents & signing identities | **PARTIAL** | Agent creation & MCP pairing work; headless runner fails on V3 `agent.task` (`Unsupported task kind`); no `/wallets` page. |
| 5 | Link custom blockchain contract | **SUCCEEDS** | `/contracts` imports ABI/address with `getCode` check and read/simulate/event test (overloads buggy). |
| 6–8 | Create blank V3 workflow, map data, run ordinary agent workflow | **SUCCEEDS** | Studio -> Compile -> Publish -> Activate -> Manual/Agent Run works for ordinary (`NONE`) graphs (interactive MCP completes `agent.task`). |
| 9–10 | Configure `chain.protectedPayment`, compile & deploy policy | **BREAKS IN V3 UI** | No Financial Header editor, no Deploy button, and no Guard Inspector in V3 Studio. |
| 11 | Configure 2-of-2 MPC signer | **PARTIAL** | User must run `mpc-participant` CLI & DKG manually and paste `M` + `publicKeyHex` into `/agents/[id]`. |
| 12–15 | Execute protected V3 workflow, review, approve, settle on-chain | **BREAKS IN V3** | `/activations/:id/invoke` rejects `protectedProfile !== 'NONE'`; V3 `RunsService` has no `chain.protectedPayment` handler. Only legacy V1 `/deployments/:id/invoke` settles on-chain. |

---

## 12. Observed Test Results (2026-12-05)

| Suite | Command | Result | Notes |
|---|---|---|---|
| Contracts | `PATH="$HOME/.foundry/bin:$PATH" forge test --root contracts` | **19/19 PASS** | Includes `WorkflowCallGateTest` (4) and `InvariantTest` (256 fuzz runs) |
| Compiler | `pnpm test:compiler` | **11/11 PASS** | `compiler.test.ts` (7) + `v3-compiler.test.ts` (4) |
| Runtime | `pnpm --filter @writarc/runtime test` | **3/3 PASS** | `v3-handlers.test.ts` (3) |
| MPC Participant | `pnpm --filter @writarc/mpc-participant test` | **FAIL (Hook timeout / EADDRINUSE)** | Hardcoded ports `4210`/`4211` collided with running local MPC participant daemons |
| Web Build | `pnpm --filter @writarc/web exec tsc --noEmit && pnpm --filter @writarc/web build` | **PASS (exit 0)** | 15 Next.js routes built cleanly |

---

## 13. Prioritized Remaining Work

1. **P0 — Security Fixes:** Enforce `verifyTypedData` in `POST /v1/agent-pairings/prove` and `POST /v1/deployments/:id/invoke`; add workspace membership check to `GET /v1/signers/:id`.
2. **P0 — Bridge V3 Runtime to `chain.protectedPayment`:** Implement `chain.protectedPayment` inside `RunsService.handleExecuteV3Node` (spawning `ActionRun` + 6 substages, mapping upstream `agent.propose` / `data.set` amounts, requiring `P_native` invocation proof on `/activations/:id/invoke` & `EventsService`, and resuming downstream V3 edges only after `TxStatus.COMPLETED` reconciliation).
3. **P1 — V3 Studio Completeness:** Add `graph.financial` header editor, Deploy flow, Guard Inspector, expandable locked 6-stage payment subnodes, Test Node / Test Workflow (`PREVIEW_ONLY`), Pin Data, Duplicate Node, Import/Export JSON, and typed forms for `data.filter`, `logic.switch`, `data.merge`, `chain.*`, `http.read`, and `notify.email`.
4. **P1 — Runtime & Compiler Fixes:** Fix `logic.switch` dynamic port bindings in `compileGraph`; fix overloaded function calls (`fnDesc.signature`) in `executeChainRead`/`executeChainSimulate`/`ContractsController`; wire `indexedFilter` in `EventsService`; implement node retries, `onError: 'error-port'`, `runs/:id/cancel`, `runs/:id/retry`, and `flow.stop` whole-run cancellation.
5. **P2 — Frontend Pages & Agent Runner:** Add `/wallets`, `/runs`, `/deployments`, `/connections` pages; implement `EXECUTE_AGENT_TASK` / `PROPOSE_ACTION` in `agent-connector` runner; wire interactive MPC consent in `mpc-participant` CLI and automated DKG ceremony UI.
6. **P3 — Stage E (`chain.governedCall`):** Lower `CustomCallHeader` in `compileGraph`, materialize `WorkflowCallGate` roles/guards via Bloxchain adapter on Base Sepolia, implement runtime handler, and enable `chain.governedCall` only after live Base Sepolia proof.
