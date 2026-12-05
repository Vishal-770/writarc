import type {
  CompilerDiagnostic,
  NormalizedIR,
  SymbolicPermissionManifest,
} from '@writarc/policy-ir';
import type { Hex } from 'viem';

export function renderExplainReport(params: {
  compilerVersion: string;
  ir: NormalizedIR;
  policyHash: Hex;
  semanticGraphHash: Hex;
  manifest: SymbolicPermissionManifest;
  diagnostics: CompilerDiagnostic[];
}): string {
  const { compilerVersion, ir, policyHash, semanticGraphHash, manifest, diagnostics } = params;
  const lines: string[] = [
    '# Compiled Governance Policy Report',
    '',
    `- **Compiler Version:** \`${compilerVersion}\``,
    `- **Chain ID:** \`${ir.chainId}\``,
    `- **BasicAccount:** \`${ir.account}\``,
    `- **Settlement Token:** \`${ir.token}\``,
    `- **Total Budget (base units):** \`${ir.totalBudget.toString()}\``,
    `- **Expiry (unix):** \`${ir.expiry.toString()}\``,
    `- **Signer Scheme:** \`${ir.actors.schemeLabel}\` (\`${ir.actors.signerScheme}\`)`,
    `- **Canonical Policy Hash:** \`${policyHash}\``,
    `- **Semantic Graph Hash:** \`${semanticGraphHash}\``,
    '',
    '## Actors',
    `- **P_native (Requester):** \`${ir.actors.nativeRequester}\``,
    `- **P_intent (Proposer):** \`${ir.actors.proposer}\``,
    `- **R (Risk Reviewer):** \`${ir.actors.riskSigner}\``,
    `- **H (Human Approver):** \`${ir.actors.humanApprover}\``,
    '',
    '## Actions & Dependency Masks',
    '| Index | ID | Recipient | Max Amount | Requires | Dependency Mask |',
    '| ---: | :--- | :--- | ---: | :--- | :--- |',
    ...ir.actions.map(
      (a) =>
        `| ${a.index} | \`${a.id}\` | \`${a.recipient}\` | \`${a.maxAmount.toString()}\` | ${a.requires.length ? a.requires.join(', ') : 'none'} | \`0b${a.dependencyMask.toString(2)}\` (\`${a.dependencyMask.toString()}\`) |`
    ),
    '',
    '## Enforcement Boundary',
    '- **Enforced on-chain by Bloxchain BasicAccount:** Who may request (`P_native`), who may sign meta-approval (`H`), who may relay (`B`), whitelisted target `WorkflowVault`, and owner-only `revoke`/`refund`.',
    '- **Enforced on-chain by WorkflowVault:** Immutable `policyHash`, `dependencyMask`, `maxAmount`, `totalBudget`, `expiry`, `P_intent` + `R` + `H` EIP-712 signatures, and single-execution per action.',
    '- **Off-chain only:** AI reasoning quality (`R` rationale), UI layout, and agent API pairing.',
    '',
    '## Required Native Paths',
    ...manifest.requiredPaths.map(
      (p) => `- \`${p.actor}\` -> \`${p.operation}\` on \`${p.functionRef}\``
    ),
    '',
    '## Diagnostics',
    ...(diagnostics.length
      ? diagnostics.map((d) => `- [${d.severity.toUpperCase()}] \`${d.code}\` (${d.path}): ${d.message}`)
      : ['- None']),
    '',
  ];
  return lines.join('\n');
}
