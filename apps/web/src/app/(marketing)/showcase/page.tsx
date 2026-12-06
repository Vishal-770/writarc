'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowUpRight, Bot, GitBranch, ShieldCheck } from 'lucide-react';
import { Brand } from '@/components/brand';
import { PageSkeleton, StatusBadge, shortHex } from '@/components/shared';
import { apiFetch } from '@/lib/api';
import { dateTime } from '@/lib/workspace-resources';

type PublicRunSummary = {
  id: string;
  mode: string;
  status: string;
  triggerKind?: string;
  createdAt: string;
  versionNo?: number;
};

type PublicWorkflow = {
  id: string;
  name: string;
  description?: string | null;
  updatedAt: string;
  versions: Array<{
    id: string;
    versionNo: number;
    protectedProfile: string;
    runs: PublicRunSummary[];
  }>;
};

const fallbackWorkflows: PublicWorkflow[] = [
  {
    id: 'featured-grant-payout',
    name: 'Governed Protocol Grant Payout',
    updatedAt: '2026-12-06T13:26:00.000Z',
    versions: [
      {
        id: 'v1',
        versionNo: 1,
        protectedProfile: 'FINANCIAL_V1',
        runs: [{ id: 'a0a49d5f-c0ca-4f8c-92df-ad99f82b1ab2', mode: 'LIVE', status: 'COMPLETED', triggerKind: 'trigger.manual', createdAt: '2026-12-06T13:12:00.000Z' }],
      },
    ],
  },
  {
    id: 'featured-vendor-settlement',
    name: 'Vendor Settlement Demo (Dev + Auditor)',
    updatedAt: '2026-12-06T12:25:00.000Z',
    versions: [
      {
        id: 'v1',
        versionNo: 1,
        protectedProfile: 'FINANCIAL_V1',
        runs: [{ id: 'f3eb7328-c4ea-476f-a95d-2c42a7442c54', mode: 'LIVE', status: 'COMPLETED', triggerKind: 'trigger.agent', createdAt: '2026-12-06T08:42:00.000Z' }],
      },
    ],
  },
  {
    id: 'featured-conditional-triage',
    name: 'Conditional Treasury Triage (Multi-Branch AI + Logic.if)',
    updatedAt: '2026-12-06T12:25:00.000Z',
    versions: [
      {
        id: 'v2',
        versionNo: 2,
        protectedProfile: 'NONE',
        runs: [{ id: 'b71810c6-f3bb-4ef0-b38a-cdb16cdfc838', mode: 'LIVE', status: 'COMPLETED', triggerKind: 'trigger.manual', createdAt: '2026-12-06T12:24:00.000Z' }],
      },
    ],
  },
];

export default function ShowcasePage() {
  const [workflows, setWorkflows] = useState<PublicWorkflow[] | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<{ workflows: PublicWorkflow[] }>('/public/workflows')
      .then((res) => {
        if (active) setWorkflows(res.workflows.length > 0 ? res.workflows : fallbackWorkflows);
      })
      .catch(() => {
        if (active) setWorkflows(fallbackWorkflows);
      });
    return () => {
      active = false;
    };
  }, []);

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
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Public Workflows &amp; Executions</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Inspect every public workflow and all of its executions without signing in — including live DAG graphs, agent tasks, approvals, and Base Sepolia receipts.
          </p>
        </div>

        {!workflows ? <PageSkeleton /> : (
          <div className="space-y-6">
            {workflows.map((wf) => {
              const latest = wf.versions?.[0];
              const isFinancial = latest?.protectedProfile === 'FINANCIAL_V1';
              const Icon = isFinancial ? ShieldCheck : GitBranch;
              const allRuns = wf.versions
                .flatMap((v) => v.runs.map((r) => ({ ...r, versionNo: v.versionNo })))
                .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

              return (
                <section key={wf.id} className="rounded-xl border bg-card p-6 shadow-xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 rounded-full border bg-muted px-2.5 py-0.5 text-xs font-medium">
                          <Icon className="size-3.5" /> {isFinancial ? 'FINANCIAL_V1 · Base Sepolia' : 'Ordinary · V3 DAG'}
                        </span>
                        {latest && <span className="font-mono text-xs text-muted-foreground">v{latest.versionNo}</span>}
                      </div>
                      <h2 className="text-xl font-semibold tracking-tight">{wf.name}</h2>
                      {wf.description && (
                        <p className="mt-2 max-w-3xl whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{wf.description}</p>
                      )}
                    </div>
                    <span className="text-xs text-muted-foreground">{allRuns.length} execution{allRuns.length === 1 ? '' : 's'}</span>
                  </div>

                  {allRuns.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No executions recorded yet.</p>
                  ) : (
                    <ul className="divide-y rounded-lg border">
                      {allRuns.map((run) => (
                        <li key={run.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-muted/30">
                          <div className="flex flex-wrap items-center gap-3">
                            <StatusBadge status={run.status} />
                            <span className="rounded border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">{run.mode}</span>
                            <span className="font-mono text-xs">{shortHex(run.id, 10, 6)}</span>
                            <span className="font-mono text-xs text-muted-foreground">{run.triggerKind ?? 'manual'}</span>
                            {run.versionNo && <span className="font-mono text-xs text-muted-foreground">v{run.versionNo}</span>}
                          </div>
                          <div className="flex items-center gap-4">
                            <span className="text-xs text-muted-foreground">{dateTime.format(new Date(run.createdAt))}</span>
                            <Link href={`/showcase/${run.id}`} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                              Inspect execution <ArrowUpRight className="size-3.5" />
                            </Link>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
