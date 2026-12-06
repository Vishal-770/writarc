import Link from 'next/link';
import { ArrowUpRight, Bot, GitBranch, ShieldCheck } from 'lucide-react';
import { Brand } from '@/components/brand';

const showcases = [
  {
    id: 'f3eb7328-c4ea-476f-a95d-2c42a7442c54',
    title: 'Vendor Settlement Demo (Dev + Auditor)',
    badge: 'FINANCIAL_V1 · Base Sepolia',
    summary:
      '9-node governed treasury workflow with HTTP invoice read, ERC-20 balance check, Codex AI analysis, 2-of-2 DKLs23 MPC intent signing, independent Risk Review, two-stage Human Approval, and sequential on-chain settlement.',
    highlights: [
      'Action A settled 60,000,000 TUSDC on Base Sepolia',
      'Action B unlocked only after Action A settled (40,000,000 TUSDC)',
      '2-of-2 DKLs23 MPC + Bloxchain GuardController & WorkflowVault',
    ],
    icon: ShieldCheck,
  },
  {
    id: 'b71810c6-f3bb-4ef0-b38a-cdb16cdfc838',
    title: 'Conditional Treasury Triage (Multi-Branch AI + Logic.if)',
    badge: 'Ordinary · Multi-Branch DAG',
    summary:
      '10-node conditional workflow reading live BasicAccount TUSDC balance, running Codex AI risk & liquidity scoring, branching through nested logic.if gates, and cleanly halting at escalation.',
    highlights: [
      'Reads live BasicAccount ERC-20 balance on Base Sepolia',
      'AI returns schema-validated healthScore & summary',
      'Deterministic logic.if routing and branch skipping',
    ],
    icon: GitBranch,
  },
];

export const metadata = {
  title: 'Live Execution Showcase — Writarc',
  description: 'Publicly inspectable workflow executions, execution graphs, and Base Sepolia settlement receipts.',
};

export default function ShowcasePage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Brand href="/" />
          <div className="flex items-center gap-3 text-sm">
            <a href="https://writarc.mintlify.site" target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground">
              Docs
            </a>
            <Link href="/dashboard" className="rounded-md bg-primary px-3.5 py-2 font-medium text-primary-foreground hover:opacity-90">
              Open workspace
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-4 py-10 sm:px-6">
        <div className="space-y-2">
          <p className="inline-flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
            <Bot className="size-4" /> Public Execution Showcase
          </p>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Live Verified Workflow Executions</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Inspect real completed runs without signing in — including full DAG execution graphs, node attempt timelines, AI outputs, and Base Sepolia transaction receipts.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          {showcases.map((item) => (
            <article key={item.id} className="flex flex-col justify-between rounded-xl border bg-card p-6 shadow-xs">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border bg-muted px-2.5 py-0.5 text-xs font-medium">
                    <item.icon className="size-3.5" /> {item.badge}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">{item.id.slice(0, 8)}...</span>
                </div>
                <h2 className="text-xl font-semibold tracking-tight">{item.title}</h2>
                <p className="text-sm leading-relaxed text-muted-foreground">{item.summary}</p>
                <ul className="space-y-1.5 text-xs text-muted-foreground">
                  {item.highlights.map((h) => (
                    <li key={h} className="flex items-start gap-2">
                      <span className="mt-1 size-1.5 shrink-0 rounded-full bg-primary" />
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="mt-6 pt-4 border-t">
                <Link
                  href={`/showcase/${item.id}`}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
                >
                  Inspect live execution graph &amp; receipts <ArrowUpRight className="size-4" />
                </Link>
              </div>
            </article>
          ))}
        </div>
      </main>
    </div>
  );
}
