import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { GovernanceClient } from '@writarc/agent-sdk';
import { loadProfile } from './config.js';
import { executeClaimedTask, invokeWorkflowWithSigner } from './tasks.js';

export async function startMcpServer(profileName: string): Promise<void> {
  const { profile, secrets } = loadProfile(profileName);
  const client = new GovernanceClient({
    apiOrigin: profile.apiOrigin,
    getToken: () => secrets.apiToken,
  });

  const server = new McpServer({
    name: 'writarc',
    version: '0.1.0',
  });

  const hasScope = (s: string) => profile.scopes.includes(s);

  server.tool('connection_status', 'Check agent connection and authorization status', {}, async () => {
    const me = await client.getMe();
    return { content: [{ type: 'text', text: JSON.stringify(me, null, 2) }] };
  });

  if (hasScope('workflow:read')) {
    server.tool('list_workflows', 'List accessible published workflow deployments', {}, async () => {
      const list = await client.listWorkflows();
      return { content: [{ type: 'text', text: JSON.stringify(list, null, 2) }] };
    });

    server.tool(
      'inspect_workflow',
      'Inspect a published workflow deployment schema and policy',
      { deploymentId: z.string().uuid() },
      async ({ deploymentId }) => {
        const wf = await client.inspectWorkflow(deploymentId);
        return { content: [{ type: 'text', text: JSON.stringify(wf, null, 2) }] };
      }
    );
  }

  if (hasScope('workflow:invoke')) {
    server.tool(
      'invoke_workflow',
      'Invoke a published v1 deployment (with deploymentId+amounts) or v3 activation (with activationId+input)',
      {
        deploymentId: z.string().uuid().optional(),
        activationId: z.string().uuid().optional(),
        amounts: z.record(z.string()).optional(),
        input: z.record(z.unknown()).optional(),
        idempotencyKey: z.string().optional(),
      },
      async ({ deploymentId, activationId, amounts, input, idempotencyKey }) => {
        if (activationId) {
          const res = await client.invokeActivation(activationId, {
            input: input ?? {},
            idempotencyKey: idempotencyKey ?? `mcp-${Date.now()}`,
          });
          return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
        }
        if (deploymentId && amounts) {
          const res = await invokeWorkflowWithSigner(client, profile, secrets, deploymentId, amounts, idempotencyKey);
          return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
        }
        throw new Error('Provide either activationId (+ input) or deploymentId (+ amounts)');
      }
    );
  }

  if (hasScope('run:read') || hasScope('run:read:assigned')) {
    server.tool(
      'get_run',
      'Get current run status, action states, and transaction links',
      { runId: z.string().uuid() },
      async ({ runId }) => {
        const run = await client.getRun(runId);
        return { content: [{ type: 'text', text: JSON.stringify(run, null, 2) }] };
      }
    );
  }

  server.tool(
    'list_pending_tasks',
    'List pending tasks assigned to this agent',
    { kind: z.string().optional() },
    async ({ kind }) => {
      const tasks = await client.listTasks(kind);
      return { content: [{ type: 'text', text: JSON.stringify(tasks, null, 2) }] };
    }
  );

  server.tool(
    'claim_task',
    'Claim a pending task lease',
    { taskId: z.string().uuid() },
    async ({ taskId }) => {
      const env = await client.claimTask(taskId);
      return { content: [{ type: 'text', text: JSON.stringify(env, null, 2) }] };
    }
  );

  server.tool(
    'renew_task_lease',
    'Renew the lease for a claimed long-running interactive task',
    {
      taskId: z.string().uuid(),
      generation: z.number().int().positive(),
      attemptToken: z.string().min(1),
    },
    async ({ taskId, generation, attemptToken }) => {
      const res = await client.renewTask(taskId, generation, attemptToken);
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }
  );

  if (hasScope('task:complete/SIGN_INTENT')) {
    server.tool(
      'sign_intent',
      'Claim and sign an assigned SIGN_INTENT task with the local proposer signer',
      { taskId: z.string().uuid() },
      async ({ taskId }) => {
        const env = await client.claimTask(taskId);
        const res = await executeClaimedTask(client, profile, secrets, env);
        return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }
    );
  }

  if (hasScope('task:complete/EVALUATE_RISK')) {
    server.tool(
      'complete_risk_review',
      'Claim and submit an approve or deny risk decision for an assigned EVALUATE_RISK task',
      {
        taskId: z.string().uuid(),
        decision: z.enum(['approve', 'deny']),
        reason: z.string().min(1).max(500),
      },
      async ({ taskId, decision, reason }) => {
        const env = await client.claimTask(taskId);
        const res = await executeClaimedTask(client, profile, secrets, env, { decision, reason });
        return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }
    );
  }

  if (hasScope('task:complete/CREATE_NATIVE_REQUEST')) {
    server.tool(
      'submit_native_request',
      'Claim and submit a native Bloxchain executeWithTimeLock request for an approved intent',
      { taskId: z.string().uuid() },
      async ({ taskId }) => {
        const env = await client.claimTask(taskId);
        const res = await executeClaimedTask(client, profile, secrets, env);
        return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }
    );
  }

  if (hasScope('task:complete/EXECUTE_AGENT_TASK') || hasScope('task:complete/PROPOSE_ACTION')) {
    server.tool(
      'complete_agent_task',
      'Complete a general EXECUTE_AGENT_TASK or PROPOSE_ACTION task (uses existing lease if generation/attemptToken/inputHash provided, or claims first)',
      {
        taskId: z.string().uuid(),
        output: z.record(z.unknown()),
        generation: z.number().int().positive().optional(),
        attemptToken: z.string().min(1).optional(),
        inputHash: z.string().min(1).optional(),
      },
      async ({ taskId, output, generation, attemptToken, inputHash }) => {
        const lease =
          generation && attemptToken && inputHash
            ? { leaseGeneration: generation, attemptToken, inputHash }
            : await client.claimTask(taskId);
        const res = await client.completeTask(taskId, {
          generation: lease.leaseGeneration,
          attemptToken: lease.attemptToken,
          inputHash: lease.inputHash,
          result: output,
        });
        return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
      }
    );
  }

  server.tool(
    'report_task_failure',
    'Report a typed failure back to the workflow runtime (uses existing lease if generation/attemptToken provided, or claims first)',
    {
      taskId: z.string().uuid(),
      failureCode: z.string().min(1).max(64),
      message: z.string().min(1).max(500),
      generation: z.number().int().positive().optional(),
      attemptToken: z.string().min(1).optional(),
    },
    async ({ taskId, failureCode, message, generation, attemptToken }) => {
      const lease =
        generation && attemptToken
          ? { leaseGeneration: generation, attemptToken }
          : await client.claimTask(taskId);
      const res = await client.failTask(taskId, {
        generation: lease.leaseGeneration,
        attemptToken: lease.attemptToken,
        failureCode,
        message,
      });
      return { content: [{ type: 'text', text: JSON.stringify(res, null, 2) }] };
    }
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
}
