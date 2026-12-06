'use client';

import { BroadcastRecovery } from '@/components/broadcast-recovery';
import { reconcileWalletTransaction, trackBroadcast, unknownBroadcast } from '@/lib/receipt';
import { isAddress } from 'viem';
import { publicError, transactionMessage } from '@writarc/policy-ir/transaction-message';
import { useOperation } from '@/lib/use-operation';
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
  const { address, chainId } = useAccount();
  const { sendTransactionAsync } = useSendTransaction();
  const [wsId, setWsId] = useState('');
  const [loading, setLoading] = useState(true);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [recovery, setRecovery] = useState('');
  const { busy: deploying, begin, end } = useOperation();
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');

  const receiptKey = `account:${wsId}:${address?.toLowerCase()}`;
  const [hash, setHash] = useState('');
  useEffect(() => { setHash(localStorage.getItem(receiptKey) ?? ''); }, [receiptKey]);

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
    if (!begin()) return;
    setStatus('Preparing BasicFactory.createAccount...');
    try {
      const rec = await reconcileWalletTransaction(localStorage, receiptKey, async () => {
        if (hash) throw new Error('Confirmation was already checked. Reopen the deployment dialog.');
        const prep = await apiFetch('/accounts/prepare', {
          method: 'POST', body: JSON.stringify({ workspaceId: wsId, owner: address, recovery }),
        });
        setStatus('Waiting for wallet confirmation…');
        return trackBroadcast(localStorage, receiptKey, () => sendTransactionAsync({ chainId: 84532, to: prep.to, data: prep.data }));
      }, txHash => apiFetch('/accounts/reconcile', {
        method: 'POST', body: JSON.stringify({ workspaceId: wsId, txHash }),
      }), txHash => {
        setHash(txHash);
        setStatus('Transaction submitted. Confirming on-chain…');
      });
      toast.success(`BasicAccount deployed at ${shortHex(rec.account.address)}`);
      setRecovery('');
      setOpen(false);
      setStatus('');
      await load();
    } catch (e: any) {
      setErr(e instanceof Error && e.name === 'ApiError' ? publicError(e) : transactionMessage(e));
      setStatus('');
    } finally {
      setHash(localStorage.getItem(receiptKey) ?? '');
      end();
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
                      required={!hash}
                      disabled={Boolean(hash) || deploying}
                      value={recovery}
                      onChange={(e) => setRecovery(e.target.value)}
                      placeholder="0x..."
                      className="font-mono text-xs"
                    />
                  </div>
                  {hash === unknownBroadcast && !deploying && <BroadcastRecovery onResolve={value => {
                    if (value) localStorage.setItem(receiptKey, value);
                    else localStorage.removeItem(receiptKey);
                    setHash(value);
                    setErr('');
                  }} />}
                  {hash && hash !== unknownBroadcast && <ExplorerLink kind="tx" value={hash} />}
                  {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
                  {chainId !== 84532 && <p>Switch to Base Sepolia to deploy.</p>}
                  {status && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{status}</span>
                    </div>
                  )}
                </div>
                <DialogFooter>
                  <Button type="submit" disabled={deploying || hash === unknownBroadcast || (!hash && (!isAddress(recovery) || chainId !== 84532))}>
                    {deploying && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    {hash ? 'Check confirmation' : 'Confirm deployment'}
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

      {err && !open && (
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
                  <TableCell><StatusBadge status={a.status} /> {a.deploymentTx && <ExplorerLink kind="tx" value={a.deploymentTx} />}</TableCell>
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
