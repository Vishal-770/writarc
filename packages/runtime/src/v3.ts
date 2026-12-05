import {
  coerceTypedValue,
  evaluateTypedComparison,
  resolveBinding,
  resolveSafePath,
  validateRestrictedSchema,
  type Binding,
  type Json,
  type NodeOutcome,
} from '@writarc/policy-ir';

export type FrozenExecutionContext = {
  runId: string;
  versionId: string;
  graphHash: string;
  planHash: string;
  mode: 'LIVE' | 'TEST';
  initiatedBy: string;
  receivedAt: string;
  triggerInput: Json;
  upstreamOutputs: Record<string, Record<string, Json>>;
  incomingPorts?: Record<string, { state: string; payload: Json }>;
};

export interface V3NodeHandler<C = Json, O = Json> {
  kind: string;
  version: number;
  execute(ctx: FrozenExecutionContext, config: C): Promise<NodeOutcome<O>>;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

const manualTriggerHandler: V3NodeHandler<{
  inputSchema: Json;
  helpText?: string;
  defaultInput?: Json;
}> = {
  kind: 'trigger.manual',
  version: 1,
  async execute(ctx, config): Promise<NodeOutcome<Json>> {
    const check = validateRestrictedSchema(config.inputSchema, ctx.triggerInput);
    if (!check.ok) {
      return {
        state: 'failed',
        code: 'INVALID_INPUT',
        message: check.errors.join('; '),
        retryable: false,
      };
    }
    return {
      state: 'succeeded',
      output: {
        input: ctx.triggerInput,
        invocation: {
          kind: 'manual',
          runId: ctx.runId,
          initiatedBy: ctx.initiatedBy,
          receivedAt: ctx.receivedAt,
        },
      },
      activePorts: ['out'],
    };
  },
};

const agentTriggerHandler: V3NodeHandler<{
  allowedAgentIds?: string[];
  inputSchema: Json;
  defaultInput?: Json;
}> = {
  kind: 'trigger.agent',
  version: 1,
  async execute(ctx, config): Promise<NodeOutcome<Json>> {
    const check = validateRestrictedSchema(config.inputSchema, ctx.triggerInput);
    if (!check.ok) {
      return {
        state: 'failed',
        code: 'INPUT_SCHEMA_MISMATCH',
        message: check.errors.join('; '),
        retryable: false,
      };
    }
    return {
      state: 'succeeded',
      output: {
        input: ctx.triggerInput,
        invocation: {
          kind: 'agent',
          runId: ctx.runId,
          initiatedBy: ctx.initiatedBy,
          receivedAt: ctx.receivedAt,
        },
      },
      activePorts: ['out'],
    };
  },
};

const dataSetHandler: V3NodeHandler<{
  fields: Array<{
    targetKey: string;
    type: 'string' | 'uint' | 'decimal' | 'address' | 'boolean' | 'json';
    decimals?: number;
    valueBinding: Binding;
  }>;
}> = {
  kind: 'data.set',
  version: 1,
  async execute(ctx, config): Promise<NodeOutcome<Json>> {
    const result: Record<string, Json> = {};
    for (const field of config.fields) {
      if (FORBIDDEN_KEYS.has(field.targetKey)) {
        return {
          state: 'failed',
          code: 'FORBIDDEN_KEY',
          message: `Forbidden key "${field.targetKey}"`,
          retryable: false,
        };
      }
      if (Object.prototype.hasOwnProperty.call(result, field.targetKey)) {
        return {
          state: 'failed',
          code: 'DUPLICATE_TARGET_KEY',
          message: `Duplicate targetKey "${field.targetKey}"`,
          retryable: false,
        };
      }
      const resolved = resolveBinding(field.valueBinding, ctx.upstreamOutputs);
      if (!resolved.ok) {
        return {
          state: 'failed',
          code: resolved.code,
          message: resolved.message,
          retryable: false,
        };
      }
      const coerced = coerceTypedValue(resolved.value, field.type, field.decimals ?? 6);
      if (!coerced.ok) {
        return {
          state: 'failed',
          code: 'TYPE_CONVERSION_FAILED',
          message: `Field "${field.targetKey}": ${coerced.message}`,
          retryable: false,
        };
      }
      result[field.targetKey] = coerced.value;
    }
    return {
      state: 'succeeded',
      output: result,
      activePorts: ['out'],
    };
  },
};

const dataOutputHandler: V3NodeHandler<{
  fields: Array<{
    targetKey: string;
    valueBinding: Binding;
  }>;
  outputSchema?: Json;
}> = {
  kind: 'data.output',
  version: 1,
  async execute(ctx, config): Promise<NodeOutcome<Json>> {
    const result: Record<string, Json> = {};
    for (const field of config.fields) {
      if (FORBIDDEN_KEYS.has(field.targetKey)) {
        return {
          state: 'failed',
          code: 'FORBIDDEN_KEY',
          message: `Forbidden key "${field.targetKey}"`,
          retryable: false,
        };
      }
      const resolved = resolveBinding(field.valueBinding, ctx.upstreamOutputs);
      if (!resolved.ok) {
        return {
          state: 'failed',
          code: resolved.code,
          message: resolved.message,
          retryable: false,
        };
      }
      result[field.targetKey] = resolved.value;
    }
    if (config.outputSchema) {
      const check = validateRestrictedSchema(config.outputSchema, result);
      if (!check.ok) {
        return {
          state: 'failed',
          code: 'OUTPUT_SCHEMA_MISMATCH',
          message: check.errors.join('; '),
          retryable: false,
        };
      }
    }
    return {
      state: 'succeeded',
      output: result,
      activePorts: [],
    };
  },
};

const blockchainEventTriggerHandler: V3NodeHandler<Record<string, any>> = {
  kind: 'trigger.blockchainEvent',
  version: 1,
  async execute(ctx) {
    return {
      state: 'succeeded',
      output: ctx.triggerInput,
      activePorts: ['out'],
    };
  },
};

const dataFilterHandler: V3NodeHandler<{
  arrayBinding: Binding;
  path?: string[];
  op: 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte' | 'exists' | 'contains';
  valueType: 'string' | 'uint' | 'boolean';
  compareValue?: string;
  maxResults?: number;
}> = {
  kind: 'data.filter',
  version: 1,
  async execute(ctx, config): Promise<NodeOutcome<Json>> {
    const arrRes = resolveBinding(config.arrayBinding, ctx.upstreamOutputs);
    if (!arrRes.ok) {
      return { state: 'failed', code: arrRes.code, message: arrRes.message, retryable: false };
    }
    if (!Array.isArray(arrRes.value)) {
      return { state: 'failed', code: 'INVALID_ARRAY', message: 'Expected array input', retryable: false };
    }
    const maxResults = Math.min(config.maxResults ?? 100, 1000);
    const items: Json[] = [];
    for (const elem of arrRes.value) {
      const valRes =
        config.path && config.path.length > 0
          ? resolveSafePath(elem, config.path)
          : { found: true as const, value: elem };
      const leftVal = valRes.found ? valRes.value : undefined;
      const cmp = evaluateTypedComparison(leftVal, config.op, config.compareValue ?? '', config.valueType);
      if (!cmp.ok) {
        return { state: 'failed', code: 'FILTER_EVAL_ERROR', message: cmp.message, retryable: false };
      }
      if (cmp.result) {
        items.push(elem);
        if (items.length >= maxResults) break;
      }
    }
    return {
      state: 'succeeded',
      output: { items, matchedCount: items.length, inputCount: arrRes.value.length },
      activePorts: ['out'],
    };
  },
};

const logicIfHandler: V3NodeHandler<{
  left: Binding;
  op: 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte' | 'exists';
  right?: Binding;
  valueType: 'string' | 'uint' | 'boolean';
}> = {
  kind: 'logic.if',
  version: 1,
  async execute(ctx, config): Promise<NodeOutcome<Json>> {
    const leftRes = resolveBinding(config.left, ctx.upstreamOutputs);
    if (!leftRes.ok && config.op !== 'exists') {
      return { state: 'failed', code: leftRes.code, message: leftRes.message, retryable: false };
    }
    const leftVal = leftRes.ok ? leftRes.value : undefined;
    let rightVal: Json = '';
    if (config.op !== 'exists' && config.right) {
      const rightRes = resolveBinding(config.right, ctx.upstreamOutputs);
      if (!rightRes.ok) {
        return { state: 'failed', code: rightRes.code, message: rightRes.message, retryable: false };
      }
      rightVal = rightRes.value;
    }
    const cmp = evaluateTypedComparison(leftVal, config.op, rightVal, config.valueType);
    if (!cmp.ok) {
      return { state: 'failed', code: 'IF_EVAL_ERROR', message: cmp.message, retryable: false };
    }
    return {
      state: 'succeeded',
      output: { input: ctx.upstreamOutputs, decision: cmp.result },
      activePorts: [cmp.result ? 'true' : 'false'],
    };
  },
};

const logicSwitchHandler: V3NodeHandler<{
  valueBinding: Binding;
  cases: Array<{ id: string; label: string; value: string }>;
}> = {
  kind: 'logic.switch',
  version: 1,
  async execute(ctx, config): Promise<NodeOutcome<Json>> {
    const valRes = resolveBinding(config.valueBinding, ctx.upstreamOutputs);
    if (!valRes.ok) {
      return { state: 'failed', code: valRes.code, message: valRes.message, retryable: false };
    }
    const strVal = String(valRes.value ?? '');
    const matched = (config.cases ?? []).find((c) => c.value === strVal);
    return {
      state: 'succeeded',
      output: { value: valRes.value, selectedCase: matched ? matched.label : 'default' },
      activePorts: [matched ? matched.id : 'default'],
    };
  },
};

const dataMergeHandler: V3NodeHandler<{ mode: 'wait-all' | 'selected-branch' }> = {
  kind: 'data.merge',
  version: 1,
  async execute(ctx, config): Promise<NodeOutcome<Json>> {
    const ports = ctx.incomingPorts ?? {};
    const activeEntries = Object.entries(ports).filter(([, v]) => v.state === 'ACTIVE');
    if (config.mode === 'selected-branch') {
      if (activeEntries.length !== 1) {
        return {
          state: 'failed',
          code: 'AMBIGUOUS_MERGE_JOIN',
          message: `selected-branch merge expected 1 active branch, found ${activeEntries.length}`,
          retryable: false,
        };
      }
      const [selectedPort, info] = activeEntries[0];
      return {
        state: 'succeeded',
        output: { selectedPort, value: info.payload },
        activePorts: ['out'],
      };
    }
    const inputs: Record<string, Json> = {};
    for (const [p, info] of activeEntries) {
      inputs[p] = info.payload;
    }
    return {
      state: 'succeeded',
      output: { inputs },
      activePorts: ['out'],
    };
  },
};

const flowStopHandler: V3NodeHandler<{
  scope: 'branch' | 'run';
  result: 'stopped' | 'failed';
  reason?: string;
}> = {
  kind: 'flow.stop',
  version: 1,
  async execute(_ctx, config) {
    if (config.result === 'failed') {
      return {
        state: 'failed',
        code: 'FLOW_STOP_FAILED',
        message: config.reason ?? 'Stopped with failure',
        retryable: false,
      };
    }
    return {
      state: 'succeeded',
      output: { stopped: true, scope: config.scope, reason: config.reason ?? 'Stopped' },
      activePorts: [],
    };
  },
};

const HANDLERS: V3NodeHandler<any, any>[] = [
  manualTriggerHandler,
  agentTriggerHandler,
  blockchainEventTriggerHandler,
  dataSetHandler,
  dataFilterHandler,
  dataOutputHandler,
  logicIfHandler,
  logicSwitchHandler,
  dataMergeHandler,
  flowStopHandler,
];

export function getV3NodeHandler(kind: string, version = 1): V3NodeHandler<any, any> | undefined {
  return HANDLERS.find((h) => h.kind === kind && h.version === version);
}
