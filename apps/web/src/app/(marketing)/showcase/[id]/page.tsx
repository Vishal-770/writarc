'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { CompiledGraphPlan } from '@writarc/policy-ir';
import { publicError } from '@writarc/policy-ir/transaction-message';
import { ArrowLeft } from 'lucide-react';
import { Brand } from '@/components/brand';
import { ExecutionPayload, ExecutionTimeline } from '@/components/execution-timeline';
import { CopyButton, ExplorerLink, PageSkeleton, StatusBadge, shortHex } from '@/components/shared';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { dateTime } from '@/lib/workspace-resources';

const ExecutionGraph = dynamic(() => import('@/components/execution-graph'), { ssr: false });

export default function PublicShowcaseRunPage() {
  const { id } = useParams<{ id: string }>();
  const [run, setRun] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    apiFetch<{ run: any }>(`/runs/${id}`)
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

  const plan = (run?.version?.executionPlan ?? run?.deployment?.version?.executionPlan) as CompiledGraphPlan | undefined;
  const hasGraph = Boolean(plan && Array.isArray(plan.nodes) && Array.isArray(plan.topologicalOrder));
  const title = run?.version?.workflow?.name ?? run?.deployment?.version?.workflow?.name ?? 'Workflow Execution';
  const description = run?.version?.workflow?.description ?? run?.deployment?.version?.workflow?.description;
  const durationSec = run ? Math.max(0, Math.round((new Date(run.updatedAt ?? run.createdAt).getTime() - new Date(run.createdAt).getTime()) / 1000)) : 0;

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
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {!run && !error && <PageSkeleton />}
        {run && (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-5">
              <div className="space-y-1">
                <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Public Read-Only Execution</p>
                <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
                <p className="font-mono text-xs text-muted-foreground">Run {run.id}</p>
                {description && (
                  <p className="mt-2 max-w-3xl whitespace-pre-line text-sm leading-relaxed text-muted-foreground">{description}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="font-mono text-xs">{run.mode ?? 'LIVE'}</Badge>
                <StatusBadge status={run.status} />
              </div>
            </div>

            <dl className="grid gap-3 rounded-md border bg-card p-4 text-sm sm:grid-cols-3">
              <div><dt className="text-muted-foreground">Trigger</dt><dd className="break-all font-mono text-xs">{run.triggerKind ?? 'Unknown'}</dd></div>
              <div><dt className="text-muted-foreground">Started</dt><dd>{dateTime.format(new Date(run.createdAt))}</dd></div>
              <div><dt className="text-muted-foreground">Duration</dt><dd className="tabular-nums">{durationSec} seconds</dd></div>
            </dl>

            {run.error && <Alert variant="destructive"><AlertDescription className="break-all font-mono text-xs">{publicError(run.error)}</AlertDescription></Alert>}

            <div className="grid min-w-0 gap-2 md:grid-cols-2">
              <ExecutionPayload title="Trigger input" value={run.input} />
              <ExecutionPayload title="Execution output" value={run.output} />
            </div>

            {hasGraph && plan && (
              <section className="overflow-hidden rounded-xl border bg-card">
                <div className="border-b px-4 py-2.5 text-sm font-medium">Execution graph</div>
                <ExecutionGraph plan={plan} runs={run.nodeRuns ?? []} />
              </section>
            )}

            <section className="space-y-3">
              <h2 className="text-base font-semibold">Node timeline</h2>
              <ExecutionTimeline nodes={run.nodeRuns ?? []} />

              {(run.nodeRuns ?? []).some((nr: any) => (nr.agentTasks?.length ?? 0) > 0) && (
                <div className="rounded-lg border bg-card">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Node</TableHead>
                        <TableHead>Agent Task</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Attempts</TableHead>
                        <TableHead>Failure</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(run.nodeRuns ?? []).flatMap((nr: any) =>
                        (nr.agentTasks ?? []).map((t: any) => (
                          <TableRow key={t.id}>
                            <TableCell className="font-mono text-xs">{nr.nodeId}</TableCell>
                            <TableCell className="font-mono text-xs">{t.kind} ({shortHex(t.id)})</TableCell>
                            <TableCell><StatusBadge status={t.status} /></TableCell>
                            <TableCell className="font-mono text-xs">{t.generation}</TableCell>
                            <TableCell className="font-mono text-xs text-destructive">{t.failureCode ?? '—'}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              )}
            </section>

            {(run.edgeStates ?? []).length > 0 && (
              <div className="rounded-lg border bg-card">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Edge</TableHead>
                      <TableHead>From → To</TableHead>
                      <TableHead>State</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {run.edgeStates.map((es: any) => (
                      <TableRow key={es.id}>
                        <TableCell className="font-mono text-xs">{es.edgeId}</TableCell>
                        <TableCell className="font-mono text-xs">{es.fromNodeId}.{es.fromPort} → {es.toNodeId}.{es.toPort}</TableCell>
                        <TableCell><StatusBadge status={es.state} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}

            <div className="space-y-6">
              {(run.actionRuns ?? []).map((ar: any) => {
                const actionNodes = (run.nodeRuns ?? []).filter(
                  (nr: any) => nr.actionRunId === ar.id || nr.nodeId?.startsWith(`${ar.actionId}/`)
                );
                return (
                  <div key={ar.id} className="space-y-4 rounded-lg border bg-card p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold">Action {ar.actionId}</span>
                        <Badge variant="outline" className="font-mono text-[11px]">index {ar.actionIndex}</Badge>
                      </div>
                      <div className="flex items-center gap-3">
                        {ar.completedTx && <ExplorerLink value={ar.completedTx} kind="tx" />}
                        <StatusBadge status={ar.status} />
                      </div>
                    </div>

                    <div className="rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Stage Node</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Error</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {actionNodes.map((nr: any) => (
                            <TableRow key={nr.id}>
                              <TableCell className="font-mono text-xs">{nr.nodeId}</TableCell>
                              <TableCell><StatusBadge status={nr.status} /></TableCell>
                              <TableCell className="font-mono text-xs text-destructive">{nr.errorCode ?? '—'}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>

                    {ar.intents?.map((it: any) => (
                      <div key={it.id} className="space-y-2 rounded-md border bg-muted/20 p-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                          <span>
                            Intent {shortHex(it.intentHash, 8, 6)} · {it.typedFields?.amount} → {shortHex(it.typedFields?.recipient ?? '')}
                          </span>
                          <CopyButton value={it.intentHash} label="Copied intentHash" />
                        </div>
                        {it.riskReview && (
                          <div className="text-muted-foreground">
                            Risk Review: <strong>{it.riskReview.decision}</strong> — {it.riskReview.rationale}
                          </div>
                        )}
                        {it.signingSessions?.map((ss: any) => (
                          <div key={ss.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                            <span className="font-mono">
                              MPC Signing Session {shortHex(ss.id)} · Attempt {ss.attemptNo} (Epoch {ss.keyEpoch}) · <StatusBadge status={ss.status} />
                            </span>
                            <span className="text-muted-foreground">Deadline {dateTime.format(new Date(ss.deadline))}</span>
                          </div>
                        ))}
                        {it.approvals?.map((ap: any) => (
                          <div key={ap.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
                            <span className="font-mono">
                              {ap.kind} Approval · <StatusBadge status={ap.status} /> · Signer {shortHex(ap.expectedSigner)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ))}

                    {ar.nativeOperations?.length > 0 && (
                      <Accordion className="rounded-md border px-3">
                        <AccordionItem value="native" className="border-none">
                          <AccordionTrigger className="py-2 text-xs font-medium">
                            Bloxchain operations and transaction receipts ({ar.nativeOperations.length})
                          </AccordionTrigger>
                          <AccordionContent className="space-y-2 pb-3 font-mono text-xs">
                            {ar.nativeOperations.map((op: any) => (
                              <div key={op.id} className="space-y-1 border-t pt-2 first:border-t-0 first:pt-0">
                                <div>
                                  Operation #{op.nativeId ?? '?'} · Execution state: {op.status} · Request transaction:{' '}
                                  {op.requestTx ? <ExplorerLink value={op.requestTx} kind="tx" /> : 'pending'}
                                </div>
                                {op.txAttempts?.map((tx: any) => (
                                  <div key={tx.id} className="pl-3 text-muted-foreground">
                                    Broadcast <ExplorerLink value={tx.txHash} kind="tx" /> · Attempt: {tx.status} · Outer
                                    Receipt: {tx.receiptStatus ?? 'pending'} · Block: {tx.blockNumber ?? '—'}
                                  </div>
                                ))}
                              </div>
                            ))}
                          </AccordionContent>
                        </AccordionItem>
                      </Accordion>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
