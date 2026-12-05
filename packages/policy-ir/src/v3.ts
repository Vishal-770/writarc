import AjvModule from 'ajv';
import { isAddress } from 'viem';
import { z } from 'zod';

const Ajv = (AjvModule as any).default ?? AjvModule;

export type Json =
  | null
  | boolean
  | number
  | string
  | Json[]
  | { [key: string]: Json };

export type SchemaRef = {
  version: 1;
  schema: Json;
};

export type Binding =
  | { kind: 'literal'; value: Json }
  | {
      kind: 'ref';
      nodeId: string;
      port: string;
      path: string[];
      optional?: boolean;
      fallback?: Json;
    };

export type Port = {
  id: string;
  direction: 'input' | 'output';
  schema: SchemaRef;
  required: boolean;
  maxConnections: number;
  control: boolean;
};

export type NodeSettings = {
  timeoutMs: number;
  maxAttempts: number;
  retryBackoffMs: number;
  onError: 'stop' | 'error-port';
};

export type GraphNode = {
  id: string;
  kind: string;
  version: number;
  label: string;
  config: Json;
  bindings: Record<string, Binding>;
  settings: NodeSettings;
};

export type GraphEdge = {
  id: string;
  from: string;
  fromPort: string;
  to: string;
  toPort: string;
};

export type FinancialHeader = {
  account: string;
  token: string;
  proposer: string;
  nativeRequester?: string;
  riskReviewer: string;
  humanApprover: string;
  broadcaster: string;
  signerScheme: 'eoa' | 'threshold-ecdsa-2of2';
  globalCapBaseUnits: string;
  expiryUnix: number;
};

export type CustomCallHeader = {
  account: string;
  target: string;
  selector: string;
  proposer: string;
  nativeRequester?: string;
  riskReviewer: string;
  humanApprover: string;
  broadcaster: string;
  signerScheme: 'eoa' | 'threshold-ecdsa-2of2';
  expiryUnix: number;
};

export type Graph = {
  schemaVersion: 3;
  name: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  financial?: FinancialHeader;
  customCall?: CustomCallHeader;
};

export type NodeEffect =
  | 'trigger'
  | 'pure'
  | 'read'
  | 'external-task'
  | 'wait'
  | 'notification'
  | 'protected-write';

export type NodeTestMode =
  | 'pure'
  | 'live-read'
  | 'explicit-agent'
  | 'preview-only'
  | 'explicit-notification';

export type NodeDefinition = {
  kind: string;
  version: number;
  title: string;
  category:
    | 'Trigger'
    | 'Agent'
    | 'Data'
    | 'Logic'
    | 'External data'
    | 'Blockchain'
    | 'Protected'
    | 'Notifications';
  description: string;
  effect: NodeEffect;
  configSchema: SchemaRef;
  inputs: Port[];
  outputs: Port[];
  allowedErrorMode: 'stop-only' | 'error-port';
  testMode: NodeTestMode;
  implemented: boolean;
  unavailableReason?: string;
  defaultConfig: Json;
};

export type NodeOutcome<T = Json> =
  | { state: 'succeeded'; output: T; activePorts: string[] }
  | {
      state: 'waiting';
      waitKind: 'agent' | 'human' | 'mpc' | 'timer' | 'chain';
      referenceId: string;
    }
  | { state: 'failed'; code: string; message: string; retryable: boolean };

export type GraphCompilerDiagnostic = {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
  fieldPath?: string;
  expected?: string;
  actual?: string;
  fixHint?: string;
};

export type CompiledGraphNode = {
  id: string;
  kind: string;
  version: number;
  effect: NodeEffect;
  config: Json;
  bindings: Record<string, Binding>;
  settings: NodeSettings;
  dependencies: string[];
  requiredAncestors: string[];
  parentCompoundId?: string;
};

export type CompiledGraphPlan = {
  schemaVersion: 3;
  compilerVersion: string;
  name: string;
  triggerNodeId: string;
  triggerKind: string;
  protectedProfile: 'NONE' | 'FINANCIAL_V1' | 'CUSTOM_GATE';
  topologicalOrder: string[];
  nodes: CompiledGraphNode[];
  edges: GraphEdge[];
};

export type GraphCompilationArtifacts = {
  compilerVersion: string;
  normalizedGraph: Graph;
  executionPlan: CompiledGraphPlan;
  graphHash: `0x${string}`;
  planHash: `0x${string}`;
  protectedProfile: 'NONE' | 'FINANCIAL_V1' | 'CUSTOM_GATE';
  diagnostics: GraphCompilerDiagnostic[];
  explainReport: string;
  financialPolicyHash: `0x${string}` | null;
  financialPolicy?: unknown;
  financialPolicyAbiHex?: `0x${string}` | null;
  financialManifest?: unknown;
};

export type GraphCompilationResult =
  | { ok: true; value: GraphCompilationArtifacts }
  | { ok: false; diagnostics: GraphCompilerDiagnostic[] };

// ---------------------------------------------------------------------------
// Restricted JSON Schema Validator (Ajv subset, no remote refs / unsafe regex)
// ---------------------------------------------------------------------------

const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const SUPPORTED_SCHEMA_KEYWORDS = new Set([
  'type',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'const',
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'maximum',
  'minItems',
  'maxItems',
  'description',
  'title',
  'default',
  'format',
]);

const MAX_SCHEMA_DEPTH = 12;
const MAX_SCHEMA_PROPERTIES = 64;
const MAX_REGEX_LENGTH = 128;

export function assertSafeSchemaObject(
  schema: unknown,
  depth = 0,
  pathStr = '$'
): { ok: true } | { ok: false; reason: string } {
  if (depth > MAX_SCHEMA_DEPTH) {
    return { ok: false, reason: `${pathStr}: schema exceeds max depth ${MAX_SCHEMA_DEPTH}` };
  }
  if (typeof schema === 'boolean') return { ok: true };
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return { ok: false, reason: `${pathStr}: schema must be a JSON object` };
  }
  const rec = schema as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (FORBIDDEN_KEYS.has(key)) {
      return { ok: false, reason: `${pathStr}: forbidden key "${key}"` };
    }
    if (!SUPPORTED_SCHEMA_KEYWORDS.has(key)) {
      return {
        ok: false,
        reason: `${pathStr}: unsupported JSON Schema keyword "${key}"`,
      };
    }
  }
  if (typeof rec.pattern === 'string') {
    if (rec.pattern.length > MAX_REGEX_LENGTH) {
      return { ok: false, reason: `${pathStr}.pattern: exceeds ${MAX_REGEX_LENGTH} chars` };
    }
    if (/(\.\*|\.\+|\([^)]*\)[+*])[+*]/.test(rec.pattern)) {
      return { ok: false, reason: `${pathStr}.pattern: nested quantifier rejected` };
    }
    try {
      // eslint-disable-next-line no-new
      new RegExp(rec.pattern);
    } catch {
      return { ok: false, reason: `${pathStr}.pattern: invalid regular expression` };
    }
  }
  if (rec.properties !== undefined) {
    if (!rec.properties || typeof rec.properties !== 'object' || Array.isArray(rec.properties)) {
      return { ok: false, reason: `${pathStr}.properties: must be an object` };
    }
    const entries = Object.entries(rec.properties as Record<string, unknown>);
    if (entries.length > MAX_SCHEMA_PROPERTIES) {
      return {
        ok: false,
        reason: `${pathStr}.properties: exceeds ${MAX_SCHEMA_PROPERTIES} properties`,
      };
    }
    for (const [propKey, propSchema] of entries) {
      if (FORBIDDEN_KEYS.has(propKey)) {
        return { ok: false, reason: `${pathStr}.properties: forbidden key "${propKey}"` };
      }
      const sub = assertSafeSchemaObject(
        propSchema,
        depth + 1,
        `${pathStr}.properties.${propKey}`
      );
      if (!sub.ok) return sub;
    }
  }
  if (rec.items !== undefined) {
    const sub = assertSafeSchemaObject(rec.items, depth + 1, `${pathStr}.items`);
    if (!sub.ok) return sub;
  }
  if (typeof rec.additionalProperties === 'object' && rec.additionalProperties !== null) {
    const sub = assertSafeSchemaObject(
      rec.additionalProperties,
      depth + 1,
      `${pathStr}.additionalProperties`
    );
    if (!sub.ok) return sub;
  }
  return { ok: true };
}

const ajvInstance = new Ajv({
  allErrors: true,
  strict: false,
  validateSchema: false,
  allowUnionTypes: false,
});

export function validateRestrictedSchema(
  schema: Json,
  data: unknown
): { ok: true } | { ok: false; errors: string[] } {
  const safe = assertSafeSchemaObject(schema);
  if (!safe.ok) {
    return { ok: false, errors: [safe.reason] };
  }
  try {
    const validate = ajvInstance.compile(schema as any);
    const valid = validate(data);
    if (valid) return { ok: true };
    const errs = (validate.errors ?? []).map(
      (e: any) => `${e.instancePath || '/'}: ${e.message ?? 'invalid'}`
    );
    return { ok: false, errors: errs.length > 0 ? errs : ['Schema validation failed'] };
  } catch (err) {
    return {
      ok: false,
      errors: [err instanceof Error ? err.message : 'Schema compilation failed'],
    };
  }
}

// ---------------------------------------------------------------------------
// Safe Binding Evaluator & Exact Monetary Helpers (no eval, no prototype keys)
// ---------------------------------------------------------------------------

const MAX_BINDING_PATH_DEPTH = 16;

export function resolveSafePath(
  root: unknown,
  path: string[]
): { found: true; value: Json } | { found: false; reason: string } {
  if (path.length > MAX_BINDING_PATH_DEPTH) {
    return { found: false, reason: `Path exceeds max depth ${MAX_BINDING_PATH_DEPTH}` };
  }
  let current: unknown = root;
  for (const segment of path) {
    if (FORBIDDEN_KEYS.has(segment)) {
      return { found: false, reason: `Forbidden prototype key "${segment}"` };
    }
    if (current === null || current === undefined) {
      return { found: false, reason: `Missing value at segment "${segment}"` };
    }
    if (Array.isArray(current)) {
      if (!/^(0|[1-9][0-9]*)$/.test(segment)) {
        return { found: false, reason: `Invalid array index "${segment}"` };
      }
      const idx = Number(segment);
      if (idx >= current.length) {
        return { found: false, reason: `Array index ${idx} out of bounds` };
      }
      current = current[idx];
      continue;
    }
    if (typeof current === 'object') {
      const rec = current as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(rec, segment)) {
        return { found: false, reason: `Property "${segment}" not present` };
      }
      current = rec[segment];
      continue;
    }
    return { found: false, reason: `Cannot traverse primitive at "${segment}"` };
  }
  if (current === undefined) {
    return { found: false, reason: 'Resolved value is undefined' };
  }
  return { found: true, value: current as Json };
}

export function resolveBinding(
  binding: Binding,
  upstreamOutputs: Record<string, Record<string, Json>>
): { ok: true; value: Json } | { ok: false; code: string; message: string } {
  if (binding.kind === 'literal') {
    return { ok: true, value: binding.value };
  }
  const nodePorts = Object.prototype.hasOwnProperty.call(upstreamOutputs, binding.nodeId)
    ? upstreamOutputs[binding.nodeId]
    : undefined;
  const portPayload =
    nodePorts && Object.prototype.hasOwnProperty.call(nodePorts, binding.port)
      ? nodePorts[binding.port]
      : undefined;

  if (portPayload === undefined) {
    if (binding.optional && binding.fallback !== undefined) {
      return { ok: true, value: binding.fallback };
    }
    return {
      ok: false,
      code: 'INPUT_MISSING',
      message: `Referenced output ${binding.nodeId}.${binding.port} is not available`,
    };
  }

  const res = resolveSafePath(portPayload, binding.path);
  if (res.found) {
    return { ok: true, value: res.value };
  }
  if (binding.optional && binding.fallback !== undefined) {
    return { ok: true, value: binding.fallback };
  }
  return {
    ok: false,
    code: 'INPUT_MISSING',
    message: `Binding ${binding.nodeId}.${binding.port}.${binding.path.join('.')}: ${res.reason}`,
  };
}

export function isValidUintString(value: unknown): value is string {
  return typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value);
}

export function parseDecimalToBaseUnits(value: string, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
    throw new Error(`Invalid decimals: ${decimals}`);
  }
  const trimmed = value.trim();
  if (!/^[0-9]+(\.[0-9]+)?$/.test(trimmed)) {
    throw new Error(`Invalid decimal monetary string: "${value}"`);
  }
  const [whole, frac = ''] = trimmed.split('.');
  if (frac.length > decimals) {
    throw new Error(`Precision exceeds ${decimals} decimals`);
  }
  const padded = `${whole}${frac.padEnd(decimals, '0')}`.replace(/^0+/, '') || '0';
  const asBigInt = BigInt(padded);
  if (asBigInt < 0n || asBigInt > (1n << 256n) - 1n) {
    throw new Error('Value overflows uint256');
  }
  return asBigInt.toString();
}

export function coerceTypedValue(
  raw: Json,
  targetType: 'string' | 'uint' | 'decimal' | 'address' | 'boolean' | 'json',
  decimals = 6
): { ok: true; value: Json } | { ok: false; message: string } {
  switch (targetType) {
    case 'json':
      return { ok: true, value: raw };
    case 'string':
      if (typeof raw === 'string') return { ok: true, value: raw };
      if (typeof raw === 'number' || typeof raw === 'boolean') {
        return { ok: true, value: String(raw) };
      }
      return { ok: false, message: 'Cannot convert non-primitive value to string' };
    case 'boolean':
      if (typeof raw === 'boolean') return { ok: true, value: raw };
      if (raw === 'true') return { ok: true, value: true };
      if (raw === 'false') return { ok: true, value: false };
      return { ok: false, message: 'Expected boolean ("true"/"false" or boolean literal)' };
    case 'address':
      if (typeof raw === 'string' && isAddress(raw)) {
        return { ok: true, value: raw.toLowerCase() };
      }
      return { ok: false, message: 'Invalid Ethereum address' };
    case 'uint':
      if (typeof raw === 'string' && isValidUintString(raw)) {
        const bi = BigInt(raw);
        if (bi <= (1n << 256n) - 1n) return { ok: true, value: bi.toString() };
      }
      if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) {
        return { ok: true, value: String(raw) };
      }
      return { ok: false, message: 'Invalid uint256 string' };
    case 'decimal':
      if (typeof raw === 'string') {
        try {
          return { ok: true, value: parseDecimalToBaseUnits(raw, decimals) };
        } catch (err) {
          return { ok: false, message: err instanceof Error ? err.message : 'Invalid decimal' };
        }
      }
      return { ok: false, message: 'Decimal conversion requires a decimal string' };
  }
}

// ---------------------------------------------------------------------------
// Zod Schemas for V3 Graph & Node Configurations
// ---------------------------------------------------------------------------

export const bindingSchema: z.ZodType<Binding> = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('literal'),
    value: z.custom<Json>((v) => v !== undefined, 'value is required'),
  }),
  z.object({
    kind: z.literal('ref'),
    nodeId: z.string().min(1).max(64),
    port: z.string().min(1).max(32),
    path: z.array(z.string().min(1).max(64)).max(MAX_BINDING_PATH_DEPTH),
    optional: z.boolean().optional(),
    fallback: z.custom<Json>().optional(),
  }),
]);

export const nodeSettingsSchema = z
  .object({
    timeoutMs: z.number().int().min(1000).max(86_400_000).default(30000),
    maxAttempts: z.number().int().min(1).max(5).default(1),
    retryBackoffMs: z.number().int().min(0).max(60_000).default(1000),
    onError: z.enum(['stop', 'error-port']).default('stop'),
  })
  .strict();

export const graphNodeSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    kind: z.string().min(1).max(64),
    version: z.number().int().positive(),
    label: z.string().min(1).max(80),
    config: z.record(z.any()),
    bindings: z.record(bindingSchema).default({}),
    settings: nodeSettingsSchema.default({
      timeoutMs: 30000,
      maxAttempts: 1,
      retryBackoffMs: 1000,
      onError: 'stop',
    }),
  })
  .strict();

export const graphEdgeSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/),
    from: z.string().min(1).max(64),
    fromPort: z.string().min(1).max(32),
    to: z.string().min(1).max(64),
    toPort: z.string().min(1).max(32),
  })
  .strict();

export const graphSchema = z
  .object({
    schemaVersion: z.literal(3),
    name: z.string().min(1).max(80),
    nodes: z.array(graphNodeSchema).min(1).max(64),
    edges: z.array(graphEdgeSchema).max(128),
    financial: z.any().optional(),
    customCall: z.any().optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// V3 Node Registry (single source of truth for implemented vs planned nodes)
// ---------------------------------------------------------------------------

const ANY_JSON_SCHEMA: SchemaRef = { version: 1, schema: { type: 'object' } };

const STANDARD_IN_PORT: Port = {
  id: 'in',
  direction: 'input',
  schema: ANY_JSON_SCHEMA,
  required: true,
  maxConnections: 1,
  control: true,
};

const STANDARD_OUT_PORT: Port = {
  id: 'out',
  direction: 'output',
  schema: ANY_JSON_SCHEMA,
  required: false,
  maxConnections: 32,
  control: true,
};

export const NODE_DEFINITIONS: NodeDefinition[] = [
  {
    kind: 'trigger.manual',
    version: 1,
    title: 'Manual Trigger',
    category: 'Trigger',
    description: 'Start a published workflow from the Run button with typed inputs.',
    effect: 'trigger',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          inputSchema: { type: 'object' },
          helpText: { type: 'string', maxLength: 500 },
          defaultInput: { type: 'object' },
        },
        required: ['inputSchema'],
        additionalProperties: false,
      },
    },
    inputs: [],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'stop-only',
    testMode: 'pure',
    implemented: true,
    defaultConfig: {
      inputSchema: {
        type: 'object',
        properties: {
          message: { type: 'string', minLength: 1, maxLength: 200 },
          amount: { type: 'string', pattern: '^[0-9]+(\\.[0-9]+)?$' },
        },
        required: ['message'],
        additionalProperties: false,
      },
      helpText: 'Provide input JSON matching the schema.',
      defaultInput: { message: 'Hello Writarc', amount: '1.50' },
    },
  },
  {
    kind: 'trigger.agent',
    version: 1,
    title: 'Agent Trigger',
    category: 'Trigger',
    description: 'Let an authorized external agent invoke this workflow via MCP or REST SDK.',
    effect: 'trigger',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          allowedAgentIds: { type: 'array', items: { type: 'string' }, maxItems: 32 },
          inputSchema: { type: 'object' },
          defaultInput: { type: 'object' },
        },
        required: ['inputSchema'],
        additionalProperties: false,
      },
    },
    inputs: [],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'stop-only',
    testMode: 'explicit-agent',
    implemented: true,
    defaultConfig: {
      allowedAgentIds: [],
      inputSchema: {
        type: 'object',
        properties: {
          payload: { type: 'string' },
        },
        required: ['payload'],
        additionalProperties: false,
      },
      defaultInput: { payload: 'Analyze invoice #101' },
    },
  },
  {
    kind: 'trigger.blockchainEvent',
    version: 1,
    title: 'Blockchain Event Trigger',
    category: 'Trigger',
    description: 'Start when a confirmed log is emitted by a linked Base Sepolia contract.',
    effect: 'trigger',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          contractRevisionId: { type: 'string', minLength: 1, maxLength: 64 },
          eventSignature: { type: 'string', minLength: 1, maxLength: 256 },
          confirmations: { type: 'integer', minimum: 1, maximum: 64 },
          startMode: { type: 'string', enum: ['next-block', 'from-block'] },
          startBlock: { type: 'string', pattern: '^[0-9]+$' },
          indexedFilter: { type: 'object' },
        },
        required: ['contractRevisionId', 'eventSignature', 'confirmations'],
        additionalProperties: false,
      },
    },
    inputs: [],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'stop-only',
    testMode: 'live-read',
    implemented: true,
    defaultConfig: {
      contractRevisionId: '',
      eventSignature: 'Transfer(address,address,uint256)',
      confirmations: 3,
      startMode: 'next-block',
      indexedFilter: {},
    },
  },
  {
    kind: 'data.set',
    version: 1,
    title: 'Edit Fields',
    category: 'Data',
    description: 'Construct a typed JSON object from literals and upstream mapped fields.',
    effect: 'pure',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          fields: {
            type: 'array',
            minItems: 1,
            maxItems: 32,
            items: {
              type: 'object',
              properties: {
                targetKey: { type: 'string', minLength: 1, maxLength: 64 },
                type: {
                  type: 'string',
                  enum: ['string', 'uint', 'decimal', 'address', 'boolean', 'json'],
                },
                decimals: { type: 'integer', minimum: 0, maximum: 36 },
                valueBinding: { type: 'object' },
              },
              required: ['targetKey', 'type', 'valueBinding'],
              additionalProperties: false,
            },
          },
        },
        required: ['fields'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'stop-only',
    testMode: 'pure',
    implemented: true,
    defaultConfig: {
      fields: [
        {
          targetKey: 'summary',
          type: 'string',
          valueBinding: { kind: 'literal', value: 'Processed workflow input' },
        },
      ],
    },
  },
  {
    kind: 'data.output',
    version: 1,
    title: 'Output / Return',
    category: 'Data',
    description: 'Return structured values as the explicit result of the workflow run.',
    effect: 'pure',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          fields: {
            type: 'array',
            maxItems: 32,
            items: {
              type: 'object',
              properties: {
                targetKey: { type: 'string', minLength: 1, maxLength: 64 },
                valueBinding: { type: 'object' },
              },
              required: ['targetKey', 'valueBinding'],
              additionalProperties: false,
            },
          },
          outputSchema: { type: 'object' },
        },
        required: ['fields'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [],
    allowedErrorMode: 'stop-only',
    testMode: 'pure',
    implemented: true,
    defaultConfig: {
      fields: [],
    },
  },
  {
    kind: 'agent.task',
    version: 1,
    title: 'Agent Task',
    category: 'Agent',
    description: 'Dispatch custom instructions and mapped JSON to a registered BYOA agent.',
    effect: 'external-task',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          agentId: { type: 'string', minLength: 1, maxLength: 64 },
          instructions: { type: 'string', minLength: 1, maxLength: 4000 },
          outputSchema: { type: 'object' },
          toolAllowlist: { type: 'array', items: { type: 'string' }, maxItems: 16 },
          maxOutputBytes: { type: 'integer', minimum: 256, maximum: 65536 },
        },
        required: ['agentId', 'instructions', 'outputSchema'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'error-port',
    testMode: 'explicit-agent',
    implemented: true,
    defaultConfig: {
      agentId: '',
      instructions: 'Analyze the input JSON and return structured fields matching outputSchema.',
      outputSchema: {
        type: 'object',
        properties: {
          summary: { type: 'string', maxLength: 1000 },
          category: { type: 'string', maxLength: 64 },
        },
        required: ['summary', 'category'],
        additionalProperties: false,
      },
      toolAllowlist: ['get_run'],
      maxOutputBytes: 16384,
    },
  },
  {
    kind: 'agent.propose',
    version: 1,
    title: 'Agent Proposal',
    category: 'Agent',
    description: 'Have an assigned proposer agent compute a bounded candidate payment amount.',
    effect: 'external-task',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          agentId: { type: 'string', minLength: 1, maxLength: 64 },
          instructions: { type: 'string', minLength: 1, maxLength: 4000 },
          maxAmountBaseUnits: { type: 'string', pattern: '^[1-9][0-9]*$' },
          recipient: { type: 'string', minLength: 42, maxLength: 42 },
          linkedPaymentNodeId: { type: 'string', maxLength: 64 },
        },
        required: ['agentId', 'instructions', 'maxAmountBaseUnits'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'stop-only',
    testMode: 'explicit-agent',
    implemented: true,
    defaultConfig: {
      agentId: '',
      instructions: 'Compute the proposed payout amount in base units and explain the reason.',
      maxAmountBaseUnits: '50000000',
    },
  },
  {
    kind: 'data.filter',
    version: 1,
    title: 'Filter Array',
    category: 'Data',
    description: 'Filter array items using typed predicates without arbitrary code execution.',
    effect: 'pure',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          arrayBinding: { type: 'object' },
          path: { type: 'array', items: { type: 'string' }, maxItems: 8 },
          op: { type: 'string', enum: ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'exists', 'contains'] },
          valueType: { type: 'string', enum: ['string', 'uint', 'boolean'] },
          compareValue: { type: 'string' },
          maxResults: { type: 'integer', minimum: 1, maximum: 1000 },
        },
        required: ['arrayBinding', 'op', 'valueType'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'stop-only',
    testMode: 'pure',
    implemented: true,
    defaultConfig: {
      arrayBinding: { kind: 'literal', value: [] },
      path: [],
      op: 'eq',
      valueType: 'string',
      compareValue: '',
      maxResults: 100,
    },
  },
  {
    kind: 'logic.if',
    version: 1,
    title: 'IF / Else',
    category: 'Logic',
    description: 'Route execution to true or false branch based on typed comparisons.',
    effect: 'pure',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          left: { type: 'object' },
          op: { type: 'string', enum: ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'exists'] },
          right: { type: 'object' },
          valueType: { type: 'string', enum: ['string', 'uint', 'boolean'] },
        },
        required: ['left', 'op', 'valueType'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [
      { ...STANDARD_OUT_PORT, id: 'true' },
      { ...STANDARD_OUT_PORT, id: 'false' },
    ],
    allowedErrorMode: 'stop-only',
    testMode: 'pure',
    implemented: true,
    defaultConfig: {
      left: { kind: 'literal', value: '0' },
      op: 'gt',
      right: { kind: 'literal', value: '0' },
      valueType: 'uint',
    },
  },
  {
    kind: 'logic.switch',
    version: 1,
    title: 'Switch',
    category: 'Logic',
    description: 'Route execution to named mutually exclusive case ports.',
    effect: 'pure',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          valueBinding: { type: 'object' },
          cases: {
            type: 'array',
            maxItems: 8,
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', minLength: 1, maxLength: 32 },
                label: { type: 'string', minLength: 1, maxLength: 64 },
                value: { type: 'string' },
              },
              required: ['id', 'label', 'value'],
              additionalProperties: false,
            },
          },
        },
        required: ['valueBinding', 'cases'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [{ ...STANDARD_OUT_PORT, id: 'default' }],
    allowedErrorMode: 'stop-only',
    testMode: 'pure',
    implemented: true,
    defaultConfig: {
      valueBinding: { kind: 'literal', value: '' },
      cases: [{ id: 'case_1', label: 'Case 1', value: 'approve' }],
    },
  },
  {
    kind: 'data.merge',
    version: 1,
    title: 'Merge',
    category: 'Logic',
    description: 'Explicitly join parallel branches (wait-all) or exclusive branches (selected-branch).',
    effect: 'pure',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['wait-all', 'selected-branch'] },
        },
        required: ['mode'],
        additionalProperties: false,
      },
    },
    inputs: [
      { ...STANDARD_IN_PORT, id: 'in_1', required: false },
      { ...STANDARD_IN_PORT, id: 'in_2', required: false },
      { ...STANDARD_IN_PORT, id: 'in_3', required: false },
      { ...STANDARD_IN_PORT, id: 'in_4', required: false },
    ],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'stop-only',
    testMode: 'pure',
    implemented: true,
    defaultConfig: { mode: 'wait-all' },
  },
  {
    kind: 'flow.wait',
    version: 1,
    title: 'Wait',
    category: 'Logic',
    description: 'Durably pause a branch for a duration or until a UTC timestamp.',
    effect: 'wait',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['duration', 'timestamp'] },
          durationSeconds: { type: 'integer', minimum: 1, maximum: 86400 },
          untilIso: { type: 'string', maxLength: 64 },
        },
        required: ['mode'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'stop-only',
    testMode: 'pure',
    implemented: true,
    defaultConfig: { mode: 'duration', durationSeconds: 5 },
  },
  {
    kind: 'flow.stop',
    version: 1,
    title: 'Stop / Fail',
    category: 'Logic',
    description: 'Explicitly terminate a branch or the entire workflow run.',
    effect: 'pure',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['branch', 'run'] },
          result: { type: 'string', enum: ['stopped', 'failed'] },
          reason: { type: 'string', maxLength: 500 },
        },
        required: ['scope', 'result'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [],
    allowedErrorMode: 'stop-only',
    testMode: 'pure',
    implemented: true,
    defaultConfig: { scope: 'branch', result: 'stopped', reason: 'Stopped by workflow rule' },
  },
  {
    kind: 'http.read',
    version: 1,
    title: 'HTTP Read',
    category: 'External data',
    description: 'GET JSON from an owner-approved HTTPS origin with SSRF protection.',
    effect: 'read',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          connectionId: { type: 'string', minLength: 1, maxLength: 64 },
          path: { type: 'string', maxLength: 512 },
          timeoutMs: { type: 'integer', minimum: 500, maximum: 30000 },
          maxBytes: { type: 'integer', minimum: 1024, maximum: 262144 },
        },
        required: ['connectionId', 'path'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'error-port',
    testMode: 'live-read',
    implemented: true,
    defaultConfig: { connectionId: '', path: '/', timeoutMs: 10000, maxBytes: 262144 },
  },
  {
    kind: 'chain.balance',
    version: 1,
    title: 'Read Balance',
    category: 'Blockchain',
    description: 'Read native ETH or ERC-20 balance on Base Sepolia.',
    effect: 'read',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          addressBinding: { type: 'object' },
          assetKind: { type: 'string', enum: ['native', 'erc20'] },
          tokenAddress: { type: 'string', maxLength: 42 },
          decimals: { type: 'integer', minimum: 0, maximum: 36 },
        },
        required: ['addressBinding', 'assetKind'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'error-port',
    testMode: 'live-read',
    implemented: true,
    defaultConfig: {
      addressBinding: { kind: 'literal', value: '0x0000000000000000000000000000000000000000' },
      assetKind: 'native',
      decimals: 18,
    },
  },
  {
    kind: 'chain.read',
    version: 1,
    title: 'Contract Read',
    category: 'Blockchain',
    description: 'Call a view/pure ABI function on a linked Contract Hub contract.',
    effect: 'read',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          contractRevisionId: { type: 'string', minLength: 1, maxLength: 64 },
          signature: { type: 'string', minLength: 1, maxLength: 256 },
          args: { type: 'array', items: { type: 'object' }, maxItems: 16 },
        },
        required: ['contractRevisionId', 'signature'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'error-port',
    testMode: 'live-read',
    implemented: true,
    defaultConfig: { contractRevisionId: '', signature: '', args: [] },
  },
  {
    kind: 'chain.simulate',
    version: 1,
    title: 'Transaction Simulation',
    category: 'Blockchain',
    description: 'Preview execution outcome/revert via eth_call without signing or spending.',
    effect: 'read',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          contractRevisionId: { type: 'string', minLength: 1, maxLength: 64 },
          signature: { type: 'string', minLength: 1, maxLength: 256 },
          caller: { type: 'string', minLength: 42, maxLength: 42 },
          args: { type: 'array', items: { type: 'object' }, maxItems: 16 },
        },
        required: ['contractRevisionId', 'signature', 'caller'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'error-port',
    testMode: 'live-read',
    implemented: true,
    defaultConfig: {
      contractRevisionId: '',
      signature: '',
      caller: '0x0000000000000000000000000000000000000000',
      args: [],
    },
  },
  {
    kind: 'chain.protectedPayment',
    version: 1,
    title: 'Protected Payment',
    category: 'Protected',
    description: 'Bounded ERC-20 settlement via WorkflowVault with P/R/H & Bloxchain governance.',
    effect: 'protected-write',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          actionId: { type: 'string', minLength: 1, maxLength: 32 },
          recipient: { type: 'string', minLength: 42, maxLength: 42 },
          maxAmountBaseUnits: { type: 'string', pattern: '^[1-9][0-9]*$' },
          amountBinding: { type: 'object' },
          riskPrompt: { type: 'string', maxLength: 2000 },
        },
        required: ['actionId', 'recipient', 'maxAmountBaseUnits'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'stop-only',
    testMode: 'preview-only',
    implemented: true,
    defaultConfig: {
      actionId: 'A',
      recipient: '0x3333333333333333333333333333333333333333',
      maxAmountBaseUnits: '20000000',
      riskPrompt: 'Verify invoice amount and recipient match policy.',
    },
  },
  {
    kind: 'chain.governedCall',
    version: 1,
    title: 'Governed Contract Call',
    category: 'Protected',
    description: 'Fixed-calldata write through isolated WorkflowCallGate with P/R/H governance.',
    effect: 'protected-write',
    configSchema: ANY_JSON_SCHEMA,
    inputs: [STANDARD_IN_PORT],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'stop-only',
    testMode: 'preview-only',
    implemented: false,
    unavailableReason: 'Implemented & gated in Stage E after security proof',
    defaultConfig: {},
  },
  {
    kind: 'notify.email',
    version: 1,
    title: 'Send Email',
    category: 'Notifications',
    description: 'Send a plain-text notification through the verified Gmail outbox.',
    effect: 'notification',
    configSchema: {
      version: 1,
      schema: {
        type: 'object',
        properties: {
          subject: { type: 'string', minLength: 1, maxLength: 200 },
          messageBinding: { type: 'object' },
        },
        required: ['subject', 'messageBinding'],
        additionalProperties: false,
      },
    },
    inputs: [STANDARD_IN_PORT],
    outputs: [STANDARD_OUT_PORT],
    allowedErrorMode: 'error-port',
    testMode: 'explicit-notification',
    implemented: true,
    defaultConfig: {
      subject: 'Writarc Workflow Notification',
      messageBinding: { kind: 'literal', value: 'Workflow event completed.' },
    },
  },
];

export function getNodeDefinition(kind: string, version = 1): NodeDefinition | undefined {
  return NODE_DEFINITIONS.find((d) => d.kind === kind && d.version === version);
}

export function getEffectiveOutputs(
  node: Pick<GraphNode, 'kind' | 'config' | 'settings'>,
  def: NodeDefinition
): Port[] {
  const outputs: Port[] =
    node.kind === 'logic.switch' && Array.isArray((node.config as any)?.cases)
      ? [
          ...((node.config as any).cases as Array<{ id: string }>).map((c) => ({
            id: c.id,
            direction: 'output' as const,
            schema: { version: 1 as const, schema: { type: 'object' } },
            required: false,
            maxConnections: 32,
            control: true,
          })),
          ...def.outputs,
        ]
      : [...def.outputs];

  if (node.settings?.onError === 'error-port' && def.allowedErrorMode === 'error-port') {
    outputs.push({
      id: 'error',
      direction: 'output',
      schema: { version: 1, schema: { type: 'object' } },
      required: false,
      maxConnections: 32,
      control: false,
    });
  }
  return outputs;
}

export function evaluateTypedComparison(
  left: unknown,
  op: 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte' | 'exists' | 'contains',
  right: unknown,
  valueType: 'string' | 'uint' | 'boolean'
): { ok: true; result: boolean } | { ok: false; message: string } {
  if (op === 'exists') {
    return { ok: true, result: left !== undefined && left !== null };
  }
  if (op === 'contains') {
    if (typeof left === 'string' && typeof right === 'string') {
      return { ok: true, result: left.includes(right) };
    }
    if (Array.isArray(left)) {
      return { ok: true, result: left.includes(right) };
    }
    return { ok: false, message: 'contains requires string or array left operand' };
  }
  if (valueType === 'uint') {
    if (!isValidUintString(String(left)) || !isValidUintString(String(right))) {
      return { ok: false, message: 'uint comparison requires valid uint strings' };
    }
    const a = BigInt(String(left));
    const b = BigInt(String(right));
    switch (op) {
      case 'eq': return { ok: true, result: a === b };
      case 'ne': return { ok: true, result: a !== b };
      case 'lt': return { ok: true, result: a < b };
      case 'lte': return { ok: true, result: a <= b };
      case 'gt': return { ok: true, result: a > b };
      case 'gte': return { ok: true, result: a >= b };
    }
  }
  if (valueType === 'boolean') {
    const a = left === true || left === 'true';
    const b = right === true || right === 'true';
    if (op === 'eq') return { ok: true, result: a === b };
    if (op === 'ne') return { ok: true, result: a !== b };
    return { ok: false, message: `Operator "${op}" unsupported for boolean` };
  }
  const a = String(left ?? '');
  const b = String(right ?? '');
  switch (op) {
    case 'eq': return { ok: true, result: a === b };
    case 'ne': return { ok: true, result: a !== b };
    case 'lt': return { ok: true, result: a < b };
    case 'lte': return { ok: true, result: a <= b };
    case 'gt': return { ok: true, result: a > b };
    case 'gte': return { ok: true, result: a >= b };
  }
}
