/**
 * Example Custom Agent Runner (Stage B — Deterministic Adapter Demo)
 *
 * Usage:
 *   WRITARC_API_ORIGIN="http://127.0.0.1:4000" \
 *   WRITARC_AGENT_TOKEN="<scoped-token>" \
 *   npx tsx examples/custom-agent-runner.ts
 *
 * Replace `evaluateTask()` with your own model/provider call.
 * Writarc never hosts models or stores provider API keys.
 */
import { GovernanceClient } from '@writarc/agent-sdk';

async function evaluateTask(taskInput: Record<string, any>): Promise<Record<string, unknown>> {
  const instructions = String(taskInput.instructions ?? '');
  const payload = JSON.stringify(taskInput.input ?? {});
  return {
    summary: `Evaluated (${instructions.slice(0, 40)}): ${payload.slice(0, 80)}`,
    category: instructions.toLowerCase().includes('invoice') ? 'invoice' : 'general',
  };
}

async function main() {
  const apiOrigin = process.env.WRITARC_API_ORIGIN ?? 'http://127.0.0.1:4000';
  const token = process.env.WRITARC_AGENT_TOKEN;
  if (!token) {
    throw new Error('Set WRITARC_AGENT_TOKEN in environment');
  }

  const client = new GovernanceClient({
    apiOrigin,
    getToken: () => token,
  });

  await client.heartbeat({ mode: 'custom-sdk-poll' });
  const { tasks } = await client.listTasks('EXECUTE_AGENT_TASK');
  console.log(`Found ${tasks.length} pending EXECUTE_AGENT_TASK(s)`);

  for (const t of tasks) {
    const claimed = await client.claimTask(t.id);
    try {
      const output = await evaluateTask(claimed.input);
      const res = await client.completeTask(t.id, {
        generation: claimed.leaseGeneration,
        attemptToken: claimed.attemptToken,
        inputHash: claimed.inputHash,
        result: output,
      });
      console.log(`Completed task ${t.id}:`, res);
    } catch (err) {
      await client.failTask(t.id, {
        generation: claimed.leaseGeneration,
        attemptToken: claimed.attemptToken,
        failureCode: 'CUSTOM_EVAL_ERROR',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
