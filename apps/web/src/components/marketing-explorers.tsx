'use client';

import { useState } from 'react';
import { ArrowRight, Braces, GitBranch, Plug, ShieldCheck, Terminal } from 'lucide-react';
import { LandingPanel } from '@/components/landing-panel';
import { CopyButton } from '@/components/shared';

const compilerViews = [
  {
    label: 'Workflow graph',
    icon: GitBranch,
    description: 'The compiler checks node configuration, connections, and data bindings. The invoice result feeds the payment path only after the approval step.',
    rows: [
      ['Trigger', 'Start invoice review'],
      ['Agent task', 'Read invoice and propose payment'],
      ['Approval', 'Wait for independent review'],
      ['Protected payment', 'Settle within the approved policy'],
    ],
  },
  {
    label: 'Execution plan',
    icon: Braces,
    description: 'The versioned plan gives the worker a validated set of steps to execute. Its plan hash identifies the compiled plan.',
    rows: [
      ['Dependencies', 'Which steps must finish first'],
      ['Bindings', 'How results become inputs'],
      ['Node configuration', 'What each step is allowed to do'],
      ['Plan hash', 'Fingerprint of the compiled plan'],
    ],
  },
  {
    label: 'Payment policy',
    icon: ShieldCheck,
    description: 'Protected payment graphs also produce a policy hash and a Bloxchain permission manifest. These artifacts define the rules used when the workflow is deployed.',
    rows: [
      ['Policy hash', 'Fingerprint of the settlement policy'],
      ['Vault rules', 'Token, recipient, amounts, and dependencies'],
      ['Role grants', 'Who may propose, approve, or relay'],
      ['Target permissions', 'Which contract functions may be called'],
    ],
  },
] as const;

export function CompilerExplorer() {
  const [selected, setSelected] = useState(0);
  const view = compilerViews[selected];

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border bg-card">
      <div className="grid grid-cols-3 gap-1 border-b bg-muted/40 p-2 sm:gap-2 sm:p-3" role="group" aria-label="Compiler views">
        {compilerViews.map(({ label, icon: Icon }, index) => (
          <button key={label} type="button" aria-pressed={selected === index} onClick={() => setSelected(index)}
            className="flex min-h-12 items-center justify-center gap-1.5 rounded-md px-1.5 py-2 text-center text-xs font-medium leading-tight text-muted-foreground transition-colors hover:bg-background hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm sm:gap-2 sm:px-3 sm:text-sm">
            <Icon aria-hidden="true" className="hidden size-4 shrink-0 text-primary-text sm:block" />{label}
          </button>
        ))}
      </div>
      <div aria-live="polite" className="p-4 sm:p-6">
        <LandingPanel step={selected}>
          <p className="min-h-[3.75rem] max-w-[58ch] text-sm leading-relaxed text-muted-foreground sm:min-h-[3.5rem]">{view.description}</p>
          <dl className="mt-4 border-t">
            {view.rows.map(([name, value]) => (
              <div key={name} className="grid items-baseline gap-1 border-b py-3 last:border-b-0 sm:grid-cols-[9.5rem_1fr] sm:gap-3">
                <dt className="text-xs font-semibold sm:text-sm">{name}</dt>
                <dd className="text-sm text-muted-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        </LandingPanel>
      </div>
    </div>
  );
}

const connectorModes = [
  {
    label: 'MCP client',
    icon: Plug,
    command: 'writarc-connector mcp --profile default',
    description: 'Configure this command in Codex, Claude Code, or another MCP client. The paired client can inspect workflows, start runs, and claim tasks through the tools exposed to its profile.',
  },
  {
    label: 'Local runner',
    icon: Terminal,
    command: 'writarc-connector runner --profile default',
    description: 'Keep a paired worker running locally so it can poll for assigned tasks and return results. Configure Codex or Claude Code as the reasoning provider.',
  },
] as const;

export function ConnectorExplorer({ repository }: { repository: string }) {
  const [selected, setSelected] = useState(0);
  const mode = connectorModes[selected];

  return (
    <div className="min-w-0 overflow-hidden rounded-xl border bg-card">
      <ol className="grid gap-3 border-b px-4 py-4 text-sm sm:grid-cols-3 sm:px-6">
        {['Create an agent', 'Pair and redeem', 'Connect a client'].map((step, index) => (
          <li key={step} className="flex items-center gap-2 font-medium">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs text-primary-text" aria-hidden="true">{index + 1}</span>{step}
          </li>
        ))}
      </ol>
      <div className="p-4 sm:p-6">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Connector modes">
          {connectorModes.map(({ label, icon: Icon }, index) => (
            <button key={label} type="button" aria-pressed={selected === index} onClick={() => setSelected(index)}
              className="flex min-h-11 items-center gap-2 rounded-md border px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground aria-pressed:border-primary/50 aria-pressed:bg-primary/10 aria-pressed:text-foreground">
              <Icon className="size-4" aria-hidden="true" />{label}
            </button>
          ))}
        </div>
        <div aria-live="polite" className="mt-4 max-w-[56ch] text-sm leading-relaxed text-muted-foreground">
          <LandingPanel step={selected}><p>{mode.description}</p></LandingPanel>
        </div>
        <div className="mt-4 flex min-w-0 items-center gap-2 rounded-md border bg-background p-2 pl-3">
          <code className="min-w-0 flex-1 break-words font-mono text-xs leading-relaxed text-primary-text sm:text-sm">{mode.command}</code>
          <CopyButton value={mode.command} />
        </div>
      </div>
      <div className="grid gap-px border-t bg-border sm:grid-cols-2">
        <a href="https://writarc.mintlify.site/ai-connections/byoa-mcp" target="_blank" rel="noreferrer" className="flex min-h-12 items-center justify-between gap-2 bg-card px-4 py-3 text-sm font-medium transition-colors hover:bg-muted sm:px-6">Connector &amp; MCP guide <ArrowRight className="size-4 shrink-0 text-primary-text" /></a>
        <a href="https://writarc.mintlify.site/packages/agent-sdk" target="_blank" rel="noreferrer" className="flex min-h-12 items-center justify-between gap-2 bg-card px-4 py-3 text-sm font-medium transition-colors hover:bg-muted sm:px-6">TypeScript SDK docs <ArrowRight className="size-4 shrink-0 text-primary-text" /></a>
      </div>
    </div>
  );
}
