# Agent Client Providers & MCP Connector

The `@writarc/agent-connector` package exposes a local **MCP stdio server** (`writarc-connector mcp` or `packages/agent-connector/dist/cli.js mcp`) backed by a paired local profile (`~/.config/writarc/profiles/<profile>.json`).

> **Security Boundary Notice:** Separate connector profiles under the same OS user share the same `$XDG_CONFIG_HOME/writarc` filesystem permissions and do **not** provide OS-level key isolation. Accordingly, `writarc-connector` refuses to spawn external AI CLI subprocesses (`claude` / `codex`) in a profile holding a local signing key unless explicitly opted in (`--allow-unisolated-reasoning` or `WRITARC_ALLOW_UNISOLATED_REASONING=1`). In production, run AI reasoning on a `--walletless` agent under a separate OS user or container from protected signing agents.

## Local Machine Availability (Verified)

| Client | Binary on PATH | MCP Verification Status |
| --- | --- | --- |
| Claude Code (`claude`) | `/home/vishal/.local/bin/claude` | `NOT RUN` via CLI; `@writarc/agent-connector` MCP stdio verified directly |
| Codex CLI (`codex`) | Not installed | `NOT RUN` (CLI not present on local machine) |
| Antigravity (`agy`) | In-app IDE client | `NOT RUN` via CLI; `@writarc/agent-connector` MCP stdio verified directly |

## Pairing an Agent Profile

1. Create an agent in Agent Hub (`/agents`) and generate a one-time pairing code.
2. Build the connector and pair the local profile. Use the profile name shown in Agent Hub. The connector prompts for the signer key on the local machine. For unattended provisioning, the CLI also accepts a local `--key-file`.

```bash
pnpm --filter @writarc/agent-connector build
node packages/agent-connector/dist/cli.js pair \
  --api http://127.0.0.1:4000 \
  --code '<PAIRING_CODE>' \
  --profile default
```

3. Confirm the pairing in Agent Hub. Redeem the handle printed by the running connector.

```bash
node packages/agent-connector/dist/cli.js redeem \
  --profile default --handle '<REDEMPTION_HANDLE>'
```

4. Configure the interactive MCP client below, or run `node packages/agent-connector/dist/cli.js runner --profile default` to poll for assigned tasks.

## Client Configuration Snippets

### Claude Code
```bash
claude mcp add gwc-agent -- node "/absolute/path/to/writarc/packages/agent-connector/dist/cli.js" mcp --profile default
```

### Codex CLI (`~/.codex/config.toml`)
```toml
[mcp_servers.writarc]
command = "node"
args = ["/absolute/path/to/writarc/packages/agent-connector/dist/cli.js", "mcp", "--profile", "default"]
```

### Antigravity (`mcp_config.json`)
```json
{
  "mcpServers": {
    "gwc-agent": {
      "command": "node",
      "args": ["/absolute/path/to/writarc/packages/agent-connector/dist/cli.js", "mcp", "--profile", "default"]
    }
  }
}
```

## Exposed MCP Tools
- `connection_status`
- `list_workflows`
- `inspect_workflow`
- `invoke_workflow`
- `get_run`
- `list_pending_tasks`
- `claim_task`
- `sign_intent`
- `submit_native_request`
