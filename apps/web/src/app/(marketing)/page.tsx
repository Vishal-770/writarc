import type { Metadata } from 'next';
import { ArrowDown, ArrowRight, ArrowUpRight } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { Brand } from '@/components/brand';
import { MarketingWorkflow } from '@/components/marketing-workflow';
import { MobileSiteNav } from '@/components/mobile-site-nav';
import { CopyButton } from '@/components/shared';
import { Button } from '@/components/ui/button';

const repository = 'https://github.com/Vishal-770/writarc';
const documentation = `${repository}/blob/main/README.md`;
const connectorCommand = 'node packages/agent-connector/dist/cli.js mcp --profile default';
const capabilities = [
  { title: 'Compile', description: 'Turn a workflow into an execution plan and a policy hash you can inspect.' },
  { title: 'Approve', description: 'Separate the proposer, risk reviewer, and human approver before settlement.' },
  { title: 'Trace', description: 'Follow each step, approval, and on-chain receipt in the execution history.' },
];
const nav = [
  { label: 'How it works', href: '#how-it-works' },
  { label: 'Developers', href: '#developers' },
  { label: 'GitHub', href: repository },
];

export const metadata: Metadata = {
  other: { 'page-type': 'software', 'site-kind': 'software' },
};

export default function LandingPage() {
  return (
    <div className="marketing-page bg-background">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:z-30 focus:bg-card focus:p-3">Skip to content</a>
      <header className="nav sticky top-0 z-20 border-b bg-background">
        <div className="wrap marketing-shell flex h-16 items-center justify-between gap-4 sm:h-[4.5rem]">
          <Brand className="nav__logo min-h-11" />
          <nav aria-label="Main navigation" className="hidden items-center gap-8 text-sm text-muted-foreground md:flex">
            {nav.map(({ label, href }) => <a key={href} href={href} className="transition-colors hover:text-foreground">{label}</a>)}
          </nav>
          <div className="flex items-center gap-2 sm:gap-3">
            <Button variant="outline" className="hidden sm:inline-flex" render={<Link href="/dashboard" />} nativeButton={false}>Open workspace <ArrowUpRight /></Button>
            <MobileSiteNav links={nav} />
          </div>
        </div>
      </header>

      <main id="main-content">
        <section className="wrap hero marketing-shell marketing-hero grid items-center gap-8 pb-10 pt-10 sm:py-12 lg:grid-cols-[0.83fr_1fr] lg:gap-11 lg:py-12 xl:gap-18" data-enter>
          <div className="hero__text marketing-entrance">
            <p className="mb-5 flex items-center gap-2.5 text-xs font-medium text-primary-text sm:mb-7">
              <span className="size-1.5 rounded-full bg-primary" />Agent workflow governance on Base Sepolia
            </p>
            <h1 className="text-[clamp(2.9rem,5.05vw,5rem)] font-semibold leading-[1.02] tracking-[-0.067em]">
              Build workflows. <span className="block text-primary-text">Govern payments.</span>
            </h1>
            <p className="hero__lead mt-6 max-w-[38ch] text-base leading-relaxed text-muted-foreground sm:mt-7 sm:text-lg">
              Connect your agents, build visual workflows, and put payments behind on-chain approvals and spending limits.
            </p>
            <div className="btn-row mt-7 flex flex-wrap items-center gap-x-5 gap-y-3 sm:mt-9">
              <Button size="lg" render={<Link href="/dashboard" />} nativeButton={false}>Open workspace <ArrowUpRight /></Button>
              <a href="#how-it-works" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium underline-offset-4 hover:underline">See how it works <ArrowDown className="size-4 text-primary-text" /></a>
            </div>
          </div>
          <div className="hero__art marketing-art marketing-entrance relative isolate overflow-hidden rounded-[1.1rem] bg-[oklch(.26_.025_273)]">
            <Image src="/brand/routing-study.webp" alt="" fill priority sizes="(min-width: 1280px) 690px, (min-width: 1024px) 53vw, 94vw" className="object-cover" />
          </div>
        </section>

        <section id="how-it-works" className="scroll-mt-20 border-y bg-card">
          <div className="wrap marketing-shell marketing-section flex flex-col justify-center py-16 sm:py-24">
            <div className="mb-8 grid items-end gap-4 lg:grid-cols-[1fr_.64fr] lg:gap-14">
              <h2 className="max-w-[16ch] text-4xl font-semibold leading-[1.04] tracking-[-0.056em] sm:text-6xl">From invoice to approved payment.</h2>
              <p className="max-w-[42ch] text-base leading-relaxed text-muted-foreground">
                An agent can review an invoice. The workflow can require independent approval and enforce the payment limit at settlement.
              </p>
            </div>
            <MarketingWorkflow />
            <dl className="mt-8 grid gap-x-8 gap-y-4 sm:grid-cols-3 sm:mt-10">
              {capabilities.map(({ title, description }) => (
                <div className="border-t pt-3" key={title}>
                  <dt className="text-sm font-semibold">{title}</dt>
                  <dd className="mt-1 max-w-[35ch] text-sm leading-relaxed text-muted-foreground">{description}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section id="developers" className="wrap marketing-shell grid scroll-mt-20 gap-8 py-16 sm:py-24 lg:grid-cols-[.8fr_1fr] lg:items-center lg:gap-16">
          <div>
            <h2 className="max-w-[16ch] text-4xl font-semibold leading-[1.04] tracking-[-0.056em] sm:text-6xl">Bring the agent you already use.</h2>
            <p className="mt-5 max-w-md leading-relaxed text-muted-foreground">
              Pair an MCP client or connect a custom runner through the SDK. Use Studio to define which tasks it receives and which actions need approval.
            </p>
            <a href={documentation} className="mt-6 inline-flex min-h-10 items-center gap-2 text-sm font-medium text-primary-text underline-offset-4 hover:underline">
              Read the setup guide <ArrowRight className="size-4" />
            </a>
          </div>
          <div className="min-w-0 overflow-hidden rounded-xl border bg-card">
            <div className="flex items-center justify-between border-b px-4 py-2.5"><span className="text-sm font-medium">Local MCP connector</span><CopyButton value={connectorCommand} /></div>
            <pre className="overflow-auto border-b p-4 sm:p-6"><code className="font-mono text-xs leading-loose sm:text-sm"><span className="text-primary-text">node</span> packages/agent-connector/dist/cli.js{' \\'}{'\n'}  <span className="text-primary-text">mcp</span> --profile default</code></pre>
            <div className="grid gap-px bg-border sm:grid-cols-2">
              <a href={`${repository}/tree/main/docs/providers`} className="flex items-center justify-between gap-2 bg-card px-4 py-3 text-sm font-medium transition-colors hover:bg-muted">MCP connector guide <ArrowUpRight className="size-4 text-primary-text" /></a>
              <a href={`${repository}/blob/main/examples/custom-agent-runner.ts`} className="flex items-center justify-between gap-2 bg-card px-4 py-3 text-sm font-medium transition-colors hover:bg-muted">Custom runner example <ArrowUpRight className="size-4 text-primary-text" /></a>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t bg-card">
        <div className="wrap marketing-shell flex flex-wrap items-center justify-between gap-6 py-7">
          <Brand />
          <nav className="flex flex-wrap items-center gap-5 text-sm text-muted-foreground" aria-label="Footer navigation">
            <a href={documentation} className="hover:text-foreground">Documentation</a>
            <a href={repository} className="hover:text-foreground">GitHub</a>
            <a href="https://github.com/PracticalParticle/Bloxchain-Protocol" className="hover:text-foreground">Bloxchain</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
