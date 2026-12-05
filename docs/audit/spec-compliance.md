# Specification Compliance Audit (`README_ENGINEERING_SPEC.md`)

**Date:** 2026-12-04  
**Repository:** `https://github.com/Vishal-770/writarc` (`main`)  
**Network Target:** Base Sepolia (`84532`)

---

## 1. Executive Summary

The core deterministic compiler (`@writarc/policy-ir`, `@writarc/compiler`), official Bloxchain integration (`@writarc/bloxchain-adapter` + `@bloxchain/sdk@2.0.2`), immutable `WorkflowVault.sol`, PostgreSQL/Prisma runtime, SIWE auth, BYOA MCP connector, 2-of-2 DKLs23 MPC signers, Next.js UI, and Stage 5 Docker/GCP/Vercel deployment artifacts are implemented and backed by passing unit, contract, and testnet E2E evidence.

However, a rigorous code-level audit against `README_ENGINEERING_SPEC.md` identified **12 concrete gaps/defects** (0 CRITICAL, 4 HIGH, 5 MEDIUM, 3 LOW) where the implementation deviates from or omits parts of the spec.

---

## 2. Requirement-by-Requirement Compliance Matrix

| Spec Section | Requirement | Status | Evidence / File Paths |
|---|---|---|---|
| **Sec 6 (Stage 0)** | Official Bloxchain catalog, `BasicAccount` deploy, `GuardedProbe`, P/H/B separation, T1–T7 negative tests | **FULLY IMPLEMENTED AND VERIFIED** | `packages/bloxchain-adapter/src/*`, `contracts/src/GuardedProbe.sol`, `contracts/test/GuardedProbe.t.sol` (5/5), `scripts/sponsor-probe.ts`, `docs/sponsor/probe-results.json`, `docs/sponsor/proof.md` |
| **Sec 6** | SDK role-encoding bug handling & `FEEDBACK.md` | **FULLY IMPLEMENTED AND VERIFIED** | `packages/bloxchain-adapter/src/manifest.ts` (`NATIVE_ROLE_HASHES`), `FEEDBACK.md` |
| **Sec 8 (Stage 1)** | Strict Zod policy IR, Kahn topological sort, transitive closure masks, canonical ABI, `policyHash`, `semanticGraphHash` | **FULLY IMPLEMENTED AND VERIFIED** | `packages/policy-ir/src/*`, `packages/compiler/src/*`, `packages/compiler/test/compiler.test.ts` (7/7), `contracts/test/PolicyHash.t.sol` (1/1) |
| **Sec 8.3** | Compiler CLI (`compile`, `explain`, `verify`, `deploy`) | **PARTIALLY IMPLEMENTED** | `packages/compiler/src/cli.ts` implements `compile` & `explain`; `verify` & `deploy` CLI subcommands are handled via `scripts/stage1-e2e.ts` & API `PoliciesController` rather than standalone `cli.ts` subcommands |
| **Sec 9 (Stage 1)** | `WorkflowVault.sol` immutable policy, EIP-712 P/R/H sigs, dependency mask enforcement, budget caps, `revoke()`, `refund()` | **FULLY IMPLEMENTED AND VERIFIED** | `contracts/src/WorkflowVault.sol`, `contracts/test/Settlement.t.sol` (8/8), `contracts/test/Invariant.t.sol` (256 fuzz runs), `scripts/stage1-e2e.ts`, `docs/security/stage1-results.json` |
| **Sec 10 & 12.2** | Runtime queue (`FOR UPDATE SKIP LOCKED`, `fence`), 6-stage action expansion, state transitions | **FULLY IMPLEMENTED AND VERIFIED** | `packages/runtime/src/queue.ts`, `packages/runtime/src/state.ts`, `apps/api/src/runs/runs.service.ts` |
| **Sec 10.5 & 12.2** | Approval deadline expiration check on submission | **INCORRECTLY IMPLEMENTED** *(Defect #1 — HIGH)* | `apps/api/src/runs/runs.controller.ts#L682` checks `status === 'PENDING'` and `expectedSigner` but does not reject expired `approval.deadline < new Date()` |
| **Sec 12.3** | Broadcaster EOA nonce lock (`signer_locks`) & pre-send `tx_attempts` persistence | **PARTIALLY IMPLEMENTED** *(Defect #2 — MEDIUM)* | `txAttempts` is created *after* `submitApproval` in `runs.service.ts#L268`; `signer_locks` table exists in `schema.prisma` but is not yet acquired before broadcast |
| **Sec 12.4** | REST API `/v1/*` routes | **INCORRECTLY IMPLEMENTED** *(Defect #3 — HIGH)* | `apps/api/src/agents/agents.controller.ts` has duplicate `@Get('agents/:id')` at `#L144` shadowing the Stage 4 detail handler at `#L323` |
| **Sec 11.1 & 12.6** | SIWE challenge/verify, `HttpOnly` cookie, CSRF, CORS, Next.js same-origin `/api/v1/[...path]` proxy | **FULLY IMPLEMENTED AND VERIFIED** | `apps/api/src/auth/auth.controller.ts`, `auth.service.ts`, `guards.ts`, `apps/web/src/app/api/v1/[...path]/route.ts`, `scripts/stage4-verify.ts` |
| **Sec 11.2–11.7** | Agent Hub, pairing challenge, scoped `agt_` tokens, rotation, revocation, MCP stdio (`@writarc/agent-connector`) | **PARTIALLY IMPLEMENTED** *(Defect #4 — HIGH)* | `complete_risk_review` is present (`mcp.ts#L107`), `report_task_failure` is **MISSING** from `mcp.ts`; `--private-key` CLI flag removed in `cli.ts` |
| **Sec 11.7.2–11.7.4** | Real Codex, Claude Code, Antigravity MCP host verification | **IMPLEMENTED BUT NOT VERIFIED** | `packages/agent-connector/dist/cli.js mcp` verified via JSON-RPC stdio (`scripts/stage4-verify.ts`); live `claude`/`codex`/Antigravity IDE sessions **NOT RUN** (`codex` not installed) |
| **Sec 13 (Stage 3)** | 2-of-2 DKLs23 MPC DKG, AES-256-GCM local shares, HMAC auth, typed-intent verification, session TTL/replay protection, Base Sepolia MPC settlement | **FULLY IMPLEMENTED AND VERIFIED** | `packages/mpc-participant/src/*`, `packages/signers/src/threshold.ts`, `packages/mpc-participant/test/standalone-mpc.test.ts` (4/4), `scripts/stage3-e2e.ts` (`0xfd1780...9770`) |
| **Sec 8.5 & 13.9** | Publish-time verification of `SignerProfile.status === 'VERIFIED'` for `threshold-ecdsa-2of2` | **INCORRECTLY IMPLEMENTED** *(Defect #5 — HIGH)* | `apps/api/src/policies/policies.controller.ts#L226` checks `proposerAgent.role === 'PROPOSER'` but does not verify `SignerProfile.status === 'VERIFIED'` when `scheme === 'threshold-ecdsa-2of2'` |
| **Sec 13.9–13.10** | Standalone `mpc-participant` CLI `pair`/`keygen`/`status`/`review`/`abort` & `GET /signing-sessions/:id` | **PARTIALLY IMPLEMENTED** *(Defect #6 — MEDIUM)* | `packages/mpc-participant/src/cli.ts` implements `serve` with `requireTypedIntent` + policy limits; `SignersController` omits `GET /signing-sessions/:id` |
| **Sec 14 (Stage 4)** | Gmail Nodemailer (`app_password` / `oauth2`), recipient verification, outbox dedupe | **IMPLEMENTED BUT NOT VERIFIED (LIVE SMTP)** | `apps/api/src/notifications/*`, `apps/web/src/app/settings/email/page.tsx`; verification & outbox persistence verified (`scripts/stage4-verify.ts`); live Gmail SMTP send **NOT RUN** (no Gmail creds in `.env`) |
| **Sec 14.2** | Visual DAG editor & all UI routes | **PARTIALLY IMPLEMENTED** *(Defect #7 — MEDIUM)* | All 15 routes build (`next build`) and render with Tailwind v4; `studio/[id]/page.tsx` renders React Flow from JSON and has Sequential/Independent templates, but canvas `onConnect` drag-to-wire edge creation is not wired (edits via JSON textarea) |
| **Sec 15 (Stage 5)** | Dockerfiles, Compose, Caddy, backups, GCP Secret Manager, Vercel config | **IMPLEMENTED BUT NOT VERIFIED (CONTAINER RUNTIME)** | `deploy/docker/*`, `deploy/gcp/deploy.sh`, `apps/web/vercel.json`, `docs/deployment/stage5-runbook.md`; `docker compose config` passes, container build/run **NOT RUN** (Docker daemon inactive on host) and cloud deploy **NOT RUN** |

---

## 3. Defects & Security Findings (Ordered by Severity)

### HIGH
1. **Duplicate `@Get('agents/:id')` route shadowing (`apps/api/src/agents/agents.controller.ts`)**
   - Line 144 defines `@Get('agents/:id') detail()` and line 323 defines `@Get('agents/:id') getDetail()`. NestJS routes to line 144, preventing the UI (`/agents/[id]`) from receiving `signerProfile`, `allowedScopes`, `bindings`, and `credentials`.
2. **`PoliciesController.publish()` omits `SignerProfile` verification for MPC policies (`apps/api/src/policies/policies.controller.ts`)**
   - When `v.ir.actors.proposer.scheme === 'threshold-ecdsa-2of2'`, `publish()` does not enforce that `proposerAgent` has a `VERIFIED` `SignerProfile` matching `v.ir.actors.proposer.address`, violating Section 8.5 / 13.9 ("M can never be set just by editing database address; publish needs verified ceremony and owner consent").
3. **Approval expiry not enforced in `submitHumanSignature` (`apps/api/src/runs/runs.controller.ts`)**
   - `POST /approvals/:id/signature` checks `approval.status === 'PENDING'` and `expectedSigner`, but does not reject expired approvals (`approval.deadline < new Date()`).
4. **Missing `report_task_failure` MCP tool (`packages/agent-connector/src/mcp.ts`)**
   - Section 11.7.5 specifies `report_task_failure` so interactive MCP agents can cleanly report task denial/failure back to `POST /tasks/:id/fail`.

### MEDIUM
5. **Missing `GET /signing-sessions/:id` (`apps/api/src/signers/signers.controller.ts`)**
   - Listed in Section 13.10 for scoping signing session review context.
6. **Pre-broadcast `tx_attempts` persistence & `signer_locks` (`apps/api/src/runs/runs.service.ts`)**
   - Currently `txAttempt` is inserted after `submitApproval` resolves. Persisting a `PREPARED` attempt or acquiring `signer_locks` before broadcast prevents duplicate broadcaster nonce allocation under concurrent independent actions.
7. **Policy Studio canvas `onConnect` (`apps/web/src/app/studio/[id]/page.tsx`)**
   - React Flow displays the DAG and has Sequential/Independent templates, while edge authoring is JSON-only (`onConnect` not wired).
8. **Live Gmail SMTP & external client CLIs untested locally**
   - Requires user-supplied Gmail credentials and interactive `claude`/`codex`/Antigravity sessions.
9. **Docker daemon inactive on host**
   - Containerized `docker compose up` and container regressions cannot execute until `docker.service` or Docker Desktop is started.

### LOW
10. **`packages/compiler/src/cli.ts` omits `verify`/`deploy` subcommands** (equivalent flows exist in `scripts/stage1-e2e.ts` and `PoliciesController`).
11. **`packages/mpc-participant/src/cli.ts` omits `pair`/`keygen`/`status`/`review`/`abort` subcommands** (covered programmatically by `coordinator.ts` + `participant-server.ts` + `SignersController`).
12. **DKLs23 Non-Commercial Use License (`SLL`)** (`docs/mpc/license-review.md`): permits non-commercial hackathon demos with source/attribution; commercial deployment requires a Commercial Use License.

---

## 4. Trust Assumptions & Limitations
- Compromising `API`, `worker`, `DB`, or `B` alone cannot forge `P_intent`, `R`, or `H` signatures or bypass `WorkflowVault` dependency masks, recipient locks, or budget caps.
- `O` (Owner) and `X` (Recovery) remain trusted governance roots on `BasicAccount`.
- Same-host `mpc-participant` processes prove protocol functionality, not physical/OS-level compromise resistance; true isolation requires separate hosts/devices.
- `@bloxchain/contracts` Nethermind audit covers core contracts, not `BasicAccount`/`BasicFactory` or `WorkflowVault.sol` (unaudited).

---

## 5. Recommended Fixes (Priority Order)
1. **[HIGH]** Remove the duplicate Stage 2 `@Get('agents/:id')` in `apps/api/src/agents/agents.controller.ts` so the Stage 4 `getDetail()` handler serves `/v1/agents/:id`.
2. **[HIGH]** Enforce `SignerProfile.status === 'VERIFIED'` + matching `publicAddress` in `PoliciesController.publish()` for `threshold-ecdsa-2of2`.
3. **[HIGH]** Enforce `approval.deadline >= new Date()` in `RunsController.submitHumanSignature()` (mark `EXPIRED` and return `409 APPROVAL_EXPIRED`).
4. **[HIGH]** Add `report_task_failure` tool to `packages/agent-connector/src/mcp.ts` and `failTask` call.
5. **[MEDIUM]** Add `GET /signing-sessions/:id` to `apps/api/src/signers/signers.controller.ts`.
6. **[MEDIUM]** Wire `onConnect` in `apps/web/src/app/studio/[id]/page.tsx` so drawing an edge between action nodes updates `requires` in the shared JSON draft.

---

## 6. Post-Audit Fixes Applied & Re-Verified

1. **Removed duplicate `@Get('agents/:id')`** in `apps/api/src/agents/agents.controller.ts` so `getDetail()` serves `allowedScopes`, `signerProfile`, `bindings`, and `credentials`.
2. **Added `SignerProfile` verification in `PoliciesController.publish()`** (`apps/api/src/policies/policies.controller.ts`) requiring `status === 'VERIFIED'` and matching `publicAddress` for `signerScheme === 1` (`threshold-ecdsa-2of2`).
3. **Enforced `approval.deadline` expiration** in `RunsController.prepareHumanSignature()` & `submitHumanSignature()` (`apps/api/src/runs/runs.controller.ts`), transitioning expired approvals to `EXPIRED` (`409 APPROVAL_EXPIRED`).
4. **Added `report_task_failure` MCP tool** to `packages/agent-connector/src/mcp.ts`.
5. **Added `GET /v1/signing-sessions/:id`** to `apps/api/src/signers/signers.controller.ts`.
6. **Wired React Flow `onConnect`** in `apps/web/src/app/studio/[id]/page.tsx` to add `requires` edges directly in the shared policy draft.

**Re-Verification Results (after all fixes):**
- `PATH="$HOME/.foundry/bin:$PATH" pnpm test:contracts`: **15/15 passed**
- `pnpm test:compiler`: **7/7 passed**
- `pnpm --filter @writarc/mpc-participant test`: **4/4 passed**
- `pnpm --filter @writarc/agent-connector build && pnpm --filter @writarc/api build && pnpm --filter @writarc/web build`: **PASS**
- `npx tsx scripts/stage4-verify.ts`: **PASS** (including `GET /v1/agents/:id` `allowedScopes` & `report_task_failure` MCP tool)
