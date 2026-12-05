import type { Metadata } from 'next';
import { ArrowDown, ArrowRight, ArrowUpRight } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { EnforcementLayers, SettlementEvidence } from '@/components/bloxchain-architecture';
import { BloxchainExplorer } from '@/components/bloxchain-explorer';
import { Brand } from '@/components/brand';
import { CompilerExplorer, ConnectorExplorer } from '@/components/marketing-explorers';
import { DataBoundaries, SigningBoundary } from '@/components/marketing-security';
import { MarketingWorkflow } from '@/components/marketing-workflow';
import { MobileSiteNav } from '@/components/mobile-site-nav';
import { PolicyPlayground } from '@/components/policy-playground';
import { Button } from '@/components/ui/button';

const repository = 'https://github.com/Vishal-770/writarc';
const documentation = `${repository}/blob/main/README.md`;
const capabilities = [
  { title: 'Compile', description: 'Turn a workflow into an execution plan and a policy hash you can inspect.' },
  { title: 'Approve', description: 'Separate the proposer, risk reviewer, and human approver before settlement.' },
  { title: 'Trace', description: 'Follow each step, approval, and on-chain receipt in the execution history.' },
];
const nav = [
  { label: 'How it works', href: '#how-it-works' },
  { label: 'Compiler', href: '#compiler' },
  { label: 'Bloxchain', href: '#bloxchain' },
  { label: 'Security', href: '#security' },
  { label: 'Connector', href: '#developers' },
];

export const metadata: Metadata = {
  description: 'Connect your agents, build visual workflows, and enforce payment approvals and budgets with Writarc and Bloxchain on Base Sepolia.',
  other: { 'page-type': 'software', 'site-kind': 'software' },
};

export default function LandingPage() {
  return (
    <div className="marketing-page bg-background">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:z-30 focus:bg-card focus:p-3">Skip to content</a>
      <header className="nav sticky top-0 z-20 border-b bg-background">
        <div className="wrap marketing-shell flex h-16 items-center justify-between gap-4 sm:h-[4.5rem]">
          <Brand className="nav__logo min-h-11" />
          <nav aria-label="Main navigation" className="hidden items-center gap-4 text-sm text-muted-foreground md:flex lg:gap-8">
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
              <span className="size-1.5 rounded-full bg-primary" />Agent workflows with Bloxchain
            </p>
            <h1 className="text-[clamp(2.9rem,5.05vw,5rem)] font-semibold leading-[1.02] tracking-[-0.067em]">
              Give agents work. <span className="block text-balance text-primary-text">Keep control of funds.</span>
            </h1>
            <p className="hero__lead mt-6 max-w-[44ch] text-base leading-relaxed text-muted-foreground sm:mt-7 sm:text-lg">
              Build workflows for the agents you already use. When a run moves funds, Bloxchain and Writarc enforce who can approve the payment, where it goes, and how much it can spend.
            </p>
            <div className="btn-row mt-7 flex flex-wrap items-center gap-x-5 gap-y-3 sm:mt-9">
              <Button size="lg" render={<Link href="/dashboard" />} nativeButton={false}>Open workspace <ArrowUpRight /></Button>
              <a href="#how-it-works" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium underline-offset-4 hover:underline">Follow a payment <ArrowDown className="size-4 text-primary-text" /></a>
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

        <section id="compiler" className="scroll-mt-20 border-b">
          <div className="wrap marketing-shell grid items-center gap-8 py-16 sm:py-24 lg:grid-cols-[.72fr_1fr] lg:gap-14">
            <div>
              <p className="mb-3 text-sm font-medium text-primary-text">V3 workflow compiler</p>
              <h2 className="max-w-[15ch] text-4xl font-semibold leading-[1.04] tracking-[-0.056em] sm:text-6xl">See what your workflow will run.</h2>
              <p className="mt-5 max-w-[41ch] leading-relaxed text-muted-foreground">
                Connect triggers, agent tasks, conditions, data mappings, and contract reads in Studio. V3 validates the graph and compiles it into a versioned execution plan.
              </p>
              <p className="mt-3 max-w-[41ch] text-sm leading-relaxed text-muted-foreground">
                Ordinary workflows run off-chain. A protected payment adds deployment artifacts for Base Sepolia.
              </p>
            </div>
            <CompilerExplorer />
          </div>
        </section>

        <section id="bloxchain" className="scroll-mt-24 border-b bg-muted/30">
          <div className="wrap marketing-shell py-16 sm:py-24">
            <div className="grid items-end gap-4 lg:grid-cols-[1fr_.75fr] lg:gap-14">
              <div>
                <p className="mb-3 text-sm font-medium text-primary-text">Bloxchain on Base Sepolia</p>
                <h2 className="max-w-[17ch] text-4xl font-semibold leading-[1.04] tracking-[-0.056em] sm:text-6xl">Every payment clears two on-chain checks.</h2>
              </div>
              <div>
                <p className="max-w-[48ch] leading-relaxed text-muted-foreground">
                  Writarc compiles a protected payment into a vault policy and a permission manifest. The manifest configures which roles can act on the Bloxchain account and which vault functions they can call.
                </p>
                <a href={`${repository}/blob/main/docs/sponsor/integration.md`} className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary-text underline-offset-4 hover:underline">Read the Bloxchain integration <ArrowUpRight className="size-4" /></a>
              </div>
            </div>
            <div className="mt-8">
              <EnforcementLayers />
            </div>
            <div className="mt-10 grid items-center gap-6 lg:mt-14 lg:grid-cols-[.55fr_1fr] lg:gap-14">
              <div>
                <h3 className="max-w-[19ch] text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">From signed intent to settlement</h3>
                <p className="mt-3 max-w-[38ch] text-sm leading-relaxed text-muted-foreground">
                  The human approves the payment intent for WorkflowVault and separately authorizes the Bloxchain request. The relayed request can execute once the account accepts that approval.
                </p>
              </div>
              <BloxchainExplorer />
            </div>
          </div>
        </section>

        <section id="policy-example" className="scroll-mt-24 border-b bg-card">
          <div className="wrap marketing-shell grid items-center gap-8 py-16 sm:py-24 lg:grid-cols-[.65fr_1fr] lg:gap-14">
            <div>
              <h2 className="max-w-[15ch] text-4xl font-semibold leading-[1.04] tracking-[-0.056em] sm:text-6xl">Try an invoice against its policy.</h2>
              <p className="mt-5 max-w-[40ch] leading-relaxed text-muted-foreground">
                This example sets a 500 USDC limit and requires an independent risk review and a human approval. Try changing the amount or clearing an approval to see where the payment stops.
              </p>
            </div>
            <PolicyPlayground />
          </div>
        </section>

        <section id="proof" className="scroll-mt-24 border-b">
          <div className="wrap marketing-shell py-14 sm:py-20">
            <SettlementEvidence proofUrl={`${repository}/blob/main/docs/sponsor/proof.md`} />
          </div>
        </section>

        <section id="security" className="scroll-mt-20 border-b bg-muted/30">
          <div className="wrap marketing-shell py-16 sm:py-24">
            <div className="grid items-center gap-8 lg:grid-cols-[.85fr_1fr] lg:gap-14">
              <div>
                <p className="mb-3 text-sm font-medium text-primary-text">Signing and data privacy</p>
                <h2 className="max-w-[14ch] text-4xl font-semibold leading-[1.04] tracking-[-0.056em] sm:text-6xl">Two key shares, one payment signature.</h2>
                <p className="mt-5 max-w-[43ch] leading-relaxed text-muted-foreground">
                  A proposer can use a verified 2-of-2 MPC signer. Both participants contribute to a single signature for the payment intent. The full private key is never assembled.
                </p>
                <a href={`${repository}/blob/main/docs/mpc/architecture.md`} className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary-text underline-offset-4 hover:underline">Read the MPC architecture <ArrowRight className="size-4" /></a>
              </div>
              <SigningBoundary />
            </div>
            <div className="mt-9 sm:mt-12">
              <DataBoundaries />
            </div>
          </div>
        </section>

        <section id="developers" className="wrap marketing-shell grid scroll-mt-20 gap-8 py-16 sm:py-24 lg:grid-cols-[.72fr_1fr] lg:items-center lg:gap-14">
          <div>
            <p className="mb-3 text-sm font-medium text-primary-text">Agent Hub and local connector</p>
            <h2 className="max-w-[15ch] text-4xl font-semibold leading-[1.04] tracking-[-0.056em] sm:text-6xl">Bring the agent you already use.</h2>
            <p className="mt-5 max-w-[42ch] leading-relaxed text-muted-foreground">
              Pair an MCP client, run a local worker, or connect your own integration through the TypeScript SDK. Studio assigns tasks to the agents you choose.
            </p>
            <p className="mt-3 max-w-[42ch] text-sm leading-relaxed text-muted-foreground">
              A task-only agent can pair with an Ed25519 installation key. Assign a separately verified signer when an agent needs to authorize a protected payment.
            </p>
          </div>
          <ConnectorExplorer repository={repository} />
        </section>

        <section className="border-t bg-muted/40">
          <div className="wrap marketing-shell flex flex-wrap items-center justify-between gap-6 py-12 sm:py-16">
            <h2 className="text-3xl font-semibold tracking-[-0.045em] sm:text-4xl">Start with a workflow.</h2>
            <div className="flex flex-wrap items-center gap-3">
              <Button render={<Link href="/workflows" />} nativeButton={false}>Open Studio <ArrowUpRight /></Button>
              <Button variant="outline" render={<Link href="/agents" />} nativeButton={false}>Open Agent Hub <ArrowUpRight /></Button>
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
