import { ArrowDown, Database, Fingerprint, KeyRound, LockKeyhole, ShieldCheck } from 'lucide-react';

const boundaries = [
  {
    icon: LockKeyhole,
    title: 'Participant machines',
    description: 'The connector’s installation key and credentials stay in its encrypted local profile. Each MPC participant stores its own encrypted key share.',
  },
  {
    icon: Database,
    title: 'Writarc service',
    description: 'The service coordinates tasks and records results, approvals, and run history off-chain. The MPC coordinator holds neither key share.',
  },
  {
    icon: Fingerprint,
    title: 'Public chain',
    description: 'Base Sepolia exposes the settlement transaction, addresses, amounts, and logs. Policy hashes identify the approved rules.',
  },
];

export function SigningBoundary() {
  return (
    <div>
      <figure aria-label="Two MPC participants jointly produce one payment intent signature" className="overflow-hidden rounded-xl border bg-card">
        <div className="flex items-center gap-2 border-b px-4 py-3.5 text-sm font-semibold sm:px-6">
          <ShieldCheck className="size-4 text-primary-text" aria-hidden="true" />2-of-2 threshold ECDSA
        </div>
        <div className="p-4 sm:p-6">
          <div className="grid grid-cols-2 gap-2 sm:gap-4">
            {['Participant 1', 'Participant 2'].map((name) => (
              <div key={name} className="min-w-0 rounded-lg border bg-background px-3 py-3 sm:px-4">
                <KeyRound className="mb-2 size-4 text-primary-text" aria-hidden="true" />
                <p className="text-sm font-semibold">{name}</p>
                <p className="mt-1 text-xs text-muted-foreground">Encrypted key share</p>
              </div>
            ))}
          </div>
          <div aria-hidden="true" className="mx-auto h-4 w-1/2 rounded-b-lg border-x border-b border-primary/20">
            <div data-signing-pulse className="h-full origin-center border-b border-primary/70" />
          </div>
          <ArrowDown aria-hidden="true" className="mx-auto mb-2 size-4 text-primary-text" />
          <div className="rounded-lg border border-primary/25 bg-primary/10 px-3 py-3 text-center">
            <p className="text-sm font-semibold">One EIP-712 intent signature</p>
            <p className="mt-1 text-xs text-muted-foreground">Verified against the joint Ethereum address</p>
          </div>
        </div>
      </figure>
    </div>
  );
}

export function DataBoundaries() {
  return (
    <dl className="grid gap-5 border-t pt-6 sm:grid-cols-3 sm:gap-7">
      {boundaries.map(({ icon: Icon, title, description }) => (
        <div key={title}>
          <dt className="flex items-center gap-2 text-sm font-semibold"><Icon aria-hidden="true" className="size-4 text-primary-text" />{title}</dt>
          <dd className="mt-2 max-w-[36ch] text-sm leading-relaxed text-muted-foreground">{description}</dd>
        </div>
      ))}
    </dl>
  );
}
