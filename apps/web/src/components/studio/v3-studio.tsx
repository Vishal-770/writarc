'use client';

import { useOperation } from '@/lib/use-operation';
import { publicError } from '@writarc/policy-ir/transaction-message';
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
  useNodesInitialized,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  AlertCircle,
  Bot,
  Code2,
  Coins,
  Copy,
  Cpu,
  FileCode2,
  Filter,
  FlaskConical,
  GitBranch,
  Globe,
  Layers,
  Lock,
  Mail,
  Merge,
  OctagonX,
  Pin,
  Play,
  Plus,
  Search,
  Shield,
  SlidersHorizontal,
  Timer,
  Trash2,
  Wallet,
  Workflow as WorkflowIcon,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { useTheme } from 'next-themes';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { StudioToolbar } from './studio-toolbar';
import { NodeContextMenu } from './node-context-menu';
import type { GraphNode, GraphV3 } from './studio-types';
import { AgentTaskConfigForm, FieldMappingForm, FlowStopConfigForm, FlowWaitConfigForm, LogicIfConfigForm, ManualTriggerConfigForm, RegistryNodeConfigForm } from './node-config-forms';
import { graphNodeSchema, graphSchema, type NodeDefinition } from '@writarc/policy-ir';


function getCategoryStyle(category?: string) {
  switch (category) {
    case 'Trigger':
      return { border: 'border-l-warning', icon: Zap, badge: 'text-warning' };
    case 'Agent':
      return { border: 'border-l-primary', icon: Bot, badge: 'text-primary-text' };
    case 'Data':
      return { border: 'border-l-information', icon: SlidersHorizontal, badge: 'text-information' };
    case 'Logic':
      return { border: 'border-l-input', icon: GitBranch, badge: 'text-muted-foreground' };
    case 'External data':
      return { border: 'border-l-information', icon: Globe, badge: 'text-information' };
    case 'Blockchain':
      return { border: 'border-l-primary', icon: FileCode2, badge: 'text-success' };
    case 'Protected':
      return { border: 'border-l-primary', icon: Shield, badge: 'text-primary-text' };
    case 'Notifications':
      return { border: 'border-l-input', icon: Mail, badge: 'text-muted-foreground' };
    default:
      return { border: 'border-l-primary', icon: WorkflowIcon, badge: 'text-primary-text' };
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
    onInspect: () => void;
    onDuplicate: () => void;
    onDelete: () => void;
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
    <NodeContextMenu trigger={d.node.kind.startsWith('trigger.')} onInspect={d.onInspect} onDuplicate={d.onDuplicate} onDelete={d.onDelete}>
    <div
      className={`w-[230px] rounded-md border border-l-4 ${style.border} bg-card px-3 py-2.5 text-card-foreground transition-colors ${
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
          <span className="truncate text-xs font-semibold">{d.node.label}</span>
        </div>
        {d.runStatus && <StatusBadge status={d.runStatus} />}
      </div>

      <div className="mt-1 truncate text-xs text-muted-foreground">{d.hasError ? 'Needs configuration' : getNodeSummary(d.node)}</div>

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
    </NodeContextMenu>
  );
}

const V3_NODE_TYPES = { v3Node: V3NodeCard };
const draftGraphSchema = graphSchema.extend({ nodes: graphNodeSchema.array().max(64) });

type CanvasLayout = Record<string, { x: number; y: number }>;
type EditorSnapshot = { graph: GraphV3; layout: CanvasLayout };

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
  const canvasRef = useRef<HTMLElement>(null);
  const nodesInitialized = useNodesInitialized();
  const [wf, setWf] = useState<any>(initialWorkflow);
  const [registry, setRegistry] = useState<NodeDefinition[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [contracts, setContracts] = useState<any[]>([]);
  const [connections, setConnections] = useState<any[]>([]);
  const [wallets, setWallets] = useState<any[]>([]);
  const [graph, setGraph] = useState<GraphV3>(() => initialWorkflow.draftSource as GraphV3);
  const [layout, setLayout] = useState<Record<string, { x: number; y: number }>>(
    () => (initialWorkflow.layout as Record<string, { x: number; y: number }>) ?? {}
  );
  const [dirty, setDirty] = useState(false);
  const [undoStack, setUndoStack] = useState<EditorSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<EditorSnapshot[]>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string>(
    () => (initialWorkflow.draftSource as GraphV3)?.nodes?.[0]?.id ?? ''
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [compileRes, setCompileRes] = useState<any>(null);
  const [activations, setActivations] = useState<any[]>([]);
  const [latestRun, setLatestRun] = useState<any>(null);
  const [history, setHistory] = useState<{ id: string; status: string; mode: string; createdAt: string }[]>();
  const [runError, setRunError] = useState('');
  const [runSubmitError, setRunSubmitError] = useState('');

  // Shadcn Sheet & Dialog states
  const [librarySheetOpen, setLibrarySheetOpen] = useState(false);
  const [desktopPanels, setDesktopPanels] = useState(false);
  const [libraryDocked, setLibraryDocked] = useState(true);
  const [inspectorDocked, setInspectorDocked] = useState(false);
  const [inspectorSheetOpen, setInspectorSheetOpen] = useState(false);
  const [artifactsSheetOpen, setArtifactsSheetOpen] = useState(false);
  const [runSheetOpen, setRunSheetOpen] = useState(false);
  const [runDialogOpen, setRunDialogOpen] = useState(false);
  const [runInputText, setRunInputText] = useState('{}');
  const [runMode, setRunMode] = useState<'LIVE' | 'TEST'>('LIVE');
  const [runIdempKey, setRunIdempKey] = useState(() => `manual-${Date.now()}`);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const { busy, begin, end } = useOperation();
  const [actionError, setActionError] = useState('');
  const [metaError, setMetaError] = useState('');
  const [pinnedOutputs, setPinnedOutputs] = useState<Record<string, any>>({});
  const [testNodeResult, setTestNodeResult] = useState<Record<string, any>>({});
  const [financialDialogOpen, setFinancialDialogOpen] = useState(false);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [selectedProposerId, setSelectedProposerId] = useState('');
  const [selectedRiskId, setSelectedRiskId] = useState('');

  const effectiveAccountId =
    selectedAccountId ||
    (accounts.find((a) => a.address?.toLowerCase() === String(graph.financial?.account ?? '').toLowerCase())?.id ?? '');
  const effectiveProposerId =
    selectedProposerId ||
    (agents.find(
      (a) =>
        a.lifecycle !== 'DISABLED' &&
        a.intentAddress?.toLowerCase() === String(graph.financial?.proposer ?? '').toLowerCase()
    )?.id ?? '');
  const effectiveRiskId =
    selectedRiskId ||
    (agents.find(
      (a) =>
        a.lifecycle !== 'DISABLED' &&
        a.intentAddress?.toLowerCase() === String(graph.financial?.riskReviewer ?? '').toLowerCase() &&
        a.id !== effectiveProposerId
    )?.id ?? '');

  const [rfNodes, setRfNodes, onRfNodesChange] = useNodesState<Node>([]);
  const [rfEdges, setRfEdges, onRfEdgesChange] = useEdgesState<Edge>([]);

  const pushHistory = useCallback(() => {
    const snapshot = { graph, layout };
    setUndoStack((previous) => [...previous.slice(-49), snapshot]);
    setRedoStack([]);
  }, [graph, layout]);

  const updateGraph = useCallback((updater: (previous: GraphV3) => GraphV3, recordHistory = true) => {
    if (recordHistory) pushHistory();
    setGraph(updater);
    setDirty(true);
  }, [pushHistory]);

  const loadMeta = useCallback(async () => {
    setMetaError('');
    try {
      const [regRes, actRes, agRes, ctRes, cnRes, acctRes, walRes] = await Promise.all([
        apiFetch('/node-registry'),
        apiFetch(`/activations?workspaceId=${wf.workspaceId}&workflowId=${workflowId}`),
        apiFetch(`/agents?workspaceId=${wf.workspaceId}`),
        apiFetch(`/contracts?workspaceId=${wf.workspaceId}`),
        apiFetch(`/connections?workspaceId=${wf.workspaceId}`),
        apiFetch(`/accounts?workspaceId=${wf.workspaceId}`),
        apiFetch(`/wallets?workspaceId=${wf.workspaceId}`).catch(() => ({ wallets: [] })),
      ]);
      setRegistry(regRes.nodes ?? []);
      setActivations(actRes.activations ?? []);
      setAgents(agRes.agents ?? []);
      setContracts(ctRes.contracts ?? []);
      setConnections(cnRes.connections ?? []);
      setAccounts(acctRes.accounts ?? []);
      setWallets(walRes.wallets ?? []);
    } catch (cause) {
      setMetaError(cause instanceof Error ? cause.message : 'Unable to load editor resources.');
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
    const media = window.matchMedia('(min-width: 1280px)');
    const update = () => setDesktopPanels(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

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
          onInspect: () => {
            setSelectedNodeId(n.id);
            if (desktopPanels) setInspectorDocked(true);
            else setInspectorSheetOpen(true);
          },
          onDuplicate: () => duplicateNode(n.id),
          onDelete: () => setDeleteTargetId(n.id),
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
              ? { stroke: 'var(--success)', strokeWidth: 2 }
              : es?.state === 'INACTIVE'
                ? { stroke: 'var(--muted-foreground)', strokeDasharray: '4 4' }
                : undefined,
        };
      })
    );
  }, [graph, layout, registry, selectedNodeId, compileRes, latestRun, desktopPanels, setRfNodes, setRfEdges]);

  useEffect(() => {
    if (!nodesInitialized || !canvasRef.current) return;
    const canvas = canvasRef.current;
    let lastWidth = -1;
    let lastHeight = -1;
    let frame = 0;

    function fitOnResize() {
      const { clientWidth, clientHeight } = canvas;
      if (!clientWidth || !clientHeight || (lastWidth === clientWidth && lastHeight === clientHeight)) return;
      lastWidth = clientWidth;
      lastHeight = clientHeight;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { void fitView({ padding: 0.18, maxZoom: 1 }); });
    }

    const observer = new ResizeObserver(fitOnResize);
    observer.observe(canvas);
    fitOnResize();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [fitView, nodesInitialized]);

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

  function addNodeAtPosition(def: NodeDefinition, pos?: { x: number; y: number }, config?: GraphNode['config']) {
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
      config: {
        ...(def.defaultConfig && typeof def.defaultConfig === 'object' && !Array.isArray(def.defaultConfig) ? structuredClone(def.defaultConfig) : {}),
        ...config,
      },
      bindings: {},
      settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
    };
    const nextPos = pos ?? { x: 80 + graph.nodes.length * 280, y: 140 };
    setLayout((prev) => ({ ...prev, [id]: nextPos }));
    updateGraph((prev) => ({ ...prev, nodes: [...prev.nodes, newNode] }));
    setSelectedNodeId(id);
    setInspectorDocked(true);
    setLibrarySheetOpen(false);
  }

  const handledContract = useRef(false);
  useEffect(() => {
    if (handledContract.current || !registry.length) return;
    const url = new URL(window.location.href);
    const revisionId = url.searchParams.get('contract');
    const kind = url.searchParams.get('node');
    const signature = url.searchParams.get('signature');
    if (!revisionId || !kind || !signature || !['chain.read', 'chain.simulate', 'trigger.blockchainEvent'].includes(kind)) return;
    handledContract.current = true;
    const revision = contracts.flatMap((contract) => contract.revisions ?? []).find((entry) => entry.id === revisionId);
    const definition = registry.find((entry) => entry.kind === kind && entry.implemented);
    const event = kind === 'trigger.blockchainEvent';
    const item = (event ? revision?.events : revision?.functions)?.find((entry: { signature: string }) => entry.signature === signature);
    if (!item || !definition || (kind === 'chain.read' && !['view', 'pure'].includes(item.stateMutability))) {
      setActionError('This contract revision or operation is unavailable in the workflow workspace.');
      return;
    }
    url.searchParams.delete('contract');
    url.searchParams.delete('node');
    url.searchParams.delete('signature');
    window.history.replaceState(null, '', url);
    addNodeAtPosition(definition, undefined, { contractRevisionId: revisionId, ...(event ? { eventSignature: signature } : { signature }) });
    if (!desktopPanels) setInspectorSheetOpen(true);
  });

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
    if (!begin()) return;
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
      if (node.kind === 'chain.simulate' && res.outcome?.output?.success === false) {
        toast.error(publicError(res.outcome.output.revert ?? 'Simulation reverted.'));
      } else if (res.outcome?.state === 'succeeded') {
        toast.success('Node test succeeded (PREVIEW ONLY)');
      } else {
        toast.error(publicError(res.outcome?.message || 'Node test failed'));
      }
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      end();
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
      const imported = draftGraphSchema.safeParse(parsed?.source ?? parsed);
      if (!imported.success) {
        const issue = imported.error.issues[0];
        throw new Error(`Invalid workflow export: ${issue.path.join('.')} ${issue.message}`);
      }
      updateGraph(() => imported.data as GraphV3);
      if (parsed.layout && typeof parsed.layout === 'object') {
        setLayout(parsed.layout);
      }
      toast.success('Imported workflow JSON into draft');
    } catch (e: any) {
      toast.error(e.message || 'Invalid JSON file');
    }
  }

  function handleUndo() {
    if (busy || undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [...r, { graph, layout }]);
    setGraph(prev.graph);
    setLayout(prev.layout);
    setDirty(true);
  }

  function handleRedo() {
    if (busy || redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((s) => [...s, { graph, layout }]);
    setGraph(next.graph);
    setLayout(next.layout);
    setDirty(true);
  }

  async function persistDraft(): Promise<any | null> {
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
    }
  }

  async function saveDraft() {
    if (!begin()) return;
    try {
      return await persistDraft();
    } finally {
      end();
    }
  }

  async function compileDraft() {
    if (!begin()) return;
    try {
      if (dirty) {
        const saved = await persistDraft();
        if (!saved) return;
      }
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
      end();
    }
  }

  async function publishVersion() {
    if (!begin()) return;
    try {
      let rev = wf.draftRevision;
      if (dirty) {
        const saved = await persistDraft();
        if (!saved) return;
        rev = saved.draftRevision;
      }
      const res = await apiFetch(`/workflows/${workflowId}/publish`, {
        method: 'POST',
        body: JSON.stringify({
          expectedRevision: rev,
          ...(graph.financial && effectiveAccountId
            ? {
                accountId: effectiveAccountId,
                proposerAgentId: effectiveProposerId,
                riskAgentId: effectiveRiskId,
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
      end();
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
    const depId =
      latestVer.deployments?.find((d: any) => d.state === 'ACTIVE')?.id ??
      latestVer.deployments?.[0]?.id;
    const created = await apiFetch('/activations', {
      method: 'POST',
      body: JSON.stringify({
        versionId: latestVer.id,
        ...(depId ? { deploymentId: depId } : {}),
        enabled: true,
      }),
    });
    await loadMeta();
    toast.success(`Activated v${latestVer.versionNo}`);
    return created.activation;
  }

  function openRunDialog(mode: 'TEST' | 'LIVE') {
    setRunMode(mode);
    setRunSubmitError('');
    const trig = graph.nodes.find((n) => n.kind === 'trigger.manual');
    const defInput = trig?.config?.defaultInput ?? {};
    setRunInputText(JSON.stringify(defInput, null, 2));
    setRunIdempKey(`manual-${Date.now()}`);
    setRunDialogOpen(true);
  }

  async function executeManualRun() {
    if (busy) return;
    setRunSubmitError('');
    if (!begin()) return;
    try {
      const parsedInput = JSON.parse(runInputText);
      const act = await ensureActivation();
      if (!act) return;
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
      void openHistory();
    } catch (e: any) {
      setRunSubmitError(e.message);
    } finally {
      end();
    }
  }

  async function activateVersion() {
    if (busy) return;
    if (!begin()) return;
    setActionError('');
    try {
      await ensureActivation();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : 'Unable to activate workflow.');
    } finally {
      end();
    }
  }

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role=dialog]')) return;
      if (event.metaKey || event.ctrlKey) {
        if (event.key.toLowerCase() === 'z') {
          event.preventDefault();
          if (event.shiftKey) handleRedo();
          else handleUndo();
        }
        if (event.key.toLowerCase() === 's') {
          event.preventDefault();
          if (!busy && dirty) void saveDraft();
        }
      }
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  });

  const latestVersion = wf.versions?.[0];

  async function openHistory() {
    setRunSheetOpen(true);
    setRunError('');
    setHistory(undefined);
    try {
      const result = await apiFetch(`/runs?workspaceId=${encodeURIComponent(wf.workspaceId)}&workflowId=${encodeURIComponent(workflowId)}`);
      setHistory(result.runs ?? []);
    } catch (cause) {
      setRunError(cause instanceof Error ? cause.message : 'Unable to load execution history.');
    }
  }

  async function inspectRun(id: string) {
    setRunError('');
    try {
      const result = await apiFetch(`/runs/${id}`);
      setLatestRun(result.run);
    } catch (cause) {
      setRunError(cause instanceof Error ? cause.message : 'Unable to load the execution.');
    }
  }
  const latestActivation = activations.find((a) => a.versionId === latestVersion?.id);

  const groupedRegistry = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? registry.filter(
          (n) =>
            n.title.toLowerCase().includes(q) ||
            n.kind.toLowerCase().includes(q) ||
            n.description.toLowerCase().includes(q) ||
            n.category.toLowerCase().includes(q)
        )
      : registry;
    const groups = new Map<string, NodeDefinition[]>();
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
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-muted/20">
      <div className="shrink-0 p-3 border-b border-border space-y-2">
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
      <div role="region" aria-label="Available nodes" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2.5">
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
                    <div className="mt-1 line-clamp-2 text-xs leading-4 text-muted-foreground">
                      {def.implemented ? def.description : "Unavailable"}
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
      </div>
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

      <ScrollArea className="min-h-0 flex-1 p-3.5">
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
                    aria-label="Test node" title="Test node"
                    onClick={() => handleTestNode(selectedNode)}
                    disabled={busy}
                  >
                    <FlaskConical className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Duplicate node" title="Duplicate node"
                    onClick={() => duplicateNode(selectedNode.id)}
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                    aria-label="Delete node" title="Delete node"
                    onClick={() => setDeleteTargetId(selectedNode.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <Separator />

              <div className="space-y-1.5">
                <Label htmlFor="studio-node-label" className="text-xs">Node label</Label>
                <Input id="studio-node-label"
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
                <RegistryNodeConfigForm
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
                {testNodeResult[selectedNode.id].state === 'failed' ? publicError(testNodeResult[selectedNode.id].message) : JSON.stringify(testNodeResult[selectedNode.id], null, 2)}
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
                    {publicError((selectedNodeRun.nodeAttempts ?? []).slice(-1)[0]?.errorMessage ?? 'Node execution failed')}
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
                <div className="flex items-center gap-1.5 text-success font-medium">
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
    <main className="flex h-dvh w-full min-w-0 flex-col overflow-hidden bg-background">
      <StudioToolbar name={graph.name || wf.name} revision={wf.draftRevision} dirty={dirty} busy={busy}
        canUndo={undoStack.length > 0} canRedo={redoStack.length > 0}
        libraryOpen={desktopPanels ? libraryDocked : librarySheetOpen}
        inspectorOpen={desktopPanels ? inspectorDocked : inspectorSheetOpen}
        canRun={Boolean(latestVersion)} active={Boolean(latestActivation?.enabled)}
        deploymentId={latestVersion?.deployments?.[0]?.id} runId={latestRun?.id}
        onUndo={handleUndo} onRedo={handleRedo} onSave={saveDraft} onCompile={compileDraft}
        onPublish={publishVersion} onActivate={activateVersion} onRun={openRunDialog}
        onLibrary={() => desktopPanels ? setLibraryDocked(!libraryDocked) : setLibrarySheetOpen(true)}
        onInspector={() => desktopPanels ? setInspectorDocked(!inspectorDocked) : setInspectorSheetOpen(true)}
        onPolicy={() => setFinancialDialogOpen(true)} onArtifacts={() => setArtifactsSheetOpen(true)}
        onExecution={openHistory} onExport={handleExportJson} onImport={handleImportJson}
      />
      {(metaError || actionError) && <Alert variant="destructive" className="rounded-none border-x-0 border-t-0">
        <AlertDescription>{actionError || metaError}
          {metaError && <Button size="xs" variant="outline" onClick={loadMeta}>Retry loading editor resources</Button>}
          {actionError && <Button size="xs" variant="outline" onClick={() => setActionError('')}>Dismiss</Button>}
        </AlertDescription>
      </Alert>}
      <div className="flex min-h-0 flex-1">
        {desktopPanels && libraryDocked && <aside aria-label="Node library" className="min-h-0 w-56 shrink-0 overflow-hidden border-r bg-card">{nodeLibraryBody}</aside>}
        <section ref={canvasRef} aria-label="Workflow canvas" className="studio-canvas relative min-h-0 min-w-0 flex-1"
          onDrop={onDrop} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; }}
        >
          {graph.nodes.length === 0 && <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center p-4">
            <div className="pointer-events-auto max-w-sm rounded-lg border bg-card p-5 text-center">
              <h2 className="text-sm font-semibold">Build your workflow</h2>
              <p className="mt-1 text-sm text-muted-foreground">Start with a trigger, then connect the steps that follow.</p>
              <Button size="sm" className="mt-3" onClick={() => desktopPanels ? setLibraryDocked(true) : setLibrarySheetOpen(true)}><Plus />Add a node</Button>
            </div>
          </div>}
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
          if (desktopPanels) setInspectorDocked(true);
          else setInspectorSheetOpen(true);
        }}
        onNodeDragStop={(_e, node) => {
          pushHistory();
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
        deleteKeyCode={['Backspace', 'Delete']}
        onBeforeDelete={async ({ nodes }) => {
          if (busy) return false;
          if (!nodes.length) return true;
          setDeleteTargetId(nodes[0].id);
          return false;
        }}
        minZoom={0.15}
      >
        <Controls position="bottom-left" showInteractive={false} />
        <MiniMap position="bottom-right" className="hidden sm:block" pannable zoomable />
        <Background gap={20} size={1} color="var(--canvas-dot)" />

        <Panel position="bottom-center">
          <div className="rounded-md border bg-card px-2.5 py-1 text-xs tabular-nums text-muted-foreground">{graph.nodes.length} nodes · {graph.edges.length} connections</div>
        </Panel>
      </ReactFlow>
        </section>
        {desktopPanels && inspectorDocked && <aside aria-label="Node inspector" className="min-h-0 w-[23rem] shrink-0 overflow-hidden border-l bg-card">{inspectorBody}</aside>}
      </div>

      {/* Left Node Library Sheet */}
      <Sheet open={!desktopPanels && librarySheetOpen} onOpenChange={setLibrarySheetOpen}>
        <SheetContent side="left" className="max-w-96 p-0 data-[side=left]:w-full">
          <SheetHeader className="sr-only">
            <SheetTitle>Node Library</SheetTitle>
            <SheetDescription>Add nodes to your V3 workflow canvas</SheetDescription>
          </SheetHeader>
          {nodeLibraryBody}
        </SheetContent>
      </Sheet>

      {/* Right Node Inspector Sheet */}
      <Sheet open={!desktopPanels && inspectorSheetOpen} onOpenChange={setInspectorSheetOpen}>
        <SheetContent side="right" className="w-full p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[440px]">
          <SheetHeader className="sr-only">
            <SheetTitle>Node Inspector</SheetTitle>
            <SheetDescription>Configure selected node parameters and bindings</SheetDescription>
          </SheetHeader>
          {inspectorBody}
        </SheetContent>
      </Sheet>

      {/* Compiler & Artifacts Sheet */}
      <Sheet open={artifactsSheetOpen} onOpenChange={setArtifactsSheetOpen}>
        <SheetContent side="right" className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>Compiler Artifacts &amp; Diagnostics</SheetTitle>
            <SheetDescription>
              Deterministic V3 compilation output, graph/plan hashes, and explain report.
            </SheetDescription>
          </SheetHeader>
          <ScrollArea className="min-h-0 flex-1 px-4 pb-4">
            {!compileRes ? (
              <div className="text-xs text-muted-foreground py-8 text-center">
                Compile the draft to see its hashes, execution plan, and diagnostics.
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
                {compileRes.value.financialPolicyHash && <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-1"><span className="text-muted-foreground">Policy hash</span><span className="flex items-center gap-1 font-mono">{shortHex(compileRes.value.financialPolicyHash)}<CopyButton value={compileRes.value.financialPolicyHash} /></span></div>}
                <div className="space-y-1">
                  <h3 className="text-sm font-medium">Compiler report</h3>
                  <pre className="rounded bg-muted p-3 break-all font-mono text-[11px] whitespace-pre-wrap">
                    {compileRes.value.explainReport}
                  </pre>
                </div>
                {[
                  ['Execution plan', compileRes.value.executionPlan],
                  ['Financial constraints', compileRes.value.financialPolicy],
                  ['Bloxchain roles, guards, and dependency masks', compileRes.value.financialManifest],
                ].filter(([, value]) => value != null).map(([label, value]) => <details key={String(label)} className="min-w-0 rounded-md border">
                  <summary className="cursor-pointer p-2.5 text-sm font-medium">{label}</summary>
                  <div className="border-t bg-muted">
                    <div className="flex justify-end p-1"><CopyButton value={JSON.stringify(value, null, 2)} /></div>
                    <pre className="max-h-96 max-w-full overflow-auto p-3 font-mono text-xs">{JSON.stringify(value, null, 2)}</pre>
                  </div>
                </details>)}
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
        <SheetContent side="right" className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              Execution history
            </SheetTitle>
            <SheetDescription>
              Live node-by-node execution timeline and structured outputs.
            </SheetDescription>
          </SheetHeader>
          <ScrollArea className="min-h-0 flex-1 px-4 pb-4">
            <div className="space-y-4">
              {runError && <Alert variant="destructive"><AlertDescription>{runError}<Button size="xs" variant="outline" onClick={openHistory}>Retry</Button></AlertDescription></Alert>}
              {history?.length ? <ul className="divide-y rounded-md border">
                {history.map((run) => <li key={run.id}>
                  <button type="button" aria-pressed={latestRun?.id === run.id} onClick={() => inspectRun(run.id)}
                    className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-muted aria-pressed:bg-accent">
                    <span className="font-mono">{shortHex(run.id)}</span><span>{run.mode}</span>
                    <time dateTime={run.createdAt}>{new Date(run.createdAt).toLocaleString()}</time><StatusBadge status={run.status} />
                  </button>
                </li>)}
              </ul> : !runError && <p className="text-sm text-muted-foreground" role="status">{history ? 'No executions yet.' : 'Loading executions…'}</p>}
              {latestRun && <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 border-b pb-2 text-sm font-medium"><span>Run <span className="font-mono">{shortHex(latestRun.id)}</span></span><StatusBadge status={latestRun.status} /></div>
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
                      {publicError(latestRun.error)}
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
              </div>}
            </div>
          </ScrollArea>
        </SheetContent>
      </Sheet>

      {/* Financial Governance Header & Guard Inspector Dialog */}
      <Dialog open={financialDialogOpen} onOpenChange={setFinancialDialogOpen}>
        <DialogContent className="w-[95vw] max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Financial Governance Header (FINANCIAL_V1)</DialogTitle>
            <DialogDescription>
              Configure immutable on-chain WorkflowVault actors, token, global cap, and expiry for workflows containing Protected Payment nodes.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs">Governed Account (A)</Label>
                <Select
                  value={effectiveAccountId}
                  onValueChange={(v) => {
                    if (!v) return;
                    setSelectedAccountId(v);
                    const acct = accounts.find((a) => a.id === v);
                    if (acct) {
                      updateGraph((prev) => ({
                        ...prev,
                        financial: {
                          ...(prev.financial ?? {
                            token: '',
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
                  <SelectTrigger className="h-8 w-full min-w-0 text-xs"><SelectValue placeholder="Select BasicAccount" /></SelectTrigger>
                  <SelectContent>
                    {accounts.map((a) => (
                      <SelectItem key={a.id} value={a.id}>{shortHex(a.address)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1.5">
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
                  <SelectTrigger className="h-8 w-full min-w-0 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="eoa">EOA Signer</SelectItem>
                    <SelectItem value="threshold-ecdsa-2of2">2-of-2 DKLs23 MPC</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs">Proposer Agent (P)</Label>
                <Select
                  value={effectiveProposerId}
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
                  <SelectTrigger className="h-8 w-full min-w-0 text-xs"><SelectValue placeholder="Select Proposer Agent" /></SelectTrigger>
                  <SelectContent>
                    {agents.filter((a) => a.lifecycle !== 'DISABLED' && Boolean(a.intentAddress) && a.id !== selectedRiskId).map((a) => (
                      <SelectItem key={a.id} value={a.id}>{a.name} · {a.role} ({shortHex(a.intentAddress)})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs">Risk Reviewer Agent (R)</Label>
                <Select
                  value={effectiveRiskId}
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
                  <SelectTrigger className="h-8 w-full min-w-0 text-xs"><SelectValue placeholder="Select Risk Reviewer Agent" /></SelectTrigger>
                  <SelectContent>
                    {agents.filter((a) => a.lifecycle !== 'DISABLED' && Boolean(a.intentAddress) && a.id !== selectedProposerId).map((a) => (
                      <SelectItem key={a.id} value={a.id}>{a.name} · {a.role} ({shortHex(a.intentAddress)})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  value={graph.financial?.riskReviewer ?? ''}
                  onChange={(e) =>
                    updateGraph((prev) => ({
                      ...prev,
                      financial: { ...(prev.financial ?? {}), riskReviewer: e.target.value },
                    }))
                  }
                  placeholder="0x... (risk reviewer address)"
                  className="h-8 w-full text-xs font-mono"
                />
              </div>
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label className="text-xs">Human Approver Address (H)</Label>
              {wallets.filter((w) => w.status === 'VERIFIED').length > 0 && (
                <Select
                  value={wallets.find((w) => w.address?.toLowerCase() === String(graph.financial?.humanApprover ?? '').toLowerCase())?.address ?? ''}
                  onValueChange={(v) => {
                    if (!v) return;
                    updateGraph((prev) => ({
                      ...prev,
                      financial: { ...(prev.financial ?? {}), humanApprover: v },
                    }));
                  }}
                >
                  <SelectTrigger className="h-8 w-full min-w-0 text-xs"><SelectValue placeholder="Select verified workspace wallet" /></SelectTrigger>
                  <SelectContent>
                    {wallets.filter((w) => w.status === 'VERIFIED').map((w) => (
                      <SelectItem key={w.id} value={w.address}>
                        {w.label} · {w.purpose} ({shortHex(w.address)})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Input
                value={graph.financial?.humanApprover ?? ''}
                onChange={(e) =>
                  updateGraph((prev) => ({
                    ...prev,
                    financial: { ...(prev.financial ?? {}), humanApprover: e.target.value },
                  }))
                }
                placeholder="0x... (verified human approver)"
                className="h-8 w-full text-xs font-mono"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs">Token Address (ERC-20)</Label>
                {contracts.some((c) => (c.revisions?.length ?? 0) > 0) && (
                  <Select
                    value={
                      contracts
                        .flatMap((c) => (c.revisions ?? []).map((r: any) => ({ ...r, contractName: c.name })))
                        .find((r) => r.address?.toLowerCase() === String(graph.financial?.token ?? '').toLowerCase())?.address ?? ''
                    }
                    onValueChange={(v) => {
                      if (!v) return;
                      updateGraph((prev) => ({
                        ...prev,
                        financial: { ...(prev.financial ?? {}), token: v },
                      }));
                    }}
                  >
                    <SelectTrigger className="h-8 w-full min-w-0 text-xs"><SelectValue placeholder="Select imported contract" /></SelectTrigger>
                    <SelectContent>
                      {contracts.flatMap((c) =>
                        (c.revisions ?? []).map((r: any) => (
                          <SelectItem key={r.id} value={r.address}>
                            {c.name} ({shortHex(r.address)})
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                )}
                <Input
                  value={graph.financial?.token ?? ''}
                  placeholder="0x... (ERC-20 token address)"
                  onChange={(e) =>
                    updateGraph((prev) => ({
                      ...prev,
                      financial: { ...(prev.financial ?? {}), token: e.target.value },
                    }))
                  }
                  className="h-8 w-full text-xs font-mono"
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label className="text-xs">Global Cap (base units)</Label>
                <Input
                  value={graph.financial?.globalCapBaseUnits ?? '50000000'}
                  onChange={(e) =>
                    updateGraph((prev) => ({
                      ...prev,
                      financial: { ...(prev.financial ?? {}), globalCapBaseUnits: e.target.value },
                    }))
                  }
                  className="h-8 w-full text-xs font-mono"
                />
              </div>
            </div>
            {latestVersion?.deployments?.[0] && (
              <div className="rounded border p-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-all">Latest Deployment: {shortHex(latestVersion.deployments[0].id)} ({latestVersion.deployments[0].state})</span>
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
              Run the published version with the trigger input below.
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
                  <SelectItem value="LIVE">Live execution</SelectItem>
                  <SelectItem value="TEST">Test execution</SelectItem>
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
          {runSubmitError && <Alert variant="destructive"><AlertDescription>{runSubmitError}</AlertDescription></Alert>}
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
    </main>
  );
}
