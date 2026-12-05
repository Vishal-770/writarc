'use client';

import { Activity, ArrowRight, Bot, FileCode2, Layers, ShieldCheck, Wallet, Workflow } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useWorkspace } from '@/components/app-shell';
import { EmptyState, PageHeader, PageSkeleton, StatusBadge } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { WorkspaceAction } from '@/components/workspace-actions';
import { apiFetch } from '@/lib/api';
import { dateTime, runWorkflow, type RunSummary } from '@/lib/workspace-resources';

type Data = { workflows?: number; agents?: number; approvals?: number; deployments?: number; runs?: RunSummary[] };
const quickActions = [
  { href: '/workflows', icon: Workflow, title: 'Create a workflow', detail: 'Build from a template or start with a blank canvas.' },
  { href: '/agents', icon: Bot, title: 'Connect an agent', detail: 'Pair an MCP client or set up a task runner.' },
  { href: '/wallets', icon: Wallet, title: 'Link a wallet', detail: 'Verify a wallet or configure a threshold signer.' },
  { href: '/contracts', icon: FileCode2, title: 'Import a contract', detail: 'Add an ABI to use its functions and events.' },
];

export default function DashboardPage() {
  const { workspace } = useWorkspace();
  return workspace ? <WorkspaceOverview key={workspace.workspaceId} id={workspace.workspaceId} name={workspace.workspaceName} owner={workspace.role === 'OWNER'} /> : (
    <div className="space-y-5">
      <PageHeader title="Overview" />
      <EmptyState icon={Workflow} title="Create your first workspace" description="A workspace holds your workflows, agents, and connections. Create one to get started." action={<WorkspaceAction />} />
    </div>
  );
}

function WorkspaceOverview({ id, name, owner }: { id: string; name: string; owner: boolean }) {
  const [data, setData] = useState<Data>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const query = `?workspaceId=${encodeURIComponent(id)}`;
    setData(undefined);
    Promise.allSettled([
      apiFetch<{ workflows: unknown[] }>(`/workflows${query}`, options),
      apiFetch<{ agents: { lifecycle: string; installations?: { health: string; lastSeen?: string }[] }[] }>(`/agents${query}`, options),
      apiFetch<{ approvals: { status: string }[] }>(`/approvals${query}`, options),
      apiFetch<{ deployments: { state: string }[] }>(`/deployments${query}`, options),
      apiFetch<{ runs: RunSummary[] }>(`/runs${query}`, options),
    ]).then(([workflows, agents, approvals, deployments, runs]) => {
      if (controller.signal.aborted) return;
      setData({
        workflows: workflows.status === 'fulfilled' ? workflows.value.workflows.length : undefined,
        agents: agents.status === 'fulfilled' ? agents.value.agents.filter((agent) => agent.lifecycle !== 'DISABLED' && agent.installations?.some(({ health, lastSeen }) => health === 'ONLINE' && lastSeen)).length : undefined,
        approvals: approvals.status === 'fulfilled' ? approvals.value.approvals.filter((entry) => ['PREPARED', 'PENDING'].includes(entry.status)).length : undefined,
        deployments: deployments.status === 'fulfilled' ? deployments.value.deployments.filter((entry) => entry.state === 'ACTIVE').length : undefined,
        runs: runs.status === 'fulfilled' ? runs.value.runs : undefined,
      });
    });
    return () => controller.abort();
  }, [id, retry]);
  const metrics = [
    { label: 'Workflows', href: '/workflows', icon: Workflow, value: data?.workflows },
    { label: 'Agents reporting online', href: '/agents', icon: Bot, value: data?.agents },
    { label: 'Your pending approvals', href: '/approvals', icon: ShieldCheck, value: data?.approvals },
    { label: 'Active recent deployments', href: '/deployments', icon: Layers, value: data?.deployments },
  ];
  const failures = data?.runs?.filter((run) => ['FAILED', 'EXPIRED'].includes(run.status));

  return (
    <div className="space-y-6">
      <PageHeader title="Overview" description={name} actions={owner
        ? <Button render={<Link href="/workflows" />} nativeButton={false}>Manage workflows <ArrowRight /></Button>
        : <Button render={<Link href="/approvals" />} nativeButton={false}>Review approvals <ArrowRight /></Button>} />
      {data ? <>
        <div className="grid grid-cols-2 overflow-hidden rounded-md border bg-card lg:grid-cols-4">
          {metrics.map(({ icon: Icon, label, value, href }, index) => <Link key={href} href={href} className={`min-w-0 border-b p-3 hover:bg-muted sm:p-4 lg:border-b-0 ${index % 2 === 0 ? 'border-r' : ''} ${index === 1 ? 'lg:border-r' : ''}`}>
            <span className="flex items-center gap-2 text-xs text-muted-foreground"><Icon className="size-4 shrink-0 text-primary-text" />{label}</span>
            <span className="mt-2 block text-xl font-semibold tabular-nums">{value ?? <span className="text-xs font-normal text-muted-foreground">Unavailable</span>}</span>
          </Link>)}
        </div>
        {(metrics.some(({ value }) => value === undefined) || !data.runs) && <p role="status" className="text-sm text-muted-foreground">Some workspace data could not be loaded. <button className="underline" onClick={() => setRetry(retry + 1)}>Try again</button></p>}
        {owner && <section className="space-y-3">
          <h2 className="text-base font-semibold">{data.workflows === 0 ? 'Get started' : 'Quick actions'}</h2>
          <div className="grid gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-2">
            {quickActions.map(({ href, icon: Icon, title, detail }) => <Link className="flex items-start gap-3 bg-card p-3 hover:bg-muted sm:p-4" href={href} key={href}>
              <Icon className="mt-0.5 size-4 shrink-0 text-primary-text" /><span className="flex-1"><span className="block text-sm font-medium">{title}</span><span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{detail}</span></span><ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            </Link>)}
          </div>
        </section>}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold">Recent executions</h2><Link href="/runs" className="text-sm text-primary-text hover:underline">View all executions</Link></div>
          {failures && failures.length > 0 && <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
            <Link className="text-destructive hover:underline" href={`/runs/${failures[0].id}`}>{failures.length} failed or expired in the recent execution history</Link>
          </div>}
          {data.runs?.length ? <div className="rounded-md border bg-card"><Table>
            <TableHeader><TableRow><TableHead>Workflow</TableHead><TableHead>Status</TableHead><TableHead>Started</TableHead></TableRow></TableHeader>
            <TableBody>{data.runs.slice(0, 6).map((run) => <TableRow key={run.id}>
              <TableCell><Link href={`/runs/${run.id}`} className="font-medium hover:underline">{runWorkflow(run)?.name ?? 'Execution details'}</Link></TableCell>
              <TableCell><StatusBadge status={run.status} /></TableCell><TableCell className="text-xs text-muted-foreground">{dateTime.format(new Date(run.createdAt))}</TableCell>
            </TableRow>)}</TableBody>
          </Table></div> : data.runs && <EmptyState icon={Activity} title="No executions yet" description="Runs appear here after you execute a workflow." />}
        </section>
      </> : <PageSkeleton />}
    </div>
  );
}
