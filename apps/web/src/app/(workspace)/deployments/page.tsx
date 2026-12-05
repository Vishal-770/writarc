'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, Layers, RefreshCw } from 'lucide-react';
import { CopyButton, EmptyState, StatusBadge, shortHex } from '@/components/shared';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';

export default function DeploymentsListPage() {
  const [deployments, setDeployments] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const me = await apiFetch('/me');
      const ws = localStorage.getItem('gwc_workspace_id') || me.memberships?.[0]?.workspaceId || '';
      if (!ws) return;
      const res = await apiFetch(`/deployments?workspaceId=${ws}`);
      setDeployments(res.deployments ?? []);
    } catch {
      setDeployments([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Protected Deployments</h1>
            <p className="text-sm text-muted-foreground">
              On-chain WorkflowVault deployments, Bloxchain role/guard configurations, funding state, and one-run allocation status.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={load}>
            <RefreshCw className="h-4 w-4 mr-1.5" /> Refresh
          </Button>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Layers className="h-4 w-4" /> Workspace Deployments
            </CardTitle>
            <CardDescription>Ordinary workflows run without deployments; protected financial workflows require one deployment per run.</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-24 w-full" />
            ) : deployments.length === 0 ? (
              <EmptyState icon={Layers} title="No financial deployments" description="Publish a workflow containing a Protected Payment node to create a deployment." />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Workflow</TableHead>
                    <TableHead>Policy Hash</TableHead>
                    <TableHead>Vault</TableHead>
                    <TableHead>State</TableHead>
                    <TableHead>Run</TableHead>
                    <TableHead className="text-right">Manage</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deployments.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell className="font-medium">
                        {d.version?.workflow?.name ?? 'Policy'} (v{d.version?.versionNo ?? '?'})
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        <span className="inline-flex items-center gap-1">
                          {shortHex(d.policyHash)}
                          <CopyButton value={d.policyHash} />
                        </span>
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {d.vaultAddress ? shortHex(d.vaultAddress) : 'Pending'}
                      </TableCell>
                      <TableCell><StatusBadge status={d.state} /></TableCell>
                      <TableCell>
                        {d.run ? (
                          <Link href={`/runs/${d.run.id}`} className="text-xs underline font-mono">
                            {shortHex(d.run.id)} ({d.run.status})
                          </Link>
                        ) : (
                          <span className="text-xs text-muted-foreground">Unused</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button size="xs" variant="outline" render={<Link href={`/deployments/${d.id}`} />}>
                          Open <ExternalLink className="h-3 w-3 ml-1" />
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
