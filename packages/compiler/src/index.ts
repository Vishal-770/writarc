import type { CompilationResult, CompilerDiagnostic } from '@writarc/policy-ir';
import { computeSemanticGraphHash, encodeCanonicalPolicy } from './encode.js';
import { renderExplainReport } from './explain.js';
import { analyzeGraph } from './graph.js';
import { normalizePolicy } from './normalize.js';
import { parseSourcePolicy } from './parse.js';
import { buildExecutionPlan } from './plan.js';
import { analyzeRolesAndBudgets, synthesizePermissionManifest, type RoleAnalysisOptions } from './roles.js';

export const COMPILER_VERSION = '0.1.0';

export type CompileOptions = RoleAnalysisOptions;

export function compile(input: unknown, options: CompileOptions = {}): CompilationResult {
  const parsed = parseSourcePolicy(input);
  if (!parsed.ok) {
    return { ok: false, diagnostics: parsed.diagnostics };
  }

  const graphRes = analyzeGraph(parsed.source.actions);
  if (!graphRes.ok) {
    return { ok: false, diagnostics: graphRes.diagnostics };
  }

  const roleDiags = analyzeRolesAndBudgets(parsed.source, options);
  const errors = roleDiags.filter((d) => d.severity === 'error');
  if (errors.length > 0) {
    return { ok: false, diagnostics: roleDiags };
  }

  const ir = normalizePolicy(parsed.source, graphRes.graph);
  const executionPlan = buildExecutionPlan(ir);
  const { canonicalPolicy, policyAbiHex, policyHash } = encodeCanonicalPolicy(ir);
  const semanticGraphHash = computeSemanticGraphHash(ir, COMPILER_VERSION);
  const permissionManifest = synthesizePermissionManifest(parsed.source);
  const diagnostics: CompilerDiagnostic[] = roleDiags;

  const explainReport = renderExplainReport({
    compilerVersion: COMPILER_VERSION,
    ir,
    policyHash,
    semanticGraphHash,
    manifest: permissionManifest,
    diagnostics,
  });

  return {
    ok: true,
    value: {
      compilerVersion: COMPILER_VERSION,
      source: parsed.source,
      ir,
      executionPlan,
      canonicalPolicy,
      policyAbiHex,
      policyHash,
      semanticGraphHash,
      permissionManifest,
      actionIndex: graphRes.graph.actionIndex,
      diagnostics,
      explainReport,
    },
  };
}

export * from './parse.js';
export * from './graph.js';
export * from './roles.js';
export * from './normalize.js';
export * from './encode.js';
export * from './plan.js';
export * from './explain.js';
export * from './v3.js';
