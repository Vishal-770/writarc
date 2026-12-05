'use client';

import { ArrowRight, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatEther, formatUnits } from 'viem';
import { CopyButton, EmptyState, ExplorerLink, PageHeader, PageSkeleton, StatusBadge } from '@/components/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { apiFetch } from '@/lib/api';

export default function AccountDetailPage() {
  const params = useParams<{ id: string }>();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    setLoading(true);
    apiFetch(`/accounts/${params.id}/config`)
      .then(setData)
      .catch((e) => setErr(e.message))
      .finally(() => setLoading(false));
  }, [params.id]);

  if (loading) return <PageSkeleton />;
  if (!data) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{err || 'Account not found'}</AlertDescription>
      </Alert>
    );
  }

  const { account, balances, deployments, snapshot } = data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="BasicAccount Inspector"
        description={`Chain ${account.chainId} (Base Sepolia) · TimeLock ${snapshot.timeLockPeriodSec}s`}
        actions={
          <>
            <StatusBadge status={account.status} />
            <ExplorerLink value={account.address} kind="address" truncate={false} />
          </>
        }
      />

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-lg border p-4 space-y-1">
          <div className="text-xs text-muted-foreground">Native ETH Balance</div>
          <div className="font-mono text-lg font-semibold">{formatEther(BigInt(balances.ethWei))} ETH</div>
        </div>
        <div className="rounded-lg border p-4 space-y-1">
          <div className="text-xs text-muted-foreground">TestToken (TUSDC) Balance</div>
          <div className="font-mono text-lg font-semibold">{formatUnits(BigInt(balances.tokenAmount), 6)} TUSDC</div>
        </div>
        <div className="rounded-lg border p-4 space-y-1 font-mono text-xs">
          <div className="font-sans text-xs text-muted-foreground">Governance Roots</div>
          <div>Owner: {snapshot.owner}</div>
          <div>Broadcaster: {snapshot.broadcaster}</div>
          <div>Recovery: {snapshot.recovery}</div>
        </div>
      </div>

      <Tabs defaultValue="roles" className="space-y-4">
        <TabsList>
          <TabsTrigger value="roles">Native Bloxchain Roles</TabsTrigger>
          <TabsTrigger value="deployments">WorkflowVault Deployments ({deployments.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="roles">
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Role</TableHead>
                  <TableHead>Authorized Wallets</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(snapshot.roles ?? []).map((r: any) => (
                  <TableRow key={r.roleHash}>
                    <TableCell className="font-mono text-xs">
                      <div className="font-medium">{r.roleName ?? r.roleHash}</div>
                      <div className="text-muted-foreground">{r.roleHash}</div>
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {(r.authorizedWallets ?? []).length === 0 ? (
                        <span className="text-muted-foreground">None</span>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {(r.authorizedWallets ?? []).map((w: string) => (
                            <Badge key={w} variant="outline" className="font-mono text-[11px]">
                              {w}
                              <CopyButton value={w} label="Copied wallet" />
                            </Badge>
                          ))}
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        <TabsContent value="deployments">
          {deployments.length === 0 ? (
            <EmptyState
              icon={ShieldCheck}
              title="No deployments on this account"
              description="Publish a policy from Policy Studio targeting this BasicAccount."
            />
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Workflow</TableHead>
                    <TableHead>Vault Address</TableHead>
                    <TableHead>State</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deployments.map((d: any) => (
                    <TableRow key={d.id}>
                      <TableCell className="font-medium">{d.version?.workflow?.name ?? d.id}</TableCell>
                      <TableCell>
                        {d.vaultAddress ? <ExplorerLink value={d.vaultAddress} kind="address" /> : 'Pending'}
                      </TableCell>
                      <TableCell><StatusBadge status={d.state} /></TableCell>
                      <TableCell className="text-right">
                        <Button render={<Link href={`/deployments/${d.id}`} />} nativeButton={false} variant="secondary" size="sm" className="h-7 text-xs">
                          Manage
                          <ArrowRight className="ml-1 h-3 w-3" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
