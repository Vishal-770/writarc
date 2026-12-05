<p align="center">
  <img src="./banner.png" alt="Writarc wordmark" width="760">
</p>

# Writarc

Writarc is a visual workflow builder for AI agents. Connect your own agent, define what it can do, and use Bloxchain to enforce approvals and spending limits when a workflow moves funds. The current on-chain environment is **Base Sepolia (chain ID 84532)**.

An invoice workflow, for example, can ask an agent to review the invoice and propose a payment. The workflow can require a separate risk review and human approval before an on-chain vault settles the payment within the compiled policy.

## What V3 means

V3 is Writarc’s **graph-based workflow engine**. A workflow connects triggers, agent tasks, data transformations, contract reads, and protected payments on a visual canvas. The compiler validates the graph and produces a versioned execution plan. For protected payments, it also produces a policy hash and a Bloxchain permission manifest.

| Workflow type | How it runs |
| --- | --- |
| **Ordinary workflows** | Run in the Writarc worker. Agents can process data, branch, call approved HTTPS endpoints, read contracts, and return results. These workflows need no vault deployment. |
| **Protected payments** | Run in the same workflow engine, with a Base Sepolia deployment for settlement. Bloxchain enforces roles and guards, while `WorkflowVault` enforces the approved recipient, amount, budget, and dependencies. The proposer can use a verified 2-of-2 threshold signer. |

V3 protected payment graphs compile to the existing `WorkflowVault` policy format. General contract writes through `WorkflowCallGate` are covered by contract tests and currently gated in the V3 runtime.

## What you can build

- **Visual workflows** with manual, agent, or blockchain event triggers, branching, data mappings, and execution history.
- **Bring-your-own-agent integrations** through the local MCP connector or TypeScript SDK. See the [connector setup](docs/providers/README.md) and [custom agent example](examples/custom-agent-runner.ts).
- **Contract-aware workflows** using verified Base Sepolia addresses, versioned ABIs, read calls, simulations, and event triggers.
- **Governed payments** with separate proposer, risk reviewer, and human approver roles, plus on-chain settlement and transaction reconciliation.

## Run locally

You’ll need Node.js 22+, pnpm, and PostgreSQL. For Base Sepolia access and API configuration, follow the [local setup guide](docs/local-setup.md) before starting the services. Foundry is required for the Solidity tests.

```bash
pnpm install
set -a
source .env
set +a
pnpm db:migrate
pnpm -r build
pnpm dev:api
```

Start the web app in a second terminal from the repository root.

```bash
pnpm dev:web
```

Open [localhost:3000](http://localhost:3000), sign in with a wallet, and create a workspace. In **Workflows**, create a starter workflow, compile and publish it, then run it in **Test workflow** mode. The API listens on `127.0.0.1:4000` by default.

## Repository map

| Path | Purpose |
| --- | --- |
| [`apps/web`](apps/web) | Next.js workspace, Workflow Studio, approval centre, and execution explorer |
| [`apps/api`](apps/api) | NestJS API, workflow worker, and event polling |
| [`packages/compiler`](packages/compiler) and [`packages/policy-ir`](packages/policy-ir) | Workflow schemas, deterministic compilation, and policy artifacts |
| [`packages/runtime`](packages/runtime) | Workflow node handlers and execution state |
| [`packages/agent-connector`](packages/agent-connector) and [`packages/agent-sdk`](packages/agent-sdk) | MCP bridge, local task runner, and integration SDK |
| [`packages/bloxchain-adapter`](packages/bloxchain-adapter) and [`contracts`](contracts) | Bloxchain integration and Writarc settlement contracts |

## Verify and explore

```bash
pnpm typecheck
pnpm test:compiler
pnpm test:runtime
pnpm test:mpc
pnpm test:contracts
pnpm --filter @writarc/bloxchain-adapter test
```

For API and Base Sepolia stage proofs, see the [V3 verification matrix](docs/workflow-v3-verification.md), [test matrix](docs/sponsor/test-matrix.md), and [verification status](docs/status.md).

- [Configuration & Env Boundaries](docs/configuration.md), [Containerization](docs/containerization.md), and [Deployment Readiness](docs/deployment-readiness.md)
- [Frontend guide](docs/frontend.md) and [agent connector guide](docs/providers/README.md)
- [Bloxchain integration](docs/sponsor/integration.md), [deployments](docs/sponsor/deployments.md), and [qualification](docs/sponsor/qualification.md)
- [MPC license review](docs/mpc/license-review.md) and [Bloxchain SDK feedback](FEEDBACK.md)
