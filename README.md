<p align="center">
  <img src="./banner.png" alt="Writarc wordmark" width="760">
</p>

# Writarc

**Writarc** is a governed workflow orchestration platform for AI agents. Build visual multi-step workflows, connect your own off-chain agents (via MCP or TypeScript SDK), and enforce cryptographic approvals, role separation, and on-chain spending limits through **Bloxchain** (`BasicAccount`, `RuntimeRBAC`, `GuardController`) and **`WorkflowVault`** whenever a workflow moves funds.

The current supported on-chain environment is **Base Sepolia (chain ID `84532`)**.

---

## Core Purpose

AI agents are great at reading invoices, querying APIs, and proposing actions—but giving an autonomous model direct custody of a treasury wallet is unsafe. Writarc separates **off-chain reasoning** from **on-chain financial authority**:

1. **Ordinary Workflows** run purely off-chain in the Writarc worker—agents can process data, branch conditionally, call approved HTTPS endpoints, read or simulate smart contracts, send email notifications, and return structured outputs without deploying any on-chain vault.
2. **Protected Financial Workflows** compile payment actions into an immutable `policyHash` and Bloxchain `PermissionManifest` bound to a dedicated `WorkflowVault` under your `BasicAccount`. Every payment requires independent **Proposer** intent signing, **Risk Reviewer** evaluation, **Human Approver** EIP-712 authorization, and **Broadcaster** meta-tx relay within compiled caps and action dependencies.

---

## Key Features

### Visual Workflow Studio & Deterministic Compiler
- **19 Enabled Node Types:**
  - **Triggers:** Manual Trigger (`trigger.manual`), Agent Trigger (`trigger.agent` with explicit `allowedAgentIds` and DB-backed rate limiting), Blockchain Event Trigger (`trigger.blockchainEvent` with reorg checkpoints and confirmation depth).
  - **AI & Proposals:** Agent Task (`agent.task`), Financial Action Proposal (`agent.propose`).
  - **Data & Logic:** Set/Map Fields (`data.set`), Filter (`data.filter`), Merge (`data.merge` — `wait-all` and `selected-branch`), Output (`data.output`), IF (`logic.if`), Switch (`logic.switch`), Wait Timer (`flow.wait`), Stop (`flow.stop`).
  - **External & On-Chain:** HTTPS Read (`http.read` with SSRF protection and encrypted bearer connections), Contract Balance (`chain.balance`), Contract Read (`chain.read`), Transaction Simulation (`chain.simulate`), Protected Payment (`chain.protectedPayment`), and Gmail Notification (`notify.email`).
  - *Note:* Arbitrary governed contract calls (`chain.governedCall` / `WorkflowCallGate.sol`) are covered by local Foundry tests and intentionally **disabled** until separately deployed and verified on Base Sepolia.
- **Deterministic Compilation:** Validates DAG topology, cycle freedom, upstream data bindings, prototype-key safety, and financial constraints; outputs a versioned execution plan, `graphHash`, `planHash`, and (for financial graphs) a canonical `WorkflowVault` `policyHash`.
- **Safe Testing & Inspection:** Run workflows in **`TEST`** mode (previews `chain.protectedPayment` and skips real emails/vault consumption) or **`LIVE`** mode, inspect node-by-node timelines, retry eligible failed nodes, and cancel runtime executions.

### Bring Your Own Agent (BYOA) & MCP Bridge
- **Walletless Onboarding:** Register general-purpose agents (`GENERAL`) and pair them locally via Ed25519 proof-of-possession (`writarc-connector pair --walletless`) without creating an Ethereum key.
- **MCP & Autonomous Runner:** Expose 13 MCP tools to **Claude Code**, **Codex**, **Antigravity**, or any MCP client via `@writarc/agent-connector`, or build custom runners with `@writarc/agent-sdk`.
- **Reasoning-vs-Signing Separation:** Connectors holding local EOA signing keys refuse to spawn external AI CLI subprocesses (`claude` / `codex`) in the same process unless explicitly opted in, preventing untrusted model subprocesses from sharing a signing runtime.

### Bloxchain Governance & Threshold Signing (2-of-2 DKLs23 MPC)
- **Actor Separation:** Distinct `OWNER_ROLE`, `RECOVERY_ROLE`, `BROADCASTER_ROLE`, `PROPOSER_ROLE`, and `APPROVER_ROLE` enforced on-chain by Bloxchain `RuntimeRBAC` and `GuardController`.
- **Flexible Signer Profiles:** Attach verified **Local EOA** signers (`@writarc/agent-connector`) or **2-of-2 DKLs23 MPC** threshold signers (`@writarc/mpc-participant`) to any active workspace agent. MPC key shares remain encrypted on two independent participant hosts and are never stored in PostgreSQL or the API server.
- **Durable Execution & Notifications:** PostgreSQL `SKIP LOCKED` job queues with attempt fencing, per-run advisory locking, Alchemy free-tier RPC CU budgeting, and a durable Gmail SMTP `Outbox` worker with exponential backoff.

---

## Published npm Packages

| Package | Version | Purpose |
| --- | --- | --- |
| [`@writarc/agent-connector`](https://www.npmjs.com/package/@writarc/agent-connector) | `0.1.1` | Local MCP stdio server (`writarc-connector`), autonomous runner, encrypted EOA keystore, and policy authorization CLI |
| [`@writarc/policy-ir`](https://www.npmjs.com/package/@writarc/policy-ir) | `0.1.1` | Node registry, graph schemas, EIP-712 typed data schemas, and restricted JSON-Schema validator |
| [`@writarc/agent-sdk`](https://www.npmjs.com/package/@writarc/agent-sdk) | `0.1.0` | TypeScript SDK (`GovernanceClient`) for custom agent runners |
| [`@writarc/mpc-participant`](https://www.npmjs.com/package/@writarc/mpc-participant) | `0.1.0` | Standalone 2-of-2 DKLs23 MPC participant server & coordinator CLI (`writarc-mpc`) *(uses Silence Laboratories Non-Commercial Use License)* |
| [`@writarc/signers`](https://www.npmjs.com/package/@writarc/signers) | `0.1.0` | `IntentSigner` abstractions (`EoaSigner`, `ThresholdECDSASigner`) |
| [`@writarc/bloxchain-adapter`](https://www.npmjs.com/package/@writarc/bloxchain-adapter) | `0.1.0` | Official `@bloxchain/sdk` + `@bloxchain/contracts` integration, role hashing, manifest materialization, and tx reconciliation |

---

## Repository Map

| Path | Purpose |
| --- | --- |
| [`apps/web`](apps/web) | Next.js 15 workspace UI, Workflow Studio, Agent Hub, Approval Centre, and Execution Explorer |
| [`apps/api`](apps/api) | NestJS API, workflow worker, blockchain event poller, transaction reconciler, and durable Gmail outbox |
| [`packages/compiler`](packages/compiler) & [`packages/policy-ir`](packages/policy-ir) | Workflow DAG validation, deterministic compilation, and canonical policy hashing |
| [`packages/runtime`](packages/runtime) | Node execution handlers and PostgreSQL `SKIP LOCKED` job queue primitives |
| [`packages/database`](packages/database) | Prisma schema and PostgreSQL migrations |
| [`packages/agent-connector`](packages/agent-connector) & [`packages/agent-sdk`](packages/agent-sdk) | Local MCP bridge, autonomous task runner, and TypeScript agent SDK |
| [`packages/mpc-participant`](packages/mpc-participant) & [`packages/signers`](packages/signers) | 2-of-2 DKLs23 MPC participant service, coordinator, and signer implementations |
| [`packages/bloxchain-adapter`](packages/bloxchain-adapter) & [`contracts`](contracts) | Bloxchain adapter and Solidity boundary contracts (`WorkflowVault.sol`, `WorkflowCallGate.sol`) |
| [`deploy`](deploy) | Multi-stage Dockerfiles, Docker Compose stack (with Caddy HTTPS), and GCP Compute Engine provisioning script |

---

## Run Locally

### Prerequisites
- **Node.js 22+** and **pnpm 12+**
- **PostgreSQL 18+**
- **Foundry** (for Solidity contract tests)

### Setup & Start
```bash
pnpm install
cp .env.example .env
# Edit .env with your PostgreSQL URL, Alchemy Base Sepolia RPC URL, and generated secrets
set -a && source .env && set +a
pnpm db:migrate
pnpm build
pnpm dev:api
```

In a second terminal:
```bash
pnpm dev:web
```

Open [http://localhost:3000](http://localhost:3000), connect your wallet via SIWE, create a workspace, and build your first workflow in **Workflows**. The API listens on `http://127.0.0.1:4000/v1` by default.

---

## Verification

```bash
pnpm typecheck
pnpm test                                # Compiler, Runtime, MPC, Bloxchain Adapter, API Security & Integration suites
pnpm test:contracts                      # Foundry contract & invariant tests
pnpm --filter @writarc/web test:e2e      # Playwright headless Chrome E2E suite (requires running API + Web)
```

---

## Documentation

- **Setup & Configuration:** [Local Setup](docs/local-setup.md) · [Configuration & Env Boundaries](docs/configuration.md) · [Containerization](docs/containerization.md) · [Deployment Readiness](docs/deployment-readiness.md)
- **Architecture & Guides:** [Architecture](docs/architecture.md) · [Frontend Guide](docs/frontend.md) · [Agent Connector & MCP Guide](docs/providers/README.md) · [Custom Agent Example](examples/custom-agent-runner.ts)
- **MPC & Security:** [MPC Setup](docs/mpc/setup.md) · [MPC Architecture](docs/mpc/architecture.md) · [MPC License Review](docs/mpc/license-review.md)
- **Bloxchain & Proofs:** [Bloxchain Integration](docs/sponsor/integration.md) · [Base Sepolia Deployments](docs/sponsor/deployments.md) · [Verification Status](docs/status.md) · [Test Matrix](docs/sponsor/test-matrix.md) · [Bloxchain SDK Feedback](FEEDBACK.md)
