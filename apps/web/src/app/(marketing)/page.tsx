import type { Metadata } from 'next';
import { ArrowDown, ArrowRight, ArrowUpRight } from 'lucide-react';
import Link from 'next/link';
import { EnforcementLayers, SettlementEvidence } from '@/components/bloxchain-architecture';
import { BloxchainExplorer } from '@/components/bloxchain-explorer';
import { Brand } from '@/components/brand';
import { CompilerExplorer, ConnectorExplorer } from '@/components/marketing-explorers';
import { DataBoundaries, SigningBoundary } from '@/components/marketing-security';
import { LandingMotion } from '@/components/landing-motion';
import { MarketingWorkflow } from '@/components/marketing-workflow';
import { MobileSiteNav } from '@/components/mobile-site-nav';
import { PolicyPlayground } from '@/components/policy-playground';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const repository = 'https://github.com/Vishal-770/writarc';
const documentation = `${repository}/blob/main/README.md`;
const nav = [
  { label: 'Workflow', href: '#how-it-works' },
  { label: 'Bloxchain', href: '#bloxchain' },
  { label: 'Security', href: '#security' },
  { label: 'Connector', href: '#developers' },
  { label: 'Testnet proof', href: '#proof' },
];

export const metadata: Metadata = {
  description: 'Connect your agents, build visual workflows, and enforce payment approvals and budgets with Writarc and Bloxchain on Base Sepolia.',
  other: { 'page-type': 'software', 'site-kind': 'software' },
};

export default function LandingPage() {
  return (
    <LandingMotion>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:z-30 focus:bg-card focus:p-3 focus:text-card-foreground">Skip to content</a>
      <header className="bg-background sticky top-0 z-20 border-b">
        <div className="wrap marketing-shell flex h-16 items-center justify-between gap-4 sm:h-[4.5rem]">
          <Brand className="min-h-11" />
          <nav aria-label="Main navigation" className="hidden items-center gap-5 text-sm text-muted-foreground md:flex lg:gap-8">
            {nav.map(({ label, href }) => <a key={href} href={href} className="inline-flex min-h-11 items-center transition-colors hover:text-foreground">{label}</a>)}
          </nav>
          <div className="flex items-center gap-2 sm:gap-3">
            <Link href="/dashboard" className={cn(buttonVariants({ variant: 'outline' }), "hidden sm:inline-flex")}>Open workspace <ArrowUpRight /></Link>
            <MobileSiteNav links={nav} />
          </div>
        </div>
      </header>

      <main id="main-content">
        <section className="marketing-shell pb-14 pt-12 sm:pb-20 sm:pt-20">
          <div className="grid items-end gap-6 lg:grid-cols-[1.15fr_.85fr] lg:gap-16">
            <h1 data-hero-enter className="max-w-[17ch] text-balance text-[clamp(2.75rem,5.4vw,5.25rem)] font-semibold leading-[1.02] tracking-[-.055em]">Payment workflows for AI agents</h1>
            <div data-hero-enter>
              <p className="max-w-[44ch] leading-relaxed text-muted-foreground">Connect your agent, set a spending limit, and choose who approves each payment. Bloxchain and WorkflowVault enforce those rules on Base Sepolia.</p>
              <div className="mt-5 flex flex-wrap items-center gap-5">
                <Link href="/dashboard" className={buttonVariants()}>Open workspace <ArrowUpRight /></Link>
                <a href="#proof" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary-text hover:underline">View receipts <ArrowDown className="size-4" /></a>
              </div>
            </div>
          </div>
          <div id="how-it-works" className="mt-9 scroll-mt-24 sm:mt-12"><MarketingWorkflow /></div>
        </section>

        <section id="compiler" className="scroll-mt-24 border-y bg-card">
          <div className="wrap marketing-shell grid items-center gap-8 py-16 sm:py-16 lg:grid-cols-[.72fr_1fr] lg:gap-14">
            <div>
              <p className="pitch-label">Workflow compiler</p>
              <h2 className="pitch-heading max-w-[15ch]">Inspect the execution plan</h2>
              <p className="mt-5 max-w-[41ch] leading-relaxed text-muted-foreground">
                Connect triggers, agent tasks, conditions, data mappings, and contract reads in Studio. The compiler checks the workflow and produces an execution plan you can inspect.
              </p>
              <p className="mt-3 max-w-[41ch] text-sm leading-relaxed text-muted-foreground">
                Ordinary workflows run off-chain. A protected payment adds deployment artifacts for Base Sepolia.
              </p>
            </div>
            <CompilerExplorer />
          </div>
        </section>

        <section id="bloxchain" className="bg-background scroll-mt-24">
          <div className="marketing-shell py-16 sm:py-16 lg:py-20">
            <div className="grid items-end gap-5 lg:grid-cols-[1fr_.72fr] lg:gap-14">
              <div>
                <p className="pitch-label">Bloxchain on Base Sepolia</p>
                <h2 className="pitch-heading max-w-[15ch]">How settlement works</h2>
              </div>
              <div>
                <p className="max-w-[43ch] leading-relaxed text-muted-foreground">
                  The compiler produces a vault policy and a permission manifest. The manifest configures who can act through the Bloxchain account and which vault functions they can call.
                </p>
                <a href={`${repository}/blob/main/docs/sponsor/integration.md`} className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary-text underline-offset-4 hover:underline">Read the Bloxchain integration <ArrowUpRight className="size-4" /></a>
              </div>
            </div>
            <EnforcementLayers />
            <div className="mt-12 grid items-start gap-6 lg:mt-16 lg:grid-cols-[.57fr_1fr] lg:gap-14">
              <div>
                <h3 className="max-w-[19ch] text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">From signed intent to settlement</h3>
                <p className="mt-3 max-w-[38ch] text-sm leading-relaxed text-muted-foreground">
                  The human approves the payment intent for WorkflowVault and separately authorizes the Bloxchain request. Explore each action in order.
                </p>
              </div>
              <BloxchainExplorer />
            </div>
          </div>
        </section>

        <section id="policy-example" className="scroll-mt-24 border-b bg-card">
          <div className="wrap marketing-shell grid items-center gap-8 py-16 sm:py-16 lg:grid-cols-[.65fr_1fr] lg:gap-14">
            <div>
              <h2 className="pitch-heading max-w-[15ch]">Test a payment policy</h2>
              <p className="mt-5 max-w-[40ch] leading-relaxed text-muted-foreground">
                This example sets a 500 USDC limit and requires an independent risk review and a human approval. Try changing the amount or clearing an approval to see where the payment stops.
              </p>
            </div>
            <PolicyPlayground />
          </div>
        </section>

        <section id="security" className="scroll-mt-20 border-b bg-muted/30">
          <div className="wrap marketing-shell py-16 sm:py-16">
            <div className="grid items-center gap-8 lg:grid-cols-[.85fr_1fr] lg:gap-14">
              <div>
                <p className="pitch-label">Signing and data privacy</p>
                <h2 className="pitch-heading max-w-[14ch]">How MPC signing works</h2>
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

        <section id="developers" className="wrap marketing-shell grid scroll-mt-20 gap-8 py-16 sm:py-16 lg:grid-cols-[.72fr_1fr] lg:items-center lg:gap-14">
          <div>
            <p className="pitch-label">Agent Hub and local connector</p>
            <h2 className="pitch-heading max-w-[15ch]">Connect your agent</h2>
            <p className="mt-5 max-w-[42ch] leading-relaxed text-muted-foreground">
              Pair an MCP client, run a local worker, or connect your own integration through the TypeScript SDK. Studio assigns tasks to the agents you choose.
            </p>
            <p className="mt-3 max-w-[42ch] text-sm leading-relaxed text-muted-foreground">
              A task-only agent can pair with an Ed25519 installation key. Assign a separately verified signer when an agent needs to authorize a protected payment.
            </p>
          </div>
          <ConnectorExplorer repository={repository} />
        </section>

        <section id="proof" className="scroll-mt-24 border-b">
          <div className="wrap marketing-shell py-14 sm:py-20">
            <SettlementEvidence proofUrl={`${repository}/blob/main/docs/sponsor/proof.md`} />
          </div>
        </section>

        <section className="border-t bg-muted/35">
          <div className="marketing-shell flex flex-wrap items-end justify-between gap-7 py-14 sm:py-20">
            <div>
              <p className="pitch-label">Writarc Studio</p>
              <h2 className="max-w-[17ch] text-4xl font-semibold leading-[1.03] tracking-[-.058em] sm:text-6xl">Create a workflow</h2>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Link href="/dashboard" className={cn(buttonVariants({ size: 'lg' }), "font-semibold")}>Open workspace <ArrowUpRight /></Link>
              <a href={documentation} className="inline-flex min-h-11 items-center gap-2 px-2 text-sm font-medium text-muted-foreground underline-offset-4 hover:underline">Read the docs <ArrowUpRight className="size-4" /></a>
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
    </LandingMotion>
  );
}
