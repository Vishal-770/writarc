export type ActionStatus =
  | 'BLOCKED'
  | 'READY'
  | 'WAITING_PROPOSER'
  | 'WAITING_RISK'
  | 'WAITING_H_INTENT'
  | 'WAITING_NATIVE_REQUEST'
  | 'WAITING_H_NATIVE'
  | 'SUBMITTING'
  | 'CONFIRMING'
  | 'SETTLED'
  | 'FAILED'
  | 'DENIED'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'RECONCILING';

export type RunStatus = 'ACTIVE' | 'WAITING' | 'COMPLETED' | 'FAILED' | 'PARTIAL' | 'CANCELLED';

const ALLOWED_TRANSITIONS: Record<ActionStatus, readonly ActionStatus[]> = {
  BLOCKED: ['READY', 'CANCELLED', 'EXPIRED'],
  READY: ['WAITING_PROPOSER', 'EXPIRED', 'CANCELLED'],
  WAITING_PROPOSER: ['WAITING_RISK', 'FAILED', 'EXPIRED', 'CANCELLED', 'RECONCILING'],
  WAITING_RISK: ['WAITING_H_INTENT', 'DENIED', 'FAILED', 'EXPIRED', 'CANCELLED', 'RECONCILING'],
  WAITING_H_INTENT: ['WAITING_NATIVE_REQUEST', 'DENIED', 'EXPIRED', 'CANCELLED', 'RECONCILING'],
  WAITING_NATIVE_REQUEST: ['WAITING_H_NATIVE', 'FAILED', 'EXPIRED', 'CANCELLED', 'RECONCILING'],
  WAITING_H_NATIVE: ['SUBMITTING', 'DENIED', 'EXPIRED', 'CANCELLED', 'RECONCILING'],
  SUBMITTING: ['CONFIRMING', 'FAILED', 'RECONCILING'],
  CONFIRMING: ['SETTLED', 'FAILED', 'RECONCILING'],
  RECONCILING: ['SETTLED', 'FAILED', 'WAITING_NATIVE_REQUEST', 'CONFIRMING', 'CANCELLED'],
  SETTLED: [],
  FAILED: [],
  DENIED: [],
  EXPIRED: [],
  CANCELLED: [],
};

export function assertActionTransition(from: ActionStatus, to: ActionStatus): void {
  const allowed = ALLOWED_TRANSITIONS[from];
  if (!allowed || !allowed.includes(to)) {
    throw new Error(`Invalid action transition: ${from} -> ${to}`);
  }
}

export function deriveRunStatus(actionStatuses: ActionStatus[]): RunStatus {
  if (actionStatuses.length === 0) return 'ACTIVE';
  if (actionStatuses.every((s) => s === 'SETTLED')) return 'COMPLETED';
  if (actionStatuses.every((s) => s === 'CANCELLED')) return 'CANCELLED';

  const hasFailed = actionStatuses.some((s) => s === 'FAILED' || s === 'DENIED' || s === 'EXPIRED');
  const hasSettled = actionStatuses.some((s) => s === 'SETTLED');
  if (hasFailed) {
    return hasSettled ? 'PARTIAL' : 'FAILED';
  }

  const hasWaiting = actionStatuses.some((s) => s.startsWith('WAITING_') || s === 'RECONCILING');
  if (hasWaiting) return 'WAITING';
  return 'ACTIVE';
}

export type TaskKind = 'SIGN_INTENT' | 'EVALUATE_RISK' | 'CREATE_NATIVE_REQUEST' | 'CONNECTION_TEST';
