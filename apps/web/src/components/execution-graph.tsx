'use client';

import '@xyflow/react/dist/style.css';
import { Background, Controls, Position, ReactFlow, type Edge, type Node } from '@xyflow/react';
import type { CompiledGraphPlan } from '@writarc/policy-ir';
import { useTheme } from 'next-themes';
import { StatusBadge } from '@/components/shared';
import type { ExecutionNode } from './execution-timeline';

export default function ExecutionGraph({ plan, runs }: { plan: CompiledGraphPlan; runs: ExecutionNode[] }) {
  const { resolvedTheme } = useTheme();
  const states = new Map(runs.map((node) => [node.nodeId, node.status]));
  const ranks = new Map<string, number>();
  const columns = new Map<number, number>();
  const definitions = new Map(plan.nodes.map((node) => [node.id, node]));
  const nodes: Node[] = plan.topologicalOrder.flatMap((id) => {
    const node = definitions.get(id);
    if (!node) return [];
    const rank = Math.max(0, ...node.dependencies.map((dependency) => (ranks.get(dependency) ?? 0) + 1));
    ranks.set(id, rank);
    const row = columns.get(rank) ?? 0;
    columns.set(rank, row + 1);
    return [{
      id,
      position: { x: rank * 220, y: row * 105 },
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      className: '!w-44 !border-border !bg-card !text-card-foreground',
      ariaLabel: `${id}, ${states.get(id) ?? 'No result'}`,
      data: { label: <div className="space-y-1"><span className="block break-all font-mono text-xs font-medium">{id}</span><StatusBadge status={states.get(id) ?? 'No result'} /></div> },
    }];
  });
  const validIds = new Set(nodes.map((node) => node.id));
  const edges: Edge[] = plan.edges.filter((edge) => validIds.has(edge.from) && validIds.has(edge.to)).map((edge) => ({
    id: edge.id, source: edge.from, target: edge.to, label: edge.fromPort === 'out' ? undefined : edge.fromPort,
  }));
  return <div className="studio-canvas h-72 border-t">
    <ReactFlow nodes={nodes} edges={edges} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}
      colorMode={resolvedTheme === 'dark' ? 'dark' : 'light'} fitView fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
      maxZoom={1.8} minZoom={0.1} zoomOnScroll={false} deleteKeyCode={null}
    >
      <Background gap={18} size={1} color="var(--canvas-dot)" /><Controls showInteractive={false} />
    </ReactFlow>
  </div>;
}
