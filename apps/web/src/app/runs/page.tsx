'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Activity, Ban, ExternalLink, RefreshCw } from 'lucide-react';
import { CopyButton, EmptyState, StatusBadge, shortHex } from '@/components/shared';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';

export default function RunsListPage() {
  const [runs, setRuns] = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const me = await apiFetch('/me');
      const ws = localStorage.getItem('gwc_workspace_id') || me.memberships?.[0]?.workspaceId || '';
      if (!ws) return;
      const q = statusFilter !== 'ALL' ? `&status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiFetch(`/runs?workspaceId=${ws}${q}`);
      setRuns(res.runs ?? []);
    } catch {
      setRuns([]);
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCancel(runId: string) {
    try {
      const res = await apiFetch(`/runs/${runId}/cancel`, { method: 'POST', body: '{}' });
      if (res.warning) toast.warning(res.warning);
      else toast.success('Run cancelled');
      await load();
    } catch (err: any) {
      toast.error(err.message);
    }
  }

  return (
    <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Execution Explorer</h1>
            <p className="text-sm text-muted-foreground">
              Durable workflow runs across Manual, Agent, and Blockchain Event triggers.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Select value={statusFilter} onValueChange={(v) => v && setStatusFilter(v)}>
              <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Statuses</SelectItem>
                <SelectItem value="QUEUED">QUEUED</SelectItem>
                <SelectItem value="RUNNING">RUNNING</SelectItem>
                <SelectItem value="WAITING">WAITING</SelectItem>
                <SelectItem value="COMPLETED">COMPLETED</SelectItem>
                <SelectItem value="FAILED">FAILED</SelectItem>
                <SelectItem value="STOPPED">STOPPED</SelectItem>
                <SelectItem value="CANCELLED">CANCELLED</SelectItem>
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={load}>
              <RefreshCw className="h-4 w-4 mr-1.5" /> Refresh
            </Button>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Activity className="h-4 w-4" /> Recent Runs
            </CardTitle>
            <CardDescription>Click any run to inspect node attempts, inputs/outputs, and chain receipts.</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-28 w-full" />
            ) : runs.length === 0 ? (
              <EmptyState icon={Activity} title="No runs yet" description="Run a published workflow from Workflow Studio or an agent connector." />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Run ID</TableHead>
                    <TableHead>Workflow</TableHead>
                    <TableHead>Trigger</TableHead>
                    <TableHead>Mode</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {runs.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-mono text-xs">
                        <span className="inline-flex items-center gap-1">
                          {shortHex(r.id)}
                          <CopyButton value={r.id} />
                        </span>
                      </TableCell>
                      <TableCell className="font-medium">
                        {r.version?.workflow?.name ?? r.deployment?.version?.workflow?.name ?? 'Workflow'}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{r.triggerKind}</TableCell>
                      <TableCell>{r.mode}</TableCell>
                      <TableCell><StatusBadge status={r.status} /></TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {new Date(r.createdAt).toLocaleString()}
                      </TableCell>
                      <TableCell className="text-right space-x-1">
                        {['QUEUED', 'RUNNING', 'WAITING', 'ACTIVE'].includes(r.status) && (
                          <Button size="xs" variant="outline" onClick={() => handleCancel(r.id)}>
                            <Ban className="h-3.5 w-3.5 mr-1" /> Cancel
                          </Button>
                        )}
                        <Button size="xs" variant="outline" render={<Link href={`/runs/${r.id}`} />}>
                          Inspect <ExternalLink className="h-3 w-3 ml-1" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
  );
}
