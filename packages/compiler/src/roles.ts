import {
  normalizeAddress,
  type CompilerDiagnostic,
  type SourcePolicy,
  type SymbolicPermissionManifest,
} from '@writarc/policy-ir';

export interface RoleAnalysisOptions {
  allowThresholdScheme?: boolean;
}

export function analyzeRolesAndBudgets(
  source: SourcePolicy,
  options: RoleAnalysisOptions = {}
): CompilerDiagnostic[] {
  const diagnostics: CompilerDiagnostic[] = [];

  const requester = normalizeAddress(source.actors.requester);
  const proposer = normalizeAddress(source.actors.proposer.address);
  const reviewer = normalizeAddress(source.actors.reviewer);
  const approver = normalizeAddress(source.actors.approver);
  const account = normalizeAddress(source.account);
  const token = normalizeAddress(source.token);

  if (source.actors.proposer.scheme === 'threshold-ecdsa-2of2') {
    if (options.allowThresholdScheme === false) {
      diagnostics.push({
        code: 'E_SCHEME_UNSUPPORTED',
        severity: 'error',
        path: 'actors.proposer.scheme',
        message: 'threshold-ecdsa-2of2 is disabled by compiler options',
      });
    } else if (requester === proposer) {
      diagnostics.push({
        code: 'E_ROLE_COLLISION',
        severity: 'error',
        path: 'actors.requester',
        message: 'In threshold-ecdsa-2of2 mode, native requester must be distinct from threshold proposer address',
      });
    }
  } else if (requester !== proposer) {
    diagnostics.push({
      code: 'E_ROLE_COLLISION',
      severity: 'error',
      path: 'actors.requester',
      message: 'In EOA mode, actors.requester and actors.proposer.address must match',
    });
  }

  if (proposer === reviewer || requester === reviewer) {
    diagnostics.push({
      code: 'E_ROLE_COLLISION',
      severity: 'error',
      path: 'actors.reviewer',
      message: 'Risk reviewer (R) must be distinct from proposer/requester (P)',
    });
  }
  if (proposer === approver || requester === approver) {
    diagnostics.push({
      code: 'E_ROLE_COLLISION',
      severity: 'error',
      path: 'actors.approver',
      message: 'Human approver (H) must be distinct from proposer/requester (P)',
    });
  }
  if (reviewer === approver) {
    diagnostics.push({
      code: 'E_ROLE_COLLISION',
      severity: 'error',
      path: 'actors.approver',
      message: 'Human approver (H) must be distinct from risk reviewer (R)',
    });
  }
  if (account === token) {
    diagnostics.push({
      code: 'E_ADDRESS',
      severity: 'error',
      path: 'token',
      message: 'Token address cannot equal account address',
    });
  }

  const totalBudget = BigInt(source.totalBudget);
  let sumCaps = 0n;
  for (let i = 0; i < source.actions.length; i++) {
    const a = source.actions[i];
    const cap = BigInt(a.maxAmount);
    sumCaps += cap;
    if (cap > totalBudget) {
      diagnostics.push({
        code: 'E_CAP_EXCEEDS_BUDGET',
        severity: 'error',
        path: `actions[${i}].maxAmount`,
        actionId: a.id,
        message: `Action "${a.id}" maxAmount (${a.maxAmount}) exceeds totalBudget (${source.totalBudget})`,
      });
    }
  }

  if (sumCaps > totalBudget) {
    diagnostics.push({
      code: 'W_SUM_CAPS_EXCEEDS_BUDGET',
      severity: 'warning',
      path: 'totalBudget',
      message: `Sum of action caps (${sumCaps.toString()}) exceeds totalBudget (${totalBudget.toString()}); runtime aggregate spend is still capped at totalBudget`,
    });
  }

  return diagnostics;
}

export function synthesizePermissionManifest(source: SourcePolicy): SymbolicPermissionManifest {
  const account = normalizeAddress(source.account);
  return {
    account,
    chainId: source.chainId,
    actors: {
      requester: normalizeAddress(source.actors.requester),
      approver: normalizeAddress(source.actors.approver),
    },
    requiredPaths: [
      { actor: 'requester', operation: 'EXECUTE_TIME_DELAY_REQUEST', functionRef: 'settle' },
      { actor: 'approver', operation: 'SIGN_META_APPROVE', functionRef: 'settle' },
      { actor: 'broadcaster', operation: 'EXECUTE_META_APPROVE', functionRef: 'settle' },
      { actor: 'owner', operation: 'GOVERNED_ADMIN', functionRef: 'revoke' },
      { actor: 'owner', operation: 'GOVERNED_ADMIN', functionRef: 'refund' },
    ],
    forbiddenPaths: [
      { actor: 'requester', operation: 'SIGN_META_APPROVE', functionRef: 'settle' },
      { actor: 'requester', operation: 'SIGN_META_REQUEST_AND_APPROVE', functionRef: 'settle' },
      { actor: 'broadcaster', operation: 'SIGN_META_APPROVE', functionRef: 'settle' },
      { actor: 'reviewer', operation: 'ANY_NATIVE_ROLE', functionRef: 'settle' },
    ],
  };
}
