'use client';

import { ArrowRight, Loader2, Plus, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAccount, useSendTransaction } from 'wagmi';
import { EmptyState, ExplorerLink, PageHeader, PageSkeleton, shortHex, StatusBadge } from '@/components/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch, getActiveWorkspaceId } from '@/lib/api';

export default function AccountsPage() {
  const { address } = useAccount();
  const { sendTransactionAsync } = useSendTransaction();
  const [wsId, setWsId] = useState('');
  const [loading, setLoading] = useState(true);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [recovery, setRecovery] = useState('');
  const [deploying, setDeploying] = useState(false);
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');

  async function load(id?: string) {
    const active = id ?? wsId;
    if (!active) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const d = await apiFetch(`/accounts?workspaceId=${active}`);
      setAccounts(d.accounts ?? []);
      setErr('');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const saved = getActiveWorkspaceId();
    setWsId(saved);
    void load(saved);
  }, []);

  async function deployAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!address || !wsId) return;
    setErr('');
    setDeploying(true);
    setStatus('Preparing BasicFactory.createAccount...');
    try {
      const prep = await apiFetch('/accounts/prepare', {
        method: 'POST',
        body: JSON.stringify({ workspaceId: wsId, owner: address, recovery }),
      });
      setStatus('Awaiting wallet signature...');
      const txHash = await sendTransactionAsync({ to: prep.to, data: prep.data });
      setStatus(`Reconciling factory receipt ${shortHex(txHash)}...`);
      const rec = await apiFetch('/accounts/reconcile', {
        method: 'POST',
        body: JSON.stringify({ workspaceId: wsId, txHash }),
      });
      toast.success(`BasicAccount deployed at ${shortHex(rec.account.address)}`);
      setRecovery('');
      setOpen(false);
      setStatus('');
      await load();
    } catch (e: any) {
      setErr(e.message);
      toast.error(e.message);
      setStatus('');
    } finally {
      setDeploying(false);
    }
  }

  if (loading) return <PageSkeleton />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bloxchain Accounts"
        description="Official BasicFactory-deployed governed smart accounts on Base Sepolia (84532)."
        actions={
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger
              render={
                <Button size="sm" disabled={!wsId || !address}>
                  <Plus className="mr-1.5 h-4 w-4" />
                  Deploy BasicAccount
                </Button>
              }
            />
            <DialogContent>
              <form onSubmit={deployAccount}>
                <DialogHeader>
                  <DialogTitle>Deploy Official Bloxchain BasicAccount</DialogTitle>
                  <DialogDescription>
                    Your connected wallet ({shortHex(address ?? '')}) will be set as Owner (O). Specify a separate
                    Recovery (X) address.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-3 py-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="rec-addr">Recovery Address (X)</Label>
                    <Input
                      id="rec-addr"
                      required
                      value={recovery}
                      onChange={(e) => setRecovery(e.target.value)}
                      placeholder="0x..."
                      className="font-mono text-xs"
                    />
                  </div>
                  {status && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{status}</span>
                    </div>
                  )}
                </div>
                <DialogFooter>
                  <Button type="submit" disabled={deploying || !recovery}>
                    {deploying && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Confirm &amp; Sign Factory Tx
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        }
      />

      {!wsId && (
        <Alert>
          <AlertTitle>Workspace Required</AlertTitle>
          <AlertDescription>Sign in via SIWE and select a workspace on Overview first.</AlertDescription>
        </Alert>
      )}

      {err && (
        <Alert variant="destructive">
          <AlertDescription>{err}</AlertDescription>
        </Alert>
      )}

      {accounts.length === 0 ? (
        <EmptyState
          icon={ShieldCheck}
          title="No BasicAccounts deployed"
          description="Deploy an official Bloxchain BasicAccount to configure RuntimeRBAC roles and GuardController rules."
          action={
            wsId && address && (
              <Button size="sm" onClick={() => setOpen(true)}>
                <Plus className="mr-1.5 h-4 w-4" />
                Deploy BasicAccount
              </Button>
            )
          }
        />
      ) : (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Account Address</TableHead>
                <TableHead>Owner (O)</TableHead>
                <TableHead>Broadcaster (B)</TableHead>
                <TableHead>Verified Block</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {accounts.map((a) => (
                <TableRow key={a.id}>
                  <TableCell><ExplorerLink value={a.address} kind="address" /></TableCell>
                  <TableCell className="font-mono text-xs">{shortHex(a.owner, 6, 4)}</TableCell>
                  <TableCell className="font-mono text-xs">{shortHex(a.broadcaster, 6, 4)}</TableCell>
                  <TableCell className="font-mono text-xs">{a.verifiedBlock ?? '—'}</TableCell>
                  <TableCell><StatusBadge status={a.status} /></TableCell>
                  <TableCell className="text-right">
                    <Button render={<Link href={`/accounts/${a.id}`} />} nativeButton={false} variant="secondary" size="sm" className="h-7 text-xs">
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
