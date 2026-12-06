'use client';

import { useOperation } from '@/lib/use-operation';
import { publicError } from '@writarc/policy-ir/transaction-message';
import { ArrowRight, Loader2, RefreshCw, RotateCcw, Ban } from 'lucide-react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ExecutionPayload, ExecutionTimeline } from '@/components/execution-timeline';
import { dateTime } from '@/lib/workspace-resources';
import { CopyButton, ExplorerLink, PageHeader, PageSkeleton, shortHex, StatusBadge } from '@/components/shared';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';

const ExecutionGraph = dynamic(() => import('@/components/execution-graph'), {
  ssr: false,
  loading: () => <div role="status" className="p-3 text-sm text-muted-foreground">Loading graph…</div>,
});

export default function RunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [loading, setLoading] = useState(true);
  const [run, setRun] = useState<any>(null);
  const [err, setErr] = useState('');
  const [graphOpen, setGraphOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const { begin, end, busy } = useOperation();
  const [cancelling, setCancelling] = useState(false);
  const [retryingNode, setRetryingNode] = useState<string | null>(null);

  async function load() {
    try {
      const d = await apiFetch(`/runs/${id}`);
      setRun(d.run);
      setErr('');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleCancelRun() {
    if (!begin()) return;
    setCancelling(true);
    try {
      const res = await apiFetch<{ warning?: string | null }>(`/runs/${id}/cancel`, { method: 'POST', body: '{}' });
      setCancelOpen(false);
      if (res.warning) toast.warning(res.warning);
      else toast.success('Runtime execution cancelled');
      await load();
    } catch (e: any) {
      toast.error(e?.message ?? 'Unable to cancel execution');
    } finally {
      end();
      setCancelling(false);
    }
  }

  async function handleRetryNode(nodeId: string) {
    if (!begin()) return;
    setRetryingNode(nodeId);
    try {
      await apiFetch(`/runs/${id}/retry`, { method: 'POST', body: JSON.stringify({ nodeId }) });
      toast.success(`Retrying node ${nodeId}`);
      await load();
    } catch (e: any) {
      toast.error(e?.message ?? `Unable to retry ${nodeId}`);
    } finally {
      end();
      setRetryingNode(null);
    }
  }

  const submitted = run?.actionRuns?.some((action: any) => action.nativeOperations?.some((op: any) => op.status === 'SUBMITTED'));
  useEffect(() => {
    void load();
    const t = setInterval(() => {
      if (run && !submitted && ['COMPLETED', 'FAILED', 'CANCELLED', 'STOPPED', 'SETTLED', 'REVOKED'].includes(run.status)) {
        return;
      }
      void load();
    }, 2000);
    return () => clearInterval(t);
  }, [id, run?.status, submitted]);

  if (loading) return <PageSkeleton />;
  if (!run) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{err || 'Run not found'}</AlertDescription>
      </Alert>
    );
  }

  const terminal = ['COMPLETED', 'FAILED', 'CANCELLED', 'STOPPED', 'SETTLED', 'REVOKED', 'EXPIRED'].includes(run.status);
  const plan = run.version?.executionPlan ?? run.deployment?.version?.executionPlan;
  const elapsed = (new Date(terminal ? run.updatedAt : Date.now()).getTime() - new Date(run.createdAt).getTime()) / 1000;

  return (
    <div className="space-y-5">
      <PageHeader
        title={run.version?.workflow?.name ?? run.deployment?.version?.workflow?.name ?? 'Execution details'}
        description={`Run ${shortHex(run.id, 8, 6)}`}
        actions={
          <>
            <Badge variant="outline" className="font-mono text-xs">{run.mode ?? 'LIVE'}</Badge>
            <StatusBadge status={run.status} />
            {!terminal && (
              <Button variant="destructive" size="sm" onClick={() => setCancelOpen(true)} disabled={busy}>
                <Ban className="mr-1.5 h-3.5 w-3.5" />
                Cancel Run
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={load}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Refresh
            </Button>
          </>
        }
      />

      {err && <Alert variant="destructive"><AlertDescription>{err}</AlertDescription></Alert>}
      <dl className="grid gap-3 rounded-md border bg-card p-4 text-sm sm:grid-cols-3">
        <div><dt className="text-muted-foreground">Trigger</dt><dd className="break-all font-mono text-xs">{run.triggerKind ?? 'Unknown'}</dd></div>
        <div><dt className="text-muted-foreground">Started</dt><dd>{dateTime.format(new Date(run.createdAt))}</dd></div>
        <div><dt className="text-muted-foreground">{terminal ? 'Duration' : 'Elapsed'}</dt><dd className="tabular-nums">{Math.max(0, Math.round(elapsed))} seconds</dd></div>
      </dl>
      {run.error && <Alert variant="destructive"><AlertDescription className="break-all font-mono text-xs">{publicError(run.error)}</AlertDescription></Alert>}
      <div className="grid min-w-0 gap-2 md:grid-cols-2">
        <ExecutionPayload title="Trigger input" value={run.input} />
        <ExecutionPayload title="Execution output" value={run.output} />
      </div>
      {plan?.schemaVersion === 3 && plan.topologicalOrder?.length > 0 && <details className="overflow-hidden rounded-md border bg-card" onToggle={(event) => setGraphOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer px-3 py-2.5 text-sm font-medium">Execution graph</summary>
        {graphOpen && <ExecutionGraph plan={plan} runs={run.nodeRuns ?? []} />}
      </details>}
      <section className="space-y-2">
        <h2 className="text-base font-semibold">Node timeline</h2>
        <ExecutionTimeline nodes={run.nodeRuns ?? []} />
        {(run.nodeRuns ?? []).some((nr: any) => nr.status === 'FAILED' && nr.kind !== 'chain.protectedPayment' && !nr.actionRunId) && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/20 p-3">
            <span className="text-xs text-muted-foreground">Eligible failed nodes:</span>
            {(run.nodeRuns ?? [])
              .filter((nr: any) => nr.status === 'FAILED' && nr.kind !== 'chain.protectedPayment' && !nr.actionRunId)
              .map((nr: any) => (
                <Button
                  key={nr.id}
                  size="sm"
                  variant="outline"
                  onClick={() => handleRetryNode(nr.nodeId)}
                  disabled={busy}
                >
                  {retryingNode === nr.nodeId ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="mr-1.5 h-3.5 w-3.5" />}
                  Retry {nr.nodeId}
                </Button>
              ))}
          </div>
        )}
        {(run.nodeRuns ?? []).some((nr: any) => (nr.agentTasks?.length ?? 0) > 0) && (
          <div className="rounded-lg border">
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
      {run.version && (run.actionRuns?.length ?? 0) === 0 && (
        <div className="space-y-4">
          {(run.edgeStates ?? []).length > 0 && (
            <div className="rounded-lg border">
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
                      <TableCell className="font-mono text-xs">
                        {es.fromNodeId}.{es.fromPort} → {es.toNodeId}.{es.toPort}
                      </TableCell>
                      <TableCell><StatusBadge status={es.state} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      )}

      <div className="space-y-6">
        {(run.actionRuns ?? []).map((ar: any) => {
          const actionNodes = (run.nodeRuns ?? []).filter(
            (nr: any) => nr.actionRunId === ar.id || nr.nodeId?.startsWith(`${ar.actionId}/`)
          );
          return (
            <div key={ar.id} className="rounded-lg border p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm">Action {ar.actionId}</span>
                  <Badge variant="outline" className="font-mono text-[11px]">
                    index {ar.actionIndex}
                  </Badge>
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
                      {ap.status === 'PENDING' && (
                        <Button render={<Link href={`/approvals/${ap.id}`} />} nativeButton={false} size="sm" variant="secondary" className="h-7 text-xs">
                          Review &amp; Sign
                          <ArrowRight className="ml-1 h-3 w-3" />
                        </Button>
                      )}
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

      <AlertDialog open={cancelOpen} onOpenChange={(open) => { if (!open && !cancelling) setCancelOpen(false); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel runtime execution?</AlertDialogTitle>
            <AlertDialogDescription>
              This cancels pending off-chain nodes and tasks for run {shortHex(run.id)}. Already-submitted on-chain Bloxchain operations cannot be cancelled off-chain and must be cancelled via native governance if still pending.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep running</AlertDialogCancel>
            <Button variant="destructive" onClick={handleCancelRun} disabled={busy}>
              {cancelling && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Cancel execution
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
