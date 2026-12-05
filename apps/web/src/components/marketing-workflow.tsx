'use client';

import { useState } from 'react';
import { ArrowRight, Bot, FileCheck, GitBranch, Play, ShieldCheck } from 'lucide-react';
import { LandingPanel } from '@/components/landing-panel';
import { cn } from '@/lib/utils';

const nodes = [
  {
    icon: Play, kind: 'Trigger', title: 'Invoice received',
    description: 'Start the workflow with the invoice reference, recipient, and requested amount.',
    details: [['Input', 'Invoice reference and recipient'], ['Requested amount', '420 USDC']],
  },
  {
    icon: Bot, kind: 'Agent task', title: 'Review invoice',
    description: 'A paired agent reviews the invoice and returns a proposed payment to the workflow.',
    details: [['Assigned to', 'Invoice review agent'], ['Output', 'Payment proposal and review notes']],
  },
  {
    icon: FileCheck, kind: 'Approvals', title: 'Review the proposal',
    description: 'The risk reviewer and human approver independently authorize the proposed payment.',
    details: [['Input', 'Signed payment intent'], ['Output', 'Risk and human approvals']],
  },
  {
    icon: ShieldCheck, kind: 'Protected payment', title: 'Settle payment',
    description: 'The governed Bloxchain account calls WorkflowVault. The vault checks the policy before transferring funds.',
    details: [['Payment limit', '500 USDC'], ['Output', 'Base Sepolia settlement receipt']],
  },
] as const;

export function MarketingWorkflow() {
  const [selected, setSelected] = useState(0);
  const step = nodes[selected];
  const Icon = step.icon;

  return (
    <div className="overflow-hidden rounded-2xl border bg-card text-card-foreground">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
        <div className="flex items-center gap-2.5 text-sm font-semibold"><GitBranch className="size-4 text-primary-text" aria-hidden="true" />Invoice payout</div>
        <span className="text-xs text-muted-foreground">Example workflow · Select a step to inspect it</span>
      </div>
      <div className="grid xl:grid-cols-[1fr_18.5rem]">
        <div className="pitch-canvas grid place-items-center bg-background px-4 py-6 sm:px-6 sm:py-10 lg:min-h-[18rem]">
          <ol className="grid w-full max-w-[55rem] items-center md:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr]" aria-label="Invoice payout workflow">
            {nodes.map(({ icon: NodeIcon, kind, title }, index) => (
              <li key={title} className="contents">
                {index > 0 && (
                  <ArrowRight aria-hidden="true" className={cn('mx-auto my-1 size-4 rotate-90 transition-colors md:mx-1.5 md:rotate-0', selected >= index ? 'text-primary-text' : 'text-muted-foreground')} />
                )}
                <button type="button" aria-pressed={selected === index} onClick={() => setSelected(index)}
                  className={cn('flex min-h-[4.5rem] items-center gap-3 rounded-xl border bg-card p-3 text-left transition-colors hover:border-primary md:min-h-[6.75rem] md:flex-col md:items-start', selected === index && 'border-primary/70 ring-2 ring-primary/20')}>
                  <span className="grid size-8 shrink-0 place-items-center rounded-md bg-primary/10"><NodeIcon className="size-4 text-primary-text" aria-hidden="true" /></span>
                  <span className="min-w-0"><span className="block text-[.68rem] text-muted-foreground">{kind}</span><span className="mt-1 block text-sm font-semibold leading-tight">{title}</span></span>
                </button>
              </li>
            ))}
          </ol>
        </div>
        <aside className="min-w-0 border-t p-5 sm:p-6 xl:border-l xl:border-t-0" aria-label="Node inspector" aria-live="polite">
          <LandingPanel step={selected}>
            <p className="flex items-center gap-2 text-xs font-medium text-primary-text"><Icon className="size-4" aria-hidden="true" />{step.kind}</p>
            <h3 className="mt-3 text-lg font-semibold">{step.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{step.description}</p>
            <dl className="mt-4 grid gap-2.5 border-t pt-3 text-xs">
              {step.details.map(([label, value]) => <div key={label} className="grid gap-1"><dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>)}
            </dl>
          </LandingPanel>
        </aside>
      </div>
    </div>
  );
}
