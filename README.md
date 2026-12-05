# Writarc (V3)

Deterministic Policy-to-Governance Compiler and n8n-style BYOA Workflow Runtime for **Base Sepolia (84532)**, powered by [Bloxchain Protocol](https://github.com/PracticalParticle/Bloxchain-Protocol) (`@bloxchain/sdk`), `WorkflowVault`, isolated `WorkflowCallGate`, and 2-of-2 DKLs23 threshold ECDSA MPC (`@silencelaboratories/dkls-wasm-ll-node`).

## V3 Architecture

- **Infinite-Canvas V3 Studio (`apps/web`):** Next.js App Router, shadcn/ui, and a React Flow canvas with docked desktop panels and mobile sheets. See the [frontend guide](docs/frontend.md) for routes, components, and verification.
- **V3 Graph IR & Deterministic Compiler (`packages/policy-ir`, `packages/compiler`):**
  - Triggers: `trigger.manual`, `trigger.agent`, `trigger.blockchainEvent` (no webhook or cron triggers).
  - Agent & Data/Logic Nodes: `agent.task`, `agent.propose`, `data.set`, `data.filter`, `data.output`, `logic.if`, `logic.switch`, `data.merge`, `flow.wait`, `flow.stop`.
  - External & On-Chain Reads: `http.read` (HTTPS + SSRF protection), `chain.balance`, `chain.read`, `chain.simulate`, `notify.email`.
  - Protected Governance: `chain.protectedPayment` (lowers deterministically to unchanged `WorkflowVault` v1 ABI & Bloxchain RBAC/Guard permissions) and `chain.governedCall` (`WorkflowCallGate` isolated fixed-calldata contract).
- **BYOA Agent Hub & MCP (`packages/agent-sdk`, `packages/agent-connector`):** Scoped pairing, encrypted local EOA keystores (no `--private-key` CLI args), stdio MCP server (`invoke_workflow`, `complete_agent_task`, `sign_intent`, `complete_risk_review`, `submit_native_request`), and polling runner ([custom-agent-runner.ts](examples/custom-agent-runner.ts)).
- **Contract Hub & Event Poller (`apps/api/src/contracts`, `apps/api/src/events`):** Base Sepolia bytecode verification, immutable ABI revisions, `eth_call` simulation, and `EventCheckpoint` reorg-safe log polling.

## Local Quickstart

```bash
pnpm install
set -a && source .env && set +a
pnpm db:migrate
pnpm -r build

# Start NestJS API + V3 Graph Worker (http://127.0.0.1:4000/v1)
pnpm dev:api

# Start Next.js UI (http://localhost:3000)
pnpm dev:web
```

## Verification & Regression Suites

```bash
# Foundry smart contracts (WorkflowVault, GuardedProbe, PolicyHash, Invariant, WorkflowCallGate)
pnpm test:contracts

# Deterministic compiler (v1 + V3 graph compiler & V3->v1 policyHash parity)
pnpm test:compiler

# V3 runtime node handlers
pnpm --filter @gwc/runtime test

# 2-of-2 DKLs23 MPC participant processes
pnpm --filter @gwc/mpc-participant test

# Bloxchain adapter & live Base Sepolia readback tests
pnpm --filter @gwc/bloxchain-adapter test

# End-to-end local V3 stage proofs (requires local PostgreSQL + API)
npx tsx scripts/stage-a-verify.ts
npx tsx scripts/stage-b-verify.ts
npx tsx scripts/stage-c-verify.ts
npx tsx scripts/stage4-verify.ts
```

## Documentation
- [Bloxchain Sponsor Integration & Qualification](docs/sponsor/integration.md) · [Deployments](docs/sponsor/deployments.md) · [Test Matrix](docs/sponsor/test-matrix.md) · [Qualification](docs/sponsor/qualification.md)
- [V3 Verification Matrix (W01–W56)](docs/workflow-v3-verification.md)
- [Verification & Stage Status](docs/status.md)
- [Local Setup Guide](docs/local-setup.md)
- [Agent Providers & MCP Connector](docs/providers/README.md)
- [MPC License Review](docs/mpc/license-review.md)
- [Bloxchain SDK Feedback](FEEDBACK.md)
