export type WorkflowSummary = {
  id: string;
  name: string;
  description?: string | null;
  isPublic?: boolean;
  updatedAt: string;
  draftSource?: { schemaVersion?: number; nodes?: { kind: string }[]; actions?: unknown[] };
  versions: { id: string }[];
};

export type RunSummary = {
  id: string;
  status: string;
  createdAt: string;
  version?: { workflow: { name: string; id: string } };
  deployment?: { version: { workflow: { name: string; id: string } } };
};

export function runWorkflow(run: RunSummary) {
  return run.version?.workflow ?? run.deployment?.version.workflow;
}

export const dateTime = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });

export function workflowKind(workflow: WorkflowSummary) {
  const graph = workflow.draftSource;
  if (graph?.schemaVersion !== 3) return graph?.actions?.length ? 'Protected' : 'Legacy';
  return graph.nodes?.some(({ kind }) => ['chain.protectedPayment', 'chain.governedCall'].includes(kind))
    ? 'Protected' : 'Ordinary';
}
