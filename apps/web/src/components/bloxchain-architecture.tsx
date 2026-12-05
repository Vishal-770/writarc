import { ArrowRight, ArrowUpRight, CircleCheck, CircleX, FileCheck, Landmark, LockKeyhole } from 'lucide-react';

const explorer = 'https://sepolia.basescan.org/tx/';
const evidence = [
  {
    title: 'MPC-signed settlement',
    detail: 'A payment settled after 2-of-2 intent signing, risk review, and human approval.',
    hash: '0x904e6259745affd746e4ea3ff73a35352e0582872106c4fb3b18a404370ddae6',
  },
  {
    title: 'Dependent payment',
    detail: 'The second payment settled only after the first one completed.',
    hash: '0x75186fcf104ee30416333964bfb2bc595b76e1b9d820eb16a2999a41e631c69e',
  },
  {
    title: 'Cancelled request',
    detail: 'The owner cancelled a pending Bloxchain request. An attempt to approve it afterward was rejected.',
    hash: '0xf7221c13bd6e280f5aeab10a8dfe1a2cc97a86e762c41f3fb86ac39592d966f7',
  },
];

const checks = [
  {
    icon: Landmark,
    title: 'Bloxchain BasicAccount',
    question: 'Who can make the call?',
    description: 'GuardController limits execution to the vault and function configured in the permission manifest. RuntimeRBAC separates the roles that request, approve, and broadcast the call.',
  },
  {
    icon: LockKeyhole,
    title: 'Writarc WorkflowVault',
    question: 'Does the payment fit the policy?',
    description: 'The vault accepts settlement calls from its governed account. It checks the signed intent, risk and human approvals, approved token and recipient, action limit, remaining budget, and required prior payments.',
  },
];

export function EnforcementLayers() {
  return (
    <div data-settlement-scene className="mt-9 overflow-hidden rounded-2xl border border-border bg-card sm:mt-12">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-5 py-4 sm:px-7">
        <span className="flex items-center gap-2 text-sm font-semibold"><FileCheck className="size-4 text-primary-text" aria-hidden="true" />Signed payment intent</span>
        <span className="font-mono text-xs text-muted-foreground">Illustrative flow</span>
      </div>
      <div className="relative mx-7 mt-7 hidden h-px bg-border lg:block" aria-hidden="true">
        <div data-settlement-progress className="absolute inset-0 origin-left bg-primary" />
      </div>
      <div className="grid lg:grid-cols-2">
        {checks.map(({ icon: Icon, title, question, description }, index) => (
          <article key={title} data-settlement-node className="relative min-w-0 border-b border-border p-5 sm:p-7 lg:border-b-0 lg:[&:nth-child(2)]:border-l">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-primary-text">
              <span className="grid size-9 shrink-0 place-items-center rounded-full border border-border bg-muted">
                <Icon className="size-4" aria-hidden="true" />
              </span>
              {title}
            </div>
            <h3 className="mt-3 text-xl font-semibold tracking-tight sm:text-2xl">{question}</h3>
            <p className="mt-2 max-w-[53ch] text-sm leading-relaxed text-muted-foreground">{description}</p>
            {index === 0 && <ArrowRight className="absolute -right-3 top-1/2 z-10 hidden size-6 rounded-full border border-border bg-card p-1 text-primary-text lg:block" aria-hidden="true" />}
          </article>
        ))}
      </div>
      <div className="grid bg-muted/40 sm:grid-cols-2 lg:border-t lg:border-border">
        <div className="flex gap-2.5 border-b border-border px-5 py-4 sm:border-b-0 sm:border-r sm:px-7">
          <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
          <div><p className="text-sm font-semibold">Checks pass</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">The vault transfers funds. Writarc records the receipt.</p></div>
        </div>
        <div className="flex gap-2.5 px-5 py-4 sm:px-7">
          <CircleX className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
          <div><p className="text-sm font-semibold">A check fails</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">An unauthorized call or a payment outside policy leaves funds in the vault.</p></div>
        </div>
      </div>
    </div>
  );
}

export function SettlementEvidence({ proofUrl }: { proofUrl: string }) {
  return (
    <div className="grid gap-7 lg:grid-cols-[.65fr_1fr] lg:items-start lg:gap-14">
      <div>
        <p className="mb-3 text-sm font-medium text-primary-text">Base Sepolia · Chain ID 84532</p>
        <h2 className="text-3xl font-semibold leading-tight tracking-[-0.045em] sm:text-5xl">Settlement receipts</h2>
        <p className="mt-4 max-w-[42ch] text-sm leading-relaxed text-muted-foreground">These testnet transactions come from Writarc’s recorded verification runs. Open the receipts to inspect settlement and cancellation on-chain.</p>
        <a href={proofUrl} className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary-text underline-offset-4 hover:underline">Read the verification notes <ArrowUpRight className="size-4" /></a>
      </div>
      <ul className="divide-y border-y">
        {evidence.map(({ title, detail, hash }) => (
          <li key={hash}>
            <a href={explorer + hash} className="group flex min-h-16 items-start justify-between gap-3 rounded-sm py-4 transition-colors hover:bg-muted/50 sm:gap-5">
              <div>
                <h3 className="text-sm font-semibold">{title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{detail}</p>
              </div>
              <span className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-primary-text">
                <span className="hidden sm:inline">BaseScan</span>
                <span className="sr-only sm:hidden">View on BaseScan</span>
                <ArrowUpRight className="size-4 transition-transform motion-safe:group-hover:-translate-y-0.5 motion-safe:group-hover:translate-x-0.5" aria-hidden="true" />
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
