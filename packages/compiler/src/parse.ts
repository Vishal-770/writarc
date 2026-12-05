import {
  sourcePolicySchema,
  type CompilerDiagnostic,
  type SourcePolicy,
} from '@writarc/policy-ir';

export function parseSourcePolicy(
  input: unknown
): { ok: true; source: SourcePolicy } | { ok: false; diagnostics: CompilerDiagnostic[] } {
  const parsed = sourcePolicySchema.safeParse(input);
  if (parsed.success) {
    return { ok: true, source: parsed.data as SourcePolicy };
  }

  const diagnostics: CompilerDiagnostic[] = parsed.error.issues.map((issue) => {
    const path = issue.path.length ? issue.path.join('.') : '$';
    let code: CompilerDiagnostic['code'] = 'E_SCHEMA';
    if (issue.code === 'unrecognized_keys') {
      code = 'E_UNKNOWN_FIELD';
    } else if (
      path.includes('account') ||
      path.includes('token') ||
      path.includes('recipient') ||
      path.includes('requester') ||
      path.includes('address') ||
      path.includes('reviewer') ||
      path.includes('approver')
    ) {
      code = 'E_ADDRESS';
    } else if (path.includes('maxAmount') || path.includes('totalBudget') || path.includes('expiry')) {
      code = 'E_AMOUNT';
    } else if (path.includes('chainId')) {
      code = 'E_CHAIN';
    }

    return {
      code,
      severity: 'error',
      path,
      message: issue.message,
    };
  });

  return { ok: false, diagnostics };
}
