import { toFunctionSelector } from 'viem';

const rules: [RegExp, string][] = [
  [/\b4001\b|userrejected|user (rejected|denied)|request rejected by user/i, 'Request cancelled in your wallet.'],
  [/insufficient funds|insufficient.*gas/i, 'Insufficient Base Sepolia ETH to cover gas fees.'],
  [/insufficient.*balance|transfer amount exceeds balance/i, 'Insufficient token balance. Check the funding account.'],
  [/insufficientallowance/i, 'Approve the required token allowance first.'],
  [/chainidmismatch|chainmismatch|wrong network|chain mismatch|\b4901\b|chain of the connector/i, 'Switch your wallet to Base Sepolia.'],
  [/disconnect|connectornotconnected|\b4900\b/i, 'Reconnect your wallet to continue.'],
  [/policyexpired/i, 'This policy has expired. Select an active policy.'],
  [/metatxexpired|approvalexpired|intentexpired|signature.*expired|deadline.*expired/i, 'This approval has expired. Request a new signature.'],
  [/policyrevoked|alreadyrevoked|gateisrevoked/i, 'This policy has been revoked. Select an active policy.'],
  [/notrevoked/i, 'Revoke the policy before requesting a refund.'],
  [/invalidnonce|transactionstatusmismatch|alreadyexecuted|already executed|nonce too low/i, 'Check the existing transaction before submitting another request.'],
  [/cancelled|canceled/i, 'This operation was cancelled. Check its on-chain record.'],
  [/missingdependency/i, 'The previous payment must settle before this payment can execute.'],
  [/budgetexceeded|spending.*(limit|cap)|capexceeded/i, 'This payment exceeds the configured spending limit.'],
  [/invalidtarget|whitelist|targetnotallowed/i, 'This target is outside the policy allowlist.'],
  [/riskdenied/i, 'The risk approval denied this payment. Review the payment request.'],
  [/signernotauthorized|restrictedowner|restrictedrecovery|invalidsignature|wrongsigner|wrong(proposer|risk|human)|invalidactor|unauthorized|notgovernedaccount|onlyaccount|permission|accesscontrol/i, 'This wallet does not have permission to perform this action.'],
  [/\b429\b|rate limit|too many requests/i, 'The network is rate limited. Check the transaction status shortly.'],
  [/timeout|timed out|failed to fetch|network error|rpc|\b503\b/i, 'Network confirmation is unavailable. Check the status before submitting again.'],
  [/revert|execution_failed|targetcallfailed/i, 'The contract rejected this operation. Review its inputs and policy.'],
];

// Match the four-byte selectors even when an RPC provider omits the error name.
const signatures = [
  'NoPermission(address)', 'TargetNotWhitelisted(address,bytes4)', 'SignerNotAuthorized(address)',
  'MetaTxExpired(uint256,uint256)', 'ChainIdMismatch(uint256,uint256)', 'InvalidNonce(uint256,uint256)',
  'TransactionStatusMismatch(uint8,uint8)', 'InsufficientBalance(uint256,uint256)',
  'MissingDependency(uint256,uint256)', 'GlobalBudgetExceeded(uint256,uint256)',
  'ActionBudgetExceeded(uint256,uint256)', 'InsufficientVaultBalance(uint256,uint256)',
  'PolicyRevoked()', 'PolicyExpired(uint256,uint256)', 'PolicyExpired()', 'ApprovalExpired()',
  'ApprovalExpired(uint256,uint256)', 'IntentExpired(uint256,uint256)', 'AlreadyExecuted(uint8)',
  'WrongProposer(address,address)', 'WrongRiskSigner(address,address)', 'WrongHumanSigner(address,address)',
  'InvalidTarget()', 'GateIsRevoked()', 'GateAlreadyExecuted()', 'InvalidSignature()', 'RiskDenied()',
  'ERC20InsufficientBalance(address,uint256,uint256)', 'ERC20InsufficientAllowance(address,uint256,uint256)',
];
const selectors = new Map(signatures.map(sig => [toFunctionSelector(sig).toLowerCase(), sig]));

export function transactionMessage(error: unknown, fallback = 'Unable to complete this operation. Check its status and wallet connection.') {
  const parts: string[] = [];
  function collect(value: unknown, depth: number) {
    if (parts.length > 64 || depth > 5 || value == null) return;
    if (typeof value === 'string' || typeof value === 'number') {
      const str = String(value).slice(0, 4096);
      for (const match of str.matchAll(/0x[0-9a-f]{8,}/gi)) {
        const decoded = selectors.get(match[0].slice(0, 10).toLowerCase());
        if (decoded) parts.push(decoded);
      }
      parts.push(str.replace(/0x[0-9a-f]+/gi, ''));
    } else if (typeof value === 'object') {
      const record = value as Record<string, unknown>;
      for (const key of ['cause', 'data', 'error', 'errorName', 'errorCode', 'code', 'shortMessage', 'message', 'name']) {
        collect(record[key], depth + 1);
      }
    }
  }
  collect(error, 0);
  const joined = parts.join(' ');
  return rules.find(([, message]) => parts.includes(message))?.[1] ??
    rules.find(([pattern]) => pattern.test(joined))?.[1] ?? fallback;
}

export function publicError(error: unknown) {
  const message = typeof error === 'string' ? error : (error as { message?: unknown })?.message;
  // Preserve concise application validation. Provider exceptions can contain request data even on one line.
  const plain = typeof message === 'string' && message.length < 180 &&
    !/[\r\n{}[\]]|0x[0-9a-f]{8}|calldata|arguments:|request body|stack|https?:|signature:|private key:|bearer |viem|wagmi|ABI decoding/i.test(message);
  return transactionMessage(error, plain ? message : undefined);
}
