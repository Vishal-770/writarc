'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useAccount, useSignTypedData } from 'wagmi';
import { apiFetch } from '@/lib/api';

export default function ApprovalDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { address } = useAccount();
  const { signTypedDataAsync } = useSignTypedData();
  const [approval, setApproval] = useState<any>(null);
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');

  async function load() {
    try {
      const d = await apiFetch(`/approvals/${id}`);
      setApproval(d.approval);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    void load();
  }, [id]);

  async function signApproval() {
    setErr('');
    setStatus('Preparing fresh EIP-712 typed data...');
    try {
      const prep = await apiFetch(`/approvals/${id}/prepare-signature`, { method: 'POST', body: '{}' });
      setStatus(`Awaiting ${approval.kind} wallet signature...`);
      const signature = await signTypedDataAsync(prep.typedData);
      await apiFetch(`/approvals/${id}/signature`, {
        method: 'POST',
        body: JSON.stringify({
          signature,
          ...(prep.unsignedMetaTx ? { unsignedMetaTx: prep.unsignedMetaTx } : {}),
        }),
      });
      setStatus('Signature verified and submitted!');
      router.push(`/runs/${approval.intent.actionRun.runId}`);
    } catch (e: any) {
      setErr(e.message);
      setStatus('');
    }
  }

  async function decline() {
    setErr('');
    try {
      await apiFetch(`/approvals/${id}/decline`, { method: 'POST', body: '{}' });
      await load();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  const wrongWallet =
    approval && address && approval.expectedSigner.toLowerCase() !== address.toLowerCase();

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">
        {approval?.kind ?? ''} Approval Review
      </h1>
      {err && <div className="rounded border border-red-800 bg-red-950/40 p-3 text-xs text-red-300">{err}</div>}
      {status && <div className="rounded border border-emerald-800 bg-emerald-950/40 p-3 text-xs text-emerald-300">{status}</div>}
      {wrongWallet && (
        <div className="rounded border border-amber-800 bg-amber-950/40 p-3 text-xs text-amber-300">
          Connected wallet ({address}) does not match expected signer ({approval.expectedSigner}).
        </div>
      )}

      {approval && (
        <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 font-mono text-xs space-y-2">
          <div>Status: {approval.status}</div>
          <div>Expected Signer: {approval.expectedSigner}</div>
          <div>Recipient: {approval.intent.typedFields.recipient}</div>
          <div>Amount (base units): {approval.intent.typedFields.amount}</div>
          <div>Risk Rationale (untrusted agent text): {approval.intent.riskReview?.rationale ?? 'N/A'}</div>
          <pre className="max-h-60 overflow-auto rounded bg-zinc-950 p-3 text-zinc-300">
            {JSON.stringify(approval.typedData, null, 2)}
          </pre>
          {approval.status === 'PENDING' && (
            <div className="flex gap-2 pt-2 font-sans">
              <button
                disabled={Boolean(wrongWallet)}
                onClick={signApproval}
                className="rounded bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
              >
                Sign {approval.kind} Approval
              </button>
              <button
                onClick={decline}
                className="rounded border border-red-800 px-4 py-1.5 text-sm text-red-300 hover:bg-red-950/40"
              >
                Decline
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
