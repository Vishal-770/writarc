import { publicError } from '@writarc/policy-ir/transaction-message';
import { CopyButton, StatusBadge } from '@/components/shared';
import { dateTime } from '@/lib/workspace-resources';

type Attempt = {
  attemptNo: number; status: string; inputData: unknown; outputData: unknown;
  errorCode?: string; errorMessage?: string; startedAt: string; endedAt?: string;
};

export type ExecutionNode = {
  id: string; nodeId: string; kind: string; status: string; attempts: number; errorCode?: string;
  startedAt?: string; endedAt?: string; inputRef?: unknown; outputRef?: unknown; nodeAttempts?: Attempt[];
};

export function ExecutionPayload({ title, value }: { title: string; value: unknown }) {
  if (value == null) return null;
  const json = JSON.stringify(value, null, 2);
  return <details className="min-w-0 rounded-md border bg-card">
    <summary className="cursor-pointer px-3 py-2 text-sm font-medium">{title}</summary>
    <div className="border-t bg-muted">
      <div className="flex justify-end pr-2 pt-1"><CopyButton value={json} /></div>
      <pre className="max-h-64 overflow-auto px-3 pb-3 font-mono text-xs">{json}</pre>
    </div>
  </details>;
}

export function ExecutionTimeline({ nodes }: { nodes: ExecutionNode[] }) {
  if (nodes.length === 0) return <p className="rounded-md border bg-card p-3 text-sm text-muted-foreground">No node results yet.</p>;
  const sorted = [...nodes].sort((a, b) => (a.startedAt ?? '').localeCompare(b.startedAt ?? ''));
  return <ol className="divide-y rounded-md border bg-card">
    {sorted.map((node) => <li key={node.id}>
      <details>
        <summary className="cursor-pointer px-3 py-2.5">
          <span className="ml-1 inline-flex max-w-[92%] flex-wrap items-center gap-x-2 gap-y-1 align-middle">
            <span className="break-all font-mono text-xs font-medium">{node.nodeId}</span>
            <StatusBadge status={node.status} />
            {node.startedAt && <time className="text-xs text-muted-foreground" dateTime={node.startedAt}>{dateTime.format(new Date(node.startedAt))}</time>}
            <span className="text-xs text-muted-foreground">{node.attempts} {node.attempts === 1 ? 'attempt' : 'attempts'}</span>
          </span>
        </summary>
        <div className="space-y-2 px-3 pb-3">
          <p className="break-all font-mono text-xs text-muted-foreground">{node.kind}</p>
          {node.errorCode && <p className="break-words text-sm text-destructive">{publicError(node.errorCode)}</p>}
          <ExecutionPayload title="Input" value={node.inputRef} />
          <ExecutionPayload title="Output" value={node.outputRef} />
          {node.nodeAttempts?.map((attempt) => <details className="rounded-md border p-2.5" key={attempt.attemptNo}>
            <summary className="cursor-pointer text-xs font-medium">Attempt {attempt.attemptNo} <StatusBadge status={attempt.status} /></summary>
            <div className="mt-2 space-y-2">
              {attempt.errorMessage && <p className="break-words text-sm text-destructive">{publicError(attempt.errorMessage)}</p>}
              <ExecutionPayload title="Attempt input" value={attempt.inputData} />
              <ExecutionPayload title="Attempt output" value={attempt.outputData} />
            </div>
          </details>)}
        </div>
      </details>
    </li>)}
  </ol>;
}
