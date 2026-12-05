import type { CompilerDiagnostic, SourceAction } from '@writarc/policy-ir';

export interface AnalyzedGraph {
  orderedIds: string[];
  actionIndex: Record<string, number>;
  dependencyMasks: Record<string, bigint>;
  sortedRequires: Record<string, string[]>;
}

function asciiCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function analyzeGraph(
  actions: SourceAction[]
): { ok: true; graph: AnalyzedGraph } | { ok: false; diagnostics: CompilerDiagnostic[] } {
  const diagnostics: CompilerDiagnostic[] = [];
  const byId = new Map<string, SourceAction>();

  for (let i = 0; i < actions.length; i++) {
    const a = actions[i];
    if (byId.has(a.id)) {
      diagnostics.push({
        code: 'E_DUPLICATE_ACTION',
        severity: 'error',
        path: `actions[${i}].id`,
        actionId: a.id,
        message: `Duplicate action id "${a.id}"`,
        suggestedFix: 'Use unique case-sensitive ASCII action IDs.',
      });
    } else {
      byId.set(a.id, a);
    }
  }

  if (diagnostics.length > 0) {
    return { ok: false, diagnostics };
  }

  const indegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const sortedRequires: Record<string, string[]> = {};

  for (const a of actions) {
    indegree.set(a.id, 0);
    outgoing.set(a.id, []);
  }

  for (let i = 0; i < actions.length; i++) {
    const a = actions[i];
    const seenPreds = new Set<string>();
    for (let j = 0; j < a.requires.length; j++) {
      const pred = a.requires[j];
      if (pred === a.id) {
        diagnostics.push({
          code: 'E_SELF_EDGE',
          severity: 'error',
          path: `actions[${i}].requires[${j}]`,
          actionId: a.id,
          message: `Action "${a.id}" cannot require itself`,
        });
        continue;
      }
      if (!byId.has(pred)) {
        diagnostics.push({
          code: 'E_UNKNOWN_DEPENDENCY',
          severity: 'error',
          path: `actions[${i}].requires[${j}]`,
          actionId: a.id,
          message: `Action "${a.id}" references unknown dependency "${pred}"`,
        });
        continue;
      }
      if (seenPreds.has(pred)) {
        diagnostics.push({
          code: 'E_DUPLICATE_EDGE',
          severity: 'error',
          path: `actions[${i}].requires[${j}]`,
          actionId: a.id,
          message: `Duplicate dependency edge "${pred}" -> "${a.id}"`,
        });
        continue;
      }
      seenPreds.add(pred);
      outgoing.get(pred)!.push(a.id);
      indegree.set(a.id, (indegree.get(a.id) ?? 0) + 1);
    }
    sortedRequires[a.id] = Array.from(seenPreds).sort(asciiCompare);
  }

  if (diagnostics.length > 0) {
    return { ok: false, diagnostics };
  }

  const ready = actions
    .filter((a) => (indegree.get(a.id) ?? 0) === 0)
    .map((a) => a.id)
    .sort(asciiCompare);

  const orderedIds: string[] = [];
  while (ready.length > 0) {
    const id = ready.shift()!;
    orderedIds.push(id);
    const nexts = outgoing.get(id)!.slice().sort(asciiCompare);
    for (const v of nexts) {
      const deg = (indegree.get(v) ?? 0) - 1;
      indegree.set(v, deg);
      if (deg === 0) {
        ready.push(v);
        ready.sort(asciiCompare);
      }
    }
  }

  if (orderedIds.length !== actions.length) {
    return {
      ok: false,
      diagnostics: [
        {
          code: 'E_CYCLE',
          severity: 'error',
          path: 'actions',
          message: 'Dependency graph contains a cycle',
          suggestedFix: 'Remove circular dependencies so the action graph is a DAG.',
        },
      ],
    };
  }

  const actionIndex: Record<string, number> = {};
  for (let i = 0; i < orderedIds.length; i++) {
    actionIndex[orderedIds[i]] = i;
  }

  const dependencyMasks: Record<string, bigint> = {};
  for (const id of orderedIds) {
    let mask = 0n;
    for (const pred of sortedRequires[id]) {
      const predIdx = actionIndex[pred];
      mask |= (1n << BigInt(predIdx)) | dependencyMasks[pred];
    }
    dependencyMasks[id] = mask;
  }

  return {
    ok: true,
    graph: {
      orderedIds,
      actionIndex,
      dependencyMasks,
      sortedRequires,
    },
  };
}
