'use client';

import { ArrowRight, CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CopyButton, EmptyState, PageHeader, PageSkeleton, shortHex, StatusBadge } from '@/components/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch, getActiveWorkspaceId } from '@/lib/api';

export default function ApprovalsPage() {
  const [loading, setLoading] = useState(true);
  const [approvals, setApprovals] = useState<any[]>([]);
  const [err, setErr] = useState('');

  useEffect(() => {
    const wsId = getActiveWorkspaceId();
    if (!wsId) {
      setLoading(false);
      return;
    }
    apiFetch(`/approvals?workspaceId=${wsId}`)
      .then((d) => setApprovals(d.approvals ?? []))
      .catch((e) => setErr(e.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <PageSkeleton />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Approval Centre"
        description="Review and sign pending Application-level (WorkflowVault) and Native (Bloxchain) authorizations."
      />

      {err && (
        <Alert variant="destructive">
          <AlertDescription>{err}</AlertDescription>
        </Alert>
      )}

      {approvals.length === 0 ? (
        <EmptyState
          icon={CheckCircle2}
          title="No approvals assigned to your wallet"
          description="Pending APPLICATION and NATIVE approvals assigned to your connected Human Approver (H) address will appear here."
        />
      ) : (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Stage</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Expected Signer (H)</TableHead>
                <TableHead>Digest</TableHead>
                <TableHead>Deadline</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Review</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {approvals.map((a) => (
                <TableRow key={a.id}>
                  <TableCell>
                    <Badge variant="outline" className="font-mono text-[11px]">
                      {a.kind}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    Action {a.intent?.actionRun?.actionId ?? '?'}
                  </TableCell>
                  <TableCell className="font-mono text-xs">{shortHex(a.expectedSigner, 6, 4)}</TableCell>
                  <TableCell className="font-mono text-xs">
                    <span className="inline-flex items-center gap-1">
                      {shortHex(a.digest, 8, 6)}
                      <CopyButton value={a.digest} label="Copied digest" />
                    </span>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {new Date(a.deadline).toLocaleString()}
                  </TableCell>
                  <TableCell><StatusBadge status={a.status} /></TableCell>
                  <TableCell className="text-right">
                    <Button render={<Link href={`/approvals/${a.id}`} />} nativeButton={false} size="sm" variant="secondary" className="h-7 text-xs">
                      Inspect
                      <ArrowRight className="ml-1 h-3 w-3" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
