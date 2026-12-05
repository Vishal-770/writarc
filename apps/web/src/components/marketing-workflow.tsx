'use client';

import { useState } from 'react';
import { ArrowRight, Bot, Check, GitBranch, Play, ShieldCheck } from 'lucide-react';

const nodes = [
  { icon: Play, kind: 'Trigger', title: 'Invoice received' },
  { icon: Bot, kind: 'Agent task', title: 'Review invoice' },
  { icon: ShieldCheck, kind: 'Protected payment', title: 'Settle payment' },
];

const requirements = ['Proposer signature', 'Independent risk review', 'Human approval', 'Bloxchain approval'];

export function MarketingWorkflow() {
  const [view, setView] = useState<'workflow' | 'policy'>('workflow');

  return (
    <div className="overflow-hidden rounded-xl border bg-card text-card-foreground" aria-label="Invoice payout example">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2 text-sm font-medium"><GitBranch className="size-4 text-primary-text" />Invoice payout</div>
        <div className="flex items-center gap-0.5 rounded-md bg-muted p-1" aria-label="Example view">
          {(['workflow', 'policy'] as const).map((value) => (
            <button key={value} type="button" aria-pressed={view === value} onClick={() => setView(value)} className="rounded px-3 py-1.5 text-xs font-medium capitalize text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-card aria-pressed:text-card-foreground">
              {value}
            </button>
          ))}
        </div>
      </div>
      <div className="workflow-preview grid min-h-72 place-items-center bg-background px-5 py-8 sm:px-9">
        {view === 'workflow' ? (
          <ol className="grid w-full max-w-[51rem] items-center gap-3 sm:grid-cols-[1fr_auto_1fr_auto_1fr]">
            {nodes.map(({ icon: Icon, kind, title }, index) => (
              <li key={title} className="contents">
                {index > 0 && <ArrowRight aria-hidden="true" className="mx-auto size-4 rotate-90 text-muted-foreground sm:rotate-0" />}
                <div className={`flex min-h-20 items-center gap-3 rounded-lg border bg-card p-3.5 ${index === 2 ? "border-primary/45" : ""}`}>
                  <Icon className="size-5 shrink-0 text-primary-text" />
                  <div><span className="block text-xs text-muted-foreground">{kind}</span><span className="mt-1 block text-sm font-semibold leading-tight">{title}</span></div>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <div className="w-full max-w-lg rounded-lg border bg-card px-5 py-4">
            <p className="flex items-center gap-2 border-b pb-3 text-sm font-semibold"><ShieldCheck className="size-4 text-primary-text" />Required before settlement</p>
            <ol className="mt-3 grid gap-3 sm:grid-cols-2">
              {requirements.map((requirement) => <li key={requirement} className="flex items-center gap-2 text-sm text-muted-foreground"><Check className="size-4 shrink-0 text-primary-text" />{requirement}</li>)}
            </ol>
          </div>
        )}
      </div>
    </div>
  );
}
