'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch, getActiveWorkspaceId, setActiveWorkspaceId } from '@/lib/api';

export default function HomePage() {
  const router = useRouter();
  const [me, setMe] = useState<any>(null);
  const [wsId, setWsId] = useState('');
  const [wsName, setWsName] = useState('');
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [wfName, setWfName] = useState('');
  const [approverAddr, setApproverAddr] = useState('');
  const [inviteMsg, setInviteMsg] = useState('');
  const [err, setErr] = useState('');

  async function load() {
    try {
      const data = await apiFetch('/me');
      setMe(data);
      const saved = getActiveWorkspaceId() || data.memberships?.[0]?.workspaceId || '';
      if (saved) {
        setWsId(saved);
        setActiveWorkspaceId(saved);
        const wfs = await apiFetch(`/workflows?workspaceId=${saved}`);
        setWorkflows(wfs.workflows ?? []);
      }
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function createWorkspace() {
    setErr('');
    try {
      const ws = await apiFetch('/workspaces', { method: 'POST', body: JSON.stringify({ name: wsName }) });
      setActiveWorkspaceId(ws.id);
      setWsId(ws.id);
      setWsName('');
      await load();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function createWorkflow() {
    setErr('');
    try {
      const sample = {
        schemaVersion: 1,
        chainId: 84532,
        account: '0x0000000000000000000000000000000000000001',
        token: '0x0000000000000000000000000000000000000002',
        actors: {
          requester: '0x0000000000000000000000000000000000000003',
          proposer: { address: '0x0000000000000000000000000000000000000003', scheme: 'eoa' },
          reviewer: '0x0000000000000000000000000000000000000004',
          approver: '0x0000000000000000000000000000000000000005',
        },
        totalBudget: '70000000',
        expiry: String(Math.floor(Date.now() / 1000) + 86400),
        actions: [
          { id: 'A', recipient: '0x3333333333333333333333333333333333333333', maxAmount: '20000000', requires: [] },
          { id: 'B', recipient: '0x4444444444444444444444444444444444444444', maxAmount: '50000000', requires: ['A'] },
        ],
      };
      const created = await apiFetch('/workflows', {
        method: 'POST',
        body: JSON.stringify({ workspaceId: wsId, name: wfName || 'Governed Payout', source: sample }),
      });
      setWfName('');
      router.push(`/studio/${created.workflow.id}`);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Governed Workflow Compiler</h1>
        {me ? (
          <span className="font-mono text-xs text-emerald-400">Signed in: {me.user.walletAddress}</span>
        ) : (
          <Link href="/login" className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white">
            Sign in with Ethereum
          </Link>
        )}
      </div>

      {err && <div className="rounded border border-red-800 bg-red-950/40 p-3 text-sm text-red-300">{err}</div>}
      {inviteMsg && <div className="rounded border border-emerald-800 bg-emerald-950/40 p-3 text-sm text-emerald-300">{inviteMsg}</div>}

      {me && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
            <h2 className="text-sm font-semibold text-zinc-300">Workspaces</h2>
            <select
              value={wsId}
              onChange={(e) => {
                setWsId(e.target.value);
                setActiveWorkspaceId(e.target.value);
                void load();
              }}
              className="w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm"
            >
              <option value="">Select workspace...</option>
              {(me.memberships ?? []).map((m: any) => (
                <option key={m.workspaceId} value={m.workspaceId}>
                  {m.workspaceName} ({m.role})
                </option>
              ))}
            </select>
            <div className="flex gap-2">
              <input
                value={wsName}
                onChange={(e) => setWsName(e.target.value)}
                placeholder="New workspace name"
                className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm"
              />
              <button onClick={createWorkspace} className="rounded bg-zinc-800 px-3 py-1.5 text-sm hover:bg-zinc-700">
                Create
              </button>
            </div>
          </div>

          <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
            <h2 className="text-sm font-semibold text-zinc-300">New Policy Draft</h2>
            <div className="flex gap-2">
              <input
                value={wfName}
                onChange={(e) => setWfName(e.target.value)}
                placeholder="Workflow name (e.g. Sequential Payout)"
                className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm"
              />
              <button
                disabled={!wsId}
                onClick={createWorkflow}
                className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
              >
                Create Draft
              </button>
            </div>
            <div className="border-t border-zinc-800 pt-3 space-y-2">
              <div className="text-xs text-zinc-400">Invite Human Approver (H) Wallet</div>
              <div className="flex gap-2">
                <input
                  value={approverAddr}
                  onChange={(e) => setApproverAddr(e.target.value)}
                  placeholder="0x... approver wallet address"
                  className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 font-mono text-xs"
                />
                <button
                  disabled={!wsId || !approverAddr}
                  onClick={async () => {
                    setErr('');
                    setInviteMsg('');
                    try {
                      await apiFetch(`/workspaces/${wsId}/members`, {
                        method: 'POST',
                        body: JSON.stringify({ walletAddress: approverAddr, role: 'APPROVER' }),
                      });
                      setInviteMsg(`Added ${approverAddr} as APPROVER in workspace.`);
                      setApproverAddr('');
                    } catch (e: any) {
                      setErr(e.message);
                    }
                  }}
                  className="rounded border border-zinc-700 px-3 py-1.5 text-xs hover:bg-zinc-800 disabled:opacity-40"
                >
                  Invite H
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {workflows.length > 0 && (
        <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
          <h2 className="text-sm font-semibold text-zinc-300">Workflows</h2>
          <div className="divide-y divide-zinc-800">
            {workflows.map((wf) => (
              <div key={wf.id} className="flex items-center justify-between py-3">
                <div>
                  <div className="font-medium">{wf.name}</div>
                  <div className="font-mono text-xs text-zinc-400">rev {wf.draftRevision}</div>
                </div>
                <div className="flex gap-2">
                  <Link
                    href={`/studio/${wf.id}`}
                    className="rounded border border-zinc-700 px-3 py-1 text-xs hover:bg-zinc-800"
                  >
                    Open Studio
                  </Link>
                  {wf.versions?.[0]?.deployments?.[0] && (
                    <Link
                      href={`/deployments/${wf.versions[0].deployments[0].id}`}
                      className="rounded bg-zinc-800 px-3 py-1 text-xs hover:bg-zinc-700"
                    >
                      Latest Deployment
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
