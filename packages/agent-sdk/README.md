# @writarc/agent-sdk

Zero-dependency TypeScript SDK for connecting external agents and custom runners to Writarc governed workflows.

## Installation

```bash
npm install @writarc/agent-sdk
```

## Usage

```ts
import { GovernanceClient } from '@writarc/agent-sdk';

const client = new GovernanceClient({
  apiOrigin: process.env.WRITARC_API_ORIGIN ?? 'http://127.0.0.1:4000',
  getToken: () => process.env.WRITARC_AGENT_TOKEN!,
});

await client.heartbeat({ mode: 'custom-sdk' });
const { tasks } = await client.listTasks('EXECUTE_AGENT_TASK');
for (const t of tasks) {
  const lease = await client.claimTask(t.id);
  await client.renewTask(t.id, lease.leaseGeneration, lease.attemptToken);
  await client.completeTask(t.id, {
    generation: lease.leaseGeneration,
    attemptToken: lease.attemptToken,
    inputHash: lease.inputHash,
    result: { summary: 'Done' },
  });
}
```
