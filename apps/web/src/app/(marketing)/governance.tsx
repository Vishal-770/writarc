import { ArrowUpRight, ChevronDown } from 'lucide-react';

const roles = [
  ['Agent proposer', 'Signs the EIP-712 payment intent', 'Proposes a token, recipient, and amount bound to a specific policy hash and workflow run. Cannot self-approve or execute funds alone.'],
  ['Independent risk reviewer', 'Evaluates the proposal independently', 'Signs a separate risk decision for the same intent. Prevents proposer self-approval; an unfavorable decision blocks settlement.'],
  ['Human approver', 'Authorizes vault & Bloxchain request', 'Signs the application approval for WorkflowVault and a separate owner authorization for the pending Bloxchain meta-transaction request.'],
  ['Restricted broadcaster', 'Relays the signed transaction (not an agent wallet)', 'A restricted transaction relayer with no unilateral spending authority—it can only submit meta-transactions already authorized by the designated signers.'],
];

export function AuthorityRoles() {
  return (
    <section id="authority" aria-labelledby="authority-title">
      <div className="wr-wrap wr-split">
        <div>
          <p className="wr-kicker">Separation of duties</p>
          <h2 id="authority-title">No single agent can move the money</h2>
          <p>Unlike off-chain automation tools where one API key triggers everything, Writarc splits authority across four distinct identities before Bloxchain releases a single token.</p>
        </div>
        <div>{roles.map(([role, action, detail]) => (
          <details className="wr-question wr-role" key={role}>
            <summary><span style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}><small>{role}</small><span>{action}</span></span><ChevronDown aria-hidden="true" /></summary>
            <p>{detail}</p>
          </details>
        ))}</div>
      </div>
    </section>
  );
}

export function ExecutionRecord({ repository }: { repository: string }) {
  return (
    <div className="wr-wrap wr-record">
      <h3>Verified on Base Sepolia &amp; automated suites</h3>
      <p>Live Base Sepolia runs verified Bloxchain BasicAccount deployments, dual-payment dependency ordering, multi-deployment vault isolation, native cancellation, and replay rejection—backed by automated compiler, runtime, API security, and 2-of-2 DKLs23 MPC tests.</p>
      <a className="wr-link" href={repository + '/architecture/end-to-end-settlement-flow'} target="_blank" rel="noreferrer">Read settlement architecture <ArrowUpRight /></a>
    </div>
  );
}
