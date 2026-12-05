export type GraphNode = {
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

export type GraphV3 = {
  schemaVersion: 3;
  name: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  financial?: Record<string, any>;
};
