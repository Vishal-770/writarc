# Writarc

Deterministic Policy-to-Governance Compiler for [Bloxchain Protocol](https://github.com/bloxchain-protocol) (`@bloxchain/sdk`, Base Sepolia) with 2-of-2 DKLs23 threshold ECDSA MPC co-signing (`@silencelaboratories/dkls-wasm-ll-node`), BYOA MCP connector, and human-in-the-loop approval workflows.

## Quickstart

```bash
pnpm install
set -a && source .env && set +a
pnpm db:migrate
pnpm -r build

# Start API + embedded runtime worker (http://127.0.0.1:4000/v1)
pnpm dev:api

# Start Next.js UI (http://localhost:3000)
pnpm dev:web
```

## Documentation
- [Verification & Stage Status](docs/status.md)
- [Local Setup Guide](docs/local-setup.md)
- [Agent Providers & MCP Connector](docs/providers/README.md)
- [MPC License Review](docs/mpc/license-review.md)
- [Stage 5 Deployment Runbook](docs/deployment/stage5-runbook.md)
- [Bloxchain SDK Feedback](FEEDBACK.md)
