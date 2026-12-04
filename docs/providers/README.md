# Agent Client Providers & MCP Connector

The `@gwc/agent-connector` package exposes a local **MCP stdio server** (`packages/agent-connector/dist/cli.js mcp`) backed by a paired local profile (`~/.config/governed-workflows/profiles/<profile>.json`).

## Local Machine Availability (Verified)

| Client | Binary on PATH | MCP Verification Status |
| --- | --- | --- |
| Claude Code (`claude`) | `/home/vishal/.local/bin/claude` | `NOT RUN` via CLI; `@gwc/agent-connector` MCP stdio verified directly |
| Codex CLI (`codex`) | Not installed | `NOT RUN` (CLI not present on local machine) |
| Antigravity (`agy`) | In-app IDE client | `NOT RUN` via CLI; `@gwc/agent-connector` MCP stdio verified directly |

## Pairing an Agent Profile

1. Create an agent in the Agent Hub (`/agents`) and generate a one-time pairing code.
2. Pair the local connector:

```bash
node packages/agent-connector/dist/cli.js pair \
  --api http://127.0.0.1:4000 \
  --code <PAIRING_CODE> \
  --private-key <AGENT_SIGNER_PRIVATE_KEY> \
  --profile default
```

## Client Configuration Snippets

### Claude Code
```bash
claude mcp add gwc-agent -- node "/home/vishal/Projects/Agentic Markets/packages/agent-connector/dist/cli.js" mcp --profile default
```

### Codex CLI (`~/.codex/config.toml`)
```toml
[mcp_servers.gwc_agent]
command = "node"
args = ["/home/vishal/Projects/Agentic Markets/packages/agent-connector/dist/cli.js", "mcp", "--profile", "default"]
```

### Antigravity (`mcp_config.json`)
```json
{
  "mcpServers": {
    "gwc-agent": {
      "command": "node",
      "args": ["/home/vishal/Projects/Agentic Markets/packages/agent-connector/dist/cli.js", "mcp", "--profile", "default"]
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
