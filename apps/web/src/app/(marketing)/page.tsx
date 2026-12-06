import Link from 'next/link';
import { ArrowUpRight, Bot, Braces, Check, ChevronDown, FileCheck, Fingerprint, GitBranch, KeyRound, Landmark, Plug, ShieldCheck, Wallet } from 'lucide-react';
import { MobileSiteNav } from '@/components/mobile-site-nav';
import { AuthorityRoles, ExecutionRecord } from './governance';
import { LenisScroll } from './lenis-scroll';
import './landing.css';

export const metadata = {
  title: 'Writarc — Governed Execution Infrastructure for AI Agents',
  description: 'Not another n8n workflow automation tool. Agents decide what should happen; compiled on-chain policies, 2-of-2 DKLs23 MPC signing, and Bloxchain smart contracts enforce it on Base Sepolia.',
};

const repo = 'https://github.com/Vishal-770/writarc';
const docsUrl = 'https://writarc.mintlify.site';
const nav = [
  { label: 'Policy compiler', href: '#workflow' }, { label: 'Architecture', href: '#features' },
  { label: 'Showcase', href: '/showcase' }, { label: 'Docs', href: docsUrl },
];
const nodes = [
  { label: 'BYOA & MCP', icon: Plug, href: '#features' },
  { label: 'Policy compiler', icon: GitBranch, href: '#workflow' },
  { label: '2-of-2 DKLs23 MPC', icon: Fingerprint, href: '#faq' },
  { label: 'Bloxchain', icon: Landmark, href: '#proof' },
];
const features = [
  { title: '1. Agent intelligence (BYOA)', body: 'Bring your own agents—Claude Code, Codex, Antigravity, or custom TypeScript runners—via MCP and SDKs. Task-only agents onboard walletlessly using Ed25519 proof-of-possession. Agents reason and propose; they never hold unrestricted wallet authority.', icon: Bot, field: 'Layer 01 · Reasoning', value: 'Proposed intent' },
  { title: '2. Writarc governance engine', body: 'Studio compiles directed acyclic graphs into immutable versioned plans with deterministic graph, plan, and canonical policy hashes. PostgreSQL durable queues, lease fencing, and atomic RPC budget accounting run alongside independent risk review and human approval.', icon: Braces, field: 'Layer 02 · Authorization', value: 'Plan + policy hash' },
  { title: '3. Cryptographic signing', body: 'Authorize EIP-712 payment intents using a local encrypted EOA keystore or genuine 2-of-2 DKLs23 threshold ECDSA. Independent participant processes store encrypted key shares—no complete private key ever exists in the API or database.', icon: Fingerprint, field: 'Layer 03 · Signing', value: '2-of-2 MPC / EIP-712' },
  { title: '4. On-chain enforcement', body: 'Bloxchain BasicAccount, RuntimeRBAC, and GuardController restrict callable targets, roles, and functions. WorkflowVault cryptographically verifies signatures, token/recipient allowlists, per-action caps, global budgets, expiry, and execution dependencies before releasing funds.', icon: ShieldCheck, field: 'Layer 04 · Execution', value: 'Base Sepolia receipt' },
];
const proof = [
  ['2-of-2 DKLs23 MPC settlement', 'Two independent participant processes jointly signed the payment intent without assembling a full key.', '0x904e6259745affd746e4ea3ff73a35352e0582872106c4fb3b18a404370ddae6'],
  ['Policy dependency enforcement', 'The second protected payment settled only after WorkflowVault verified its prerequisite payment.', '0x75186fcf104ee30416333964bfb2bc595b76e1b9d820eb16a2999a41e631c69e'],
  ['Native cancellation & replay block', 'Owner cancelled a pending Bloxchain meta-transaction request; replayed approvals are rejected.', '0xf7221c13bd6e280f5aeab10a8dfe1a2cc97a86e762c41f3fb86ac39592d966f7'],
];
const questions = [
  ['How is Writarc different from n8n or Zapier?', 'n8n and workflow tools run off-chain API scripts where a single server or API key has full authority. Writarc is governed execution infrastructure: the workflow graph is just the interface to compile immutable on-chain spending policies, separation-of-duties approvals, and 2-of-2 DKLs23 MPC signatures enforced by Bloxchain smart contracts.'],
  ['Which agents can I connect (BYOA)?', 'Connect Claude Code, Codex, Antigravity, or custom TypeScript agents via MCP and the Writarc SDK. Agents can onboard without a wallet using Ed25519 installation-key proof-of-possession, or sign intents via the local encrypted EOA connector or 2-of-2 MPC.'],
  ['What does the deterministic policy compiler produce?', 'It validates the DAG and data bindings, then outputs immutable published versions with deterministic graph hashes, execution plan hashes, and canonical policy hashes bound to on-chain WorkflowVault rules.'],
  ['Where are permissions and spending limits enforced?', 'Not in the API server—on-chain. Bloxchain RuntimeRBAC and GuardController restrict who can call the vault and which function runs. WorkflowVault cryptographically verifies EIP-712 signatures, token and recipient allowlists, per-action caps, global budgets, expiry, and prerequisite payment dependencies.'],
  ['How does 2-of-2 DKLs23 MPC signing work?', 'Two independent participant processes hold separate encrypted key shares and jointly produce one threshold ECDSA signature over a typed payment intent. Neither the API nor the database ever holds a complete private key. (Running both participants on separate hosts provides independent host security boundaries.)'],
  ['Which actions are enforced on-chain right now?', 'On Base Sepolia, the governance boundary protects financial execution through WorkflowVault and Bloxchain. Arbitrary smart contract calls (chain.governedCall) are currently disabled on Base Sepolia, and ordinary agent tasks or HTTP reads run off-chain.'],
  ['Is the broadcaster another agent wallet?', 'No. The restricted broadcaster is a transaction relayer with no independent approval power—it can only relay meta-transactions already authorized by the designated signers.'],
  ['How does Writarc handle reliability, revocation, and reconciliation?', 'PostgreSQL durable queues with lease fencing prevent stale workers from executing tasks, while atomic budget accounting caps background RPC usage. Owners can cancel pending Bloxchain requests, revoke vault policies, refund remaining balances, and reconcile inner Bloxchain execution status from receipts.'],
];

export default function LandingPage() {
  return <div className="wr-site"><LenisScroll /><a className="wr-skip" href="#content">Skip to content</a>
    <div className="wr-ink wr-hero">
      <header className="wr-wrap wr-nav">
        <Link href="/" className="wr-brand"><i className="wr-mark" />Writarc</Link>
        <nav aria-label="Main navigation">{nav.map(n => <a key={n.href} href={n.href}>{n.label}</a>)}</nav>
        <Link href="/dashboard" className="wr-button">Open workspace <ArrowUpRight /></Link><MobileSiteNav links={nav}/>
      </header>
      <section id="content" aria-labelledby="hero-title" className="wr-stage">
        <svg className="wr-wires" viewBox="0 0 1000 440" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="8 5"><path d="M-30 30 115 150 80 318 500 338 905 305 940 145 1040 64"/><path d="M80 318 50 417 -20 417 M905 305 935 421 1030 421"/></g></svg>
        <div className="wr-lead"><p className="wr-kicker">On-chain permissions for agent payments</p><h1 id="hero-title">Governed execution<br/>for AI agents</h1><p>Agents propose payments. On Base Sepolia, Bloxchain checks who may execute them, and WorkflowVault verifies the signatures and spending policy before releasing funds.</p><a href="#workflow" className="wr-button">See the policy compiler <ArrowUpRight/></a></div>
        <div className="wr-hub" aria-hidden="true"><i className="wr-mark"/></div>
        {nodes.map(({label,icon:Icon,href},i)=><a className={`wr-port wr-port-${i}`} key={label} href={href} aria-label={label}><Icon/></a>)}
      </section>
      <div className="wr-tech wr-wrap">{nodes.map(n=><a key={n.label} href={n.href}>{n.label}</a>)}</div>
    </div>
    <main>
      <section id="workflow">
        <div className="wr-wrap wr-intro"><p className="wr-kicker">From workflow automation to financial authorization</p><h2>Define the policy in Studio.<br/>Enforce it on-chain.</h2><p>If you use n8n, the workflow graph will feel familiar. Writarc adds a separate authorization step for moving funds. A completed task can propose a transfer. Only a permitted account call with valid signatures, an approved recipient, and sufficient budget can settle it.</p><Link href="/workflows" className="wr-button">Open Studio <ArrowUpRight/></Link></div>
        <div className="wr-grid">{[
          {value:'420',title:'USDC intent bound to policy',body:'The signed EIP-712 intent binds the approved token, recipient, workflow run, and canonical policy hash.',icon:FileCheck,detail:'Policy-bound EIP-712 intent'},
          {value:'500',title:'USDC on-chain vault limit',body:'WorkflowVault enforces token & recipient restrictions, per-action caps, global budgets, expiry, and dependencies.',icon:Wallet,detail:'Checked by WorkflowVault'},
          {value:'2/2',title:'DKLs23 MPC + Multi-party',body:'2-of-2 threshold ECDSA signing plus independent risk review and human approval—zero full keys in DB.',icon:KeyRound,detail:'2-of-2 MPC + Risk + Human'},
        ].map(({value,title,body,icon:Icon,detail})=><article key={title}><strong>{value}</strong><h3>{title}</h3><p>{body}</p><div className="wr-sample"><Icon/>{detail}</div></article>)}</div>
      </section>
      <section id="features" className="wr-muted"><div className="wr-wrap wr-split"><div><p className="wr-kicker">Four-layer architecture</p><h2>Intelligence proposes.<br/>Cryptography enforces.</h2><p>Connect Claude, Codex, or custom agents. Writarc separates reasoning from authorization, threshold signing, and on-chain Bloxchain settlement.</p></div><div>{features.map(({title,body,icon:Icon,field,value},i)=><article className="wr-feature" key={title}><div><small>0{i+1}</small><h3>{title}</h3><p>{body}</p></div><div className="wr-spec"><Icon/><small>{field}</small><b>{value}</b></div></article>)}</div></div></section>
      <AuthorityRoles />
      <section id="proof" className="wr-ink"><div className="wr-proof"><div className="wr-events">{['2-of-2 MPC signed','Risk review passed','Bloxchain approved'].map(v=><span key={v}><Check/>{v}</span>)}</div><div className="wr-seal"><Check/></div><p className="wr-kicker">Base Sepolia · Live Proof</p><h2>3 verified receipts</h2><p>Real Base Sepolia transactions proving 2-of-2 DKLs23 MPC settlement, dependency enforcement, and native cancellation.</p><div className="flex flex-wrap justify-center gap-3"><Link className="wr-button" href="/showcase">Live execution showcase <ArrowUpRight/></Link><a className="wr-button" href={docsUrl+'/architecture/end-to-end-settlement-flow'} target="_blank" rel="noreferrer">Settlement architecture <ArrowUpRight/></a></div></div>
        <div className="wr-grid">{proof.map(([title,body,hash])=><article key={title}><h3>{title}</h3><p>{body}</p><a className="wr-link" href={'https://sepolia.basescan.org/tx/'+hash}>Inspect receipt <ArrowUpRight/></a></article>)}</div>
        <ExecutionRecord repository={docsUrl} />
      </section>
      <section className="wr-muted" id="faq"><div className="wr-wrap wr-split"><div><p className="wr-kicker">FAQ</p><h2>Frequently asked questions</h2></div><div>{questions.map(([q,a])=><details className="wr-question" key={q}><summary>{q}<ChevronDown/></summary><p>{a}</p></details>)}</div></div></section>
      <section id="resources"><div className="wr-wrap wr-intro"><p className="wr-kicker">Resources</p><h2>Build with Writarc</h2><p>Set up an agent or inspect the contracts behind a protected payment.</p></div>
        <div className="wr-grid">{[['Connect an agent','Pair an MCP client with your workspace.','Connector guide',docsUrl+'/ai-connections/byoa-mcp'],['Build a custom runner','Use the TypeScript SDK and agent runner guide.','SDK guide',docsUrl+'/ai-connections/antigravity-and-custom'],['Inspect the contracts','Read how Bloxchain and WorkflowVault enforce policies.','Contracts docs',docsUrl+'/contracts/workflow-vault']].map(([title,body,label,href])=><article key={title}><h3>{title}</h3><p>{body}</p><a href={href} target="_blank" rel="noreferrer" className="wr-button">{label}<ArrowUpRight/></a></article>)}</div></section>
    </main>
    <footer className="wr-ink"><div className="wr-wordmark" aria-hidden="true"><i className="wr-mark"/>Writarc</div><div className="wr-wrap wr-foot"><Link href="/" className="wr-brand">Writarc</Link><nav aria-label="Footer navigation"><a href="#workflow">Workflow</a><Link href="/showcase">Showcase</Link><a href="#faq">FAQ</a><a href={docsUrl} target="_blank" rel="noreferrer">Docs</a><a href={repo}>GitHub</a><Link href="/dashboard">Workspace</Link></nav></div></footer>
  </div>;
}
