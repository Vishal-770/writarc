import type { Address, Hex } from 'viem';

export type SignerScheme = 'eoa' | 'threshold-ecdsa-2of2';

export interface SourceActorProposer {
  address: Address;
  scheme: SignerScheme;
}

export interface SourceActors {
  requester: Address;
  proposer: SourceActorProposer;
  reviewer: Address;
  approver: Address;
}

export interface SourceAction {
  id: string;
  recipient: Address;
  maxAmount: string;
  requires: string[];
}

export interface SourcePolicy {
  schemaVersion: 1;
  chainId: number;
  account: Address;
  token: Address;
  actors: SourceActors;
  totalBudget: string;
  expiry: string;
  actions: SourceAction[];
}

export interface NormalizedAction {
  id: string;
  actionId: Hex;
  index: number;
  recipient: Address;
  maxAmount: bigint;
  requires: string[];
  dependencyMask: bigint;
}

export interface NormalizedIR {
  schemaVersion: 1;
  chainId: number;
  account: Address;
  token: Address;
  actors: {
    nativeRequester: Address;
    proposer: Address;
    signerScheme: 0 | 1;
    schemeLabel: SignerScheme;
    riskSigner: Address;
    humanApprover: Address;
  };
  totalBudget: bigint;
  expiry: bigint;
  actions: NormalizedAction[];
}

export type RuntimeNodeKind =
  | 'trigger.agent'
  | 'intent.prepare'
  | 'agent.riskReview'
  | 'approval.intent'
  | 'blox.request'
  | 'approval.native'
  | 'chain.settle';

export interface ExecutionNode {
  nodeId: string;
  kind: RuntimeNodeKind;
  actionId?: string;
  actionIndex?: number;
  dependsOn: string[];
  actorRole: 'P_native' | 'P_intent' | 'R' | 'H' | 'B';
}

export interface ExecutionPlan {
  nodes: ExecutionNode[];
  edges: Array<{ from: string; to: string }>;
}

export interface CanonicalActionTuple {
  actionId: Hex;
  recipient: Address;
  maxAmount: bigint;
  dependencyMask: bigint;
}

export interface CanonicalPolicy {
  version: bigint;
  chainId: bigint;
  account: Address;
  token: Address;
  nativeRequester: Address;
  proposer: Address;
  riskSigner: Address;
  humanApprover: Address;
  signerScheme: number;
  totalBudget: bigint;
  expiry: bigint;
  actions: CanonicalActionTuple[];
}

export interface SymbolicPermissionManifest {
  account: Address;
  chainId: number;
  requiredPaths: Array<{
    actor: 'requester' | 'approver' | 'broadcaster' | 'owner';
    operation: 'EXECUTE_TIME_DELAY_REQUEST' | 'SIGN_META_APPROVE' | 'EXECUTE_META_APPROVE' | 'GOVERNED_ADMIN';
    functionRef: 'settle' | 'revoke' | 'refund';
  }>;
  forbiddenPaths: Array<{
    actor: 'requester' | 'broadcaster' | 'reviewer';
    operation: string;
    functionRef: string;
  }>;
  actors: {
    requester: Address;
    approver: Address;
  };
}

export type DiagnosticSeverity = 'error' | 'warning';

export type DiagnosticCode =
  | 'E_SCHEMA'
  | 'E_UNKNOWN_FIELD'
  | 'E_ADDRESS'
  | 'E_AMOUNT'
  | 'E_CHAIN'
  | 'E_DUPLICATE_ACTION'
  | 'E_UNKNOWN_DEPENDENCY'
  | 'E_SELF_EDGE'
  | 'E_DUPLICATE_EDGE'
  | 'E_CYCLE'
  | 'E_ROLE_COLLISION'
  | 'E_SCHEME_UNSUPPORTED'
  | 'E_CAP_EXCEEDS_BUDGET'
  | 'E_UNSUPPORTED_NODE'
  | 'E_NATIVE_CONFIG_DRIFT'
  | 'E_HASH_MISMATCH'
  | 'W_SUM_CAPS_EXCEEDS_BUDGET';

export interface CompilerDiagnostic {
  code: DiagnosticCode;
  severity: DiagnosticSeverity;
  path: string;
  actionId?: string;
  message: string;
  suggestedFix?: string;
}

export interface CompilationValue {
  compilerVersion: string;
  source: SourcePolicy;
  ir: NormalizedIR;
  executionPlan: ExecutionPlan;
  canonicalPolicy: CanonicalPolicy;
  policyAbiHex: Hex;
  policyHash: Hex;
  semanticGraphHash: Hex;
  permissionManifest: SymbolicPermissionManifest;
  actionIndex: Record<string, number>;
  diagnostics: CompilerDiagnostic[];
  explainReport: string;
}

export type CompilationResult =
  | { ok: true; value: CompilationValue }
  | { ok: false; diagnostics: CompilerDiagnostic[] };
