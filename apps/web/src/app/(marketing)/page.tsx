import Link from 'next/link';
import { ArrowUpRight, Bot, Braces, Check, ChevronDown, FileCheck, Fingerprint, GitBranch, KeyRound, Landmark, Plug, ShieldCheck, Wallet } from 'lucide-react';
import { MobileSiteNav } from '@/components/mobile-site-nav';
import './landing.css';

const repo = 'https://github.com/Vishal-770/writarc';
const nav = [
  { label: 'Workflow', href: '#workflow' }, { label: 'Features', href: '#features' },
  { label: 'On-chain proof', href: '#proof' }, { label: 'Resources', href: '#resources' },
];
const nodes = [
  { label: 'Agent connector', icon: Plug, href: '#features' },
  { label: 'Workflow Studio', icon: GitBranch, href: '#workflow' },
  { label: 'MPC signing', icon: Fingerprint, href: '#faq' },
  { label: 'Bloxchain', icon: Landmark, href: '#proof' },
];
const features = [
  { title: 'Pair a local agent', body: 'Connect an MCP client or a local runner. Studio assigns work to the paired agent.', icon: Bot, field: 'Local connector', value: 'MCP client' },
  { title: 'Compile the workflow', body: 'Inspect the execution plan. Protected payments also produce a policy hash and a Bloxchain permission manifest.', icon: Braces, field: 'Compiler output', value: 'Permission manifest' },
  { title: 'Authorize the payment', body: 'A risk reviewer and a human approver sign the intent. The human also authorizes the Bloxchain execution request.', icon: ShieldCheck, field: 'Required signers', value: 'Risk reviewer + human' },
];
const proof = [
  ['MPC-signed settlement', 'Two participants jointly signed the payment intent.', '0x904e6259745affd746e4ea3ff73a35352e0582872106c4fb3b18a404370ddae6'],
  ['Dependent payment', 'The second transfer settled after its prerequisite.', '0x75186fcf104ee30416333964bfb2bc595b76e1b9d820eb16a2999a41e631c69e'],
  ['Cancelled request', 'The owner cancelled a pending account request.', '0xf7221c13bd6e280f5aeab10a8dfe1a2cc97a86e762c41f3fb86ac39592d966f7'],
];
const questions = [
  ['Which agents can I connect?', 'Pair an MCP client, run the local connector, or integrate a custom runner through the TypeScript SDK. A task-only agent can pair with an Ed25519 installation key.'],
  ['What does the workflow compiler check?', 'It validates the graph, node settings, and data bindings, then builds the execution plan used by the worker.'],
  ['Where are spending limits enforced?', 'Bloxchain checks who can call the configured vault function. WorkflowVault checks the token, recipient, per-action limit, remaining budget, signatures, and dependencies before releasing funds.'],
  ['How does MPC signing work?', 'Two participants keep separate encrypted key shares. Both contribute to one payment intent signature without assembling the full private key.'],
  ['What is public on-chain?', 'Transaction addresses, transfer amounts, and settlement logs are public on Base Sepolia. Agent credentials and MPC shares stay with their respective holders.'],
];

export default function LandingPage() {
  return <div className="wr-site"><a className="wr-skip" href="#content">Skip to content</a>
    <div className="wr-ink wr-hero">
      <header className="wr-wrap wr-nav">
        <Link href="/" className="wr-brand"><i className="wr-mark" />Writarc</Link>
        <nav aria-label="Main navigation">{nav.map(n => <a key={n.href} href={n.href}>{n.label}</a>)}</nav>
        <Link href="/dashboard" className="wr-button">Open workspace <ArrowUpRight /></Link><MobileSiteNav links={nav}/>
      </header>
      <section id="content" aria-labelledby="hero-title" className="wr-stage">
        <svg className="wr-wires" viewBox="0 0 1000 440" preserveAspectRatio="none" aria-hidden="true"><g fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="8 5"><path d="M-30 30 115 150 80 318 500 338 905 305 940 145 1040 64"/><path d="M80 318 50 417 -20 417 M905 305 935 421 1030 421"/></g></svg>
        <div className="wr-lead"><p className="wr-kicker">Agent payments on Base Sepolia</p><h1 id="hero-title">Payment workflows<br/>for AI agents</h1><p>Connect an agent, define its spending limits, and approve each payment before it settles on-chain.</p><a href="#workflow" className="wr-button">Explore the workflow <ArrowUpRight/></a></div>
        <div className="wr-hub" aria-hidden="true"><i className="wr-mark"/></div>
        {nodes.map(({label,icon:Icon,href},i)=><a className={`wr-port wr-port-${i}`} key={label} href={href} aria-label={label}><Icon/></a>)}
      </section>
      <div className="wr-tech wr-wrap">{nodes.map(n=><a key={n.label} href={n.href}>{n.label}</a>)}</div>
    </div>
    <main>
      <section id="workflow">
        <div className="wr-wrap wr-intro"><p className="wr-kicker">Workflow Studio</p><h2>From an invoice<br/>to an approved payment</h2><p>Follow a sample invoice through a workflow with a spending cap and independent approvals.</p><Link href="/workflows" className="wr-button">Open Studio <ArrowUpRight/></Link></div>
        <div className="wr-grid">{[
          {value:'420',title:'USDC requested',body:'The agent reads the invoice and proposes the recipient and amount.',icon:FileCheck,detail:'Invoice → Payment intent'},
          {value:'500',title:'USDC policy limit',body:'WorkflowVault checks the amount against the action cap and remaining budget.',icon:Wallet,detail:'420 USDC ≤ 500 USDC'},
          {value:'2',title:'Independent approvals',body:'The risk reviewer and human approver authorize the same payment intent.',icon:KeyRound,detail:'Risk review + Human approval'},
        ].map(({value,title,body,icon:Icon,detail})=><article key={title}><strong>{value}</strong><h3>{title}</h3><p>{body}</p><div className="wr-sample"><Icon/>{detail}</div></article>)}</div>
      </section>
      <section id="features" className="wr-muted"><div className="wr-wrap wr-split"><div><p className="wr-kicker">Features</p><h2>Build, review,<br/>and settle</h2><p>Define the work in Studio and follow each decision through execution.</p></div><div>{features.map(({title,body,icon:Icon,field,value},i)=><article className="wr-feature" key={title}><div><small>0{i+1}</small><h3>{title}</h3><p>{body}</p></div><div className="wr-spec"><Icon/><small>{field}</small><b>{value}</b></div></article>)}</div></div></section>
      <section id="proof" className="wr-ink"><div className="wr-proof"><div className="wr-events">{['Payment intent signed','Risk review complete','Account request approved'].map(v=><span key={v}><Check/>{v}</span>)}</div><div className="wr-seal"><Check/></div><p className="wr-kicker">Base Sepolia</p><h2>3 receipts</h2><p>Explore the recorded testnet transactions.</p><a className="wr-button" href={repo+'/blob/main/docs/sponsor/proof.md'}>Verification notes <ArrowUpRight/></a></div>
        <div className="wr-grid">{proof.map(([title,body,hash])=><article key={title}><h3>{title}</h3><p>{body}</p><a className="wr-link" href={'https://sepolia.basescan.org/tx/'+hash}>Inspect receipt <ArrowUpRight/></a></article>)}</div>
      </section>
      <section className="wr-muted" id="faq"><div className="wr-wrap wr-split"><div><p className="wr-kicker">FAQ</p><h2>Frequently asked questions</h2></div><div>{questions.map(([q,a])=><details className="wr-question" key={q}><summary>{q}<ChevronDown/></summary><p>{a}</p></details>)}</div></div></section>
      <section id="resources"><div className="wr-wrap wr-intro"><p className="wr-kicker">Resources</p><h2>Build with Writarc</h2><p>Set up an agent or inspect the contracts behind a protected payment.</p></div>
        <div className="wr-grid">{[['Connect an agent','Pair an MCP client with your workspace.','Connector guide','/tree/main/docs/providers'],['Build a custom runner','Use the TypeScript integration example.','View example','/blob/main/examples/custom-agent-runner.ts'],['Inspect the contracts','Read how Bloxchain and the vault enforce a policy.','Integration guide','/blob/main/docs/sponsor/integration.md']].map(([title,body,label,path])=><article key={title}><h3>{title}</h3><p>{body}</p><a href={repo+path} className="wr-button">{label}<ArrowUpRight/></a></article>)}</div></section>
    </main>
    <footer className="wr-ink"><div className="wr-wordmark" aria-hidden="true"><i className="wr-mark"/>Writarc</div><div className="wr-wrap wr-foot"><Link href="/" className="wr-brand">Writarc</Link><nav aria-label="Footer navigation"><a href="#workflow">Workflow</a><a href="#faq">FAQ</a><a href={repo}>GitHub</a><Link href="/dashboard">Workspace</Link></nav></div></footer>
  </div>;
}
