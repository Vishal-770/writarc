'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useSendTransaction, useSignTypedData } from 'wagmi';
import { apiFetch } from '@/lib/api';

export default function DeploymentPage() {
  const { id } = useParams<{ id: string }>();
  const { sendTransactionAsync } = useSendTransaction();
  const { signTypedDataAsync } = useSignTypedData();
  const [data, setData] = useState<any>(null);
  const [vaultState, setVaultState] = useState<any>(null);
  const [fundAmount, setFundAmount] = useState('10000000');
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');

  async function load() {
    try {
      const res = await apiFetch(`/deployments/${id}`);
      setData(res);
      if (res.deployment?.vaultAddress) {
        const vs = await apiFetch(`/deployments/${id}/vault-state`).catch(() => null);
        if (vs) setVaultState(vs);
      }
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    void load();
  }, [id]);

  async function deployVault() {
    setErr('');
    setStatus('Preparing WorkflowVault constructor...');
    try {
      const prep = await apiFetch(`/deployments/${id}/prepare`, { method: 'POST', body: '{}' });
      const txHash = await sendTransactionAsync({ data: prep.data });
      setStatus(`Reconciling vault ${txHash}...`);
      await apiFetch(`/deployments/${id}/reconcile`, { method: 'POST', body: JSON.stringify({ txHash }) });
      setStatus('WorkflowVault deployed and policyHash verified!');
      await load();
    } catch (e: any) {
      setErr(e.message);
      setStatus('');
    }
  }

  async function configureNative() {
    setErr('');
    setStatus('Preparing Bloxchain guardConfigBatch...');
    try {
      const prepGuard = await apiFetch(`/deployments/${id}/config/prepare`, { method: 'POST', body: JSON.stringify({ kind: 'guard' }) });
      if (prepGuard.guard?.actionsCount > 0) {
        setStatus('Sign GuardConfigBatch in owner wallet...');
        const guardSig = await signTypedDataAsync(prepGuard.guard.typedData);
        await apiFetch(`/deployments/${id}/config/submit`, {
          method: 'POST',
          body: JSON.stringify({ kind: 'guard', signedMetaTx: { ...prepGuard.guard.unsignedMetaTx, signature: guardSig } }),
        });
      }

      const prepRole = await apiFetch(`/deployments/${id}/config/prepare`, { method: 'POST', body: JSON.stringify({ kind: 'role' }) });
      if (prepRole.role?.actionsCount > 0) {
        setStatus('Sign RoleConfigBatch in owner wallet...');
        const roleSig = await signTypedDataAsync(prepRole.role.typedData);
        await apiFetch(`/deployments/${id}/config/submit`, {
          method: 'POST',
          body: JSON.stringify({ kind: 'role', signedMetaTx: { ...prepRole.role.unsignedMetaTx, signature: roleSig } }),
        });
      }

      setStatus('Verifying on-chain permissions...');
      await apiFetch(`/deployments/${id}/verify`, { method: 'POST', body: '{}' });
      setStatus('Native configuration verified & deployment ACTIVE!');
      await load();
    } catch (e: any) {
      setErr(e.message);
      setStatus('');
    }
  }

  const dep = data?.deployment;

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Deployment: {dep?.version?.workflow?.name ?? id}</h1>
      {err && <div className="rounded border border-red-800 bg-red-950/40 p-3 text-xs text-red-300">{err}</div>}
      {status && <div className="rounded border border-emerald-800 bg-emerald-950/40 p-3 text-xs text-emerald-300">{status}</div>}

      {dep && (
        <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 font-mono text-xs space-y-2">
          <div>State: <span className="text-emerald-400">{dep.state}</span></div>
          <div>BasicAccount: {dep.account.address}</div>
          <div>WorkflowVault: {dep.vaultAddress ?? 'Not deployed yet'}</div>
          <div>PolicyHash: {dep.policyHash}</div>
          {data.chainState && (
            <div className="text-zinc-400">
              Vault Token Balance: {data.chainState.tokenBalance} | Available Budget: {data.chainState.availableBudget} | CompletedMask: {data.chainState.completedMask} | Revoked: {String(data.chainState.revoked)}
            </div>
          )}
          <div className="flex gap-2 pt-3 font-sans">
            {!dep.vaultAddress && (
              <button onClick={deployVault} className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white">
                1. Deploy WorkflowVault
              </button>
            )}
            {dep.vaultAddress && dep.state !== 'ACTIVE' && (
              <button onClick={configureNative} className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white">
                2. Configure Bloxchain Roles &amp; Verify
              </button>
            )}
            {dep.run && (
              <Link href={`/runs/${dep.run.id}`} className="rounded border border-zinc-700 px-3 py-1.5 text-sm">
                View Run ({dep.run.status})
              </Link>
            )}
          </div>

          {dep.vaultAddress && (
            <div className="mt-4 border-t border-zinc-800 pt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono text-xs text-zinc-300">
                  {vaultState ? (
                    <>
                      Vault Balance: {vaultState.tokenBalance} | Available Budget: {vaultState.availableBudget} | Revoked:{' '}
                      {String(vaultState.revoked)}
                    </>
                  ) : (
                    'Vault state loading...'
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    value={fundAmount}
                    onChange={(e) => setFundAmount(e.target.value)}
                    placeholder="Base units"
                    className="w-32 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-xs"
                  />
                  <button
                    onClick={async () => {
                      setErr('');
                      setStatus('Funding WorkflowVault...');
                      try {
                        const prep = await apiFetch(`/deployments/${id}/fund/prepare`, {
                          method: 'POST',
                          body: JSON.stringify({ amount: fundAmount }),
                        });
                        const txHash = await sendTransactionAsync({ to: prep.to, data: prep.data });
                        await apiFetch(`/deployments/${id}/fund/reconcile`, {
                          method: 'POST',
                          body: JSON.stringify({ txHash }),
                        });
                        setStatus(`Funded vault (${txHash})`);
                        await load();
                      } catch (e: any) {
                        setErr(e.message);
                      }
                    }}
                    className="rounded border border-emerald-700 px-3 py-1 text-xs text-emerald-300 hover:bg-emerald-950"
                  >
                    Fund Vault
                  </button>
                  <button
                    onClick={async () => {
                      setErr('');
                      setStatus('Preparing governed revoke...');
                      try {
                        const prep = await apiFetch(`/deployments/${id}/revoke/prepare`, { method: 'POST', body: '{}' });
                        const sig = await signTypedDataAsync(prep.typedData);
                        const signedMetaTx = { ...prep.unsignedMetaTx, signature: sig };
                        const res = await apiFetch(`/deployments/${id}/revoke/reconcile`, {
                          method: 'POST',
                          body: JSON.stringify({ signedMetaTx }),
                        });
                        setStatus(`Governed revoke settled: ${res.txHash}`);
                        await load();
                      } catch (e: any) {
                        setErr(e.message);
                      }
                    }}
                    className="rounded border border-amber-700 px-3 py-1 text-xs text-amber-300 hover:bg-amber-950"
                  >
                    Governed Revoke
                  </button>
                  <button
                    onClick={async () => {
                      setErr('');
                      setStatus('Preparing governed refund...');
                      try {
                        const prep = await apiFetch(`/deployments/${id}/refund/prepare`, { method: 'POST', body: '{}' });
                        const sig = await signTypedDataAsync(prep.typedData);
                        const signedMetaTx = { ...prep.unsignedMetaTx, signature: sig };
                        const res = await apiFetch(`/deployments/${id}/refund/reconcile`, {
                          method: 'POST',
                          body: JSON.stringify({ signedMetaTx }),
                        });
                        setStatus(`Governed refund settled: ${res.txHash}`);
                        await load();
                      } catch (e: any) {
                        setErr(e.message);
                      }
                    }}
                    className="rounded border border-zinc-700 px-3 py-1 text-xs text-zinc-200 hover:bg-zinc-800"
                  >
                    Governed Refund
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
