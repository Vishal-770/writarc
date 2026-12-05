# Writarc Resource, Wallet, MPC, and Workflow Architecture

## 1. Five Independently Managed Resources
1. **Agent Hub (`Agent` / `AgentInstallation` / `AgentCredential`):**
   - General-purpose off-chain workers (`role = 'GENERAL' | 'TASK_EXECUTOR' | 'PROPOSER' | 'RISK_REVIEWER'`).
   - Walletless registration & pairing supported (`POST /v1/agents` without `intentAddress`/`nativeAddress`; `POST /v1/agent-pairings/exchange` without `candidateAddress`), using an Ed25519 installation keypair for cryptographic proof-of-possession (`crypto.verify`) in `@writarc/agent-connector` (`pair --walletless`).
   - Scoped Bearer token hashes stored in PostgreSQL; raw tokens and installation/EOA keys stay encrypted in `$XDG_CONFIG_HOME/writarc` (with backward-compatible fallback to `$XDG_CONFIG_HOME/governed-workflows` and legacy `gwc-connector:<name>:v1` AAD).
   - `PATCH /v1/agents/:id/profile` only updates non-financial profile config (`instructions`, `maxConcurrentTasks`) and cannot alter verified signer addresses.
2. **Wallets & Signers (`WalletLink` & `SignerProfile`):**
   - Human wallets (`O`, `X`, `H`) verified via SIWE challenges (`POST /v1/wallets/challenge` → `/verify`).
   - Independent Local EOA signers (`POST /v1/signers/eoa` → `/verify-eoa`) with separate ownership proofs when `intentAddress` and `nativeAddress` differ.
   - Independent 2-of-2 DKLs23 MPC signers (`POST /v1/signers/ceremonies` → `/result` → `/confirm`), requiring **mandatory** threshold challenge signing (`runThresholdSignChallenge`) before marking `VERIFIED`.
   - Verified signers are attached to agents via `POST /v1/agents/:id/assign-signer`.
3. **Governed Accounts (`BasicAccount`):**
   - Optional for general onboarding and ordinary workflows.
   - Required only when deploying a protected financial workflow (`BasicFactory.cloneBlox`).
4. **Workflow Studio (`Workflow` / `WorkflowVersion`):**
   - Ordinary workflows (`Author → Compile → Publish → Activate → Execute`) require no wallet, `BasicAccount`, or `Deployment` record.
   - Protected workflows (`chain.protectedPayment`) require verified `proposerAgent` + `riskAgent` signing identities, `BasicAccount`, `WorkflowVault` deployment, Bloxchain config/verify, and funding.
5. **Deployments (`Deployment` / `WorkflowVault`):**
   - Published versions are immutable; one protected run per `WorkflowVault`.

## 2. Signing Identities & Key Custody

| Identity | Responsibility | Key Custody |
| :--- | :--- | :--- |
| `O` | `BasicAccount` owner, vault deploy, Bloxchain config, `revoke`/`refund`/cancel | Browser wallet |
| `X` | `BasicAccount` recovery authority | Separate recovery wallet |
| `H` | `APPLICATION` (`WorkflowVault`) + `NATIVE` (`SIGN_META_APPROVE`) approvals | Browser / hardware wallet |
| `P_intent` | EIP-712 `Intent` (`SIGN_INTENT`) | Local encrypted connector EOA |
| `P_native` | Direct `GuardController.executeWithTimeLock` caller (`PROPOSER_ROLE`) | Local encrypted connector EOA (needs gas) |
| `R` | Independent EIP-712 `RiskApproval` (`EVALUATE_RISK`) | Independent local EOA |
| `M` | Optional 2-of-2 DKLs23 threshold `SIGN_INTENT` signer | Split across Party 0 & Party 1 encrypted storage |
| `B` | Restricted meta-tx relayer (`BROADCASTER_ROLE`) | Backend secret manager (`BROADCASTER_PRIVATE_KEY`) |

## 3. MPC Share Loss & Participant Replacement
- Because 2-of-2 DKLs23 requires both encrypted shares (Party 0 and Party 1) and neither the coordinator nor PostgreSQL holds any share, **losing either share is unrecoverable for that threshold address `M`**.
- Replacing a participant or rotating shares requires running a new DKG ceremony (`POST /v1/signers/ceremonies`), verifying the new threshold address via challenge signing, and publishing/deploying a new immutable `WorkflowVersion` + `WorkflowVault` policy referencing the new `M` (revoking/refunding any prior active vault if needed).

## 4. Signing-Oracle & Provider Execution (`@writarc/agent-connector`)
- Local connectors validate `chainId === 84532`, valid non-zero addresses, positive amounts, non-expired deadlines, valid `policyHash`/`runId`, `WorkflowVault.settle(...)` selector, non-payable `value === 0`, and optional local policy/vault/recipient/token/native-account allowlists before signing.
- `EVALUATE_RISK` refuses automatic approval (`RISK_DECISION_REQUIRED`), and `threshold-ecdsa-2of2` refuses silent EOA fallback.
- MCP exposes 13 tools (including `renew_task_lease` for long-running interactive tasks). Autonomous runner supports `CLAUDE_CODE` (`claude -p`), `CODEX` (`codex exec`), and custom `ReasoningAdapter` / SDK (`@writarc/agent-sdk`), running model subprocesses in an isolated temp directory with scrubbed secret env vars; `ANTIGRAVITY` remains interactive MCP only.

## 5. Component 2 — Workflow & Governance Engine
- **Role-agnostic financial assignment:** Global agent `role` values (`GENERAL`, `TASK_EXECUTOR`, `PROPOSER`, `RISK_REVIEWER`) are capability/scope presets. Any active, distinct workspace agent (including `GENERAL`) can be assigned as financial proposer or risk reviewer on a `FINANCIAL_V1` workflow publish (`POST /v1/workflows/:id/publish`), provided it has verified compatible signing identities (`SignerProfile` / `intentAddress` / `nativeAddress`). Protected responsibilities are frozen in the immutable `WorkflowVersion` + `Deployment` policy configuration.
- **Conditional protected path guard:** `compileGraph` in `@writarc/compiler` fails closed with `UNSUPPORTED_CONDITIONAL_PROTECTED_PATH` if any `chain.protectedPayment` node lies inside a conditional `logic.if` or `logic.switch` branch, since `WorkflowVault` enforces static DAG `requires` dependencies rather than runtime branch predicates. (`chain.governedCall` / `WorkflowCallGate` remains disabled.)
- **Environment-driven runtime & chain config:** Chain ID (`CHAIN_ID`), run worker polling/concurrency (`RUNS_POLL_INTERVAL_MS`, `RUNS_WORKER_CONCURRENCY`), event poller interval/block batching (`EVENTS_POLL_INTERVAL_MS`, `EVENTS_BATCH_BLOCKS`), and agent trigger rate limiting (`AGENT_INVOKE_RATE_LIMIT_PER_MIN`) are configured via typed `getEnv()` rather than hardcoded constants; financial node configs and Studio defaults use empty placeholders instead of fabricated addresses.
- **Concurrency, fencing, and trigger enforcement:**
  - `RunsService` executes jobs via a bounded worker pool (`RUNS_WORKER_CONCURRENCY`) with graceful `onModuleDestroy` draining, sweeps expired `PENDING`/`LEASED` agent tasks (`sweepExpiredAgentTasks`), fences `handleExecuteV3Node` against stale attempts or terminal runs, and serializes `completeV3NodeAndAdvance` / `failV3Node` per `runId` with PostgreSQL `pg_advisory_xact_lock` so parallel branches joining a `data.merge` (`wait-all`) cannot race.
  - `EventsService` acquires per-activation PostgreSQL advisory locks (`pg_try_advisory_lock`) around blockchain log polling.
  - Legacy `POST /v1/deployments/:id/invoke` rejects V3 deployments (`E_V3_USE_ACTIVATION`), LIVE `/v1/activations/:id/invoke` enforces `trigger.manual`, and `/v1/activations/:id/agent-invoke` enforces `trigger.agent` with fail-closed non-empty `allowedAgentIds` (`AGENT_SCOPE_DENIED`) and per-`(activationId, agentId)` rate limiting (`429 RATE_LIMITED`).
