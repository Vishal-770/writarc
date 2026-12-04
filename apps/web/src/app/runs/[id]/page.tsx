'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

export default function RunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [run, setRun] = useState<any>(null);
  const [err, setErr] = useState('');

  async function load() {
    try {
      const d = await apiFetch(`/runs/${id}`);
      setRun(d.run);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [id]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Run Execution &amp; Reconciliation</h1>
        {run && <span className="rounded bg-zinc-800 px-3 py-1 font-mono text-xs">{run.status}</span>}
      </div>
      {err && <div className="rounded border border-red-800 bg-red-950/40 p-3 text-xs text-red-300">{err}</div>}

      {run && (
        <div className="space-y-4">
          {run.actionRuns.map((ar: any) => (
            <div key={ar.id} className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-2 font-mono text-xs">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-white">Action {ar.actionId} (index {ar.actionIndex})</span>
                <span className="rounded bg-emerald-950 px-2 py-0.5 text-emerald-300">{ar.status}</span>
              </div>
              {ar.completedTx && (
                <div>
                  Settled Tx:{' '}
                  <a
                    href={`https://sepolia.basescan.org/tx/${ar.completedTx}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-emerald-400 underline"
                  >
                    {ar.completedTx}
                  </a>
                </div>
              )}
              {ar.nativeOperations?.map((op: any) => (
                <div key={op.id} className="space-y-1 text-zinc-400">
                  <div>
                    Native Op #{op.nativeId ?? '?'} ({op.status}) | Request Tx: {op.requestTx ?? 'pending'}
                  </div>
                  {op.txAttempts?.map((tx: any) => (
                    <div key={tx.id} className="pl-3 text-zinc-500">
                      Tx {tx.txHash} — Status: {tx.status} | Outer Receipt: {tx.receiptStatus ?? 'pending'} | Block:{' '}
                      {tx.blockNumber ?? '-'}
                    </div>
                  ))}
                </div>
              ))}
              {ar.intents?.map((it: any) => (
                <div key={it.id} className="space-y-1 border-t border-zinc-800 pt-2">
                  <div className="text-zinc-300">
                    Intent {it.intentHash.slice(0, 14)}... — Amount: {it.typedFields?.amount} → {it.typedFields?.recipient}
                  </div>
                  {it.riskReview && (
                    <div className="text-zinc-400">
                      Risk Review: {it.riskReview.decision} ({it.riskReview.rationale})
                    </div>
                  )}
                  {it.approvals?.map((ap: any) => (
                    <div key={ap.id} className="flex items-center justify-between text-zinc-400">
                      <span>
                        {ap.kind} Approval ({ap.status}) — Signer: {ap.expectedSigner}
                      </span>
                      {ap.status === 'PENDING' && (
                        <Link href={`/approvals/${ap.id}`} className="text-emerald-400 hover:underline">
                          Review &amp; Sign →
                        </Link>
                      )}
                    </div>
                  ))}
                </div>
              ))}
              <div className="grid gap-1.5 pt-2 sm:grid-cols-3">
                {(run.nodeRuns ?? [])
                  .filter((nr: any) => nr.actionRunId === ar.id || nr.nodeId?.startsWith(`${ar.actionId}/`))
                  .map((nr: any) => (
                    <div key={nr.id} className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1">
                      <div className="text-zinc-300">{nr.nodeId}</div>
                      <div className="text-zinc-500">
                        {nr.status}
                        {nr.errorCode ? ` (${nr.errorCode})` : ''}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
