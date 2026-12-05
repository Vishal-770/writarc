'use client';

import '@xyflow/react/dist/style.css';
import {
  addEdge,
  Background,
  Controls,
  Handle,
  MiniMap,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Code2,
  Coins,
  Copy,
  Cpu,
  Download,
  FileCode2,
  Filter,
  FlaskConical,
  GitBranch,
  Globe,
  Hammer,
  Layers,
  Lock,
  Mail,
  Merge,
  OctagonX,
  PanelLeft,
  PanelRight,
  Pin,
  Play,
  Plus,
  Power,
  Redo2,
  Rocket,
  Save,
  Search,
  Shield,
  SlidersHorizontal,
  Timer,
  Trash2,
  Undo2,
  Upload,
  Wallet,
  Workflow as WorkflowIcon,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { useTheme } from 'next-themes';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { CopyButton, shortHex, StatusBadge } from '@/components/shared';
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
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { apiFetch } from '@/lib/api';

type GraphNode = {
  id: string;
  kind: string;
  version: number;
  label: string;
  config: Record<string, any>;
  bindings: Record<string, any>;
  settings: { timeoutMs: number; maxAttempts: number; retryBackoffMs: number; onError: 'stop' | 'error-port' };
};

type GraphEdge = {
  id: string;
  from: string;
  fromPort: string;
  to: string;
  toPort: string;
};

type GraphV3 = {
  schemaVersion: 3;
  name: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  financial?: Record<string, any>;
};

function getCategoryStyle(category?: string) {
  switch (category) {
    case 'Trigger':
      return { border: 'border-l-amber-500', icon: Zap, badge: 'text-amber-500' };
    case 'Agent':
      return { border: 'border-l-violet-500', icon: Bot, badge: 'text-violet-500' };
    case 'Data':
      return { border: 'border-l-sky-500', icon: SlidersHorizontal, badge: 'text-sky-500' };
    case 'Logic':
      return { border: 'border-l-indigo-500', icon: GitBranch, badge: 'text-indigo-500' };
    case 'External data':
      return { border: 'border-l-cyan-500', icon: Globe, badge: 'text-cyan-500' };
    case 'Blockchain':
      return { border: 'border-l-emerald-500', icon: FileCode2, badge: 'text-emerald-500' };
    case 'Protected':
      return { border: 'border-l-rose-500', icon: Shield, badge: 'text-rose-500' };
    case 'Notifications':
      return { border: 'border-l-orange-500', icon: Mail, badge: 'text-orange-500' };
    default:
      return { border: 'border-l-primary', icon: WorkflowIcon, badge: 'text-primary' };
  }
}

function getKindIcon(kind: string, category?: string) {
  if (kind === 'data.filter') return Filter;
  if (kind === 'data.merge') return Merge;
  if (kind === 'flow.wait') return Timer;
  if (kind === 'flow.stop') return OctagonX;
  if (kind === 'chain.balance') return Wallet;
  if (kind === 'chain.protectedPayment') return Coins;
  return getCategoryStyle(category).icon;
}

function getNodeSummary(node: GraphNode): string {
  const c = node.config ?? {};
  if (node.kind === 'agent.task' || node.kind === 'agent.propose') {
    return c.instructions ? String(c.instructions).slice(0, 48) : 'Configure agent & prompt';
  }
  if (node.kind === 'logic.if') {
    return `${c.valueType ?? 'uint'} ${c.op ?? 'gt'} ${c.right?.value ?? '...'}`;
  }
  if (node.kind === 'flow.wait') {
    return c.mode === 'timestamp' ? `Until ${c.untilIso ?? 'UTC'}` : `Wait ${c.durationSeconds ?? 5}s`;
  }
  if (node.kind === 'chain.read' || node.kind === 'chain.simulate') {
    return c.signature || 'Select contract & function';
  }
  if (node.kind === 'chain.balance') {
    return c.assetKind === 'erc20' ? 'ERC-20 Balance' : 'Native ETH Balance';
  }
  if (node.kind === 'notify.email') {
    return c.subject || 'Send Gmail alert';
  }
  if (node.kind === 'data.set') {
    return `${(c.fields ?? []).length} mapped field(s)`;
  }
  if (node.kind === 'data.output') {
    return `${(c.fields ?? []).length} output field(s)`;
  }
  return node.kind;
}

function V3NodeCard({ data, selected }: NodeProps) {
  const d = data as {
    node: GraphNode;
    def?: any;
    runStatus?: string;
    hasError?: boolean;
  };
  const style = getCategoryStyle(d.def?.category);
  const Icon = getKindIcon(d.node.kind, d.def?.category);
  const inputs: any[] = d.def?.inputs ?? [];
  const baseOutputs: any[] =
    d.node.kind === 'logic.switch' && Array.isArray(d.node.config?.cases)
      ? [...d.node.config.cases.map((c: any) => ({ id: c.id, label: c.label })), ...(d.def?.outputs ?? [])]
      : [...(d.def?.outputs ?? [])];
  const outputs: any[] =
    d.node.settings?.onError === 'error-port' && d.def?.allowedErrorMode === 'error-port'
      ? [...baseOutputs, { id: 'error', label: 'error' }]
      : baseOutputs;

  return (
    <div
      className={`min-w-[235px] max-w-[270px] rounded-md border border-l-4 ${style.border} bg-card px-3 py-2.5 text-card-foreground shadow-sm transition-all ${
        selected
          ? 'ring-2 ring-primary border-primary'
          : d.hasError
            ? 'border-destructive ring-1 ring-destructive/50'
            : 'border-border hover:border-muted-foreground/50'
      }`}
    >
      {inputs.map((port, idx) => (
        <Handle
          key={port.id}
          id={port.id}
          type="target"
          position={Position.Left}
          style={{ top: `${((idx + 1) / (inputs.length + 1)) * 100}%` }}
          className="!h-2.5 !w-2.5 !border-2 !border-background !bg-muted-foreground"
        />
      ))}

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Icon className={`h-3.5 w-3.5 shrink-0 ${style.badge}`} />
          <span className="truncate text-[11px] font-mono text-muted-foreground">{d.node.kind}</span>
        </div>
        {d.runStatus && <StatusBadge status={d.runStatus} />}
      </div>

      <div className="mt-1.5 text-xs font-semibold truncate">{d.node.label}</div>
      <div className="mt-0.5 text-[11px] text-muted-foreground truncate">{getNodeSummary(d.node)}</div>

      {outputs.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {outputs.map((p) => (
            <Badge key={p.id} variant="secondary" className="text-[9px] px-1 py-0 font-mono">
              {p.label ?? p.id}
            </Badge>
          ))}
        </div>
      )}

      {outputs.map((port, idx) => (
        <Handle
          key={port.id}
          id={port.id}
          type="source"
          position={Position.Right}
          style={{ top: `${((idx + 1) / (outputs.length + 1)) * 100}%` }}
          className="!h-2.5 !w-2.5 !border-2 !border-background !bg-primary"
        />
      ))}
    </div>
  );
}

const V3_NODE_TYPES = { v3Node: V3NodeCard };

export function V3Studio(props: {
  workflowId: string;
  initialWorkflow: any;
  onReload: () => Promise<void>;
}) {
  return (
    <ReactFlowProvider>
      <V3StudioInner {...props} />
    </ReactFlowProvider>
  );
}

function V3StudioInner({
  workflowId,
  initialWorkflow,
  onReload,
}: {
  workflowId: string;
  initialWorkflow: any;
  onReload: () => Promise<void>;
}) {
  const { resolvedTheme } = useTheme();
  const { screenToFlowPosition, fitView } = useReactFlow();
  const [wf, setWf] = useState<any>(initialWorkflow);
  const [registry, setRegistry] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [contracts, setContracts] = useState<any[]>([]);
  const [connections, setConnections] = useState<any[]>([]);
  const [graph, setGraph] = useState<GraphV3>(() => initialWorkflow.draftSource as GraphV3);
  const [layout, setLayout] = useState<Record<string, { x: number; y: number }>>(
    () => (initialWorkflow.layout as Record<string, { x: number; y: number }>) ?? {}
  );
  const [dirty, setDirty] = useState(false);
  const [undoStack, setUndoStack] = useState<GraphV3[]>([]);
  const [redoStack, setRedoStack] = useState<GraphV3[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string>(
    () => (initialWorkflow.draftSource as GraphV3)?.nodes?.[0]?.id ?? ''
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [compileRes, setCompileRes] = useState<any>(null);
  const [activations, setActivations] = useState<any[]>([]);
  const [latestRun, setLatestRun] = useState<any>(null);

  // Shadcn Sheet & Dialog states
  const [librarySheetOpen, setLibrarySheetOpen] = useState(false);
  const [inspectorSheetOpen, setInspectorSheetOpen] = useState(false);
  const [artifactsSheetOpen, setArtifactsSheetOpen] = useState(false);
  const [runSheetOpen, setRunSheetOpen] = useState(false);
  const [runDialogOpen, setRunDialogOpen] = useState(false);
  const [runInputText, setRunInputText] = useState('{}');
  const [runMode, setRunMode] = useState<'LIVE' | 'TEST'>('LIVE');
  const [runIdempKey, setRunIdempKey] = useState(() => `manual-${Date.now()}`);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pinnedOutputs, setPinnedOutputs] = useState<Record<string, any>>({});
  const [testNodeResult, setTestNodeResult] = useState<Record<string, any>>({});
  const [financialDialogOpen, setFinancialDialogOpen] = useState(false);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [selectedProposerId, setSelectedProposerId] = useState('');
  const [selectedRiskId, setSelectedRiskId] = useState('');

  const [rfNodes, setRfNodes, onRfNodesChange] = useNodesState<Node>([]);
  const [rfEdges, setRfEdges, onRfEdgesChange] = useEdgesState<Edge>([]);

  const pushHistory = useCallback((prevGraph: GraphV3) => {
    setUndoStack((s) => [...s.slice(-49), structuredClone(prevGraph)]);
    setRedoStack([]);
  }, []);

  const updateGraph = useCallback(
    (updater: (prev: GraphV3) => GraphV3, recordHistory = true) => {
      setGraph((prev) => {
        if (recordHistory) pushHistory(prev);
        const next = updater(prev);
        setDirty(true);
        return next;
      });
    },
    [pushHistory]
  );

  const loadMeta = useCallback(async () => {
    try {
      const [regRes, actRes, agRes, ctRes, cnRes, acctRes] = await Promise.all([
        apiFetch('/node-registry'),
        apiFetch(`/activations?workspaceId=${wf.workspaceId}&workflowId=${workflowId}`),
        apiFetch(`/agents?workspaceId=${wf.workspaceId}`),
        apiFetch(`/contracts?workspaceId=${wf.workspaceId}`),
        apiFetch(`/connections?workspaceId=${wf.workspaceId}`),
        apiFetch(`/accounts?workspaceId=${wf.workspaceId}`),
      ]);
      setRegistry(regRes.nodes ?? []);
      setActivations(actRes.activations ?? []);
      setAgents(agRes.agents ?? []);
      setContracts(ctRes.contracts ?? []);
      setConnections(cnRes.connections ?? []);
      setAccounts(acctRes.accounts ?? []);
    } catch {
      // ignore initial meta error
    }
  }, [wf.workspaceId, workflowId]);

  useEffect(() => {
    setWf(initialWorkflow);
    setGraph(initialWorkflow.draftSource as GraphV3);
    setLayout((initialWorkflow.layout as Record<string, { x: number; y: number }>) ?? {});
    setDirty(false);
  }, [initialWorkflow]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    const diagErrorNodes = new Set<string>(
      (compileRes?.diagnostics ?? [])
        .filter((d: any) => d.severity === 'error' && d.nodeId)
        .map((d: any) => d.nodeId)
    );
    const nodeRunsByNodeId = new Map<string, any>(
      (latestRun?.nodeRuns ?? []).map((nr: any) => [nr.nodeId, nr])
    );

    setRfNodes(
      (graph.nodes ?? []).map((n, idx) => ({
        id: n.id,
        type: 'v3Node',
        position: layout[n.id] ?? { x: 80 + idx * 290, y: 140 },
        selected: n.id === selectedNodeId,
        data: {
          node: n,
          def: registry.find((r) => r.kind === n.kind && r.version === n.version),
          runStatus: nodeRunsByNodeId.get(n.id)?.status,
          hasError: diagErrorNodes.has(n.id),
        },
      }))
    );

    const edgeStateMap = new Map<string, any>(
      (latestRun?.edgeStates ?? []).map((es: any) => [es.edgeId, es])
    );
    setRfEdges(
      (graph.edges ?? []).map((e) => {
        const es = edgeStateMap.get(e.id);
        return {
          id: e.id,
          source: e.from,
          sourceHandle: e.fromPort,
          target: e.to,
          targetHandle: e.toPort,
          label: e.fromPort !== 'out' ? e.fromPort : undefined,
          animated: es?.state === 'ACTIVE',
          style:
            es?.state === 'ACTIVE'
              ? { stroke: '#10b981', strokeWidth: 2 }
              : es?.state === 'INACTIVE'
                ? { stroke: '#71717a', strokeDasharray: '4 4' }
                : undefined,
        };
      })
    );
  }, [graph, layout, registry, selectedNodeId, compileRes, latestRun, setRfNodes, setRfEdges]);

  useEffect(() => {
    if (!latestRun || ['COMPLETED', 'FAILED', 'CANCELLED', 'STOPPED'].includes(latestRun.status)) {
      return;
    }
    const t = setInterval(async () => {
      try {
        const r = await apiFetch(`/runs/${latestRun.id}`);
        setLatestRun(r.run);
      } catch {
        // ignore poll error
      }
    }, 1000);
    return () => clearInterval(t);
  }, [latestRun]);

  const selectedNode = useMemo(
    () => graph.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [graph.nodes, selectedNodeId]
  );

  const selectedNodeDef = useMemo(
    () => (selectedNode ? registry.find((r) => r.kind === selectedNode.kind && r.version === selectedNode.version) : null),
    [selectedNode, registry]
  );

  const upstreamNodes = useMemo(() => {
    if (!selectedNode) return [];
    const ancestors = new Set<string>();
    const queue = [selectedNode.id];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const e of graph.edges) {
        if (e.to === curr && !ancestors.has(e.from)) {
          ancestors.add(e.from);
          queue.push(e.from);
        }
      }
    }
    return graph.nodes.filter((n) => ancestors.has(n.id));
  }, [graph.edges, graph.nodes, selectedNode]);

  function isValidConnection(conn: Connection | Edge) {
    if (!conn.source || !conn.target || conn.source === conn.target) return false;
    const targetNode = graph.nodes.find((n) => n.id === conn.target);
    const targetDef = registry.find((r) => r.kind === targetNode?.kind);
    if (targetDef?.effect === 'trigger') return false;
    const visited = new Set<string>();
    const q = [conn.target];
    while (q.length > 0) {
      const curr = q.shift()!;
      if (curr === conn.source) return false;
      for (const e of graph.edges) {
        if (e.from === curr && !visited.has(e.to)) {
          visited.add(e.to);
          q.push(e.to);
        }
      }
    }
    return true;
  }

  function onConnect(conn: Connection) {
    if (!isValidConnection(conn)) {
      toast.error('Invalid connection (cycles or trigger inputs are not allowed)');
      return;
    }
    const fromPort = conn.sourceHandle ?? 'out';
    const toPort = conn.targetHandle ?? 'in';
    const edgeId = `e_${conn.source}_${fromPort}_${conn.target}_${toPort}_${Date.now().toString(36)}`;
    updateGraph((prev) => ({
      ...prev,
      edges: [
        ...prev.edges,
        { id: edgeId, from: conn.source!, fromPort, to: conn.target!, toPort },
      ],
    }));
    setRfEdges((eds) => addEdge(conn, eds));
  }

  function addNodeAtPosition(def: any, pos?: { x: number; y: number }) {
    if (!def.implemented) {
      toast.error(def.unavailableReason || 'Node not available in current stage');
      return;
    }
    if (def.effect === 'trigger' && graph.nodes.some((n) => n.kind.startsWith('trigger.'))) {
      toast.error('A workflow can have only one trigger node');
      return;
    }
    const baseId = def.kind.replace(/[^a-zA-Z0-9]/g, '_');
    let idx = 1;
    let id = baseId;
    while (graph.nodes.some((n) => n.id === id)) {
      idx += 1;
      id = `${baseId}_${idx}`;
    }
    const newNode: GraphNode = {
      id,
      kind: def.kind,
      version: def.version,
      label: def.title,
      config: structuredClone(def.defaultConfig ?? {}),
      bindings: {},
      settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
    };
    const nextPos = pos ?? { x: 80 + graph.nodes.length * 280, y: 140 };
    setLayout((prev) => ({ ...prev, [id]: nextPos }));
    updateGraph((prev) => ({ ...prev, nodes: [...prev.nodes, newNode] }));
    setSelectedNodeId(id);
    setLibrarySheetOpen(false);
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    const kind = e.dataTransfer.getData('application/writarc-node-kind');
    if (!kind) return;
    const def = registry.find((r) => r.kind === kind);
    if (!def) return;
    const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    addNodeAtPosition(def, pos);
  }

  function confirmDeleteNode(nodeId: string) {
    updateGraph((prev) => ({
      ...prev,
      nodes: prev.nodes.filter((n) => n.id !== nodeId),
      edges: prev.edges.filter((e) => e.from !== nodeId && e.to !== nodeId),
    }));
    if (selectedNodeId === nodeId) setSelectedNodeId('');
    setDeleteTargetId(null);
  }

  function duplicateNode(nodeId: string) {
    const orig = graph.nodes.find((n) => n.id === nodeId);
    if (!orig) return;
    if (orig.kind.startsWith('trigger.')) {
      toast.error('Cannot duplicate a trigger node (only one trigger allowed)');
      return;
    }
    const baseId = orig.kind.replace(/[^a-zA-Z0-9]/g, '_');
    let idx = 2;
    let nextId = `${baseId}_${idx}`;
    while (graph.nodes.some((n) => n.id === nextId)) {
      idx += 1;
      nextId = `${baseId}_${idx}`;
    }
    const cloned: GraphNode = {
      ...structuredClone(orig),
      id: nextId,
      label: `${orig.label} (Copy)`,
    };
    const origPos = layout[nodeId] ?? { x: 200, y: 180 };
    setLayout((prev) => ({ ...prev, [nextId]: { x: origPos.x + 60, y: origPos.y + 60 } }));
    updateGraph((prev) => ({ ...prev, nodes: [...prev.nodes, cloned] }));
    setSelectedNodeId(nextId);
    toast.success(`Duplicated ${orig.label}`);
  }

  async function handleTestNode(node: GraphNode) {
    setBusy(true);
    try {
      const upstream: Record<string, Record<string, any>> = {};
      for (const n of graph.nodes) {
        if (n.id === node.id) continue;
        if (pinnedOutputs[n.id]) {
          upstream[n.id] = { out: pinnedOutputs[n.id] };
        } else {
          const runNr = (latestRun?.nodeRuns ?? []).find((nr: any) => nr.nodeId === n.id && nr.outputRef);
          if (runNr) upstream[n.id] = { out: runNr.outputRef };
        }
      }
      const trig = graph.nodes.find((n) => n.kind.startsWith('trigger.'));
      const res = await apiFetch('/runs/test-node', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId: wf.workspaceId,
          node: { id: node.id, kind: node.kind, version: node.version, config: node.config },
          upstreamOutputs: upstream,
          triggerInput: trig?.config?.defaultInput ?? {},
        }),
      });
      setTestNodeResult((prev) => ({ ...prev, [node.id]: res.outcome }));
      if (res.outcome?.state === 'succeeded') {
        toast.success('Node test succeeded (PREVIEW ONLY)');
      } else {
        toast.error(res.outcome?.message || 'Node test failed');
      }
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleExportJson() {
    try {
      const data = await apiFetch(`/workflows/${workflowId}/export`);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${wf.slug || wf.name || 'workflow'}.v3.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('Workflow exported');
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  async function handleImportJson(file: File) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const importedSource = parsed.source ?? parsed;
      if (importedSource?.schemaVersion !== 3) {
        toast.error('Only V3 workflow JSON (schemaVersion: 3) can be imported');
        return;
      }
      updateGraph(() => importedSource);
      if (parsed.layout && typeof parsed.layout === 'object') {
        setLayout(parsed.layout);
      }
      toast.success('Imported workflow JSON into draft');
    } catch (e: any) {
      toast.error(e.message || 'Invalid JSON file');
    }
  }

  function handleUndo() {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r, structuredClone(graph)]);
    setGraph(prev);
    setDirty(true);
  }

  function handleRedo() {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s, structuredClone(graph)]);
    setGraph(next);
    setDirty(true);
  }

  async function saveDraft(): Promise<any | null> {
    setBusy(true);
    try {
      const updated = await apiFetch(`/workflows/${workflowId}/draft`, {
        method: 'PUT',
        body: JSON.stringify({
          source: graph,
          layout,
          expectedRevision: wf.draftRevision,
        }),
      });
      setWf((prev: any) => ({ ...prev, ...updated }));
      setDirty(false);
      toast.success(`Draft saved (rev ${updated.draftRevision})`);
      return updated;
    } catch (e: any) {
      toast.error(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function compileDraft() {
    if (dirty) {
      const saved = await saveDraft();
      if (!saved) return;
    }
    setBusy(true);
    try {
      const res = await apiFetch(`/workflows/${workflowId}/compile`, { method: 'POST' });
      setCompileRes(res);
      if (res.ok) {
        toast.success('V3 graph compiled deterministically');
      } else {
        toast.error(`Compile failed with ${res.diagnostics?.length ?? 0} diagnostic(s)`);
        setArtifactsSheetOpen(true);
      }
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function publishVersion() {
    let rev = wf.draftRevision;
    if (dirty) {
      const saved = await saveDraft();
      if (!saved) return;
      rev = saved.draftRevision;
    }
    setBusy(true);
    try {
      const res = await apiFetch(`/workflows/${workflowId}/publish`, {
        method: 'POST',
        body: JSON.stringify({
          expectedRevision: rev,
          ...(graph.financial && selectedAccountId
            ? {
                accountId: selectedAccountId,
                proposerAgentId: selectedProposerId,
                riskAgentId: selectedRiskId,
              }
            : {}),
        }),
      });
      toast.success(`Published v${res.version.versionNo}`);
      await onReload();
      await loadMeta();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function ensureActivation() {
    const latestVer = wf.versions?.[0];
    if (!latestVer) {
      toast.error('Publish a version before activating');
      return null;
    }
    const existing = activations.find((a) => a.versionId === latestVer.id);
    if (existing) {
      if (!existing.enabled) {
        const updated = await apiFetch(`/activations/${existing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ enabled: true }),
        });
        await loadMeta();
        toast.success('Activation enabled');
        return updated.activation;
      }
      return existing;
    }
    const created = await apiFetch('/activations', {
      method: 'POST',
      body: JSON.stringify({ versionId: latestVer.id, enabled: true }),
    });
    await loadMeta();
    toast.success(`Activated v${latestVer.versionNo}`);
    return created.activation;
  }

  function openRunDialog() {
    const trig = graph.nodes.find((n) => n.kind === 'trigger.manual');
    const defInput = trig?.config?.defaultInput ?? {};
    setRunInputText(JSON.stringify(defInput, null, 2));
    setRunIdempKey(`manual-${Date.now()}`);
    setRunDialogOpen(true);
  }

  async function executeManualRun() {
    setBusy(true);
    try {
      const act = await ensureActivation();
      if (!act) return;
      const parsedInput = JSON.parse(runInputText);
      const res = await apiFetch(`/activations/${act.id}/invoke`, {
        method: 'POST',
        body: JSON.stringify({
          input: parsedInput,
          idempotencyKey: runIdempKey,
          mode: runMode,
        }),
      });
      setRunDialogOpen(false);
      toast.success(`Run ${shortHex(res.runId)} queued`);
      const detail = await apiFetch(`/runs/${res.runId}`);
      setLatestRun(detail.run);
      setRunSheetOpen(true);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  const latestVersion = wf.versions?.[0];
  const latestActivation = activations.find((a) => a.versionId === latestVersion?.id);

  const groupedRegistry = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? registry.filter(
          (n) =>
            n.title.toLowerCase().includes(q) ||
            n.kind.toLowerCase().includes(q) ||
            n.category.toLowerCase().includes(q)
        )
      : registry;
    const groups = new Map<string, any[]>();
    for (const item of filtered) {
      if (!groups.has(item.category)) groups.set(item.category, []);
      groups.get(item.category)!.push(item);
    }
    return Array.from(groups.entries());
  }, [registry, searchQuery]);

  const selectedNodeRun = useMemo(
    () => (latestRun?.nodeRuns ?? []).find((nr: any) => nr.nodeId === selectedNodeId) ?? null,
    [latestRun, selectedNodeId]
  );

  const nodeLibraryBody = (
    <div className="flex h-full flex-col bg-muted/20">
      <div className="p-3 border-b border-border space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5" />
            Nodes
          </span>
          <Badge variant="outline" className="text-[10px] font-mono">
            {registry.filter((r) => r.implemented).length}/{registry.length}
          </Badge>
        </div>
        <div className="relative">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search nodes..."
            className="h-7 pl-8 text-xs"
          />
        </div>
      </div>
      <ScrollArea className="flex-1 p-2.5">
        <div className="space-y-4">
          {groupedRegistry.map(([category, items]) => (
            <div key={category} className="space-y-1.5">
              <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                {category}
              </div>
              {items.map((def) => {
                const style = getCategoryStyle(def.category);
                const Icon = getKindIcon(def.kind, def.category);
                const btn = (
                  <button
                    key={def.kind}
                    type="button"
                    disabled={!def.implemented}
                    draggable={def.implemented}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('application/writarc-node-kind', def.kind);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    onClick={() => addNodeAtPosition(def)}
                    className={`w-full rounded-md border border-l-4 ${style.border} px-2.5 py-2 text-left text-xs transition-colors ${
                      def.implemented
                        ? 'border-border bg-card hover:border-primary cursor-grab active:cursor-grabbing'
                        : 'border-dashed border-border/60 bg-muted/40 opacity-55 cursor-not-allowed'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1.5 font-medium truncate">
                        <Icon className={`h-3.5 w-3.5 shrink-0 ${style.badge}`} />
                        {def.title}
                      </span>
                      {def.implemented ? (
                        <Plus className="h-3 w-3 shrink-0 text-muted-foreground" />
                      ) : (
                        <Lock className="h-3 w-3 shrink-0 text-muted-foreground" />
                      )}
                    </div>
                    <div className="text-[10px] text-muted-foreground mt-0.5 font-mono truncate">
                      {def.kind}
                    </div>
                  </button>
                );
                if (!def.implemented && def.unavailableReason) {
                  return (
                    <Tooltip key={def.kind}>
                      <TooltipTrigger render={btn} />
                      <TooltipContent side="right" className="max-w-xs text-xs">
                        {def.unavailableReason}
                      </TooltipContent>
                    </Tooltip>
                  );
                }
                return btn;
              })}
            </div>
          ))}
        </div>
      </ScrollArea>
    </div>
  );

  const inspectorBody = (
    <Tabs defaultValue="parameters" className="flex h-full flex-col">
      <div className="border-b border-border px-2.5 pt-2">
        <TabsList className="grid w-full grid-cols-6 h-8">
          <TabsTrigger value="parameters" className="text-[11px]">Params</TabsTrigger>
          <TabsTrigger value="settings" className="text-[11px]">Settings</TabsTrigger>
          <TabsTrigger value="io" className="text-[11px]">I/O</TabsTrigger>
          <TabsTrigger value="errors" className="text-[11px]">Errors</TabsTrigger>
          <TabsTrigger value="compile" className="text-[11px]">Compile</TabsTrigger>
          <TabsTrigger value="json" className="text-[11px]">JSON</TabsTrigger>
        </TabsList>
      </div>

      <ScrollArea className="flex-1 p-3.5">
        <TabsContent value="parameters" className="mt-0 space-y-4">
          {!selectedNode ? (
            <div className="text-xs text-muted-foreground py-10 text-center">
              Select a node on the canvas to configure its parameters and data bindings.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">{selectedNodeDef?.title ?? selectedNode.kind}</div>
                  <div className="text-[11px] font-mono text-muted-foreground">{selectedNode.id}</div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    title="Test Node (Preview Only)"
                    onClick={() => handleTestNode(selectedNode)}
                    disabled={busy}
                  >
                    <FlaskConical className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    title="Duplicate Node"
                    onClick={() => duplicateNode(selectedNode.id)}
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                    title="Delete Node"
                    onClick={() => setDeleteTargetId(selectedNode.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <Separator />

              <div className="space-y-1.5">
                <Label className="text-xs">Node Label</Label>
                <Input
                  value={selectedNode.label}
                  onChange={(e) =>
                    updateGraph((prev) => ({
                      ...prev,
                      nodes: prev.nodes.map((n) =>
                        n.id === selectedNode.id ? { ...n, label: e.target.value } : n
                      ),
                    }))
                  }
                  className="h-8 text-xs"
                />
              </div>

              {(selectedNode.kind === 'trigger.manual' || selectedNode.kind === 'trigger.agent') && (
                <ManualTriggerConfigForm
                  node={selectedNode}
                  onChange={(nextCfg) =>
                    updateGraph((prev) => ({
                      ...prev,
                      nodes: prev.nodes.map((n) =>
                        n.id === selectedNode.id ? { ...n, config: nextCfg } : n
                      ),
                    }))
                  }
                />
              )}

              {(selectedNode.kind === 'agent.task' || selectedNode.kind === 'agent.propose') && (
                <AgentTaskConfigForm
                  node={selectedNode}
                  agents={agents}
                  onChange={(nextCfg) =>
                    updateGraph((prev) => ({
                      ...prev,
                      nodes: prev.nodes.map((n) =>
                        n.id === selectedNode.id ? { ...n, config: nextCfg } : n
                      ),
                    }))
                  }
                />
              )}

              {(selectedNode.kind === 'data.set' || selectedNode.kind === 'data.output') && (
                <FieldMappingForm
                  node={selectedNode}
                  upstreamNodes={upstreamNodes}
                  includeType={selectedNode.kind === 'data.set'}
                  onChange={(nextCfg) =>
                    updateGraph((prev) => ({
                      ...prev,
                      nodes: prev.nodes.map((n) =>
                        n.id === selectedNode.id ? { ...n, config: nextCfg } : n
                      ),
                    }))
                  }
                />
              )}

              {selectedNode.kind === 'logic.if' && (
                <LogicIfConfigForm
                  node={selectedNode}
                  upstreamNodes={upstreamNodes}
                  onChange={(nextCfg) =>
                    updateGraph((prev) => ({
                      ...prev,
                      nodes: prev.nodes.map((n) =>
                        n.id === selectedNode.id ? { ...n, config: nextCfg } : n
                      ),
                    }))
                  }
                />
              )}

              {selectedNode.kind === 'flow.wait' && (
                <FlowWaitConfigForm
                  node={selectedNode}
                  onChange={(nextCfg) =>
                    updateGraph((prev) => ({
                      ...prev,
                      nodes: prev.nodes.map((n) =>
                        n.id === selectedNode.id ? { ...n, config: nextCfg } : n
                      ),
                    }))
                  }
                />
              )}

              {selectedNode.kind === 'flow.stop' && (
                <FlowStopConfigForm
                  node={selectedNode}
                  onChange={(nextCfg) =>
                    updateGraph((prev) => ({
                      ...prev,
                      nodes: prev.nodes.map((n) =>
                        n.id === selectedNode.id ? { ...n, config: nextCfg } : n
                      ),
                    }))
                  }
                />
              )}

              {![
                'trigger.manual',
                'trigger.agent',
                'agent.task',
                'agent.propose',
                'data.set',
                'data.output',
                'logic.if',
                'flow.wait',
                'flow.stop',
              ].includes(selectedNode.kind) && (
                <GenericStageCConfigForm
                  node={selectedNode}
                  contracts={contracts}
                  connections={connections}
                  onChange={(nextCfg) =>
                    updateGraph((prev) => ({
                      ...prev,
                      nodes: prev.nodes.map((n) =>
                        n.id === selectedNode.id ? { ...n, config: nextCfg } : n
                      ),
                    }))
                  }
                />
              )}
            </>
          )}
        </TabsContent>

        <TabsContent value="settings" className="mt-0 space-y-3">
          {selectedNode ? (
            <>
              <div className="space-y-1.5">
                <Label className="text-xs">Timeout (ms)</Label>
                <Input
                  type="number"
                  value={selectedNode.settings.timeoutMs}
                  onChange={(e) =>
                    updateGraph((prev) => ({
                      ...prev,
                      nodes: prev.nodes.map((n) =>
                        n.id === selectedNode.id
                          ? { ...n, settings: { ...n.settings, timeoutMs: Number(e.target.value) || 30000 } }
                          : n
                      ),
                    }))
                  }
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Max Attempts</Label>
                <Input
                  type="number"
                  min={1}
                  max={5}
                  value={selectedNode.settings.maxAttempts}
                  onChange={(e) =>
                    updateGraph((prev) => ({
                      ...prev,
                      nodes: prev.nodes.map((n) =>
                        n.id === selectedNode.id
                          ? { ...n, settings: { ...n.settings, maxAttempts: Number(e.target.value) || 1 } }
                          : n
                      ),
                    }))
                  }
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">On Error</Label>
                <Select
                  value={selectedNode.settings.onError}
                  disabled={selectedNodeDef?.allowedErrorMode !== 'error-port'}
                  onValueChange={(v) => {
                    if (!v) return;
                    updateGraph((prev) => ({
                      ...prev,
                      nodes: prev.nodes.map((n) =>
                        n.id === selectedNode.id
                          ? { ...n, settings: { ...n.settings, onError: v as 'stop' | 'error-port' } }
                          : n
                      ),
                    }));
                  }}
                >
                  <SelectTrigger className="h-8 text-xs font-mono">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="stop">stop (fail run)</SelectItem>
                    {selectedNodeDef?.allowedErrorMode === 'error-port' && (
                      <SelectItem value="error-port">error-port (route to error branch)</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
            </>
          ) : (
            <div className="text-xs text-muted-foreground py-8 text-center">Select a node first.</div>
          )}
        </TabsContent>

        <TabsContent value="io" className="mt-0 space-y-3">
          {selectedNode && (
            <div className="flex items-center justify-between gap-2">
              <Button size="xs" variant="outline" onClick={() => handleTestNode(selectedNode)} disabled={busy}>
                <FlaskConical className="h-3.5 w-3.5 mr-1" />
                Test Node
              </Button>
              {(testNodeResult[selectedNode.id]?.output || selectedNodeRun?.outputRef) && (
                <Button
                  size="xs"
                  variant={pinnedOutputs[selectedNode.id] ? 'secondary' : 'outline'}
                  onClick={() => {
                    const dataToPin = testNodeResult[selectedNode.id]?.output ?? selectedNodeRun?.outputRef;
                    setPinnedOutputs((prev) => {
                      const next = { ...prev };
                      if (next[selectedNode.id]) delete next[selectedNode.id];
                      else next[selectedNode.id] = dataToPin;
                      return next;
                    });
                    toast.success(pinnedOutputs[selectedNode.id] ? 'Unpinned test data' : 'Pinned output for draft testing');
                  }}
                >
                  <Pin className="h-3.5 w-3.5 mr-1" />
                  {pinnedOutputs[selectedNode.id] ? 'Unpin' : 'Pin Output'}
                </Button>
              )}
            </div>
          )}
          {selectedNode && pinnedOutputs[selectedNode.id] && (
            <Alert>
              <Pin className="h-3.5 w-3.5" />
              <AlertTitle className="text-xs">PINNED (TEST ONLY)</AlertTitle>
              <AlertDescription className="text-[11px] font-mono">
                <pre className="overflow-x-auto">{JSON.stringify(pinnedOutputs[selectedNode.id], null, 2)}</pre>
              </AlertDescription>
            </Alert>
          )}
          {selectedNode && testNodeResult[selectedNode.id] && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Test Node Preview</Label>
                <Badge variant="outline" className="text-[10px]">PREVIEW_ONLY</Badge>
              </div>
              <pre className="rounded bg-muted p-2 text-[11px] font-mono overflow-x-auto">
                {JSON.stringify(testNodeResult[selectedNode.id], null, 2)}
              </pre>
            </div>
          )}
          {selectedNodeRun ? (
            <>
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium">Latest Run Status</span>
                <StatusBadge status={selectedNodeRun.status} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Resolved Input</Label>
                <pre className="rounded bg-muted p-2 text-[11px] font-mono overflow-x-auto">
                  {JSON.stringify(selectedNodeRun.inputRef ?? {}, null, 2)}
                </pre>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Output</Label>
                <pre className="rounded bg-muted p-2 text-[11px] font-mono overflow-x-auto">
                  {JSON.stringify(selectedNodeRun.outputRef ?? {}, null, 2)}
                </pre>
              </div>
            </>
          ) : (
            <div className="text-xs text-muted-foreground py-6 text-center">
              Click Test Node for a preview or Run Workflow for live execution data.
            </div>
          )}
        </TabsContent>

        <TabsContent value="errors" className="mt-0 space-y-3">
          {selectedNode ? (
            <>
              {(compileRes?.diagnostics ?? [])
                .filter((d: any) => d.nodeId === selectedNode.id)
                .map((d: any, i: number) => (
                  <Alert key={i} variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle className="text-xs font-mono">{d.code}</AlertTitle>
                    <AlertDescription className="text-xs">{d.message}</AlertDescription>
                  </Alert>
                ))}
              {selectedNodeRun?.errorCode && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertTitle className="text-xs font-mono">{selectedNodeRun.errorCode}</AlertTitle>
                  <AlertDescription className="text-xs">
                    {(selectedNodeRun.nodeAttempts ?? []).slice(-1)[0]?.errorMessage ?? 'Node execution failed'}
                  </AlertDescription>
                </Alert>
              )}
              {(compileRes?.diagnostics ?? []).filter((d: any) => d.nodeId === selectedNode.id).length === 0 &&
                !selectedNodeRun?.errorCode && (
                  <div className="text-xs text-muted-foreground py-8 text-center">
                    No compiler diagnostics or runtime errors on this node.
                  </div>
                )}
            </>
          ) : (
            <div className="text-xs text-muted-foreground py-8 text-center">Select a node first.</div>
          )}
        </TabsContent>

        <TabsContent value="compile" className="mt-0 space-y-3">
          {compileRes ? (
            compileRes.ok ? (
              <div className="space-y-2.5 text-xs">
                <div className="flex items-center gap-1.5 text-emerald-500 font-medium">
                  <Cpu className="h-4 w-4" />
                  Compiled OK ({compileRes.value.protectedProfile})
                </div>
                <div>
                  <span className="text-muted-foreground">Graph Hash:</span>
                  <div className="flex items-center gap-1 font-mono text-[11px]">
                    {shortHex(compileRes.value.graphHash)}
                    <CopyButton value={compileRes.value.graphHash} />
                  </div>
                </div>
                <div>
                  <span className="text-muted-foreground">Plan Hash:</span>
                  <div className="flex items-center gap-1 font-mono text-[11px]">
                    {shortHex(compileRes.value.planHash)}
                    <CopyButton value={compileRes.value.planHash} />
                  </div>
                </div>
                {compileRes.value.financialPolicyHash && (
                  <div>
                    <span className="text-muted-foreground">Financial Policy Hash (v1):</span>
                    <div className="flex items-center gap-1 font-mono text-[11px]">
                      {shortHex(compileRes.value.financialPolicyHash)}
                      <CopyButton value={compileRes.value.financialPolicyHash} />
                    </div>
                  </div>
                )}
                <div>
                  <span className="text-muted-foreground">Topological Order:</span>
                  <div className="font-mono text-[11px]">
                    {compileRes.value.executionPlan.topologicalOrder.join(' → ')}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {(compileRes.diagnostics ?? []).map((d: any, i: number) => (
                  <Alert key={i} variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle className="text-xs font-mono">
                      {d.code} {d.nodeId ? `(${d.nodeId})` : ''}
                    </AlertTitle>
                    <AlertDescription className="text-xs">{d.message}</AlertDescription>
                  </Alert>
                ))}
              </div>
            )
          ) : (
            <div className="text-xs text-muted-foreground py-8 text-center">
              Click Compile to validate DAG, bindings, schemas, and hashes.
            </div>
          )}
        </TabsContent>

        <TabsContent value="json" className="mt-0">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium flex items-center gap-1">
              <Code2 className="h-3.5 w-3.5" />
              Graph v3 JSON
            </span>
            <CopyButton value={JSON.stringify(graph, null, 2)} />
          </div>
          <pre className="rounded bg-muted p-2 text-[11px] font-mono overflow-x-auto">
            {JSON.stringify(graph, null, 2)}
          </pre>
        </TabsContent>
      </ScrollArea>
    </Tabs>
  );

  return (
    <div
      className="relative h-screen w-screen overflow-hidden bg-background"
      onDrop={onDrop}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      }}
    >
      {graph.nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
          <div className="pointer-events-auto rounded-lg border border-dashed border-border bg-card/95 p-6 text-center max-w-sm shadow-md backdrop-blur-sm">
            <WorkflowIcon className="mx-auto h-8 w-8 text-muted-foreground" />
            <div className="mt-2 text-sm font-medium">Blank V3 Infinite Canvas</div>
            <p className="mt-1 text-xs text-muted-foreground">
              Click Add Node to open the Node Library and start building your workflow DAG.
            </p>
            <Button size="sm" className="mt-4 h-8 text-xs" onClick={() => setLibrarySheetOpen(true)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              Add First Node
            </Button>
          </div>
        </div>
      )}

      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={V3_NODE_TYPES}
        colorMode={resolvedTheme === 'dark' ? 'dark' : 'light'}
        onNodesChange={onRfNodesChange}
        onEdgesChange={onRfEdgesChange}
        onConnect={onConnect}
        isValidConnection={isValidConnection}
        onNodeClick={(_e, node) => {
          setSelectedNodeId(node.id);
          setInspectorSheetOpen(true);
        }}
        onNodeDragStop={(_e, node) => {
          setLayout((prev) => ({ ...prev, [node.id]: node.position }));
          setDirty(true);
        }}
        onEdgesDelete={(deleted) => {
          const ids = new Set(deleted.map((d) => d.id));
          updateGraph((prev) => ({
            ...prev,
            edges: prev.edges.filter((e) => !ids.has(e.id)),
          }));
        }}
        fitView
      >
        <Controls position="bottom-left" />
        <MiniMap position="bottom-right" pannable zoomable />
        <Background gap={20} size={1} />

        {/* Floating Top-Left Canvas Bar */}
        <Panel position="top-left">
          <div className="flex items-center gap-2 rounded-lg border border-border bg-card/95 px-2.5 py-1.5 shadow-md backdrop-blur-sm">
            <Button variant="ghost" size="icon-sm" render={<Link href="/" />}>
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <Separator orientation="vertical" className="h-4" />
            <span className="text-xs font-semibold max-w-[160px] truncate">{wf.name}</span>
            <Badge variant="outline" className="font-mono text-[10px]">
              rev {wf.draftRevision}
            </Badge>
            {dirty && (
              <Badge variant="secondary" className="text-[10px] text-amber-500">
                Unsaved
              </Badge>
            )}
            <Separator orientation="vertical" className="h-4" />
            <Button size="sm" className="h-7 text-xs" onClick={() => setLibrarySheetOpen(true)}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              Add Node
            </Button>
          </div>
        </Panel>

        {/* Floating Top-Right Actions Bar */}
        <Panel position="top-right">
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-card/95 px-2.5 py-1.5 shadow-md backdrop-blur-sm">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button variant="ghost" size="icon-sm" onClick={handleUndo} disabled={undoStack.length === 0}>
                    <Undo2 className="h-3.5 w-3.5" />
                  </Button>
                }
              />
              <TooltipContent>Undo</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button variant="ghost" size="icon-sm" onClick={handleRedo} disabled={redoStack.length === 0}>
                    <Redo2 className="h-3.5 w-3.5" />
                  </Button>
                }
              />
              <TooltipContent>Redo</TooltipContent>
            </Tooltip>

            <Separator orientation="vertical" className="h-4 mx-0.5" />

            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={saveDraft} disabled={busy || !dirty}>
              <Save className="mr-1.5 h-3.5 w-3.5" />
              Save
            </Button>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={compileDraft} disabled={busy}>
              <Hammer className="mr-1.5 h-3.5 w-3.5" />
              Compile
            </Button>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setFinancialDialogOpen(true)}>
              <Shield className="mr-1.5 h-3.5 w-3.5" />
              Policy
            </Button>
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={publishVersion} disabled={busy}>
              <Rocket className="mr-1.5 h-3.5 w-3.5" />
              Publish
            </Button>
            <Button variant="ghost" size="icon-sm" title="Export JSON" onClick={handleExportJson}>
              <Download className="h-3.5 w-3.5" />
            </Button>
            <label className="cursor-pointer inline-flex items-center justify-center h-7 w-7 rounded-md hover:bg-accent" title="Import V3 JSON">
              <Upload className="h-3.5 w-3.5" />
              <input
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleImportJson(file);
                  e.target.value = '';
                }}
              />
            </label>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={ensureActivation}
              disabled={busy || !latestVersion}
            >
              <Power className="mr-1.5 h-3.5 w-3.5" />
              {latestActivation?.enabled ? `Active v${latestVersion.versionNo}` : 'Activate'}
            </Button>
            <Button size="sm" className="h-7 text-xs" onClick={openRunDialog} disabled={busy || !latestVersion}>
              <Play className="mr-1.5 h-3.5 w-3.5" />
              Run
            </Button>

            <Separator orientation="vertical" className="h-4 mx-0.5" />

            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setArtifactsSheetOpen(true)}>
              <Code2 className="mr-1.5 h-3.5 w-3.5" />
              Artifacts
            </Button>
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setInspectorSheetOpen(true)}>
              <PanelRight className="mr-1.5 h-3.5 w-3.5" />
              Inspector
            </Button>
            {latestRun && (
              <Button variant="secondary" size="sm" className="h-7 text-xs gap-1.5" onClick={() => setRunSheetOpen(true)}>
                <Activity className="h-3.5 w-3.5" />
                <StatusBadge status={latestRun.status} />
              </Button>
            )}
          </div>
        </Panel>

        <Panel position="bottom-center">
          <div className="flex items-center gap-2 rounded-full border border-border bg-card/90 px-3 py-1 text-[11px] text-muted-foreground shadow-sm backdrop-blur-sm">
            <span className="font-mono">{graph.nodes.length} nodes</span>
            <span>·</span>
            <span className="font-mono">{graph.edges.length} edges</span>
            <button
              type="button"
              onClick={() => fitView({ duration: 250 })}
              className="ml-1 underline hover:text-foreground"
            >
              Fit View
            </button>
          </div>
        </Panel>
      </ReactFlow>

      {/* Left Node Library Sheet */}
      <Sheet open={librarySheetOpen} onOpenChange={setLibrarySheetOpen}>
        <SheetContent side="left" className="w-80 sm:w-96 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>Node Library</SheetTitle>
            <SheetDescription>Add nodes to your V3 workflow canvas</SheetDescription>
          </SheetHeader>
          {nodeLibraryBody}
        </SheetContent>
      </Sheet>

      {/* Right Node Inspector Sheet */}
      <Sheet open={inspectorSheetOpen} onOpenChange={setInspectorSheetOpen}>
        <SheetContent side="right" className="w-full sm:w-[440px] p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>Node Inspector</SheetTitle>
            <SheetDescription>Configure selected node parameters and bindings</SheetDescription>
          </SheetHeader>
          {inspectorBody}
        </SheetContent>
      </Sheet>

      {/* Compiler & Artifacts Sheet */}
      <Sheet open={artifactsSheetOpen} onOpenChange={setArtifactsSheetOpen}>
        <SheetContent side="right" className="w-full sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>Compiler Artifacts &amp; Diagnostics</SheetTitle>
            <SheetDescription>
              Deterministic V3 compilation output, graph/plan hashes, and explain report.
            </SheetDescription>
          </SheetHeader>
          <ScrollArea className="mt-4 h-[calc(100vh-8rem)] pr-3">
            {!compileRes ? (
              <div className="text-xs text-muted-foreground py-8 text-center">
                Run Compile to inspect deterministic artifacts.
              </div>
            ) : compileRes.ok ? (
              <div className="space-y-4 text-xs">
                <div className="rounded-md border p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Protected Profile</span>
                    <Badge variant="outline" className="font-mono">{compileRes.value.protectedProfile}</Badge>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Graph Hash</span>
                    <span className="flex items-center gap-1 font-mono">{shortHex(compileRes.value.graphHash)}<CopyButton value={compileRes.value.graphHash} /></span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Plan Hash</span>
                    <span className="flex items-center gap-1 font-mono">{shortHex(compileRes.value.planHash)}<CopyButton value={compileRes.value.planHash} /></span>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Explain Report</Label>
                  <pre className="rounded bg-muted p-3 font-mono text-[11px] whitespace-pre-wrap">
                    {compileRes.value.explainReport}
                  </pre>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Normalized Execution Plan</Label>
                  <pre className="rounded bg-muted p-3 font-mono text-[11px] overflow-x-auto">
                    {JSON.stringify(compileRes.value.executionPlan, null, 2)}
                  </pre>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                {(compileRes.diagnostics ?? []).map((d: any, i: number) => (
                  <Alert key={i} variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle className="text-xs font-mono">
                      {d.code} {d.nodeId ? `(${d.nodeId})` : ''}
                    </AlertTitle>
                    <AlertDescription className="text-xs">{d.message}</AlertDescription>
                  </Alert>
                ))}
              </div>
            )}
          </ScrollArea>
        </SheetContent>
      </Sheet>

      {/* Latest Run Execution Sheet */}
      <Sheet open={runSheetOpen} onOpenChange={setRunSheetOpen}>
        <SheetContent side="right" className="w-full sm:max-w-lg">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              Run {latestRun ? shortHex(latestRun.id) : ''}
              {latestRun && <StatusBadge status={latestRun.status} />}
            </SheetTitle>
            <SheetDescription>
              Live node-by-node execution timeline and structured outputs.
            </SheetDescription>
          </SheetHeader>
          {latestRun && (
            <ScrollArea className="mt-4 h-[calc(100vh-8rem)] pr-3">
              <div className="space-y-4">
                {latestRun.output && (
                  <div className="space-y-1">
                    <Label className="text-xs">Final Run Output</Label>
                    <pre className="rounded bg-muted p-3 font-mono text-xs overflow-x-auto">
                      {JSON.stringify(latestRun.output, null, 2)}
                    </pre>
                  </div>
                )}
                {latestRun.error && (
                  <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription className="font-mono text-xs">
                      {JSON.stringify(latestRun.error)}
                    </AlertDescription>
                  </Alert>
                )}
                <div className="space-y-2">
                  <Label className="text-xs">Node Runs</Label>
                  {(latestRun.nodeRuns ?? []).map((nr: any) => (
                    <div key={nr.id} className="rounded-md border p-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-medium">{nr.nodeId}</span>
                        <StatusBadge status={nr.status} />
                      </div>
                      {nr.outputRef && (
                        <pre className="rounded bg-muted p-2 font-mono text-[10px] overflow-x-auto">
                          {JSON.stringify(nr.outputRef, null, 2)}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
                <Button variant="outline" size="sm" className="w-full" render={<Link href={`/runs/${latestRun.id}`} />}>
                  Open Full Execution Explorer
                </Button>
              </div>
            </ScrollArea>
          )}
        </SheetContent>
      </Sheet>

      {/* Financial Governance Header & Guard Inspector Dialog */}
      <Dialog open={financialDialogOpen} onOpenChange={setFinancialDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Financial Governance Header (FINANCIAL_V1)</DialogTitle>
            <DialogDescription>
              Configure immutable on-chain WorkflowVault actors, token, global cap, and expiry for workflows containing Protected Payment nodes.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs">Governed Account (A)</Label>
                <Select
                  value={selectedAccountId}
                  onValueChange={(v) => {
                    if (!v) return;
                    setSelectedAccountId(v);
                    const acct = accounts.find((a) => a.id === v);
                    if (acct) {
                      updateGraph((prev) => ({
                        ...prev,
                        financial: {
                          ...(prev.financial ?? {
                            token: '0x693e2b15488998243ad64255cba0e1f58bd7786c',
                            proposer: '',
                            riskReviewer: '',
                            humanApprover: '',
                            signerScheme: 'eoa',
                            globalCapBaseUnits: '50000000',
                            expiryUnix: Math.floor(Date.now() / 1000) + 86400,
                          }),
                          account: acct.address,
                        },
                      }));
                    }
                  }}
                >
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select BasicAccount" /></SelectTrigger>
                  <SelectContent>
                    {accounts.map((a) => (
                      <SelectItem key={a.id} value={a.id}>{shortHex(a.address)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Signer Scheme</Label>
                <Select
                  value={String(graph.financial?.signerScheme ?? 'eoa')}
                  onValueChange={(v) =>
                    updateGraph((prev) => ({
                      ...prev,
                      financial: { ...(prev.financial ?? {}), signerScheme: v },
                    }))
                  }
                >
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="eoa">EOA Signer</SelectItem>
                    <SelectItem value="threshold-ecdsa-2of2">2-of-2 DKLs23 MPC</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs">Proposer Agent (P)</Label>
                <Select
                  value={selectedProposerId}
                  onValueChange={(v) => {
                    if (!v) return;
                    setSelectedProposerId(v);
                    const ag = agents.find((a) => a.id === v);
                    if (ag) {
                      updateGraph((prev) => ({
                        ...prev,
                        financial: {
                          ...(prev.financial ?? {}),
                          proposer: ag.intentAddress,
                          nativeRequester: ag.nativeAddress ?? ag.intentAddress,
                        },
                      }));
                    }
                  }}
                >
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select PROPOSER" /></SelectTrigger>
                  <SelectContent>
                    {agents.filter((a) => a.role === 'PROPOSER').map((a) => (
                      <SelectItem key={a.id} value={a.id}>{a.name} ({shortHex(a.intentAddress)})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Risk Reviewer Agent (R)</Label>
                <Select
                  value={selectedRiskId}
                  onValueChange={(v) => {
                    if (!v) return;
                    setSelectedRiskId(v);
                    const ag = agents.find((a) => a.id === v);
                    if (ag) {
                      updateGraph((prev) => ({
                        ...prev,
                        financial: { ...(prev.financial ?? {}), riskReviewer: ag.intentAddress },
                      }));
                    }
                  }}
                >
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="Select RISK_REVIEWER" /></SelectTrigger>
                  <SelectContent>
                    {agents.filter((a) => a.role === 'RISK_REVIEWER').map((a) => (
                      <SelectItem key={a.id} value={a.id}>{a.name} ({shortHex(a.intentAddress)})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Human Approver Address (H)</Label>
              <Input
                value={graph.financial?.humanApprover ?? ''}
                onChange={(e) =>
                  updateGraph((prev) => ({
                    ...prev,
                    financial: { ...(prev.financial ?? {}), humanApprover: e.target.value },
                  }))
                }
                placeholder="0x..."
                className="h-8 text-xs font-mono"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs">Token Address (ERC-20)</Label>
                <Input
                  value={graph.financial?.token ?? '0x693e2b15488998243ad64255cba0e1f58bd7786c'}
                  onChange={(e) =>
                    updateGraph((prev) => ({
                      ...prev,
                      financial: { ...(prev.financial ?? {}), token: e.target.value },
                    }))
                  }
                  className="h-8 text-xs font-mono"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Global Cap (base units)</Label>
                <Input
                  value={graph.financial?.globalCapBaseUnits ?? '50000000'}
                  onChange={(e) =>
                    updateGraph((prev) => ({
                      ...prev,
                      financial: { ...(prev.financial ?? {}), globalCapBaseUnits: e.target.value },
                    }))
                  }
                  className="h-8 text-xs font-mono"
                />
              </div>
            </div>
            {latestVersion?.deployments?.[0] && (
              <div className="rounded border p-2 flex items-center justify-between">
                <span>Latest Deployment: {shortHex(latestVersion.deployments[0].id)} ({latestVersion.deployments[0].state})</span>
                <Button size="xs" variant="outline" render={<Link href={`/deployments/${latestVersion.deployments[0].id}`} />}>
                  Deploy / Fund
                </Button>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFinancialDialogOpen(false)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Node Confirmation */}
      <AlertDialog open={!!deleteTargetId} onOpenChange={(o) => !o && setDeleteTargetId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete node &quot;{deleteTargetId}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              Connected edges will be removed. Any downstream node bindings referencing this node will fail compilation until updated.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => deleteTargetId && confirmDeleteNode(deleteTargetId)}>
              Delete Node
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Manual Run Dialog */}
      <Dialog open={runDialogOpen} onOpenChange={setRunDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Run Published Workflow (v{latestVersion?.versionNo ?? '-'})</DialogTitle>
            <DialogDescription>
              Executes the immutable published graph in {runMode} mode without a financial vault.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Run Mode</Label>
              <Select value={runMode} onValueChange={(v) => v && setRunMode(v as 'LIVE' | 'TEST')}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="LIVE">LIVE (Production Ordinary Run)</SelectItem>
                  <SelectItem value="TEST">TEST (Labeled Simulation Run)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Idempotency Key</Label>
              <Input
                value={runIdempKey}
                onChange={(e) => setRunIdempKey(e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Trigger Input JSON</Label>
              <Textarea
                rows={6}
                value={runInputText}
                onChange={(e) => setRunInputText(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRunDialogOpen(false)}>
              Cancel
            </Button>
            <Button onClick={executeManualRun} disabled={busy}>
              <Play className="mr-1.5 h-3.5 w-3.5" />
              Start Run
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LogicIfConfigForm({
  node,
  upstreamNodes,
  onChange,
}: {
  node: GraphNode;
  upstreamNodes: GraphNode[];
  onChange: (cfg: Record<string, any>) => void;
}) {
  const left = node.config.left ?? { kind: 'literal', value: '0' };
  const right = node.config.right ?? { kind: 'literal', value: '0' };
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="text-xs">Value Type</Label>
          <Select value={node.config.valueType ?? 'uint'} onValueChange={(v) => v && onChange({ ...node.config, valueType: v })}>
            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="uint">uint256</SelectItem>
              <SelectItem value="string">string</SelectItem>
              <SelectItem value="boolean">boolean</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Operator</Label>
          <Select value={node.config.op ?? 'gt'} onValueChange={(v) => v && onChange({ ...node.config, op: v })}>
            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="eq">equals (eq)</SelectItem>
              <SelectItem value="ne">not equals (ne)</SelectItem>
              <SelectItem value="gt">greater than (gt)</SelectItem>
              <SelectItem value="gte">greater/equal (gte)</SelectItem>
              <SelectItem value="lt">less than (lt)</SelectItem>
              <SelectItem value="lte">less/equal (lte)</SelectItem>
              <SelectItem value="exists">exists</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="rounded-md border p-2.5 space-y-2 bg-muted/20">
        <Label className="text-xs">Left Operand</Label>
        <Select
          value={left.kind}
          onValueChange={(v) =>
            onChange({
              ...node.config,
              left: v === 'literal' ? { kind: 'literal', value: '' } : { kind: 'ref', nodeId: upstreamNodes[0]?.id ?? '', port: 'out', path: ['input'] },
            })
          }
        >
          <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="literal">Literal</SelectItem>
            <SelectItem value="ref">Upstream Field</SelectItem>
          </SelectContent>
        </Select>
        {left.kind === 'literal' ? (
          <Input value={String(left.value ?? '')} onChange={(e) => onChange({ ...node.config, left: { kind: 'literal', value: e.target.value } })} className="h-7 text-xs font-mono" />
        ) : (
          <div className="space-y-1.5">
            <Select value={left.nodeId || ''} onValueChange={(v) => v && onChange({ ...node.config, left: { ...left, nodeId: v } })}>
              <SelectTrigger className="h-7 text-xs font-mono"><SelectValue placeholder="Upstream node" /></SelectTrigger>
              <SelectContent>
                {upstreamNodes.map((u) => <SelectItem key={u.id} value={u.id}>{u.label} ({u.id})</SelectItem>)}
              </SelectContent>
            </Select>
            <Input value={(left.path ?? []).join('.')} onChange={(e) => onChange({ ...node.config, left: { ...left, path: e.target.value.split('.').filter(Boolean) } })} placeholder="input.amount" className="h-7 text-xs font-mono" />
          </div>
        )}
      </div>

      {node.config.op !== 'exists' && (
        <div className="rounded-md border p-2.5 space-y-2 bg-muted/20">
          <Label className="text-xs">Right Operand</Label>
          <Input
            value={String(right.value ?? '')}
            onChange={(e) => onChange({ ...node.config, right: { kind: 'literal', value: e.target.value } })}
            className="h-7 text-xs font-mono"
            placeholder="Compare value"
          />
        </div>
      )}
    </div>
  );
}

function FlowWaitConfigForm({ node, onChange }: { node: GraphNode; onChange: (cfg: Record<string, any>) => void }) {
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label className="text-xs">Wait Mode</Label>
        <Select value={node.config.mode ?? 'duration'} onValueChange={(v) => v && onChange({ ...node.config, mode: v })}>
          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="duration">Duration (seconds)</SelectItem>
            <SelectItem value="timestamp">Until UTC Timestamp</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {node.config.mode === 'timestamp' ? (
        <div className="space-y-1.5">
          <Label className="text-xs">Until ISO Timestamp</Label>
          <Input value={node.config.untilIso ?? ''} onChange={(e) => onChange({ ...node.config, untilIso: e.target.value })} placeholder="2026-12-05T00:00:00Z" className="h-8 text-xs font-mono" />
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label className="text-xs">Duration (seconds, max 86400)</Label>
          <Input type="number" min={1} max={86400} value={node.config.durationSeconds ?? 5} onChange={(e) => onChange({ ...node.config, durationSeconds: Number(e.target.value) || 5 })} className="h-8 text-xs font-mono" />
        </div>
      )}
    </div>
  );
}

function FlowStopConfigForm({ node, onChange }: { node: GraphNode; onChange: (cfg: Record<string, any>) => void }) {
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label className="text-xs">Scope</Label>
        <Select value={node.config.scope ?? 'branch'} onValueChange={(v) => v && onChange({ ...node.config, scope: v })}>
          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="branch">Current Branch Only</SelectItem>
            <SelectItem value="run">Whole Run</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Result</Label>
        <Select value={node.config.result ?? 'stopped'} onValueChange={(v) => v && onChange({ ...node.config, result: v })}>
          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="stopped">Stopped (Intentional)</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Reason</Label>
        <Input value={node.config.reason ?? ''} onChange={(e) => onChange({ ...node.config, reason: e.target.value })} className="h-8 text-xs" />
      </div>
    </div>
  );
}

function ManualTriggerConfigForm({
  node,
  onChange,
}: {
  node: GraphNode;
  onChange: (cfg: Record<string, any>) => void;
}) {
  const [schemaText, setSchemaText] = useState(() =>
    JSON.stringify(node.config.inputSchema ?? {}, null, 2)
  );
  const [defaultText, setDefaultText] = useState(() =>
    JSON.stringify(node.config.defaultInput ?? {}, null, 2)
  );
  const [jsonErr, setJsonErr] = useState('');

  useEffect(() => {
    setSchemaText(JSON.stringify(node.config.inputSchema ?? {}, null, 2));
    setDefaultText(JSON.stringify(node.config.defaultInput ?? {}, null, 2));
  }, [node.id]);

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label className="text-xs">Help Text</Label>
        <Input
          value={node.config.helpText ?? ''}
          onChange={(e) => onChange({ ...node.config, helpText: e.target.value })}
          className="h-8 text-xs"
        />
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Input JSON Schema</Label>
        <Textarea
          rows={6}
          value={schemaText}
          onChange={(e) => {
            setSchemaText(e.target.value);
            try {
              const parsed = JSON.parse(e.target.value);
              setJsonErr('');
              onChange({ ...node.config, inputSchema: parsed });
            } catch {
              setJsonErr('Invalid JSON in inputSchema');
            }
          }}
          className="font-mono text-[11px]"
        />
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Default Run Input</Label>
        <Textarea
          rows={4}
          value={defaultText}
          onChange={(e) => {
            setDefaultText(e.target.value);
            try {
              const parsed = JSON.parse(e.target.value);
              setJsonErr('');
              onChange({ ...node.config, defaultInput: parsed });
            } catch {
              setJsonErr('Invalid JSON in defaultInput');
            }
          }}
          className="font-mono text-[11px]"
        />
      </div>
      {jsonErr && <div className="text-xs text-destructive">{jsonErr}</div>}
    </div>
  );
}

function AgentTaskConfigForm({
  node,
  agents,
  onChange,
}: {
  node: GraphNode;
  agents: any[];
  onChange: (cfg: Record<string, any>) => void;
}) {
  const isPropose = node.kind === 'agent.propose';
  const [schemaText, setSchemaText] = useState(() =>
    JSON.stringify(node.config.outputSchema ?? {}, null, 2)
  );
  const [jsonErr, setJsonErr] = useState('');

  useEffect(() => {
    setSchemaText(JSON.stringify(node.config.outputSchema ?? {}, null, 2));
  }, [node.id]);

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label className="text-xs">Assigned Agent</Label>
        <Select
          value={node.config.agentId || ''}
          onValueChange={(v) => v && onChange({ ...node.config, agentId: v })}
        >
          <SelectTrigger className="h-8 text-xs">
            <SelectValue placeholder="Select registered agent" />
          </SelectTrigger>
          <SelectContent>
            {agents.map((ag) => (
              <SelectItem key={ag.id} value={ag.id}>
                {ag.name} ({ag.provider} · {ag.role})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Node Instructions (frozen at publish)</Label>
        <Textarea
          rows={4}
          value={node.config.instructions ?? ''}
          onChange={(e) => onChange({ ...node.config, instructions: e.target.value })}
          className="text-xs"
        />
      </div>
      {isPropose ? (
        <div className="space-y-1.5">
          <Label className="text-xs">Max Proposal Cap (base units)</Label>
          <Input
            value={node.config.maxAmountBaseUnits ?? '50000000'}
            onChange={(e) => onChange({ ...node.config, maxAmountBaseUnits: e.target.value })}
            className="h-8 text-xs font-mono"
          />
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label className="text-xs">Output JSON Schema</Label>
          <Textarea
            rows={6}
            value={schemaText}
            onChange={(e) => {
              setSchemaText(e.target.value);
              try {
                const parsed = JSON.parse(e.target.value);
                setJsonErr('');
                onChange({ ...node.config, outputSchema: parsed });
              } catch {
                setJsonErr('Invalid JSON in outputSchema');
              }
            }}
            className="font-mono text-[11px]"
          />
          {jsonErr && <div className="text-xs text-destructive">{jsonErr}</div>}
        </div>
      )}
    </div>
  );
}

function GenericStageCConfigForm({
  node,
  contracts,
  connections,
  onChange,
}: {
  node: GraphNode;
  contracts: any[];
  connections: any[];
  onChange: (cfg: Record<string, any>) => void;
}) {
  const [showRawJson, setShowRawJson] = useState(false);
  const [cfgText, setCfgText] = useState(() => JSON.stringify(node.config ?? {}, null, 2));
  const [jsonErr, setJsonErr] = useState('');

  useEffect(() => {
    setCfgText(JSON.stringify(node.config ?? {}, null, 2));
  }, [node.id, node.config]);

  const updateField = (patch: Record<string, any>) => {
    const next = { ...(node.config ?? {}), ...patch };
    setCfgText(JSON.stringify(next, null, 2));
    onChange(next);
  };

  const selectedRev = contracts
    .flatMap((c) => c.revisions ?? [])
    .find((r: any) => r.id === node.config?.contractRevisionId);

  return (
    <div className="space-y-3">
      {node.kind === 'data.filter' && (
        <div className="space-y-2">
          <div className="space-y-1">
            <Label className="text-xs">Element Path (dot-separated)</Label>
            <Input
              value={(node.config.path ?? []).join('.')}
              onChange={(e) => updateField({ path: e.target.value.split('.').filter(Boolean) })}
              placeholder="amount"
              className="h-8 text-xs font-mono"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Operator</Label>
              <Select value={node.config.op ?? 'eq'} onValueChange={(v) => v && updateField({ op: v })}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'exists', 'contains'].map((op) => (
                    <SelectItem key={op} value={op}>{op}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Value Type</Label>
              <Select value={node.config.valueType ?? 'string'} onValueChange={(v) => v && updateField({ valueType: v })}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="string">string</SelectItem>
                  <SelectItem value="uint">uint</SelectItem>
                  <SelectItem value="boolean">boolean</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Compare Value</Label>
            <Input value={node.config.compareValue ?? ''} onChange={(e) => updateField({ compareValue: e.target.value })} className="h-8 text-xs font-mono" />
          </div>
        </div>
      )}

      {node.kind === 'logic.switch' && (
        <div className="space-y-2">
          <Label className="text-xs">Cases ({(node.config.cases ?? []).length}/8)</Label>
          {(node.config.cases ?? []).map((c: any, idx: number) => (
            <div key={c.id ?? idx} className="grid grid-cols-3 gap-1.5 items-center">
              <Input
                value={c.label}
                onChange={(e) => {
                  const cases = [...(node.config.cases ?? [])];
                  cases[idx] = { ...c, label: e.target.value };
                  updateField({ cases });
                }}
                placeholder="Label"
                className="h-7 text-xs"
              />
              <Input
                value={c.value}
                onChange={(e) => {
                  const cases = [...(node.config.cases ?? [])];
                  cases[idx] = { ...c, value: e.target.value };
                  updateField({ cases });
                }}
                placeholder="Literal value"
                className="h-7 text-xs font-mono"
              />
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  const cases = (node.config.cases ?? []).filter((_: any, i: number) => i !== idx);
                  updateField({ cases });
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
          {(node.config.cases ?? []).length < 8 && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                const cases = [...(node.config.cases ?? [])];
                const n = cases.length + 1;
                cases.push({ id: `case_${n}`, label: `Case ${n}`, value: `value_${n}` });
                updateField({ cases });
              }}
            >
              <Plus className="h-3.5 w-3.5 mr-1" /> Add Case
            </Button>
          )}
        </div>
      )}

      {node.kind === 'data.merge' && (
        <div className="space-y-1.5">
          <Label className="text-xs">Merge Mode</Label>
          <Select value={node.config.mode ?? 'wait-all'} onValueChange={(v) => v && updateField({ mode: v })}>
            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="wait-all">wait-all (parallel fan-out join)</SelectItem>
              <SelectItem value="selected-branch">selected-branch (exclusive IF/Switch join)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {node.kind === 'chain.balance' && (
        <div className="space-y-2">
          <div className="space-y-1">
            <Label className="text-xs">Asset Kind</Label>
            <Select value={node.config.assetKind ?? 'native'} onValueChange={(v) => v && updateField({ assetKind: v })}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="native">Native ETH</SelectItem>
                <SelectItem value="erc20">ERC-20 Token</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Target Address (Literal)</Label>
            <Input
              value={node.config.addressBinding?.value ?? ''}
              onChange={(e) => updateField({ addressBinding: { kind: 'literal', value: e.target.value } })}
              placeholder="0x..."
              className="h-8 text-xs font-mono"
            />
          </div>
          {node.config.assetKind === 'erc20' && (
            <div className="space-y-1">
              <Label className="text-xs">Token Address</Label>
              <Input
                value={node.config.tokenAddress ?? ''}
                onChange={(e) => updateField({ tokenAddress: e.target.value })}
                placeholder="0x..."
                className="h-8 text-xs font-mono"
              />
            </div>
          )}
        </div>
      )}

      {node.kind === 'chain.protectedPayment' && (
        <div className="space-y-2.5">
          <Alert>
            <Lock className="h-3.5 w-3.5" />
            <AlertTitle className="text-xs">Locked 6-Stage Protected Pipeline</AlertTitle>
            <AlertDescription className="text-[11px]">
              intent.prepare → agent.riskReview → approval.intent → blox.request → approval.native → chain.settle
            </AlertDescription>
          </Alert>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Action ID</Label>
              <Input value={node.config.actionId ?? 'A'} onChange={(e) => updateField({ actionId: e.target.value })} className="h-8 text-xs font-mono" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Max Cap (base units)</Label>
              <Input value={node.config.maxAmountBaseUnits ?? ''} onChange={(e) => updateField({ maxAmountBaseUnits: e.target.value })} className="h-8 text-xs font-mono" />
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Fixed Recipient (immutable)</Label>
            <Input value={node.config.recipient ?? ''} onChange={(e) => updateField({ recipient: e.target.value })} placeholder="0x..." className="h-8 text-xs font-mono" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Risk Review Prompt</Label>
            <Textarea rows={2} value={node.config.riskPrompt ?? ''} onChange={(e) => updateField({ riskPrompt: e.target.value })} className="text-xs" />
          </div>
        </div>
      )}

      {node.kind === 'notify.email' && (
        <div className="space-y-2">
          <div className="space-y-1">
            <Label className="text-xs">Email Subject</Label>
            <Input value={node.config.subject ?? ''} onChange={(e) => updateField({ subject: e.target.value })} className="h-8 text-xs" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Plain-Text Message (Literal)</Label>
            <Textarea
              rows={3}
              value={node.config.messageBinding?.value ?? ''}
              onChange={(e) => updateField({ messageBinding: { kind: 'literal', value: e.target.value } })}
              className="text-xs"
            />
          </div>
        </div>
      )}

      {(node.kind === 'chain.read' || node.kind === 'chain.simulate' || node.kind === 'trigger.blockchainEvent') &&
        contracts.length > 0 && (
          <div className="space-y-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Contract Revision (Contract Hub)</Label>
              <Select
                value={node.config.contractRevisionId || ''}
                onValueChange={(v) => v && updateField({ contractRevisionId: v })}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="Select contract revision" />
                </SelectTrigger>
                <SelectContent>
                  {contracts.map((c) => {
                    const rev = c.revisions?.[0];
                    return rev ? (
                      <SelectItem key={rev.id} value={rev.id}>
                        {c.name} (rev {rev.revision})
                      </SelectItem>
                    ) : null;
                  })}
                </SelectContent>
              </Select>
            </div>
            {selectedRev && (node.kind === 'chain.read' || node.kind === 'chain.simulate') && (
              <div className="space-y-1.5">
                <Label className="text-xs">Function Signature</Label>
                <Select
                  value={node.config.signature || ''}
                  onValueChange={(v) => v && updateField({ signature: v })}
                >
                  <SelectTrigger className="h-8 text-xs font-mono">
                    <SelectValue placeholder="Select ABI function" />
                  </SelectTrigger>
                  <SelectContent>
                    {(selectedRev.functions ?? [])
                      .filter((f: any) => node.kind !== 'chain.read' || ['view', 'pure'].includes(f.stateMutability))
                      .map((f: any) => (
                        <SelectItem key={f.signature} value={f.signature}>{f.signature}</SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {selectedRev && node.kind === 'trigger.blockchainEvent' && (
              <div className="space-y-1.5">
                <Label className="text-xs">Event Signature</Label>
                <Select
                  value={node.config.eventSignature || ''}
                  onValueChange={(v) => v && updateField({ eventSignature: v })}
                >
                  <SelectTrigger className="h-8 text-xs font-mono">
                    <SelectValue placeholder="Select ABI event" />
                  </SelectTrigger>
                  <SelectContent>
                    {(selectedRev.events ?? []).map((ev: any) => (
                      <SelectItem key={ev.signature} value={ev.signature}>{ev.signature}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        )}

      {node.kind === 'http.read' && (
        <div className="space-y-2">
          {connections.length > 0 && (
            <div className="space-y-1.5">
              <Label className="text-xs">Approved HTTP Connection</Label>
              <Select
                value={node.config.connectionId || ''}
                onValueChange={(v) => v && updateField({ connectionId: v })}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="Select HTTP connection" />
                </SelectTrigger>
                <SelectContent>
                  {connections.map((cn) => (
                    <SelectItem key={cn.id} value={cn.id}>
                      {cn.name} ({cn.origin})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1">
            <Label className="text-xs">Path</Label>
            <Input value={node.config.path ?? '/'} onChange={(e) => updateField({ path: e.target.value })} className="h-8 text-xs font-mono" />
          </div>
        </div>
      )}

      <div className="pt-1">
        <Button type="button" size="xs" variant="ghost" onClick={() => setShowRawJson((s) => !s)}>
          <Code2 className="h-3.5 w-3.5 mr-1" />
          {showRawJson ? 'Hide Advanced JSON' : 'Show Advanced JSON'}
        </Button>
      </div>
      {showRawJson && (
        <div className="space-y-1.5">
          <Label className="text-xs">Node Configuration (JSON)</Label>
          <Textarea
            rows={8}
            value={cfgText}
            onChange={(e) => {
              setCfgText(e.target.value);
              try {
                const parsed = JSON.parse(e.target.value);
                setJsonErr('');
                onChange(parsed);
              } catch {
                setJsonErr('Invalid JSON');
              }
            }}
            className="font-mono text-[11px]"
          />
          {jsonErr && <div className="text-xs text-destructive">{jsonErr}</div>}
        </div>
      )}
    </div>
  );
}

function FieldMappingForm({
  node,
  upstreamNodes,
  includeType,
  onChange,
}: {
  node: GraphNode;
  upstreamNodes: GraphNode[];
  includeType: boolean;
  onChange: (cfg: Record<string, any>) => void;
}) {
  const fields: any[] = node.config.fields ?? [];

  function updateField(idx: number, patch: Record<string, any>) {
    const next = fields.map((f, i) => (i === idx ? { ...f, ...patch } : f));
    onChange({ ...node.config, fields: next });
  }

  function addField() {
    onChange({
      ...node.config,
      fields: [
        ...fields,
        {
          targetKey: `field_${fields.length + 1}`,
          ...(includeType ? { type: 'string' } : {}),
          valueBinding: { kind: 'literal', value: '' },
        },
      ],
    });
  }

  function removeField(idx: number) {
    onChange({ ...node.config, fields: fields.filter((_, i) => i !== idx) });
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Label className="text-xs">Field Mappings ({fields.length})</Label>
        <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={addField}>
          <Plus className="mr-1 h-3 w-3" />
          Add Field
        </Button>
      </div>
      {fields.map((f, idx) => {
        const vb = f.valueBinding ?? { kind: 'literal', value: '' };
        return (
          <div key={idx} className="rounded-md border border-border p-2.5 space-y-2 bg-muted/20">
            <div className="flex items-center gap-1.5">
              <Input
                value={f.targetKey}
                onChange={(e) => updateField(idx, { targetKey: e.target.value })}
                placeholder="targetKey"
                className="h-7 text-xs font-mono"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-destructive"
                onClick={() => removeField(idx)}
              >
                <Trash2 className="h-3 w-3" />
              </Button>
            </div>
            {includeType && (
              <div className="flex gap-1.5">
                <Select value={f.type} onValueChange={(v) => v && updateField(idx, { type: v })}>
                  <SelectTrigger className="h-7 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="string">string</SelectItem>
                    <SelectItem value="uint">uint</SelectItem>
                    <SelectItem value="decimal">decimal (base units)</SelectItem>
                    <SelectItem value="address">address</SelectItem>
                    <SelectItem value="boolean">boolean</SelectItem>
                    <SelectItem value="json">json</SelectItem>
                  </SelectContent>
                </Select>
                {f.type === 'decimal' && (
                  <Input
                    type="number"
                    min={0}
                    max={36}
                    value={f.decimals ?? 6}
                    onChange={(e) => updateField(idx, { decimals: Number(e.target.value) || 6 })}
                    className="h-7 w-20 text-xs font-mono"
                    placeholder="decimals"
                  />
                )}
              </div>
            )}
            <Select
              value={vb.kind}
              onValueChange={(v) => {
                if (v === 'literal') {
                  updateField(idx, { valueBinding: { kind: 'literal', value: '' } });
                } else {
                  updateField(idx, {
                    valueBinding: {
                      kind: 'ref',
                      nodeId: upstreamNodes[0]?.id ?? '',
                      port: 'out',
                      path: ['input'],
                    },
                  });
                }
              }}
            >
              <SelectTrigger className="h-7 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="literal">Literal Value</SelectItem>
                <SelectItem value="ref">Map Upstream Output</SelectItem>
              </SelectContent>
            </Select>
            {vb.kind === 'literal' ? (
              <Input
                value={String(vb.value ?? '')}
                onChange={(e) =>
                  updateField(idx, { valueBinding: { kind: 'literal', value: e.target.value } })
                }
                placeholder="Literal value"
                className="h-7 text-xs font-mono"
              />
            ) : (
              <div className="space-y-1.5">
                <Select
                  value={vb.nodeId || ''}
                  onValueChange={(v) =>
                    v &&
                    updateField(idx, {
                      valueBinding: { ...vb, kind: 'ref', nodeId: v, port: vb.port || 'out' },
                    })
                  }
                >
                  <SelectTrigger className="h-7 text-xs font-mono">
                    <SelectValue placeholder="Select upstream node" />
                  </SelectTrigger>
                  <SelectContent>
                    {upstreamNodes.map((un) => (
                      <SelectItem key={un.id} value={un.id}>
                        {un.label} ({un.id})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  value={(vb.path ?? []).join('.')}
                  onChange={(e) =>
                    updateField(idx, {
                      valueBinding: {
                        ...vb,
                        kind: 'ref',
                        path: e.target.value.split('.').filter(Boolean),
                      },
                    })
                  }
                  placeholder="path e.g. input.message"
                  className="h-7 text-xs font-mono"
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
