'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatEther, formatUnits } from 'viem';
import { apiFetch } from '@/lib/api';

export default function AccountDetailPage() {
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    apiFetch(`/accounts/${params.id}/config`)
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [params.id]);

  if (!data) return <div className="text-sm text-zinc-400">{err || 'Loading account configuration...'}</div>;

  const { account, balances, deployments, snapshot } = data;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/accounts" className="text-xs text-zinc-400 hover:text-zinc-200">
          ← Back to Account Manager
        </Link>
        <h1 className="mt-1 text-xl font-semibold font-mono">{account.address}</h1>
        <div className="mt-1 text-xs text-zinc-400">
          Chain {account.chainId} (Base Sepolia) |{' '}
          <a
            href={`https://sepolia.basescan.org/address/${account.address}`}
            target="_blank"
            rel="noreferrer"
            className="text-emerald-400 hover:underline"
          >
            View on Basescan ↗
          </a>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-1 font-mono text-xs">
          <div className="font-sans text-sm font-medium text-zinc-200">Native ETH Balance</div>
          <div className="text-lg text-emerald-400">{formatEther(BigInt(balances.ethWei))} ETH</div>
        </div>
        <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-1 font-mono text-xs">
          <div className="font-sans text-sm font-medium text-zinc-200">TestToken (TUSDC) Balance</div>
          <div className="text-lg text-emerald-400">{formatUnits(BigInt(balances.tokenAmount), 6)} TUSDC</div>
        </div>
        <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-1 font-mono text-xs">
          <div className="font-sans text-sm font-medium text-zinc-200">Verification Status</div>
          <div className="text-emerald-400">{account.verifiedAt ? `Verified @ block ${account.verifiedBlock}` : 'Unverified'}</div>
          <div className="text-zinc-400">TimeLock: {snapshot.timeLockPeriodSec}s</div>
        </div>
      </div>

      <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-2 font-mono text-xs">
        <h2 className="font-sans text-sm font-medium text-zinc-200">Bloxchain Native Roles & Guarded Functions</h2>
        <div>Owner: {snapshot.owner}</div>
        <div>Broadcaster: {snapshot.broadcaster}</div>
        <div>Recovery: {snapshot.recovery}</div>
        <div className="pt-2 space-y-2">
          {(snapshot.roles ?? []).map((r: any) => (
            <div key={r.roleHash} className="rounded border border-zinc-800 bg-zinc-950 p-2.5">
              <div className="text-emerald-300">{r.roleName ?? r.roleHash}</div>
              <div className="text-zinc-400">Wallets: {(r.authorizedWallets ?? []).join(', ') || 'None'}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-2">
        <h2 className="text-sm font-medium">Policy Deployments on This Account</h2>
        {deployments.length === 0 ? (
          <div className="text-xs text-zinc-500">No deployments yet.</div>
        ) : (
          deployments.map((d: any) => (
            <div key={d.id} className="flex items-center justify-between rounded border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs">
              <div>
                <span className="font-medium">{d.version?.workflow?.name ?? d.id}</span>
                <span className="ml-2 font-mono text-zinc-400">{d.vaultAddress ?? 'Pending deploy'}</span>
              </div>
              <Link href={`/deployments/${d.id}`} className="font-mono text-emerald-400 hover:underline">
                {d.state} →
              </Link>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
