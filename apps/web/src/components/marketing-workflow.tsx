'use client';

import { useState } from 'react';
import { ArrowRight, Bot, GitBranch, Play, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';

const nodes = [
  {
    icon: Play, kind: 'Trigger', title: 'Invoice received',
    description: 'Start the workflow with an invoice reference, recipient, and requested amount.',
    details: [['Trigger', 'Manual invocation'], ['Input', 'Invoice reference, recipient, amount']],
  },
  {
    icon: Bot, kind: 'Agent task', title: 'Review invoice',
    description: 'Send the invoice to a connected agent. Its output informs the proposed payment.',
    details: [['Assigned to', 'Invoice review agent'], ['Output', 'Payment proposal and review notes']],
  },
  {
    icon: ShieldCheck, kind: 'Protected payment', title: 'Settle payment',
    description: 'Require independent review and approvals. The vault settles within the compiled limit.',
    details: [['Approval', 'Risk reviewer and human approver'], ['Settlement', 'WorkflowVault on Base Sepolia']],
  },
];

export function MarketingWorkflow() {
  const [selected, setSelected] = useState(0);
  const step = nodes[selected];
  const Icon = step.icon;

  return (
    <div className="overflow-hidden rounded-xl border bg-card text-card-foreground">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-2.5 text-sm font-medium"><GitBranch className="size-4 text-primary-text" />Invoice payout</div>
        <span className="text-xs text-muted-foreground">Select a node to inspect it</span>
      </div>
      <div className="grid xl:grid-cols-[1fr_17rem]">
        <div className="workflow-preview grid min-h-72 place-items-center bg-background px-4 py-7 sm:px-6">
          <ol className="grid w-full max-w-[48rem] items-center gap-2.5 md:grid-cols-[1fr_auto_1fr_auto_1fr]" aria-label="Invoice payout workflow">
            {nodes.map(({ icon: NodeIcon, kind, title }, index) => (
              <li key={title} className="contents">
                {index > 0 && <ArrowRight aria-hidden="true" className="mx-auto size-4 rotate-90 text-muted-foreground md:rotate-0" />}
                <button type="button" aria-pressed={selected === index} onClick={() => setSelected(index)}
                  className={cn('flex min-h-19 items-center gap-2.5 rounded-lg border bg-card p-3 text-left transition-colors hover:border-primary', selected === index && 'border-primary/60 ring-1 ring-primary/25')}>
                  <NodeIcon className="size-5 shrink-0 text-primary-text" />
                  <span className="min-w-0"><span className="block text-xs text-muted-foreground">{kind}</span><span className="mt-1 block text-sm font-semibold leading-tight">{title}</span></span>
                </button>
              </li>
            ))}
          </ol>
        </div>
        <aside className="min-w-0 border-t px-5 py-5 sm:px-6 xl:border-l xl:border-t-0" aria-label="Node inspector" aria-live="polite">
          <p className="flex items-center gap-2 text-xs font-medium text-primary-text"><Icon className="size-4" />{step.kind}</p>
          <h3 className="mt-3 text-base font-semibold">{step.title}</h3>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{step.description}</p>
          <dl className="mt-4 grid gap-2.5 border-t pt-3 text-xs">
            {step.details.map(([label, value]) => <div key={label} className="grid gap-1"><dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>)}
          </dl>
        </aside>
      </div>
    </div>
  );
}
