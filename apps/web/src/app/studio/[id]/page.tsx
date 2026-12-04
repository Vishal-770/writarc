'use client';

import '@xyflow/react/dist/style.css';
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Coins,
  FileCode2,
  GitBranch,
  Layers,
  Loader2,
  Play,
  Plus,
  Save,
  Search,
  Shield,
  Trash2,
  Zap,
} from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { CopyButton, PageHeader, PageSkeleton, shortHex } from '@/components/shared';
import { V3Studio } from '@/components/studio/v3-studio';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { apiFetch, getActiveWorkspaceId } from '@/lib/api';

const STAGES = [
  { id: 'intent.prepare', label: 'Prepare Intent', kind: 'proposer' },
  { id: 'agent.riskReview', label: 'Risk Review (R)', kind: 'risk' },
  { id: 'approval.intent', label: 'Human Intent (H)', kind: 'approval' },
  { id: 'blox.request', label: 'Bloxchain Request', kind: 'guard' },
  { id: 'approval.native', label: 'Human Native (H)', kind: 'approval' },
  { id: 'chain.settle', label: 'Vault Settle', kind: 'settle' },
] as const;

const LIBRARY_NODES = [
  { key: 'trigger', title: 'Agent Trigger', category: 'Trigger', desc: 'Entrypoint invoked by paired P_native connector', icon: Zap, addable: false },
  { key: 'action', title: 'Financial Action', category: 'Action', desc: 'Protected ERC-20 transfer capped by policy (max 4)', icon: Coins, addable: true },
  { key: 'risk', title: 'Risk Review Gate', category: 'Agent', desc: 'Mandatory EIP-712 RiskApproval from R', icon: Bot, addable: false },
  { key: 'approval', title: 'Human Approval', category: 'Approval', desc: 'Dual H signatures (application + native Bloxchain)', icon: CheckCircle2, addable: false },
  { key: 'guard', title: 'Bloxchain Guard', category: 'Guard', desc: 'GuardController + RuntimeRBAC split enforcement', icon: Shield, addable: false },
];

function TriggerNode({ data }: NodeProps) {
  return (
    <div className="min-w-[175px] rounded-md border border-emerald-500/50 bg-card px-3 py-2 shadow-sm">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-500">
        <Zap className="h-3.5 w-3.5" />
        <span>TRIGGER</span>
      </div>
      <div className="mt-0.5 text-xs font-medium text-foreground">{String(data.label)}</div>
      <Handle type="source" position={Position.Right} className="!h-2.5 !w-2.5 !bg-emerald-500" />
    </div>
  );
}

function ActionNode({ data, selected }: NodeProps) {
  const d = data as any;
  return (
    <div
      className={`min-w-[205px] rounded-md border bg-card px-3 py-2.5 shadow-sm transition-colors ${
        selected ? 'border-primary ring-1 ring-primary' : 'border-border hover:border-muted-foreground/60'
      }`}
    >
      <Handle type="target" position={Position.Left} className="!h-2.5 !w-2.5 !bg-primary" />
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
          <Coins className="h-3.5 w-3.5 text-muted-foreground" />
          Action {d.actionId}
        </span>
        <Badge variant="secondary" className="font-mono text-[10px]">
          idx {d.index}
        </Badge>
      </div>
      <div className="mt-1.5 space-y-0.5 font-mono text-[11px] text-muted-foreground">
        <div>Cap: {d.maxAmount}</div>
        <div>To: {shortHex(String(d.recipient), 6, 4)}</div>
      </div>
      <Handle type="source" position={Position.Right} className="!h-2.5 !w-2.5 !bg-primary" />
    </div>
  );
}

function StageNode({ data }: NodeProps) {
  const d = data as any;
  const colorMap: Record<string, string> = {
    proposer: 'border-sky-500/40 text-sky-500',
    risk: 'border-amber-500/40 text-amber-500',
    approval: 'border-violet-500/40 text-violet-500',
    guard: 'border-emerald-500/40 text-emerald-500',
    settle: 'border-primary/50 text-foreground',
  };
  return (
    <div className={`min-w-[150px] rounded-md border bg-card px-2.5 py-2 shadow-sm ${colorMap[d.kind] ?? ''}`}>
      <Handle type="target" position={Position.Left} className="!h-2 !w-2" />
      <div className="font-mono text-[10px] opacity-80">{d.actionId}</div>
      <div className="text-xs font-medium text-foreground">{d.label}</div>
      <Handle type="source" position={Position.Right} className="!h-2 !w-2" />
    </div>
  );
}

const NODE_TYPES = {
  triggerNode: TriggerNode,
  actionNode: ActionNode,
  stageNode: StageNode,
};

export default function StudioPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [wsId, setWsId] = useState('');

  const [loading, setLoading] = useState(true);
  const [workflow, setWorkflow] = useState<any>(null);
  const [savedJson, setSavedJson] = useState('');
  const [jsonText, setJsonText] = useState('');
  const [compiled, setCompiled] = useState<any>(null);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [accountId, setAccountId] = useState('');
  const [proposerId, setProposerId] = useState('');
  const [riskId, setRiskId] = useState('');
  const [selectedActionId, setSelectedActionId] = useState<string | null>(null);
  const [expandedLifecycle, setExpandedLifecycle] = useState(false);
  const [nodeSearch, setNodeSearch] = useState('');
  const [rightTab, setRightTab] = useState<'inspector' | 'json' | 'compiler' | 'bloxchain'>('inspector');
  const [saving, setSaving] = useState(false);
  const [compiling, setCompiling] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [err, setErr] = useState('');

  const dirty = jsonText !== savedJson;

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  async function load() {
    setLoading(true);
    try {
      const ws = getActiveWorkspaceId();
      setWsId(ws);
      const data = await apiFetch(`/workflows/${id}`);
      setWorkflow(data.workflow);
      const formatted = JSON.stringify(data.workflow.draftSource, null, 2);
      setSavedJson(formatted);
      setJsonText(formatted);
      if (data.workflow.draftSource?.actions?.[0]?.id) {
        setSelectedActionId(data.workflow.draftSource.actions[0].id);
      }
      if (ws) {
        const [accts, ags] = await Promise.all([
          apiFetch(`/accounts?workspaceId=${ws}`),
          apiFetch(`/agents?workspaceId=${ws}`),
        ]);
        setAccounts(accts.accounts ?? []);
        setAgents(ags.agents ?? []);
      }
      setErr('');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [id]);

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
      setErr('');
    } catch (e: any) {
      toast.error(`Invalid JSON: ${e.message}`);
    }
  }

  const { nodes, edges } = useMemo(() => {
    if (!parsedSource) return { nodes: [], edges: [] };
    const actions = (parsedSource.actions ?? []) as any[];
    const ns: Node[] = [
      {
        id: '__trigger__',
        type: 'triggerNode',
        position: { x: 20, y: 150 },
        data: { label: 'Agent Invocation' },
      },
    ];
    const es: Edge[] = [];

    if (!expandedLifecycle) {
      actions.forEach((a, idx) => {
        ns.push({
          id: a.id,
          type: 'actionNode',
          selected: a.id === selectedActionId,
          position: { x: 260 + idx * 250, y: 80 + (idx % 2) * 140 },
          data: {
            actionId: a.id,
            index: idx,
            maxAmount: a.maxAmount,
            recipient: a.recipient,
          },
        });
        const reqs = Array.isArray(a.requires) ? a.requires : [];
        if (reqs.length === 0) {
          es.push({
            id: `trigger->${a.id}`,
            source: '__trigger__',
            target: a.id,
            animated: true,
          });
        } else {
          for (const req of reqs) {
            es.push({
              id: `${req}->${a.id}`,
              source: req,
              target: a.id,
              animated: true,
            });
          }
        }
      });
    } else {
      actions.forEach((a, aIdx) => {
        const yBase = 40 + aIdx * 115;
        STAGES.forEach((stage, sIdx) => {
          const nid = `${a.id}/${stage.id}`;
          ns.push({
            id: nid,
            type: 'stageNode',
            position: { x: 240 + sIdx * 180, y: yBase },
            data: { actionId: `Action ${a.id}`, label: stage.label, kind: stage.kind },
          });
          if (sIdx > 0) {
            es.push({
              id: `${a.id}/${STAGES[sIdx - 1].id}->${nid}`,
              source: `${a.id}/${STAGES[sIdx - 1].id}`,
              target: nid,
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
          });
        } else {
          for (const req of reqs) {
            es.push({
              id: `${req}/chain.settle->${a.id}/intent.prepare`,
              source: `${req}/chain.settle`,
              target: `${a.id}/intent.prepare`,
              animated: true,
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
    setSaving(true);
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
      const formatted = JSON.stringify(updated.draftSource, null, 2);
      setWorkflow(updated);
      setSavedJson(formatted);
      setJsonText(formatted);
      toast.success(`Saved draft revision ${updated.draftRevision}`);
      return true;
    } catch (e: any) {
      setErr(e.message);
      toast.error(e.message);
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function compileDraft() {
    setErr('');
    setCompiling(true);
    try {
      if (dirty) {
        const ok = await saveDraft();
        if (!ok) return;
      }
      const res = await apiFetch(`/workflows/${id}/compile`, { method: 'POST', body: '{}' });
      setCompiled(res);
      setRightTab('compiler');
      if (res.ok) {
        toast.success(`Compiled policyHash ${shortHex(res.value.policyHash, 10, 6)}`);
      } else {
        toast.error('Compilation failed with diagnostics');
      }
    } catch (e: any) {
      setErr(e.message);
      toast.error(e.message);
    } finally {
      setCompiling(false);
    }
  }

  async function publish() {
    setErr('');
    setPublishing(true);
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
      toast.success('Published immutable policy version');
      router.push(`/deployments/${res.deployment.id}`);
    } catch (e: any) {
      setErr(e.message);
      toast.error(e.message);
    } finally {
      setPublishing(false);
    }
  }

  function addAction() {
    updateSource((cur) => {
      const actions = cur.actions ?? [];
      if (actions.length >= 4) {
        toast.error('Maximum 4 actions allowed per policy');
        return cur;
      }
      const letters = ['A', 'B', 'C', 'D'];
      const nextId = letters.find((l) => !actions.some((a: any) => a.id === l)) ?? `A${actions.length + 1}`;
      setSelectedActionId(nextId);
      setRightTab('inspector');
      toast.success(`Added Action ${nextId}`);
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
      toast.success(`Removed Action ${actionId}`);
      return { ...cur, actions };
    });
  }

  if (loading) return <PageSkeleton />;

  const filteredLibrary = LIBRARY_NODES.filter(
    (n) =>
      n.title.toLowerCase().includes(nodeSearch.toLowerCase()) ||
      n.category.toLowerCase().includes(nodeSearch.toLowerCase())
  );

  if (workflow?.draftSource?.schemaVersion === 3) {
    return (
      <V3Studio
        workflowId={id}
        initialWorkflow={workflow}
        onReload={load}
      />
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Policy Studio — ${workflow?.name ?? id}`}
        description="Deterministic financial DAG compiler. Every action expands into a 6-stage Bloxchain & Vault lifecycle."
        actions={
          <>
            <Badge variant="outline" className="font-mono text-xs">
              rev {workflow?.draftRevision ?? 1}
            </Badge>
            {dirty && (
              <Badge variant="secondary" className="font-mono text-xs text-amber-500">
                Unsaved changes
              </Badge>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setExpandedLifecycle((v) => !v)}
            >
              <Layers className="mr-1.5 h-3.5 w-3.5" />
              {expandedLifecycle ? 'Collapsed DAG' : '6-Stage Preview'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                updateSource((cur) => ({
                  ...cur,
                  actions: (cur.actions ?? []).map((a: any, i: number) => ({
                    ...a,
                    requires: i === 0 ? [] : [cur.actions[i - 1].id],
                  })),
                }));
                toast.success('Applied Sequential dependency order');
              }}
            >
              Sequential
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                updateSource((cur) => ({
                  ...cur,
                  actions: (cur.actions ?? []).map((a: any) => ({ ...a, requires: [] })),
                }));
                toast.success('Applied Independent execution (mask = 0)');
              }}
            >
              Independent
            </Button>
            <Button variant="secondary" size="sm" onClick={saveDraft} disabled={saving || !dirty}>
              {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />}
              Save Draft
            </Button>
            <Button size="sm" onClick={compileDraft} disabled={compiling}>
              {compiling ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Play className="mr-1.5 h-3.5 w-3.5" />}
              Compile
            </Button>
          </>
        }
      />

      {err && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Policy Error</AlertTitle>
          <AlertDescription>{err}</AlertDescription>
        </Alert>
      )}

      <div className="rounded-lg border bg-card">
        <ResizablePanelGroup direction="horizontal" className="min-h-[600px]">
          <ResizablePanel defaultSize={20} minSize={15} maxSize={28} className="hidden lg:block border-r">
            <div className="flex h-[600px] flex-col">
              <div className="border-b p-3 space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Node Library
                </div>
                <div className="relative">
                  <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    value={nodeSearch}
                    onChange={(e) => setNodeSearch(e.target.value)}
                    placeholder="Filter nodes..."
                    className="h-7 pl-8 text-xs"
                  />
                </div>
              </div>
              <ScrollArea className="flex-1 p-3">
                <div className="space-y-2">
                  {filteredLibrary.map((item) => (
                    <div key={item.key} className="rounded-md border bg-background p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                          <item.icon className="h-3.5 w-3.5 text-muted-foreground" />
                          {item.title}
                        </span>
                        <Badge variant="outline" className="text-[10px]">
                          {item.category}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground">{item.desc}</p>
                      {item.addable ? (
                        <Button size="sm" variant="secondary" className="h-6 w-full text-[11px]" onClick={addAction}>
                          <Plus className="mr-1 h-3 w-3" />
                          Add Action
                        </Button>
                      ) : (
                        <div className="text-[10px] font-mono text-muted-foreground">Auto-enforced by compiler</div>
                      )}
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </div>
          </ResizablePanel>

          <ResizableHandle withHandle className="hidden lg:flex" />

          <ResizablePanel defaultSize={46} minSize={30}>
            <div className="h-[520px] lg:h-[600px] w-full bg-background">
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={NODE_TYPES}
                onNodeClick={(_e, node) => {
                  if (node.id === '__trigger__') return;
                  const baseId = node.id.includes('/') ? node.id.split('/')[0] : node.id;
                  setSelectedActionId(baseId);
                  setRightTab('inspector');
                }}
                onConnect={(conn) => {
                  if (!conn.source || !conn.target || conn.source === '__trigger__') return;
                  if (conn.source === conn.target) {
                    toast.error('Self-dependency is not allowed');
                    return;
                  }
                  updateSource((cur) => ({
                    ...cur,
                    actions: (cur.actions ?? []).map((a: any) => {
                      if (a.id !== conn.target) return a;
                      const reqs = Array.isArray(a.requires) ? a.requires : [];
                      if (reqs.includes(conn.source)) {
                        toast.error('Dependency edge already exists');
                        return a;
                      }
                      toast.success(`Added dependency ${conn.source} → ${conn.target}`);
                      return { ...a, requires: [...reqs, conn.source] };
                    }),
                  }));
                }}
                fitView
              >
                <Background gap={18} />
                <Controls />
                <MiniMap pannable zoomable />
              </ReactFlow>
            </div>
          </ResizablePanel>

          <ResizableHandle withHandle />

          <ResizablePanel defaultSize={34} minSize={24} className="border-l">
            <Tabs value={rightTab} onValueChange={(v) => setRightTab(v as any)} className="flex h-[600px] flex-col">
              <div className="border-b px-3 pt-2">
                <TabsList className="grid w-full grid-cols-4 h-8">
                  <TabsTrigger value="inspector" className="text-xs">Inspector</TabsTrigger>
                  <TabsTrigger value="json" className="text-xs">JSON</TabsTrigger>
                  <TabsTrigger value="compiler" className="text-xs">Compiler</TabsTrigger>
                  <TabsTrigger value="bloxchain" className="text-xs">Bloxchain</TabsTrigger>
                </TabsList>
              </div>

              <ScrollArea className="flex-1 p-4">
                <TabsContent value="inspector" className="mt-0 space-y-4">
                  <div className="flex items-center justify-between lg:hidden">
                    <span className="text-xs font-medium text-muted-foreground">Actions</span>
                    <Button size="sm" variant="outline" className="h-7 text-xs" onClick={addAction}>
                      <Plus className="mr-1 h-3 w-3" /> Add Action
                    </Button>
                  </div>

                  {parsedSource ? (
                    <div className="space-y-4 text-xs">
                      <div className="space-y-2.5">
                        <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Governance Actors &amp; Budget
                        </div>
                        <div className="space-y-1.5">
                          <Label className="text-xs">BasicAccount</Label>
                          <Select
                            value={accountId}
                            onValueChange={(val) => {
                              if (!val) return;
                              setAccountId(val);
                              const found = accounts.find((a) => a.id === val);
                              if (found) updateSource((cur) => ({ ...cur, account: found.address }));
                            }}
                          >
                            <SelectTrigger className="h-8 font-mono text-xs">
                              <SelectValue placeholder={shortHex(parsedSource.account ?? 'Select account')} />
                            </SelectTrigger>
                            <SelectContent>
                              {accounts.map((a) => (
                                <SelectItem key={a.id} value={a.id} className="font-mono text-xs">
                                  {a.address}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="space-y-1.5">
                          <Label className="text-xs">Proposer Agent (P)</Label>
                          <Select
                            value={proposerId}
                            onValueChange={(val) => {
                              if (!val) return;
                              setProposerId(val);
                              const ag = agents.find((x) => x.id === val);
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
                          >
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue placeholder="Bind Proposer Agent..." />
                            </SelectTrigger>
                            <SelectContent>
                              {agents
                                .filter((a) => a.role === 'PROPOSER')
                                .map((a) => (
                                  <SelectItem key={a.id} value={a.id} className="text-xs">
                                    {a.name} ({a.signerScheme ?? 'eoa'})
                                  </SelectItem>
                                ))}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="space-y-1.5">
                          <Label className="text-xs">Risk Reviewer Agent (R)</Label>
                          <Select
                            value={riskId}
                            onValueChange={(val) => {
                              if (!val) return;
                              setRiskId(val);
                              const ag = agents.find((x) => x.id === val);
                              if (ag) {
                                updateSource((cur) => ({
                                  ...cur,
                                  actors: { ...cur.actors, reviewer: ag.intentAddress },
                                }));
                              }
                            }}
                          >
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue placeholder="Bind Risk Agent..." />
                            </SelectTrigger>
                            <SelectContent>
                              {agents
                                .filter((a) => a.role === 'RISK_REVIEWER')
                                .map((a) => (
                                  <SelectItem key={a.id} value={a.id} className="text-xs">
                                    {a.name}
                                  </SelectItem>
                                ))}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <Label className="text-xs">Approver (H)</Label>
                            <Input
                              value={parsedSource.actors?.approver ?? ''}
                              onChange={(e) =>
                                updateSource((cur) => ({ ...cur, actors: { ...cur.actors, approver: e.target.value } }))
                              }
                              className="h-8 font-mono text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Total Budget</Label>
                            <Input
                              value={parsedSource.totalBudget ?? ''}
                              onChange={(e) => updateSource((cur) => ({ ...cur, totalBudget: e.target.value }))}
                              className="h-8 font-mono text-xs"
                            />
                          </div>
                        </div>
                      </div>

                      {selectedAction && (
                        <div className="border-t pt-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold uppercase tracking-wider">
                              Action {selectedAction.id}
                            </span>
                            {(parsedSource.actions ?? []).length > 1 && (
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 text-xs text-destructive hover:text-destructive"
                                onClick={() => removeAction(selectedAction.id)}
                              >
                                <Trash2 className="mr-1 h-3 w-3" />
                                Remove
                              </Button>
                            )}
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Fixed Recipient</Label>
                            <Input
                              value={selectedAction.recipient}
                              onChange={(e) =>
                                updateSource((cur) => ({
                                  ...cur,
                                  actions: cur.actions.map((a: any) =>
                                    a.id === selectedAction.id ? { ...a, recipient: e.target.value } : a
                                  ),
                                }))
                              }
                              className="h-8 font-mono text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">Max Amount (base units)</Label>
                            <Input
                              value={selectedAction.maxAmount}
                              onChange={(e) =>
                                updateSource((cur) => ({
                                  ...cur,
                                  actions: cur.actions.map((a: any) =>
                                    a.id === selectedAction.id ? { ...a, maxAmount: e.target.value } : a
                                  ),
                                }))
                              }
                              className="h-8 font-mono text-xs"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <Label className="text-xs">Predecessors (AND)</Label>
                            <div className="flex flex-wrap gap-3 pt-1">
                              {(parsedSource.actions ?? [])
                                .filter((other: any) => other.id !== selectedAction.id)
                                .map((other: any) => {
                                  const checked = (selectedAction.requires ?? []).includes(other.id);
                                  return (
                                    <label key={other.id} className="flex items-center gap-1.5 text-xs">
                                      <Checkbox
                                        checked={checked}
                                        onCheckedChange={(v) => {
                                          updateSource((cur) => ({
                                            ...cur,
                                            actions: cur.actions.map((a: any) => {
                                              if (a.id !== selectedAction.id) return a;
                                              const reqs = new Set<string>(a.requires ?? []);
                                              if (v) reqs.add(other.id);
                                              else reqs.delete(other.id);
                                              return { ...a, requires: [...reqs] };
                                            }),
                                          }));
                                        }}
                                      />
                                      <span className="font-mono">Action {other.id}</span>
                                    </label>
                                  );
                                })}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <Alert variant="destructive">
                      <AlertCircle className="h-4 w-4" />
                      <AlertDescription>Fix JSON syntax in the JSON tab.</AlertDescription>
                    </Alert>
                  )}
                </TabsContent>

                <TabsContent value="json" className="mt-0 space-y-2">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <FileCode2 className="h-3.5 w-3.5" />
                      Canonical SourcePolicy JSON
                    </span>
                    <CopyButton value={jsonText} label="Copied policy JSON" />
                  </div>
                  <Textarea
                    value={jsonText}
                    onChange={(e) => setJsonText(e.target.value)}
                    className="h-[470px] font-mono text-xs"
                  />
                </TabsContent>

                <TabsContent value="compiler" className="mt-0 space-y-4">
                  {!compiled ? (
                    <div className="rounded-md border border-dashed p-6 text-center text-xs text-muted-foreground">
                      Click <strong>Compile</strong> to generate dependency masks, policyHash, and diagnostics.
                    </div>
                  ) : !compiled.ok ? (
                    <Alert variant="destructive">
                      <AlertCircle className="h-4 w-4" />
                      <AlertTitle>Compilation Diagnostics</AlertTitle>
                      <AlertDescription>
                        <pre className="mt-2 overflow-x-auto font-mono text-[11px]">
                          {JSON.stringify(compiled.diagnostics, null, 2)}
                        </pre>
                      </AlertDescription>
                    </Alert>
                  ) : (
                    <div className="space-y-4 text-xs">
                      <div className="space-y-2 rounded-md border bg-muted/30 p-3 font-mono">
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">policyHash</span>
                          <span className="inline-flex items-center gap-1">
                            {shortHex(compiled.value.policyHash, 10, 8)}
                            <CopyButton value={compiled.value.policyHash} label="Copied policyHash" />
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">semanticHash</span>
                          <span className="inline-flex items-center gap-1">
                            {shortHex(compiled.value.semanticGraphHash, 10, 8)}
                            <CopyButton value={compiled.value.semanticGraphHash} label="Copied semanticGraphHash" />
                          </span>
                        </div>
                      </div>

                      <div className="rounded-md border">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead className="h-8 text-xs">Action</TableHead>
                              <TableHead className="h-8 text-xs">Index</TableHead>
                              <TableHead className="h-8 text-xs">Mask</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {(compiled.value.ir.actions ?? []).map((a: any) => (
                              <TableRow key={a.id}>
                                <TableCell className="py-1.5 font-mono text-xs">{a.id}</TableCell>
                                <TableCell className="py-1.5 font-mono text-xs">{a.index}</TableCell>
                                <TableCell className="py-1.5 font-mono text-xs">{a.dependencyMask}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </div>

                      <AlertDialog>
                        <AlertDialogTrigger
                          render={
                            <Button className="w-full" disabled={!accountId || !proposerId || !riskId || publishing}>
                              {publishing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                              <GitBranch className="mr-2 h-4 w-4" />
                              Publish Immutable Version &amp; Deploy
                            </Button>
                          }
                        />
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Publish Immutable Policy Version?</AlertDialogTitle>
                            <AlertDialogDescription>
                              Published versions are immutable. Policy hash{' '}
                              <span className="font-mono">{shortHex(compiled.value.policyHash, 10, 8)}</span> will be
                              bound to the selected BasicAccount, Proposer, and Risk Reviewer.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction onClick={publish}>Publish &amp; Continue</AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="bloxchain" className="mt-0 space-y-3">
                  {!compiled?.ok ? (
                    <div className="rounded-md border border-dashed p-6 text-center text-xs text-muted-foreground">
                      Compile a valid policy to inspect synthesized Bloxchain roles and guard rules.
                    </div>
                  ) : (
                    <pre className="rounded-md border bg-muted/30 p-3 font-mono text-[11px] overflow-x-auto">
                      {compiled.value.explainReport}
                    </pre>
                  )}
                </TabsContent>
              </ScrollArea>
            </Tabs>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    </div>
  );
}
