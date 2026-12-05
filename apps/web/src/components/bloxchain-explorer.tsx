'use client';

import { useState } from 'react';
import { LandingPanel } from '@/components/landing-panel';
import { ArrowRight, Check, FileCheck, ShieldCheck, Wallet } from 'lucide-react';

const stages = [
  {
    title: 'Sign the payment',
    actor: 'Proposer · Risk reviewer · Human approver',
    icon: FileCheck,
    detail: 'The proposer signs an intent tied to the workflow run, policy, and payment details. The risk reviewer and human approver sign approvals tied to that same intent.',
    result: 'The vault can verify who signed and exactly which payment they approved.',
  },
  {
    title: 'Request execution',
    actor: 'Bloxchain · Proposer role',
    icon: Wallet,
    detail: 'The proposer submits a request through GuardController. Bloxchain checks the proposer’s role and whether that role may request this function on the allowlisted vault.',
    result: 'The authorized request is recorded on the governed account.',
  },
  {
    title: 'Approve the request',
    actor: 'Bloxchain · Approver and broadcaster roles',
    icon: ShieldCheck,
    detail: 'The human approver signs a second authorization for the Bloxchain request. The broadcaster relays that approval. The account checks that the approver is authorized and the signed call matches the pending request.',
    result: 'The approved call can execute through the governed account.',
  },
  {
    title: 'Settle and reconcile',
    actor: 'WorkflowVault · Writarc runtime',
    icon: Check,
    detail: 'The vault verifies the application signatures and checks the compiled policy before transferring funds. Writarc reads the receipt and checks the result of the inner Bloxchain call.',
    result: 'The workflow records the settlement outcome and links to its on-chain receipt.',
  },
] as const;

export function BloxchainExplorer() {
  const [selected, setSelected] = useState(0);
  const stage = stages[selected];
  const Icon = stage.icon;

  return (
    <div className="settlement-explorer overflow-hidden rounded-xl border bg-card">
      <div className="grid md:grid-cols-[minmax(13rem,.65fr)_1fr]">
        <div role="group" aria-label="Protected payment steps" className="grid gap-1 border-b bg-muted/40 p-2 sm:p-3 md:border-b-0 md:border-r">
          {stages.map(({ title }, index) => (
            <button key={title} type="button" aria-pressed={selected === index} onClick={() => setSelected(index)}
              className="flex min-h-12 items-center gap-3 rounded-md px-3 py-2 text-left text-sm font-medium text-muted-foreground transition-colors hover:bg-background hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm">
              <span className="grid size-6 shrink-0 place-items-center rounded-full border font-mono text-xs text-primary-text" aria-hidden="true">{index + 1}</span>
              <span className="flex-1">{title}</span>
              {selected === index && <ArrowRight className="size-4 shrink-0 text-primary-text" aria-hidden="true" />}
            </button>
          ))}
        </div>
        <div aria-live="polite" className="grid min-h-[17rem] items-center p-5 sm:p-7">
          <LandingPanel step={selected}>
            <Icon className="mb-3 size-5 text-primary-text" aria-hidden="true" />
            <h3 className="text-xl font-semibold tracking-tight">{stage.title}</h3>
            <p className="mt-1 text-xs font-medium text-primary-text">{stage.actor}</p>
            <p className="mt-3 max-w-[56ch] text-sm leading-relaxed text-muted-foreground">{stage.detail}</p>
            <p className="mt-4 border-t pt-3 text-sm font-medium leading-relaxed">{stage.result}</p>
          </LandingPanel>
        </div>
      </div>
    </div>
  );
}
