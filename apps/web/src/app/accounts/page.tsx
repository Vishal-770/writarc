'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAccount, useSendTransaction } from 'wagmi';
import { apiFetch, getActiveWorkspaceId } from '@/lib/api';

export default function AccountsPage() {
  const { address } = useAccount();
  const { sendTransactionAsync } = useSendTransaction();
  const [accounts, setAccounts] = useState<any[]>([]);
  const [recovery, setRecovery] = useState('');
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');

  const wsId = getActiveWorkspaceId();

  async function load() {
    if (!wsId) return;
    try {
      const data = await apiFetch(`/accounts?workspaceId=${wsId}`);
      setAccounts(data.accounts ?? []);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    void load();
  }, [wsId]);

  async function deployAccount() {
    setErr('');
    setStatus('Preparing BasicFactory.cloneBlox...');
    try {
      const prep = await apiFetch('/accounts/prepare', {
        method: 'POST',
        body: JSON.stringify({ workspaceId: wsId, recovery, timeLockPeriodSec: 86400 }),
      });
      setStatus('Confirm transaction in wallet...');
      const txHash = await sendTransactionAsync({
        to: prep.to,
        data: prep.data,
        gas: BigInt(prep.gas),
      });
      setStatus(`Reconciling ${txHash}...`);
      await apiFetch('/accounts/reconcile', {
        method: 'POST',
        body: JSON.stringify({ workspaceId: wsId, txHash }),
      });
      setStatus('BasicAccount deployed and verified!');
      await load();
    } catch (e: any) {
      setErr(e.message);
      setStatus('');
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Governed Smart Accounts (Bloxchain BasicAccount)</h1>
      {err && <div className="rounded border border-red-800 bg-red-950/40 p-3 text-xs text-red-300">{err}</div>}
      {status && <div className="rounded border border-emerald-800 bg-emerald-950/40 p-3 text-xs text-emerald-300">{status}</div>}

      <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
        <h2 className="text-sm font-semibold">Deploy Official BasicAccount</h2>
        <div className="flex gap-2">
          <input
            value={recovery}
            onChange={(e) => setRecovery(e.target.value)}
            placeholder="Recovery address (0x...)"
            className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 font-mono text-xs"
          />
          <button
            disabled={!wsId || !address || !recovery}
            onClick={deployAccount}
            className="rounded bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
          >
            Deploy BasicAccount
          </button>
        </div>
      </div>

      <div className="space-y-2">
        {accounts.map((a) => (
          <div key={a.id} className="rounded border border-zinc-800 bg-zinc-900/50 p-4 font-mono text-xs space-y-1">
            <div className="flex items-center justify-between">
              <Link href={`/accounts/${a.id}`} className="text-sm font-semibold text-emerald-400 hover:underline">
                {a.address} →
              </Link>
              <span className="rounded bg-emerald-950 px-2 py-0.5 text-emerald-300">{a.status}</span>
            </div>
            <div className="text-zinc-400">Owner: {a.owner} | Broadcaster: {a.broadcaster}</div>
            <div className="text-zinc-400">Recovery: {a.recovery} | Release: {a.release} | Block: {a.verifiedBlock}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
