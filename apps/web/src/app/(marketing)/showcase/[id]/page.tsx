'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { CompiledGraphPlan } from '@writarc/policy-ir';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { Brand } from '@/components/brand';
import { ExecutionPayload, ExecutionTimeline, type ExecutionNode } from '@/components/execution-timeline';
import { PageSkeleton, StatusBadge, shortHex } from '@/components/shared';
import { apiFetch } from '@/lib/api';

const ExecutionGraph = dynamic(() => import('@/components/execution-graph'), { ssr: false });

type PublicRun = {
  id: string;
  mode: string;
  status: string;
  triggerKind?: string;
  createdAt: string;
  updatedAt?: string;
  input: unknown;
  output?: unknown;
  version?: { executionPlan?: unknown; workflow?: { name: string } };
  nodeRuns?: ExecutionNode[];
  actionRuns?: Array<{
    id: string;
    actionId: string;
    actionIndex: number;
    status: string;
    completedTx?: string;
    nativeOperations?: Array<{
      txAttempts?: Array<{ txHash?: string; receiptStatus?: string }>;
    }>;
    intents: Array<{
      id: string;
      intentHash: string;
      amount: string;
      recipient: string;
      riskReviews: Array<{ decision: string; rationale: string }>;
      approvals: Array<{ kind: string; status: string; expectedSigner: string }>;
    }>;
  }>;
};

export default function PublicShowcaseRunPage() {
  const { id } = useParams<{ id: string }>();
  const [run, setRun] = useState<PublicRun | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    apiFetch<{ run: PublicRun }>(`/runs/${id}`)
      .then((data) => {
        if (active) setRun(data.run);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load public execution.');
      });
    return () => {
      active = false;
    };
  }, [id]);

  const plan = run?.version?.executionPlan as CompiledGraphPlan | undefined;
  const hasGraph = Boolean(plan && Array.isArray(plan.nodes) && Array.isArray(plan.topologicalOrder));

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b bg-card">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Brand href="/" />
          <div className="flex items-center gap-3 text-sm">
            <Link href="/showcase" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
              <ArrowLeft className="size-4" /> All showcases
            </Link>
            <Link href="/dashboard" className="rounded-md bg-primary px-3.5 py-2 font-medium text-primary-foreground hover:opacity-90">
              Open workspace
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        {error && <div className="rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">{error}</div>}
        {!run && !error && <PageSkeleton />}
        {run && (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-5">
              <div className="space-y-1">
                <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Public Read-Only Execution</p>
                <h1 className="text-2xl font-semibold tracking-tight">{run.version?.workflow?.name ?? 'Workflow Execution'}</h1>
                <p className="font-mono text-xs text-muted-foreground">Run {run.id}</p>
              </div>
              <div className="flex items-center gap-2">
                <StatusBadge status={run.mode} />
                <StatusBadge status={run.status} />
              </div>
            </div>

            {hasGraph && plan && (
              <section className="overflow-hidden rounded-xl border bg-card">
                <div className="border-b px-4 py-2.5 text-sm font-medium">Execution Graph</div>
                <ExecutionGraph plan={plan} runs={run.nodeRuns ?? []} />
              </section>
            )}

            {(run.actionRuns?.length ?? 0) > 0 && (
              <section className="space-y-3">
                <h2 className="text-lg font-medium">Protected Settlements (Base Sepolia)</h2>
                <div className="grid gap-4 md:grid-cols-2">
                  {run.actionRuns?.map((ar) => {
                    const txHash =
                      ar.completedTx ??
                      ar.nativeOperations?.flatMap((n) => n.txAttempts ?? []).find((t) => t.txHash)?.txHash;
                    return (
                      <div key={ar.id} className="space-y-2 rounded-lg border bg-card p-4 text-sm">
                        <div className="flex items-center justify-between">
                          <span className="font-medium">Action {ar.actionId} (index {ar.actionIndex})</span>
                          <StatusBadge status={ar.status} />
                        </div>
                        {txHash && (
                          <a
                            href={`https://sepolia.basescan.org/tx/${txHash}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-xs text-primary hover:underline"
                          >
                            BaseScan Receipt: {shortHex(txHash, 10, 8)} <ExternalLink className="size-3" />
                          </a>
                        )}
                        {ar.intents.map((intent) => (
                          <div key={intent.id} className="space-y-1 border-t pt-2 text-xs text-muted-foreground">
                            <div className="font-mono">
                              {intent.amount} base units → {shortHex(intent.recipient)}
                            </div>
                            {intent.riskReviews.map((rr, i) => (
                              <div key={i}>Risk Review: <strong className="uppercase">{rr.decision}</strong>{rr.rationale ? ` — ${rr.rationale}` : ''}</div>
                            ))}
                            {intent.approvals.map((ap, i) => (
                              <div key={i}>{ap.kind} Approval: <strong>{ap.status}</strong> ({shortHex(ap.expectedSigner)})</div>
                            ))}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            <section className="space-y-2">
              <h2 className="text-lg font-medium">Node Timeline</h2>
              <ExecutionTimeline nodes={run.nodeRuns ?? []} />
            </section>

            <div className="grid gap-4 md:grid-cols-2">
              <ExecutionPayload title="Trigger Input" value={run.input} />
              <ExecutionPayload title="Final Output" value={run.output} />
            </div>
          </>
        )}
      </main>
    </div>
  );
}
