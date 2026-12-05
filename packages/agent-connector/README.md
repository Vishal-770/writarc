# @writarc/agent-connector

Local MCP server, autonomous runner, encrypted keystore, and signing-oracle CLI (`writarc-connector`) for Writarc agents.

## Installation

```bash
npm install -g @writarc/agent-connector
```

## Quick Start

```bash
# 1. Walletless pairing (Ed25519 installation proof-of-possession)
writarc-connector pair --profile my-agent --code pair_... --walletless --api https://api.example.com
writarc-connector redeem --profile my-agent --handle <redemptionHandle>

# 2. Local EOA key generation & challenge signing (keys stay in local AES-256-GCM keystore)
writarc-connector eoa-create --profile my-agent
writarc-connector sign-proof --profile my-agent --message "<challenge>"

# 3. Local policy authorization (fail-closed signing-oracle protection)
writarc-connector policy inspect --profile my-agent --deployment <deploymentId>
writarc-connector policy authorize --profile my-agent --deployment <deploymentId> --yes
writarc-connector policy list --profile my-agent

# 4. Run MCP server or autonomous runner
writarc-connector mcp --profile my-agent
writarc-connector runner --profile my-agent
```

## Configuration

| Variable | Default | Description |
| :--- | :--- | :--- |
| `WRITARC_API_ORIGIN` | `http://127.0.0.1:4000` | Writarc API base URL |
| `WRITARC_RPC_URL` | `https://sepolia.base.org` | Base Sepolia JSON-RPC endpoint |
| `WRITARC_CHAIN_ID` | `84532` | Target chain ID |
| `WRITARC_POLL_INTERVAL_MS` | `3000` | Runner polling interval (ms) |
| `WRITARC_REASONING_TIMEOUT_MS` | `110000` | Provider execution timeout (ms) |
| `WRITARC_CLAUDE_BIN` | `claude` | Claude CLI executable name/path |
| `WRITARC_CODEX_BIN` | `codex` | Codex CLI executable name/path |
| `WRITARC_CONFIG_DIR` | `$XDG_CONFIG_HOME/writarc` | Local profile and encrypted keystore directory |
| `CONNECTOR_KEYSTORE_PASSWORD` | `.master.key` | Optional passphrase for AES-256-GCM keystore |
