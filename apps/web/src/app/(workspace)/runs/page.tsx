'use client';

import { useOperation } from '@/lib/use-operation';
import { Activity, ArrowUpRight, Ban, Loader2, RefreshCw, Search } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useWorkspace } from '@/components/app-shell';
import { CopyButton, EmptyState, PageHeader, PageSkeleton, StatusBadge, shortHex } from '@/components/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { dateTime, runWorkflow, type RunSummary } from '@/lib/workspace-resources';

type Execution = RunSummary & { triggerKind: string; mode: string };
const statuses = ['ALL', 'QUEUED', 'RUNNING', 'WAITING', 'ACTIVE', 'COMPLETED', 'FAILED', 'STOPPED', 'CANCELLED'];

export default function RunsListPage() {
  const { workspace } = useWorkspace();
  const [runs, setRuns] = useState<Execution[]>([]);
  const [status, setStatus] = useState('ALL');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('new');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cancelRun, setCancelRun] = useState<Execution>();
  const [cancelError, setCancelError] = useState('');
  const { busy: cancelling, begin, end } = useOperation();
  const request = useRef<AbortController>(null);
  const workspaceId = workspace?.workspaceId;
  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError('');
    if (!workspaceId) { setLoading(false); return; }
    setLoading(true);
    try {
      const query = new URLSearchParams({ workspaceId });
      if (status !== 'ALL') query.set('status', status);
      const result = await apiFetch<{ runs: Execution[] }>(`/runs?${query}`, { signal: controller.signal });
      if (!controller.signal.aborted) setRuns(result.runs);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Unable to load executions.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [status, workspaceId]);

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  async function handleCancel() {
    if (!cancelRun || cancelling) return;
    if (!begin()) return;
    setCancelError('');
    try {
      const result = await apiFetch<{ warning?: string }>(`/runs/${cancelRun.id}/cancel`, { method: 'POST', body: '{}' });
      if (result.warning) toast.warning(result.warning);
      else toast.success('Execution cancelled');
      setCancelRun(undefined);
      await load();
    } catch (cause) {
      setCancelError(cause instanceof Error ? cause.message : 'Unable to cancel the execution.');
    } finally {
      end();
    }
  }

  const rows = runs.filter((run) => `${run.id} ${runWorkflow(run)?.name ?? ''} ${run.triggerKind ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  if (sort === 'old') rows.reverse();

  return (
    <div className="space-y-5">
      <PageHeader title="Execution Explorer" description="Review workflow runs, node attempts, and on-chain results." actions={
        workspaceId && <Button variant="outline" onClick={load} disabled={loading}><RefreshCw />Refresh</Button>
      } />
      {workspaceId && <div className="flex flex-wrap gap-2">
        <label className="relative flex min-w-44 flex-1 items-center sm:max-w-80"><Search className="pointer-events-none absolute left-2.5 size-4 text-muted-foreground" /><span className="sr-only">Search executions</span><Input className="pl-8" placeholder="Search workflow or run ID" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <Select value={status} onValueChange={(value) => value && setStatus(value)}><SelectTrigger aria-label="Filter by execution status"><SelectValue /></SelectTrigger><SelectContent>{statuses.map((option) => <SelectItem key={option} value={option}>{option === 'ALL' ? 'All statuses' : option[0] + option.slice(1).toLowerCase()}</SelectItem>)}</SelectContent></Select>
        <Select value={sort} onValueChange={(value) => value && setSort(value)}><SelectTrigger aria-label="Sort executions"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="new">Newest first</SelectItem><SelectItem value="old">Oldest first</SelectItem></SelectContent></Select>
      </div>}
      {!workspaceId ? <EmptyState icon={Activity} title="Select a workspace" description="Executions appear after you run a workflow in a workspace." />
        : error ? <Alert variant="destructive"><AlertTitle>Executions unavailable</AlertTitle><AlertDescription>{error}<Button size="xs" variant="outline" onClick={load}>Retry</Button></AlertDescription></Alert>
        : loading ? <PageSkeleton />
        : !rows.length ? <EmptyState icon={Activity} title={search || status !== 'ALL' ? 'No matching executions' : 'No executions yet'} description={search || status !== 'ALL' ? 'Try adjusting the search or status filter.' : 'Run a published workflow from Workflow Studio or an agent connector.'} />
        : <div className="rounded-md border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Workflow</TableHead><TableHead>Run ID</TableHead><TableHead>Trigger</TableHead><TableHead>Mode</TableHead><TableHead>Status</TableHead><TableHead>Started</TableHead><TableHead><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
            <TableBody>{rows.map((run) => <TableRow key={run.id}>
              <TableCell><Link className="font-medium hover:underline" href={`/runs/${run.id}`}>{runWorkflow(run)?.name ?? 'Execution details'}</Link></TableCell>
              <TableCell><span className="inline-flex items-center font-mono text-xs">{shortHex(run.id)}<CopyButton value={run.id} /></span></TableCell>
              <TableCell>{run.triggerKind}</TableCell><TableCell>{run.mode}</TableCell>
              <TableCell><StatusBadge status={run.status} /></TableCell>
              <TableCell className="text-xs text-muted-foreground"><time dateTime={run.createdAt}>{dateTime.format(new Date(run.createdAt))}</time></TableCell>
              <TableCell className="text-right"><div className="inline-flex gap-1">
                {['QUEUED', 'RUNNING', 'WAITING', 'ACTIVE'].includes(run.status) && <Button size="icon-sm" variant="ghost" aria-label={`Cancel run ${shortHex(run.id)}`} onClick={() => { setCancelRun(run); setCancelError(''); }}><Ban /></Button>}
                <Button size="icon-sm" variant="ghost" aria-label={`Inspect run ${shortHex(run.id)}`} render={<Link href={`/runs/${run.id}`} />} nativeButton={false}><ArrowUpRight /></Button>
              </div></TableCell>
            </TableRow>)}</TableBody>
          </Table>
        </div>}
      <AlertDialog open={Boolean(cancelRun)} onOpenChange={(open) => { if (!open && !cancelling) setCancelRun(undefined); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Cancel this execution?</AlertDialogTitle><AlertDialogDescription>Cancel run {cancelRun && shortHex(cancelRun.id)}. Submitted blockchain transactions may still settle.</AlertDialogDescription></AlertDialogHeader>
          {cancelError && <Alert variant="destructive"><AlertDescription>{cancelError}</AlertDescription></Alert>}
          <AlertDialogFooter><AlertDialogCancel disabled={cancelling}>Keep running</AlertDialogCancel><Button variant="destructive" onClick={handleCancel} disabled={cancelling}>{cancelling && <Loader2 className="animate-spin" />}Cancel execution</Button></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
