import {
  ArrowDown, ArrowRight, ArrowUpRight, Bot, Check, CirclePlay, FileCode2, GitBranch,
  Menu, ShieldCheck, Workflow,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { Brand } from '@/components/brand';
import { CopyButton } from '@/components/shared';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';

const repository = 'https://github.com/Vishal-770/writarc';
const documentation = `${repository}/blob/main/README.md`;
const nav = [
  { label: 'Product', href: '#product' },
  { label: 'How it works', href: '#how-it-works' },
  { label: 'Documentation', href: documentation },
  { label: 'GitHub', href: repository },
];
const steps = [
  ['Connect an agent', 'Pair an existing agent with the local MCP connector or integrate it with the agent SDK.'],
  ['Design a workflow', 'Connect triggers, agent tasks, data transforms, and contract actions in Workflow Studio.'],
  ['Compile the rules', 'Validate the graph and turn financial rules into Bloxchain roles, guards, and spending constraints.'],
  ['Run and inspect', 'Test your workflow, review approvals, and trace each step through execution and settlement.'],
];
const capabilities = [
  ['Agent integration', 'Pair existing agents through MCP or build a custom runner with the SDK.'],
  ['Workflow Studio', 'Connect nodes on a canvas and inspect their inputs, outputs, and errors.'],
  ['Deterministic compiler', 'Inspect hashes, execution plans, and the constraints generated from the same input.'],
  ['Bloxchain governance', 'Map protected actions to native roles, guards, and approval requirements.'],
  ['Contract integration', 'Import an ABI, test reads and events, and simulate supported contract calls.'],
  ['Independent approvals', 'Give risk reviewers and human approvers separate responsibilities.'],
  ['Threshold signing', 'Use the supported two-participant MPC flow for signing identities.'],
  ['Execution monitoring', 'Follow waits, retries, failures, and on-chain settlement.'],
];
const command = 'node packages/agent-connector/dist/cli.js mcp --profile default';

function PreviewNode({ icon: Icon, title, detail }: { icon: LucideIcon; title: string; detail: string }) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-md border bg-card px-3 py-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-md bg-accent text-accent-foreground"><Icon className="size-4" /></span>
      <span className="min-w-0"><strong className="block text-sm font-medium">{title}</strong><span className="block text-xs text-muted-foreground">{detail}</span></span>
    </div>
  );
}

function WorkflowPreview() {
  return (
    <figure className="min-w-0 overflow-hidden rounded-lg border bg-card">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 text-xs">
        <span className="flex items-center gap-2 font-medium"><Workflow className="size-4 text-primary-text" /> Invoice payout</span>
        <span className="text-muted-foreground">Example workflow</span>
      </figcaption>
      <div className="workflow-preview grid gap-0 bg-muted/45 p-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] sm:items-center sm:gap-5 sm:p-6">
        <div className="min-w-0">
          <PreviewNode icon={CirclePlay} title="Manual trigger" detail="Receive an invoice" />
          <ArrowDown className="mx-auto my-1 size-4 text-muted-foreground" />
          <PreviewNode icon={Bot} title="Review invoice" detail="Agent task" />
          <ArrowDown className="mx-auto my-1 size-4 text-muted-foreground" />
          <PreviewNode icon={ShieldCheck} title="Protected payment" detail="Governed action" />
        </div>
        <div className="mt-3 rounded-md border bg-card p-3 sm:mt-0">
          <p className="flex items-center gap-2 border-b pb-2 text-xs font-semibold"><GitBranch className="size-3.5 text-primary-text" /> Settlement requirements</p>
          <ol className="space-y-2 pt-3 text-xs text-muted-foreground">
            {['Proposer signature', 'Risk review', 'Human approval', 'Native request & approval', 'Settlement'].map((label) => (
              <li key={label} className="flex items-start gap-2"><Check className="mt-0.5 size-3 shrink-0 text-primary-text" />{label}</li>
            ))}
          </ol>
        </div>
      </div>
      <div className="border-t px-4 py-2.5 text-xs text-muted-foreground">Workflow Studio · Protected payment path</div>
    </figure>
  );
}

export default function LandingPage() {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-20 focus:bg-card focus:p-3">Skip to content</a>
      <header className="border-b bg-card">
        <div className="mx-auto flex h-16 max-w-[76rem] items-center justify-between gap-3 px-4 sm:px-8">
          <Brand />
          <nav aria-label="Main navigation" className="hidden items-center gap-6 text-sm text-muted-foreground md:flex">
            {nav.map(({ label, href }) => <a className="hover:text-foreground" key={href} href={href}>{label}</a>)}
          </nav>
          <div className="flex items-center gap-1 sm:gap-2">
            <ThemeToggle />
            <Button size="sm" render={<Link href="/dashboard" />} nativeButton={false}>Launch App <ArrowRight /></Button>
            <details className="relative md:hidden">
              <summary className="flex size-9 cursor-pointer list-none items-center justify-center rounded-md hover:bg-muted [&::-webkit-details-marker]:hidden">
                <Menu className="size-4" /><span className="sr-only">Navigation menu</span>
              </summary>
              <nav aria-label="Mobile navigation" className="absolute right-0 top-11 z-10 grid w-48 rounded-md border bg-popover p-1 text-sm">
                {nav.map(({ label, href }) => <a className="rounded-sm p-2.5 hover:bg-accent" key={href} href={href}>{label}</a>)}
              </nav>
            </details>
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-[76rem] px-4 sm:px-8">
        <section className="grid items-center gap-8 border-b py-12 sm:py-16 lg:grid-cols-[0.88fr_1.12fr] lg:gap-14 lg:py-20">
          <div>
            <p className="mb-4 flex items-center gap-2 text-sm font-medium text-primary-text"><span className="size-1.5 rounded-full bg-primary" /> Governance for AI agent workflows</p>
            <h1 className="max-w-[16ch] text-[2.5rem] font-semibold leading-[1.07] tracking-[-0.045em] sm:text-5xl lg:text-[3.4rem]">Build agent workflows. Compile their rules on-chain.</h1>
            <p className="mt-4 max-w-md text-base leading-7 text-muted-foreground">Connect your existing agents, design workflows, and enforce rules for financial operations with programmable governance.</p>
            <div className="mt-6 flex flex-wrap gap-2">
              <Button render={<Link href="/dashboard" />} nativeButton={false}>Launch App <ArrowRight /></Button>
              <Button variant="outline" render={<a href={documentation} />} nativeButton={false}>View documentation <ArrowUpRight /></Button>
            </div>
          </div>
          <WorkflowPreview />
        </section>
        <section id="how-it-works" className="scroll-mt-4 border-b py-10 sm:py-13">
          <h2 className="text-2xl font-semibold tracking-tight">From agent task to governed execution</h2>
          <ol className="mt-6 grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map(([title, detail], index) => (
              <li className="border-t pt-3" key={title}>
                <span className="font-mono text-xs text-primary-text">0{index + 1}</span>
                <h3 className="mt-2 text-sm font-semibold">{title}</h3>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">{detail}</p>
              </li>
            ))}
          </ol>
          <p className="mt-6 rounded-md border bg-muted/50 px-4 py-3 text-sm leading-6 text-muted-foreground">Ordinary workflows run in Writarc. Protected payments also require an on-chain deployment and the signatures and approvals defined by the policy.</p>
        </section>
        <section id="product" className="scroll-mt-4 border-b py-10 sm:py-13">
          <h2 className="text-2xl font-semibold tracking-tight">Platform capabilities</h2>
          <dl className="mt-6 grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
            {capabilities.map(([title, detail]) => <div className="border-t pt-3" key={title}><dt className="text-sm font-semibold">{title}</dt><dd className="mt-1 text-sm leading-6 text-muted-foreground">{detail}</dd></div>)}
          </dl>
        </section>
        <section className="grid gap-6 border-b py-10 sm:py-13 lg:grid-cols-2 lg:items-center">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">Bring your own agent</h2>
            <p className="mt-2 max-w-lg text-sm leading-6 text-muted-foreground">Build the connector from the repository, then pair a profile in Agent Hub. Run the local MCP server with that profile to connect your client.</p>
            <a className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-primary-text hover:underline" href={`${repository}/tree/main/packages/agent-connector`}>Connector source <ArrowUpRight className="size-3.5" /></a>
          </div>
          <div className="min-w-0 overflow-hidden rounded-md border bg-card">
            <div className="flex items-center justify-between border-b px-3 py-2 text-xs text-muted-foreground"><span className="flex items-center gap-2"><FileCode2 className="size-4" /> Shell</span><CopyButton value={command} /></div>
            <pre className="overflow-auto whitespace-pre-wrap p-4 text-xs leading-6"><code><span className="text-primary-text">node</span> packages/agent-connector/dist/cli.js <span className="text-primary-text">mcp</span>{' '}<span className="text-information">--profile</span> default</code></pre>
          </div>
        </section>
        <section className="py-10 sm:py-13">
          <h2 className="text-2xl font-semibold tracking-tight">Where enforcement happens</h2>
          <dl className="mt-5 grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-5">
            {[
              ['External agents', 'Complete assigned tasks and propose actions.'],
              ['Writarc runtime', 'Coordinates execution, dependencies, and off-chain review.'],
              ['Bloxchain governance', 'Applies native roles, guards, and approval rules.'],
              ['On-chain contracts', 'Enforce compiled limits and settle authorized actions.'],
              ['MPC participants', 'Contribute to threshold signatures using distributed shares.'],
            ].map(([title, detail]) => <div className="border-t pt-3" key={title}><dt className="text-sm font-semibold">{title}</dt><dd className="mt-1 text-sm leading-6 text-muted-foreground">{detail}</dd></div>)}
          </dl>
        </section>
      </main>
      <footer className="border-t bg-card">
        <div className="mx-auto flex max-w-[76rem] flex-wrap items-center justify-between gap-5 px-4 py-6 sm:px-8">
          <Brand />
          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
            <a className="hover:text-foreground" href={documentation}>Documentation</a>
            <a className="inline-flex items-center gap-1.5 hover:text-foreground" href={repository}>GitHub <ArrowUpRight className="size-3.5" /></a>
            <a className="hover:text-foreground" href="https://github.com/PracticalParticle/Bloxchain-Protocol">Bloxchain Protocol</a>
            <Link className="hover:text-foreground" href="/dashboard">Launch App</Link>
          </nav>
        </div>
      </footer>
    </>
  );
}
