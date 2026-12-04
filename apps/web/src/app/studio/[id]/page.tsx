'use client';

import '@xyflow/react/dist/style.css';
import { ReactFlow, Background, Controls, type Edge, type Node } from '@xyflow/react';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { apiFetch, getActiveWorkspaceId } from '@/lib/api';

export default function StudioPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const wsId = getActiveWorkspaceId();

  const [workflow, setWorkflow] = useState<any>(null);
  const [jsonText, setJsonText] = useState('');
  const [compiled, setCompiled] = useState<any>(null);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [accountId, setAccountId] = useState('');
  const [proposerId, setProposerId] = useState('');
  const [riskId, setRiskId] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  async function load() {
    try {
      const data = await apiFetch(`/workflows/${id}`);
      setWorkflow(data.workflow);
      setJsonText(JSON.stringify(data.workflow.draftSource, null, 2));
      if (wsId) {
        const [accts, ags] = await Promise.all([
          apiFetch(`/accounts?workspaceId=${wsId}`),
          apiFetch(`/agents?workspaceId=${wsId}`),
        ]);
        setAccounts(accts.accounts ?? []);
        setAgents(ags.agents ?? []);
      }
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    void load();
  }, [id, wsId]);

  const { nodes, edges } = useMemo(() => {
    try {
      const src = JSON.parse(jsonText);
      const actions = (src.actions ?? []) as any[];
      const ns: Node[] = actions.map((a, idx) => ({
        id: a.id,
        position: { x: 80 + idx * 240, y: 80 + (idx % 2) * 80 },
        data: { label: `${a.id} (max ${a.maxAmount})` },
      }));
      const es: Edge[] = [];
      for (const a of actions) {
        for (const req of a.requires ?? []) {
          es.push({ id: `${req}->${a.id}`, source: req, target: a.id, animated: true });
        }
      }
      return { nodes: ns, edges: es };
    } catch {
      return { nodes: [], edges: [] };
    }
  }, [jsonText]);

  async function saveDraft() {
    setErr('');
    setMsg('');
    try {
      const parsed = JSON.parse(jsonText);
      const updated = await apiFetch(`/workflows/${id}/draft`, {
        method: 'PUT',
        body: JSON.stringify({
          source: parsed,
          layout: {},
          expectedRevision: workflow.draftRevision,
        }),
      });
      setWorkflow(updated);
      setMsg(`Saved revision ${updated.draftRevision}`);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function compileDraft() {
    setErr('');
    try {
      const res = await apiFetch(`/workflows/${id}/compile`, { method: 'POST', body: '{}' });
      setCompiled(res);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function publish() {
    setErr('');
    try {
      const res = await apiFetch(`/workflows/${id}/publish`, {
        method: 'POST',
        body: JSON.stringify({
          expectedRevision: workflow.draftRevision,
          accountId,
          proposerAgentId: proposerId,
          riskAgentId: riskId,
        }),
      });
      router.push(`/deployments/${res.deployment.id}`);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold">Policy Studio: {workflow?.name ?? id}</h1>
          <span className="rounded bg-amber-950 px-2 py-0.5 font-mono text-xs text-amber-300">
            DRAFT rev {workflow?.draftRevision ?? 1}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => {
              try {
                const cur = JSON.parse(jsonText);
                const actions = (cur.actions ?? []).map((a: any, i: number) => ({
                  ...a,
                  requires: i === 0 ? [] : [cur.actions[i - 1].id],
                }));
                setJsonText(JSON.stringify({ ...cur, actions }, null, 2));
                setMsg('Applied Sequential template (each step requires previous step).');
              } catch {}
            }}
            className="rounded border border-zinc-700 px-2.5 py-1.5 text-xs hover:bg-zinc-800"
          >
            Sequential Template
          </button>
          <button
            onClick={() => {
              try {
                const cur = JSON.parse(jsonText);
                const actions = (cur.actions ?? []).map((a: any) => ({ ...a, requires: [] }));
                setJsonText(JSON.stringify({ ...cur, actions }, null, 2));
                setMsg('Applied Independent template (all actions have dependencyMask 0).');
              } catch {}
            }}
            className="rounded border border-zinc-700 px-2.5 py-1.5 text-xs hover:bg-zinc-800"
          >
            Independent Template
          </button>
          <button onClick={saveDraft} className="rounded border border-zinc-700 px-3 py-1.5 text-sm hover:bg-zinc-800">
            Save Draft
          </button>
          <button onClick={compileDraft} className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white">
            Compile
          </button>
        </div>
      </div>

      {err && <div className="rounded border border-red-800 bg-red-950/40 p-3 text-xs text-red-300">{err}</div>}
      {msg && <div className="rounded border border-emerald-800 bg-emerald-950/40 p-3 text-xs text-emerald-300">{msg}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="h-80 rounded border border-zinc-800 bg-zinc-900">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onConnect={(conn) => {
              if (!conn.source || !conn.target || conn.source === conn.target) return;
              try {
                const cur = JSON.parse(jsonText);
                const actions = (cur.actions ?? []).map((a: any) => {
                  if (a.id !== conn.target) return a;
                  const reqs = Array.isArray(a.requires) ? a.requires : [];
                  if (reqs.includes(conn.source)) return a;
                  return { ...a, requires: [...reqs, conn.source] };
                });
                setJsonText(JSON.stringify({ ...cur, actions }, null, 2));
                setMsg(`Added dependency ${conn.source} -> ${conn.target}`);
              } catch {}
            }}
            fitView
          >
            <Background />
            <Controls />
          </ReactFlow>
        </div>
        <textarea
          value={jsonText}
          onChange={(e) => setJsonText(e.target.value)}
          className="h-80 w-full rounded border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs text-zinc-200"
        />
      </div>

      {compiled && (
        <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-4">
          <h2 className="text-sm font-semibold">Compiler Artifact Explorer</h2>
          {!compiled.ok ? (
            <pre className="overflow-x-auto text-xs text-red-300">{JSON.stringify(compiled.diagnostics, null, 2)}</pre>
          ) : (
            <div className="space-y-3 text-xs font-mono">
              <div>policyHash: {compiled.value.policyHash}</div>
              <div>semanticGraphHash: {compiled.value.semanticGraphHash}</div>
              <pre className="max-h-64 overflow-auto rounded bg-zinc-950 p-3 text-zinc-300">
                {compiled.value.explainReport}
              </pre>
              <div className="grid gap-2 md:grid-cols-3 pt-2 font-sans">
                <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5">
                  <option value="">Select BasicAccount...</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.address}</option>)}
                </select>
                <select value={proposerId} onChange={(e) => setProposerId(e.target.value)} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5">
                  <option value="">Select Proposer Agent...</option>
                  {agents.filter((a) => a.role === 'PROPOSER').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <select value={riskId} onChange={(e) => setRiskId(e.target.value)} className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5">
                  <option value="">Select Risk Agent...</option>
                  {agents.filter((a) => a.role === 'RISK_REVIEWER').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
              <button
                disabled={!accountId || !proposerId || !riskId}
                onClick={publish}
                className="rounded bg-emerald-600 px-4 py-1.5 font-sans text-sm font-medium text-white disabled:opacity-40"
              >
                Publish Immutable Version &amp; Deployment
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
