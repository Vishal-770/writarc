import type { ExecutionNode, ExecutionPlan, NormalizedIR } from '@writarc/policy-ir';

export function buildExecutionPlan(ir: NormalizedIR): ExecutionPlan {
  const nodes: ExecutionNode[] = [
    {
      nodeId: 'trigger.agent',
      kind: 'trigger.agent',
      dependsOn: [],
      actorRole: 'P_native',
    },
  ];
  const edges: Array<{ from: string; to: string }> = [];

  for (const action of ir.actions) {
    const predSettleNodes =
      action.requires.length === 0
        ? ['trigger.agent']
        : action.requires.map((predId) => `${predId}/chain.settle`);

    const prepareId = `${action.id}/intent.prepare`;
    const riskId = `${action.id}/agent.riskReview`;
    const appApprovalId = `${action.id}/approval.intent`;
    const requestId = `${action.id}/blox.request`;
    const nativeApprovalId = `${action.id}/approval.native`;
    const settleId = `${action.id}/chain.settle`;

    nodes.push(
      {
        nodeId: prepareId,
        kind: 'intent.prepare',
        actionId: action.id,
        actionIndex: action.index,
        dependsOn: predSettleNodes,
        actorRole: 'P_intent',
      },
      {
        nodeId: riskId,
        kind: 'agent.riskReview',
        actionId: action.id,
        actionIndex: action.index,
        dependsOn: [prepareId],
        actorRole: 'R',
      },
      {
        nodeId: appApprovalId,
        kind: 'approval.intent',
        actionId: action.id,
        actionIndex: action.index,
        dependsOn: [riskId],
        actorRole: 'H',
      },
      {
        nodeId: requestId,
        kind: 'blox.request',
        actionId: action.id,
        actionIndex: action.index,
        dependsOn: [appApprovalId],
        actorRole: 'P_native',
      },
      {
        nodeId: nativeApprovalId,
        kind: 'approval.native',
        actionId: action.id,
        actionIndex: action.index,
        dependsOn: [requestId],
        actorRole: 'H',
      },
      {
        nodeId: settleId,
        kind: 'chain.settle',
        actionId: action.id,
        actionIndex: action.index,
        dependsOn: [nativeApprovalId],
        actorRole: 'B',
      }
    );

    for (const pred of predSettleNodes) {
      edges.push({ from: pred, to: prepareId });
    }
    edges.push(
      { from: prepareId, to: riskId },
      { from: riskId, to: appApprovalId },
      { from: appApprovalId, to: requestId },
      { from: requestId, to: nativeApprovalId },
      { from: nativeApprovalId, to: settleId }
    );
  }

  return { nodes, edges };
}
