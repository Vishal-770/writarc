'use client';

import '@xyflow/react/dist/style.css';
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { apiFetch, getActiveWorkspaceId } from '@/lib/api';

const STAGES = ['intent.prepare', 'agent.riskReview', 'approval.intent', 'blox.request', 'approval.native', 'chain.settle'];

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
  const [selectedActionId, setSelectedActionId] = useState<string | null>(null);
  const [expandedLifecycle, setExpandedLifecycle] = useState(false);
  const [rightTab, setRightTab] = useState<'inspector' | 'json'>('inspector');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  async function load() {
    try {
      const data = await apiFetch(`/workflows/${id}`);
      setWorkflow(data.workflow);
      const src = data.workflow.draftSource;
      setJsonText(JSON.stringify(src, null, 2));
      if (src?.actions?.[0]?.id && !selectedActionId) {
        setSelectedActionId(src.actions[0].id);
      }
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

  const parsedSource = useMemo(() => {
    try {
      return JSON.parse(jsonText);
    } catch {
      return null;
    }
  }, [jsonText]);

  function updateSource(mutator: (cur: any) => any) {
    try {
      const cur = JSON.parse(jsonText);
      const next = mutator(cur);
      setJsonText(JSON.stringify(next, null, 2));
    } catch (e: any) {
      setErr(`Invalid JSON: ${e.message}`);
    }
  }

  const { nodes, edges } = useMemo(() => {
    if (!parsedSource) return { nodes: [], edges: [] };
    const actions = (parsedSource.actions ?? []) as any[];
    const ns: Node[] = [
      {
        id: '__trigger__',
        position: { x: 20, y: 150 },
        data: { label: '⚡ Trigger (Agent Invoke)' },
        style: {
          background: '#064e3b',
          color: '#a7f3d0',
          border: '1px solid #10b981',
          borderRadius: '8px',
          fontSize: '12px',
          fontWeight: 600,
          padding: '8px 12px',
        },
      },
    ];
    const es: Edge[] = [];

    if (!expandedLifecycle) {
      actions.forEach((a, idx) => {
        const isSelected = a.id === selectedActionId;
        ns.push({
          id: a.id,
          position: { x: 250 + idx * 250, y: 80 + (idx % 2) * 140 },
          data: {
            label: `💸 Action ${a.id}\nCap: ${a.maxAmount}\nTo: ${String(a.recipient).slice(0, 8)}...`,
          },
          style: {
            background: isSelected ? '#18181b' : '#09090b',
            color: '#f4f4f5',
            border: isSelected ? '2px solid #10b981' : '1px solid #3f3f46',
            borderRadius: '10px',
            fontSize: '11px',
            whiteSpace: 'pre-line',
            padding: '10px 14px',
            width: 185,
          },
        });
        const reqs = Array.isArray(a.requires) ? a.requires : [];
        if (reqs.length === 0) {
          es.push({
            id: `trigger->${a.id}`,
            source: '__trigger__',
            target: a.id,
            animated: true,
            style: { stroke: '#10b981' },
          });
        } else {
          for (const req of reqs) {
            es.push({
              id: `${req}->${a.id}`,
              source: req,
              target: a.id,
              animated: true,
              style: { stroke: '#34d399' },
            });
          }
        }
      });
    } else {
      actions.forEach((a, aIdx) => {
        const yBase = 40 + aIdx * 130;
        STAGES.forEach((stage, sIdx) => {
          const nid = `${a.id}/${stage}`;
          ns.push({
            id: nid,
            position: { x: 230 + sIdx * 185, y: yBase },
            data: { label: `${a.id}: ${stage}` },
            style: {
              background: '#09090b',
              color: '#e4e4e7',
              border: '1px solid #3f3f46',
              borderRadius: '8px',
              fontSize: '11px',
              padding: '6px 10px',
              width: 155,
            },
          });
          if (sIdx > 0) {
            es.push({
              id: `${a.id}/${STAGES[sIdx - 1]}->${nid}`,
              source: `${a.id}/${STAGES[sIdx - 1]}`,
              target: nid,
              style: { stroke: '#52525b' },
            });
          }
        });
        const reqs = Array.isArray(a.requires) ? a.requires : [];
        if (reqs.length === 0) {
          es.push({
            id: `trigger->${a.id}/intent.prepare`,
            source: '__trigger__',
            target: `${a.id}/intent.prepare`,
            animated: true,
            style: { stroke: '#10b981' },
          });
        } else {
          for (const req of reqs) {
            es.push({
              id: `${req}/chain.settle->${a.id}/intent.prepare`,
              source: `${req}/chain.settle`,
              target: `${a.id}/intent.prepare`,
              animated: true,
              style: { stroke: '#34d399' },
            });
          }
        }
      });
    }
    return { nodes: ns, edges: es };
  }, [parsedSource, selectedActionId, expandedLifecycle]);

  const selectedAction = useMemo(() => {
    if (!parsedSource || !selectedActionId) return null;
    return (parsedSource.actions ?? []).find((a: any) => a.id === selectedActionId) ?? null;
  }, [parsedSource, selectedActionId]);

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

  function addAction() {
    updateSource((cur) => {
      const actions = cur.actions ?? [];
      if (actions.length >= 4) throw new Error('Maximum 4 actions allowed per policy');
      const letters = ['A', 'B', 'C', 'D'];
      const nextId = letters.find((l) => !actions.some((a: any) => a.id === l)) ?? `A${actions.length + 1}`;
      setSelectedActionId(nextId);
      return {
        ...cur,
        actions: [
          ...actions,
          {
            id: nextId,
            recipient: '0x3333333333333333333333333333333333333333',
            maxAmount: '10000000',
            requires: actions.length > 0 ? [actions[actions.length - 1].id] : [],
          },
        ],
      };
    });
  }

  function removeAction(actionId: string) {
    updateSource((cur) => {
      const actions = (cur.actions ?? [])
        .filter((a: any) => a.id !== actionId)
        .map((a: any) => ({
          ...a,
          requires: (a.requires ?? []).filter((r: string) => r !== actionId),
        }));
      setSelectedActionId(actions[0]?.id ?? null);
      return { ...cur, actions };
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold">Policy Studio: {workflow?.name ?? id}</h1>
          <span className="rounded bg-amber-950 px-2 py-0.5 font-mono text-xs text-amber-300">
            DRAFT rev {workflow?.draftRevision ?? 1}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={addAction}
            className="rounded border border-emerald-700 px-2.5 py-1.5 text-xs text-emerald-300 hover:bg-emerald-950"
          >
            + Add Action
          </button>
          <button
            onClick={() => setExpandedLifecycle((v) => !v)}
            className="rounded border border-zinc-700 px-2.5 py-1.5 text-xs hover:bg-zinc-800"
          >
            {expandedLifecycle ? 'Collapsed View' : 'Expand 6-Stage Lifecycle'}
          </button>
          <button
            onClick={() => {
              updateSource((cur) => ({
                ...cur,
                actions: (cur.actions ?? []).map((a: any, i: number) => ({
                  ...a,
                  requires: i === 0 ? [] : [cur.actions[i - 1].id],
                })),
              }));
              setMsg('Applied Sequential template (each step requires previous step).');
            }}
            className="rounded border border-zinc-700 px-2.5 py-1.5 text-xs hover:bg-zinc-800"
          >
            Sequential
          </button>
          <button
            onClick={() => {
              updateSource((cur) => ({
                ...cur,
                actions: (cur.actions ?? []).map((a: any) => ({ ...a, requires: [] })),
              }));
              setMsg('Applied Independent template (dependencyMask = 0 for all).');
            }}
            className="rounded border border-zinc-700 px-2.5 py-1.5 text-xs hover:bg-zinc-800"
          >
            Independent
          </button>
          <button onClick={saveDraft} className="rounded border border-zinc-700 px-3 py-1.5 text-sm hover:bg-zinc-800">
            Save Draft
          </button>
          <button onClick={compileDraft} className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500">
            Compile
          </button>
        </div>
      </div>

      {err && <div className="rounded border border-red-800 bg-red-950/40 p-3 text-xs text-red-300">{err}</div>}
      {msg && <div className="rounded border border-emerald-800 bg-emerald-950/40 p-3 text-xs text-emerald-300">{msg}</div>}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 h-[480px] rounded border border-zinc-800 bg-zinc-950">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodeClick={(_e, node) => {
              if (node.id === '__trigger__') return;
              const baseId = node.id.includes('/') ? node.id.split('/')[0] : node.id;
              setSelectedActionId(baseId);
              setRightTab('inspector');
            }}
            onConnect={(conn) => {
              if (!conn.source || !conn.target || conn.source === conn.target || conn.source === '__trigger__') return;
              updateSource((cur) => ({
                ...cur,
                actions: (cur.actions ?? []).map((a: any) => {
                  if (a.id !== conn.target) return a;
                  const reqs = Array.isArray(a.requires) ? a.requires : [];
                  if (reqs.includes(conn.source)) return a;
                  return { ...a, requires: [...reqs, conn.source] };
                }),
              }));
              setMsg(`Added dependency ${conn.source} -> ${conn.target}`);
            }}
            fitView
          >
            <Background color="#27272a" gap={18} />
            <Controls />
            <MiniMap nodeColor="#10b981" maskColor="rgba(9,9,11,0.75)" />
          </ReactFlow>
        </div>

        <div className="rounded border border-zinc-800 bg-zinc-900/60 p-4 space-y-4 overflow-y-auto h-[480px]">
          <div className="flex gap-2 border-b border-zinc-800 pb-2">
            <button
              onClick={() => setRightTab('inspector')}
              className={`rounded px-2.5 py-1 text-xs font-medium ${rightTab === 'inspector' ? 'bg-emerald-600 text-white' : 'text-zinc-400 hover:text-white'}`}
            >
              Visual Inspector
            </button>
            <button
              onClick={() => setRightTab('json')}
              className={`rounded px-2.5 py-1 text-xs font-medium ${rightTab === 'json' ? 'bg-emerald-600 text-white' : 'text-zinc-400 hover:text-white'}`}
            >
              Raw Policy JSON
            </button>
          </div>

          {rightTab === 'json' ? (
            <textarea
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
              className="h-96 w-full rounded border border-zinc-800 bg-zinc-950 p-2 font-mono text-xs text-zinc-200"
            />
          ) : parsedSource ? (
            <div className="space-y-4 text-xs">
              <div className="space-y-2">
                <div className="font-semibold text-zinc-300">Policy &amp; Actors</div>
                <select
                  value={parsedSource.account ?? ''}
                  onChange={(e) => {
                    const addr = e.target.value;
                    const found = accounts.find((a) => a.address.toLowerCase() === addr.toLowerCase());
                    if (found) setAccountId(found.id);
                    updateSource((cur) => ({ ...cur, account: addr }));
                  }}
                  className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 font-mono"
                >
                  <option value={parsedSource.account ?? ''}>Account: {parsedSource.account}</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.address}>
                      BasicAccount: {a.address}
                    </option>
                  ))}
                </select>
                <select
                  value={proposerId}
                  onChange={(e) => {
                    const ag = agents.find((x) => x.id === e.target.value);
                    setProposerId(e.target.value);
                    if (ag) {
                      updateSource((cur) => ({
                        ...cur,
                        actors: {
                          ...cur.actors,
                          requester: ag.nativeAddress ?? ag.intentAddress,
                          proposer: {
                            address: ag.intentAddress,
                            scheme: ag.signerScheme === 'mpc' ? 'threshold-ecdsa-2of2' : 'eoa',
                          },
                        },
                      }));
                    }
                  }}
                  className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5"
                >
                  <option value="">Bind Proposer Agent (P)...</option>
                  {agents.filter((a) => a.role === 'PROPOSER').map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.signerScheme ?? 'eoa'}) — {a.intentAddress.slice(0, 10)}...
                    </option>
                  ))}
                </select>
                <select
                  value={riskId}
                  onChange={(e) => {
                    const ag = agents.find((x) => x.id === e.target.value);
                    setRiskId(e.target.value);
                    if (ag) {
                      updateSource((cur) => ({
                        ...cur,
                        actors: { ...cur.actors, reviewer: ag.intentAddress },
                      }));
                    }
                  }}
                  className="w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5"
                >
                  <option value="">Bind Risk Agent (R)...</option>
                  {agents.filter((a) => a.role === 'RISK_REVIEWER').map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} — {a.intentAddress.slice(0, 10)}...
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-zinc-400">Approver (H)</label>
                    <input
                      value={parsedSource.actors?.approver ?? ''}
                      onChange={(e) =>
                        updateSource((cur) => ({ ...cur, actors: { ...cur.actors, approver: e.target.value } }))
                      }
                      className="mt-0.5 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-zinc-400">Total Budget (units)</label>
                    <input
                      value={parsedSource.totalBudget ?? ''}
                      onChange={(e) => updateSource((cur) => ({ ...cur, totalBudget: e.target.value }))}
                      className="mt-0.5 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono"
                    />
                  </div>
                </div>
              </div>

              {selectedAction && (
                <div className="border-t border-zinc-800 pt-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-emerald-400">Selected Action: {selectedAction.id}</span>
                    {(parsedSource.actions ?? []).length > 1 && (
                      <button
                        onClick={() => removeAction(selectedAction.id)}
                        className="text-red-400 hover:underline"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <div>
                    <label className="text-zinc-400">Fixed Recipient</label>
                    <input
                      value={selectedAction.recipient}
                      onChange={(e) =>
                        updateSource((cur) => ({
                          ...cur,
                          actions: cur.actions.map((a: any) =>
                            a.id === selectedAction.id ? { ...a, recipient: e.target.value } : a
                          ),
                        }))
                      }
                      className="mt-0.5 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-zinc-400">Max Amount (base units)</label>
                    <input
                      value={selectedAction.maxAmount}
                      onChange={(e) =>
                        updateSource((cur) => ({
                          ...cur,
                          actions: cur.actions.map((a: any) =>
                            a.id === selectedAction.id ? { ...a, maxAmount: e.target.value } : a
                          ),
                        }))
                      }
                      className="mt-0.5 w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono"
                    />
                  </div>
                  <div>
                    <label className="text-zinc-400">Requires (AND predecessors)</label>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {(parsedSource.actions ?? [])
                        .filter((other: any) => other.id !== selectedAction.id)
                        .map((other: any) => {
                          const checked = (selectedAction.requires ?? []).includes(other.id);
                          return (
                            <label key={other.id} className="flex items-center gap-1 rounded border border-zinc-800 bg-zinc-950 px-2 py-1">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  updateSource((cur) => ({
                                    ...cur,
                                    actions: cur.actions.map((a: any) => {
                                      if (a.id !== selectedAction.id) return a;
                                      const reqs = new Set<string>(a.requires ?? []);
                                      if (e.target.checked) reqs.add(other.id);
                                      else reqs.delete(other.id);
                                      return { ...a, requires: [...reqs] };
                                    }),
                                  }));
                                }}
                              />
                              <span>{other.id}</span>
                            </label>
                          );
                        })}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="text-red-400 text-xs">Fix JSON syntax in Raw Policy JSON tab.</div>
          )}
        </div>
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
