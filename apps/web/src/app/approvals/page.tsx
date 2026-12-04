'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiFetch, getActiveWorkspaceId } from '@/lib/api';

export default function ApprovalsPage() {
  const wsId = getActiveWorkspaceId();
  const [approvals, setApprovals] = useState<any[]>([]);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!wsId) return;
    apiFetch(`/approvals?workspaceId=${wsId}`)
      .then((d) => setApprovals(d.approvals ?? []))
      .catch((e) => setErr(e.message));
  }, [wsId]);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Human Approval Inbox</h1>
      {err && <div className="rounded border border-red-800 bg-red-950/40 p-3 text-xs text-red-300">{err}</div>}
      <div className="space-y-2">
        {approvals.map((a) => (
          <Link
            key={a.id}
            href={`/approvals/${a.id}`}
            className="block rounded border border-zinc-800 bg-zinc-900/50 p-4 hover:border-zinc-600"
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold">
                {a.kind} Approval — Action {a.intent?.actionRun?.actionId}
              </span>
              <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-xs">{a.status}</span>
            </div>
            <div className="mt-1 font-mono text-xs text-zinc-400">
              Expected Signer: {a.expectedSigner} | Digest: {a.digest}
            </div>
          </Link>
        ))}
        {approvals.length === 0 && <div className="text-sm text-zinc-400">No approvals assigned to your connected wallet.</div>}
      </div>
    </div>
  );
}
