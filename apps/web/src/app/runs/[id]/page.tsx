'use client';

import { ArrowRight, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CopyButton, ExplorerLink, PageHeader, PageSkeleton, shortHex, StatusBadge } from '@/components/shared';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';

export default function RunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [loading, setLoading] = useState(true);
  const [run, setRun] = useState<any>(null);
  const [err, setErr] = useState('');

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

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [id]);

  if (loading) return <PageSkeleton />;
  if (!run) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{err || 'Run not found'}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Execution Explorer — ${run.deployment?.version?.workflow?.name ?? shortHex(run.id)}`}
        description={`Run ${run.id} · Policy ${shortHex(run.deployment?.policyHash ?? '')}`}
        actions={
          <>
            <StatusBadge status={run.status} />
            <Button variant="outline" size="sm" onClick={load}>
              <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
              Refresh
            </Button>
          </>
        }
      />

      <div className="space-y-6">
        {run.actionRuns.map((ar: any) => {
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
                  {it.approvals?.map((ap: any) => (
                    <div key={ap.id} className="flex items-center justify-between border-t pt-2">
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
                      Bloxchain Native Operations &amp; Outer/Inner Reconciliation ({ar.nativeOperations.length})
                    </AccordionTrigger>
                    <AccordionContent className="space-y-2 pb-3 font-mono text-xs">
                      {ar.nativeOperations.map((op: any) => (
                        <div key={op.id} className="space-y-1 border-t pt-2 first:border-t-0 first:pt-0">
                          <div>
                            Native ID #{op.nativeId ?? '?'} · Status: {op.status} · Request Tx:{' '}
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
    </div>
  );
}
