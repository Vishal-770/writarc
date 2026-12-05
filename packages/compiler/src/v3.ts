import { keccak256, stringToHex } from 'viem';
import { compile } from './index.js';
import {
  getEffectiveOutputs,
  getNodeDefinition,
  graphSchema,
  validateRestrictedSchema,
  type Binding,
  type CompiledGraphNode,
  type CompiledGraphPlan,
  type Graph,
  type GraphCompilationResult,
  type GraphCompilerDiagnostic,
  type GraphEdge,
  type GraphNode,
  type Json,
} from '@writarc/policy-ir';

export const V3_COMPILER_VERSION = '0.3.0';

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function canonicalizeJson(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeJson);
  }
  const rec = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(rec).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    sorted[key] = canonicalizeJson(rec[key]);
  }
  return sorted;
}

export function stableStringify(value: unknown): string {
  return JSON.stringify(canonicalizeJson(value));
}

function collectNodeBindings(node: GraphNode): Array<{ fieldPath: string; binding: Binding }> {
  const out: Array<{ fieldPath: string; binding: Binding }> = [];
  for (const [k, b] of Object.entries(node.bindings ?? {})) {
    out.push({ fieldPath: `bindings.${k}`, binding: b });
  }
  if (node.config && typeof node.config === 'object' && !Array.isArray(node.config)) {
    const cfg = node.config as Record<string, unknown>;
    if ((node.kind === 'data.set' || node.kind === 'data.output') && Array.isArray(cfg.fields)) {
      cfg.fields.forEach((f, idx) => {
        if (f && typeof f === 'object' && 'valueBinding' in f) {
          out.push({
            fieldPath: `config.fields[${idx}].valueBinding`,
            binding: (f as { valueBinding: Binding }).valueBinding,
          });
        }
      });
    }
    if (node.kind === 'data.filter' && cfg.arrayBinding) {
      out.push({ fieldPath: 'config.arrayBinding', binding: cfg.arrayBinding as Binding });
    }
    if (node.kind === 'logic.if') {
      if (cfg.left) out.push({ fieldPath: 'config.left', binding: cfg.left as Binding });
      if (cfg.right) out.push({ fieldPath: 'config.right', binding: cfg.right as Binding });
    }
    if (node.kind === 'logic.switch' && cfg.valueBinding) {
      out.push({ fieldPath: 'config.valueBinding', binding: cfg.valueBinding as Binding });
    }
    if (node.kind === 'chain.balance' && cfg.addressBinding) {
      out.push({ fieldPath: 'config.addressBinding', binding: cfg.addressBinding as Binding });
    }
    if (node.kind === 'notify.email' && cfg.messageBinding) {
      out.push({ fieldPath: 'config.messageBinding', binding: cfg.messageBinding as Binding });
    }
    if ((node.kind === 'chain.read' || node.kind === 'chain.simulate') && Array.isArray(cfg.args)) {
      cfg.args.forEach((a, idx) => {
        if (a && typeof a === 'object' && 'kind' in a) {
          out.push({ fieldPath: `config.args[${idx}]`, binding: a as Binding });
        }
      });
    }
    if (node.kind === 'chain.protectedPayment' && cfg.amountBinding) {
      out.push({ fieldPath: 'config.amountBinding', binding: cfg.amountBinding as Binding });
    }
  }
  return out;
}

export function compileGraph(
  input: unknown,
  options: { chainId?: number } = {}
): GraphCompilationResult {
  const parsed = graphSchema.safeParse(input);
  if (!parsed.success) {
    const diagnostics: GraphCompilerDiagnostic[] = parsed.error.issues.map((issue) => ({
      severity: 'error',
      code: 'INVALID_GRAPH_SCHEMA',
      fieldPath: issue.path.join('.'),
      message: issue.message,
    }));
    return { ok: false, diagnostics };
  }

  const graph = parsed.data as Graph;
  const diagnostics: GraphCompilerDiagnostic[] = [];

  if (graph.financial && graph.customCall) {
    diagnostics.push({
      severity: 'error',
      code: 'MIXED_PROTECTED_PROFILES',
      message: 'A workflow cannot mix financial payment and customCall headers.',
    });
  }

  // 1. Index nodes & detect duplicates / unknown / unimplemented kinds
  const nodeMap = new Map<string, GraphNode>();
  const triggers: GraphNode[] = [];
  let protectedCount = 0;

  for (const node of graph.nodes) {
    if (nodeMap.has(node.id)) {
      diagnostics.push({
        severity: 'error',
        code: 'DUPLICATE_NODE_ID',
        nodeId: node.id,
        message: `Duplicate node ID "${node.id}"`,
      });
      continue;
    }
    nodeMap.set(node.id, node);

    const def = getNodeDefinition(node.kind, node.version);
    if (!def) {
      diagnostics.push({
        severity: 'error',
        code: 'UNKNOWN_NODE_KIND',
        nodeId: node.id,
        message: `Unknown node kind "${node.kind}" (v${node.version})`,
      });
      continue;
    }
    if (!def.implemented) {
      diagnostics.push({
        severity: 'error',
        code: 'NODE_UNAVAILABLE',
        nodeId: node.id,
        message: `Node "${def.title}" (${node.kind}) is not yet enabled: ${def.unavailableReason ?? 'unavailable'}`,
      });
      continue;
    }

    if (def.effect === 'trigger') triggers.push(node);
    if (def.effect === 'protected-write') protectedCount += 1;

    if (node.settings.onError === 'error-port' && def.allowedErrorMode !== 'error-port') {
      diagnostics.push({
        severity: 'error',
        code: 'INVALID_ERROR_MODE',
        nodeId: node.id,
        fieldPath: 'settings.onError',
        message: `Node "${node.kind}" does not support error-port mode`,
      });
    }

    const cfgCheck = validateRestrictedSchema(def.configSchema.schema, node.config);
    if (!cfgCheck.ok) {
      for (const err of cfgCheck.errors) {
        diagnostics.push({
          severity: 'error',
          code: 'INVALID_NODE_CONFIG',
          nodeId: node.id,
          fieldPath: 'config',
          message: err,
        });
      }
    }

    // Validate data.set / data.output target keys
    if (
      (node.kind === 'data.set' || node.kind === 'data.output') &&
      node.config &&
      typeof node.config === 'object' &&
      !Array.isArray(node.config)
    ) {
      const fields = (node.config as Record<string, unknown>).fields;
      if (Array.isArray(fields)) {
        const seenKeys = new Set<string>();
        fields.forEach((f, idx) => {
          if (f && typeof f === 'object' && 'targetKey' in f) {
            const key = String((f as { targetKey: unknown }).targetKey);
            if (FORBIDDEN_KEYS.has(key)) {
              diagnostics.push({
                severity: 'error',
                code: 'FORBIDDEN_KEY',
                nodeId: node.id,
                fieldPath: `config.fields[${idx}].targetKey`,
                message: `Forbidden key "${key}"`,
              });
            }
            if (seenKeys.has(key)) {
              diagnostics.push({
                severity: 'error',
                code: 'DUPLICATE_TARGET_KEY',
                nodeId: node.id,
                fieldPath: `config.fields[${idx}].targetKey`,
                message: `Duplicate targetKey "${key}"`,
              });
            }
            seenKeys.add(key);
          }
        });
      }
    }

    if (node.kind === 'trigger.manual') {
      const inputSchema = (node.config as Record<string, unknown>).inputSchema;
      const schemaCheck = validateRestrictedSchema(
        { type: 'object' },
        inputSchema
      );
      if (!schemaCheck.ok) {
        diagnostics.push({
          severity: 'error',
          code: 'INVALID_TRIGGER_SCHEMA',
          nodeId: node.id,
          fieldPath: 'config.inputSchema',
          message: schemaCheck.errors.join('; '),
        });
      }
    }
  }

  if (triggers.length !== 1) {
    diagnostics.push({
      severity: 'error',
      code: 'INVALID_TRIGGER_COUNT',
      message: `Graph must contain exactly 1 trigger node (found ${triggers.length})`,
    });
  }
  if (protectedCount > 4) {
    diagnostics.push({
      severity: 'error',
      code: 'TOO_MANY_PROTECTED_ACTIONS',
      message: `Maximum 4 protected actions supported (found ${protectedCount})`,
    });
  }

  // 2. Validate edges, ports, and cardinality
  const edgeIds = new Set<string>();
  const edgeSignatures = new Set<string>();
  const outgoing = new Map<string, GraphEdge[]>();
  const incoming = new Map<string, GraphEdge[]>();
  const inPortCount = new Map<string, number>();
  const outPortCount = new Map<string, number>();

  for (const id of nodeMap.keys()) {
    outgoing.set(id, []);
    incoming.set(id, []);
  }

  for (const edge of graph.edges) {
    if (edgeIds.has(edge.id)) {
      diagnostics.push({
        severity: 'error',
        code: 'DUPLICATE_EDGE_ID',
        edgeId: edge.id,
        message: `Duplicate edge ID "${edge.id}"`,
      });
      continue;
    }
    edgeIds.add(edge.id);

    if (edge.from === edge.to) {
      diagnostics.push({
        severity: 'error',
        code: 'SELF_EDGE',
        edgeId: edge.id,
        nodeId: edge.from,
        message: `Self-edge on node "${edge.from}" is not allowed`,
      });
      continue;
    }

    const sig = `${edge.from}:${edge.fromPort}->${edge.to}:${edge.toPort}`;
    if (edgeSignatures.has(sig)) {
      diagnostics.push({
        severity: 'error',
        code: 'DUPLICATE_EDGE',
        edgeId: edge.id,
        message: `Duplicate connection ${sig}`,
      });
      continue;
    }
    edgeSignatures.add(sig);

    const fromNode = nodeMap.get(edge.from);
    const toNode = nodeMap.get(edge.to);
    if (!fromNode || !toNode) {
      diagnostics.push({
        severity: 'error',
        code: 'UNKNOWN_EDGE_ENDPOINT',
        edgeId: edge.id,
        message: `Edge "${edge.id}" references unknown node`,
      });
      continue;
    }

    const fromDef = getNodeDefinition(fromNode.kind, fromNode.version);
    const toDef = getNodeDefinition(toNode.kind, toNode.version);
    if (fromDef && toDef) {
      if (toDef.effect === 'trigger') {
        diagnostics.push({
          severity: 'error',
          code: 'TRIGGER_INCOMING_EDGE',
          edgeId: edge.id,
          nodeId: toNode.id,
          message: 'Trigger nodes cannot have incoming edges',
        });
      }
      const dynamicOutputs = getEffectiveOutputs(fromNode, fromDef);
      const fromPort = dynamicOutputs.find((p) => p.id === edge.fromPort);
      if (!fromPort) {
        diagnostics.push({
          severity: 'error',
          code: 'INVALID_OUTPUT_PORT',
          edgeId: edge.id,
          nodeId: fromNode.id,
          message: `Node "${fromNode.id}" has no output port "${edge.fromPort}"`,
        });
      } else {
        const key = `${edge.from}:${edge.fromPort}`;
        const nextCount = (outPortCount.get(key) ?? 0) + 1;
        outPortCount.set(key, nextCount);
        if (nextCount > fromPort.maxConnections) {
          diagnostics.push({
            severity: 'error',
            code: 'OUTPUT_PORT_CAPACITY',
            edgeId: edge.id,
            nodeId: fromNode.id,
            message: `Output port ${key} exceeds maxConnections (${fromPort.maxConnections})`,
          });
        }
      }

      const toPort = toDef.inputs.find((p) => p.id === edge.toPort);
      if (!toPort) {
        diagnostics.push({
          severity: 'error',
          code: 'INVALID_INPUT_PORT',
          edgeId: edge.id,
          nodeId: toNode.id,
          message: `Node "${toNode.id}" has no input port "${edge.toPort}"`,
        });
      } else {
        const key = `${edge.to}:${edge.toPort}`;
        const nextCount = (inPortCount.get(key) ?? 0) + 1;
        inPortCount.set(key, nextCount);
        if (nextCount > toPort.maxConnections) {
          diagnostics.push({
            severity: 'error',
            code: 'INPUT_PORT_CAPACITY',
            edgeId: edge.id,
            nodeId: toNode.id,
            message: `Input port ${key} exceeds maxConnections (${toPort.maxConnections})`,
          });
        }
      }
    }

    outgoing.get(edge.from)?.push(edge);
    incoming.get(edge.to)?.push(edge);
  }

  // Check required input ports
  for (const node of nodeMap.values()) {
    const def = getNodeDefinition(node.kind, node.version);
    if (!def) continue;
    for (const port of def.inputs) {
      if (port.required && (inPortCount.get(`${node.id}:${port.id}`) ?? 0) === 0) {
        diagnostics.push({
          severity: 'error',
          code: 'UNCONNECTED_REQUIRED_PORT',
          nodeId: node.id,
          message: `Required input port "${port.id}" on "${node.id}" is not connected`,
        });
      }
    }
    if (node.kind === 'data.merge') {
      const inc = incoming.get(node.id) ?? [];
      if (inc.length < 2) {
        diagnostics.push({
          severity: 'error',
          code: 'MERGE_INSUFFICIENT_INPUTS',
          nodeId: node.id,
          message: `Merge node "${node.id}" requires at least 2 incoming edges`,
        });
      } else if ((node.config as any)?.mode === 'wait-all') {
        // Check if two incoming edges come directly or exclusively from different ports of the same IF/Switch
        const branchRoots = new Map<string, Set<string>>();
        for (const edge of inc) {
          const src = nodeMap.get(edge.from);
          if (src && (src.kind === 'logic.if' || src.kind === 'logic.switch')) {
            if (!branchRoots.has(src.id)) branchRoots.set(src.id, new Set());
            branchRoots.get(src.id)!.add(edge.fromPort);
          }
        }
        for (const [srcId, ports] of branchRoots.entries()) {
          if (ports.size > 1) {
            diagnostics.push({
              severity: 'error',
              code: 'AMBIGUOUS_MERGE_WAIT_ALL',
              nodeId: node.id,
              message: `Cannot attach mutually exclusive branches from "${srcId}" to wait-all merge "${node.id}"; use selected-branch mode`,
            });
          }
        }
      }
    }
  }

  if (diagnostics.some((d) => d.severity === 'error')) {
    return { ok: false, diagnostics };
  }

  // 3. Topological sort (Kahn's algorithm with deterministic ID tie-break) + reachability
  const inDegree = new Map<string, number>();
  for (const id of nodeMap.keys()) {
    inDegree.set(id, (incoming.get(id) ?? []).length);
  }
  const queue = Array.from(nodeMap.keys())
    .filter((id) => (inDegree.get(id) ?? 0) === 0)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const topologicalOrder: string[] = [];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    topologicalOrder.push(curr);
    for (const edge of outgoing.get(curr) ?? []) {
      const nextDeg = (inDegree.get(edge.to) ?? 0) - 1;
      inDegree.set(edge.to, nextDeg);
      if (nextDeg === 0) {
        queue.push(edge.to);
        queue.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      }
    }
  }

  if (topologicalOrder.length !== nodeMap.size) {
    diagnostics.push({
      severity: 'error',
      code: 'CYCLE_DETECTED',
      message: 'Workflow graph contains a cycle; only DAGs are supported.',
    });
    return { ok: false, diagnostics };
  }

  const triggerNode = triggers[0];
  const reachable = new Set<string>([triggerNode.id]);
  const ancestors = new Map<string, Set<string>>();
  for (const id of topologicalOrder) {
    ancestors.set(id, new Set());
  }

  for (const id of topologicalOrder) {
    if (!reachable.has(id)) {
      diagnostics.push({
        severity: 'error',
        code: 'ORPHAN_NODE',
        nodeId: id,
        message: `Node "${id}" is not reachable from trigger "${triggerNode.id}"`,
      });
      continue;
    }
    for (const edge of outgoing.get(id) ?? []) {
      reachable.add(edge.to);
      const targetAnc = ancestors.get(edge.to)!;
      targetAnc.add(id);
      for (const a of ancestors.get(id) ?? []) {
        targetAnc.add(a);
      }
    }
  }

  // 4. Validate all data bindings, linkedPaymentNodeId, and transitive branch merges
  const pathTags = new Map<string, Map<string, Set<string>>>();
  for (const id of topologicalOrder) {
    pathTags.set(id, new Map());
  }
  for (const id of topologicalOrder) {
    const node = nodeMap.get(id)!;
    const nodeTags = pathTags.get(id)!;
    const isExclusiveSplit = node.kind === 'logic.if' || node.kind === 'logic.switch';
    for (const edge of outgoing.get(id) ?? []) {
      const targetTags = pathTags.get(edge.to)!;
      for (const [splitId, portSet] of nodeTags.entries()) {
        if (!targetTags.has(splitId)) targetTags.set(splitId, new Set());
        for (const p of portSet) targetTags.get(splitId)!.add(p);
      }
      if (isExclusiveSplit) {
        if (!targetTags.has(id)) targetTags.set(id, new Set());
        targetTags.get(id)!.add(edge.fromPort);
      }
    }
  }

  for (const node of nodeMap.values()) {
    if (node.kind === 'data.merge' && (node.config as any)?.mode === 'wait-all') {
      const inc = incoming.get(node.id) ?? [];
      const splitPorts = new Map<string, Set<string>>();
      for (const edge of inc) {
        const src = nodeMap.get(edge.from);
        if (src && (src.kind === 'logic.if' || src.kind === 'logic.switch')) {
          if (!splitPorts.has(src.id)) splitPorts.set(src.id, new Set());
          splitPorts.get(src.id)!.add(edge.fromPort);
        }
        const srcTags = pathTags.get(edge.from);
        if (srcTags) {
          for (const [splitId, ports] of srcTags.entries()) {
            if (!splitPorts.has(splitId)) splitPorts.set(splitId, new Set());
            for (const p of ports) splitPorts.get(splitId)!.add(p);
          }
        }
      }
      for (const [splitId, ports] of splitPorts.entries()) {
        if (ports.size > 1) {
          diagnostics.push({
            severity: 'error',
            code: 'AMBIGUOUS_MERGE_WAIT_ALL',
            nodeId: node.id,
            message: `Cannot attach mutually exclusive branches from "${splitId}" to wait-all merge "${node.id}"; use selected-branch mode`,
          });
        }
      }
    }

    if (node.kind === 'agent.propose' && (node.config as any)?.linkedPaymentNodeId) {
      const targetId = String((node.config as any).linkedPaymentNodeId);
      const targetNode = nodeMap.get(targetId);
      if (!targetNode || targetNode.kind !== 'chain.protectedPayment') {
        diagnostics.push({
          severity: 'error',
          code: 'INVALID_LINKED_PAYMENT',
          nodeId: node.id,
          fieldPath: 'config.linkedPaymentNodeId',
          message: `linkedPaymentNodeId "${targetId}" must reference a chain.protectedPayment node`,
        });
      } else if (!(ancestors.get(targetId)?.has(node.id) ?? false)) {
        diagnostics.push({
          severity: 'error',
          code: 'NON_DOWNSTREAM_LINKED_PAYMENT',
          nodeId: node.id,
          fieldPath: 'config.linkedPaymentNodeId',
          message: `linkedPaymentNodeId "${targetId}" must be downstream of "${node.id}"`,
        });
      }
    }

    const nodeAncestors = ancestors.get(node.id) ?? new Set<string>();
    for (const { fieldPath, binding } of collectNodeBindings(node)) {
      if (!binding || typeof binding !== 'object') {
        diagnostics.push({
          severity: 'error',
          code: 'INVALID_BINDING',
          nodeId: node.id,
          fieldPath,
          message: 'Binding must be an object',
        });
        continue;
      }
      if (binding.kind === 'ref') {
        for (const seg of binding.path) {
          if (FORBIDDEN_KEYS.has(seg)) {
            diagnostics.push({
              severity: 'error',
              code: 'FORBIDDEN_BINDING_PATH',
              nodeId: node.id,
              fieldPath,
              message: `Forbidden prototype key "${seg}" in binding path`,
            });
          }
        }
        const srcNode = nodeMap.get(binding.nodeId);
        if (!srcNode) {
          diagnostics.push({
            severity: 'error',
            code: 'UNKNOWN_BINDING_SOURCE',
            nodeId: node.id,
            fieldPath,
            message: `Binding references unknown node "${binding.nodeId}"`,
          });
          continue;
        }
        if (!nodeAncestors.has(binding.nodeId)) {
          diagnostics.push({
            severity: 'error',
            code: 'NON_ANCESTOR_BINDING',
            nodeId: node.id,
            fieldPath,
            message: `Binding references "${binding.nodeId}", which is not an upstream ancestor of "${node.id}"`,
          });
          continue;
        }
        const srcDef = getNodeDefinition(srcNode.kind, srcNode.version);
        const srcOutputs = srcDef ? getEffectiveOutputs(srcNode, srcDef) : [];
        if (!srcOutputs.some((p) => p.id === binding.port)) {
          diagnostics.push({
            severity: 'error',
            code: 'UNKNOWN_BINDING_PORT',
            nodeId: node.id,
            fieldPath,
            message: `Node "${binding.nodeId}" has no output port "${binding.port}"`,
          });
        }
      }
    }
  }

  if (diagnostics.some((d) => d.severity === 'error')) {
    return { ok: false, diagnostics };
  }

  // 5. Build deterministic normalized graph & execution plan (exclude UI layout)
  const sortedNodes = [...graph.nodes]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((n) => ({
      ...n,
      config: canonicalizeJson(n.config) as Json,
      bindings: canonicalizeJson(n.bindings) as Record<string, Binding>,
    }));

  const sortedEdges = [...graph.edges].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  );

  const normalizedGraph: Graph = {
    schemaVersion: 3,
    name: graph.name,
    nodes: sortedNodes,
    edges: sortedEdges,
    ...(graph.financial ? { financial: graph.financial } : {}),
    ...(graph.customCall ? { customCall: graph.customCall } : {}),
  };

  const compiledNodes: CompiledGraphNode[] = topologicalOrder.map((id) => {
    const node = nodeMap.get(id)!;
    const def = getNodeDefinition(node.kind, node.version)!;
    const deps = Array.from(
      new Set((incoming.get(id) ?? []).map((e) => e.from))
    ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const reqAnc = Array.from(ancestors.get(id) ?? []).sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0
    );
    return {
      id: node.id,
      kind: node.kind,
      version: node.version,
      effect: def.effect,
      config: canonicalizeJson(node.config) as Json,
      bindings: canonicalizeJson(node.bindings) as Record<string, Binding>,
      settings: node.settings,
      dependencies: deps,
      requiredAncestors: reqAnc,
    };
  });

  const executionPlan: CompiledGraphPlan = {
    schemaVersion: 3,
    compilerVersion: V3_COMPILER_VERSION,
    name: graph.name,
    triggerNodeId: triggerNode.id,
    triggerKind: triggerNode.kind,
    protectedProfile: graph.financial
      ? 'FINANCIAL_V1'
      : graph.customCall
        ? 'CUSTOM_GATE'
        : 'NONE',
    topologicalOrder,
    nodes: compiledNodes,
    edges: sortedEdges,
  };

  const graphHash = keccak256(stringToHex(stableStringify(normalizedGraph)));
  const planHash = keccak256(stringToHex(stableStringify(executionPlan)));

  // Lower chain.protectedPayment nodes to unchanged v1 financial policy when present
  const paymentNodes = compiledNodes.filter((n) => n.kind === 'chain.protectedPayment');
  let financialPolicyHash: `0x${string}` | null = null;
  let financialPolicy: unknown = undefined;
  let financialPolicyAbiHex: `0x${string}` | null = null;
  let financialManifest: unknown = undefined;

  if (paymentNodes.length > 0 && !graph.financial) {
    diagnostics.push({
      severity: 'error',
      code: 'MISSING_FINANCIAL_HEADER',
      message: 'Workflow contains chain.protectedPayment node(s) but no graph.financial header',
    });
    return { ok: false, diagnostics };
  }
  if (graph.financial && paymentNodes.length === 0) {
    diagnostics.push({
      severity: 'error',
      code: 'MISSING_PAYMENT_NODE',
      message: 'Workflow defines graph.financial header but has no chain.protectedPayment node',
    });
    return { ok: false, diagnostics };
  }
  if (graph.financial && paymentNodes.length > 0) {
    for (const pn of paymentNodes) {
      const tags = pathTags.get(pn.id);
      if (tags && tags.size > 0) {
        diagnostics.push({
          severity: 'error',
          code: 'UNSUPPORTED_CONDITIONAL_PROTECTED_PATH',
          nodeId: pn.id,
          message:
            `Protected payment "${pn.id}" lies inside a conditional IF/Switch branch. ` +
            'WorkflowVault enforces unconditional dependency masks on-chain; move conditional checks upstream of all protected payments or into a single branch-free sequence.',
        });
      }
    }
    if (diagnostics.some((d) => d.severity === 'error')) {
      return { ok: false, diagnostics };
    }

    const fin = graph.financial;
    const paymentById = new Map(paymentNodes.map((pn) => [pn.id, pn]));
    const v1Actions = paymentNodes.map((pn) => {
      const cfg = pn.config as Record<string, any>;
      const reqIds = pn.requiredAncestors
        .filter((aid) => paymentById.has(aid))
        .map((aid) => String((paymentById.get(aid)!.config as any).actionId));
      return {
        id: String(cfg.actionId),
        recipient: String(cfg.recipient),
        maxAmount: String(cfg.maxAmountBaseUnits),
        requires: Array.from(new Set(reqIds)).sort(),
      };
    });

    const v1Res = compile({
      schemaVersion: 1,
      chainId: options.chainId ?? 84532,
      account: fin.account,
      token: fin.token,
      actors: {
        requester: fin.nativeRequester ?? fin.proposer,
        proposer: { address: fin.proposer, scheme: fin.signerScheme },
        reviewer: fin.riskReviewer,
        approver: fin.humanApprover,
      },
      totalBudget: fin.globalCapBaseUnits,
      expiry: String(fin.expiryUnix),
      actions: v1Actions,
    });

    if (!v1Res.ok) {
      return {
        ok: false,
        diagnostics: v1Res.diagnostics.map((d) => ({
          severity: d.severity,
          code: d.code,
          message: d.message,
          fieldPath: d.path,
        })),
      };
    }

    financialPolicyHash = v1Res.value.policyHash;
    financialPolicy = v1Res.value.canonicalPolicy;
    financialPolicyAbiHex = v1Res.value.policyAbiHex;
    financialManifest = v1Res.value.permissionManifest;
    executionPlan.protectedProfile = 'FINANCIAL_V1';
  }

  const explainLines = [
    `# Writarc V3 Graph Compilation Report`,
    `- Compiler: ${V3_COMPILER_VERSION}`,
    `- Workflow: ${graph.name}`,
    `- Protected Profile: ${executionPlan.protectedProfile}`,
    `- Trigger: ${triggerNode.id} (${triggerNode.kind})`,
    `- Nodes (${compiledNodes.length}): ${topologicalOrder.join(' -> ')}`,
    `- Graph Hash: ${graphHash}`,
    `- Plan Hash: ${planHash}`,
    ...(financialPolicyHash ? [`- Financial Policy Hash (v1): ${financialPolicyHash}`] : []),
  ];

  return {
    ok: true,
    value: {
      compilerVersion: V3_COMPILER_VERSION,
      normalizedGraph,
      executionPlan,
      graphHash,
      planHash,
      protectedProfile: executionPlan.protectedProfile,
      diagnostics,
      explainReport: explainLines.join('\n'),
      financialPolicyHash,
      financialPolicy,
      financialPolicyAbiHex,
      financialManifest,
    },
  };
}
