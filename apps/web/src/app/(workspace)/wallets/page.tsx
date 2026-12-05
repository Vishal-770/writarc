'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { useAccount, useSignMessage } from 'wagmi';
import { KeyRound, Plus, ShieldCheck, ShieldOff } from 'lucide-react';
import { CopyButton, EmptyState, StatusBadge, shortHex } from '@/components/shared';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';

const PURPOSES = [
  { value: 'OWNER', label: 'Owner (O)' },
  { value: 'HUMAN_APPROVER', label: 'Human Approver (H)' },
  { value: 'RECOVERY', label: 'Recovery (X)' },
  { value: 'PROPOSER_NATIVE', label: 'Native Requester (P_native)' },
  { value: 'PROPOSER_INTENT', label: 'Proposer Intent (P_intent)' },
  { value: 'RISK_REVIEWER', label: 'Risk Reviewer (R)' },
  { value: 'MPC_SIGNER', label: 'MPC Threshold Signer (M)' },
];

export default function WalletsPage() {
  const { address } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [workspaceId, setWorkspaceId] = useState('');
  const [wallets, setWallets] = useState<any[]>([]);
  const [signers, setSigners] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [newAddress, setNewAddress] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newPurpose, setNewPurpose] = useState('HUMAN_APPROVER');
  const [pendingChallenge, setPendingChallenge] = useState<{ walletId: string; message: string } | null>(null);
  const [disableId, setDisableId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const me = await apiFetch('/me');
      const ws = localStorage.getItem('gwc_workspace_id') || me.memberships?.[0]?.workspaceId || '';
      setWorkspaceId(ws);
      if (!ws) return;
      const [wRes, sRes] = await Promise.all([
        apiFetch(`/wallets?workspaceId=${ws}`),
        apiFetch(`/signers?workspaceId=${ws}`),
      ]);
      setWallets(wRes.wallets ?? []);
      setSigners(sRes.signers ?? []);
    } catch {
      setWallets([]);
      setSigners([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleChallenge(e: React.FormEvent) {
    e.preventDefault();
    if (!workspaceId) return;
    setBusy(true);
    try {
      const res = await apiFetch('/wallets/challenge', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId,
          address: newAddress.trim(),
          label: newLabel.trim(),
          purpose: newPurpose,
        }),
      });
      setPendingChallenge({ walletId: res.wallet.id, message: res.message });
      toast.success('Ownership challenge created — sign with the target wallet');
      await load();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyBrowser() {
    if (!pendingChallenge) return;
    setBusy(true);
    try {
      const signature = await signMessageAsync({ message: pendingChallenge.message });
      await apiFetch(`/wallets/${pendingChallenge.walletId}/verify`, {
        method: 'POST',
        body: JSON.stringify({ signature }),
      });
      toast.success('Wallet ownership verified');
      setPendingChallenge(null);
      setOpen(false);
      await load();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable(id: string) {
    setBusy(true);
    try {
      await apiFetch(`/wallets/${id}/disable`, { method: 'POST', body: '{}' });
      toast.success('Wallet link disabled');
      setDisableId(null);
      await load();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Wallets &amp; Signers</h1>
            <p className="text-sm text-muted-foreground">
              Link and verify wallet addresses, or inspect threshold signing identities.
            </p>
          </div>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger render={<Button size="sm" disabled={!workspaceId} />}>
              <Plus className="h-4 w-4 mr-1.5" />
              Link Wallet
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Link Public Wallet Identity</DialogTitle>
                <DialogDescription>
                  Create an ownership challenge for an EOA on Base Sepolia (84532). Never paste private keys here.
                </DialogDescription>
              </DialogHeader>
              {!pendingChallenge ? (
                <form onSubmit={handleChallenge} className="space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="wallet-label" className="text-xs">Label</Label>
                    <Input id="wallet-label" required value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Treasury Human Approver" />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="wallet-address" className="text-xs">Public Address</Label>
                    <div className="flex gap-2">
                      <Input id="wallet-address" required value={newAddress} onChange={(e) => setNewAddress(e.target.value)} placeholder="0x..." className="font-mono text-xs" />
                      {address && (
                        <Button type="button" variant="outline" size="sm" onClick={() => setNewAddress(address)}>
                          Use Connected
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="wallet-purpose" className="text-xs">Purpose</Label>
                    <Select value={newPurpose} onValueChange={(v) => v && setNewPurpose(v)}>
                      <SelectTrigger id="wallet-purpose"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {PURPOSES.map((p) => (
                          <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <DialogFooter>
                    <Button type="submit" disabled={busy}>Create Challenge</Button>
                  </DialogFooter>
                </form>
              ) : (
                <div className="space-y-3">
                  <Label className="text-xs">Challenge Message</Label>
                  <pre className="rounded bg-muted p-2.5 text-[11px] font-mono whitespace-pre-wrap">{pendingChallenge.message}</pre>
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setPendingChallenge(null)}>Back</Button>
                    <Button onClick={handleVerifyBrowser} disabled={busy}>
                      <ShieldCheck className="h-4 w-4 mr-1.5" />
                      Sign &amp; Verify with Connected Wallet
                    </Button>
                  </DialogFooter>
                </div>
              )}
            </DialogContent>
          </Dialog>
        </div>

        <Alert>
          <KeyRound className="h-4 w-4" />
          <AlertTitle>Local Key Boundary</AlertTitle>
          <AlertDescription className="text-xs">
            Agent EOA keys and MPC shares remain exclusively on local operator machines (`@writarc/agent-connector` and `@writarc/mpc-participant`). Changing a signer on an immutable policy requires publishing and deploying a new workflow version.
          </AlertDescription>
        </Alert>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Linked Wallets</CardTitle>
            <CardDescription>Verified EOA identities scoped to this workspace.</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-24 w-full" />
            ) : wallets.length === 0 ? (
              <EmptyState icon={KeyRound} title="No linked wallets" description="Link a public wallet identity and prove ownership via signature." />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Label</TableHead>
                    <TableHead>Address</TableHead>
                    <TableHead>Purpose</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {wallets.map((w) => (
                    <TableRow key={w.id}>
                      <TableCell className="font-medium">{w.label}</TableCell>
                      <TableCell className="font-mono text-xs">
                        <span className="inline-flex items-center gap-1">
                          {shortHex(w.address)}
                          <CopyButton value={w.address} />
                        </span>
                      </TableCell>
                      <TableCell><Badge variant="outline">{w.purpose}</Badge></TableCell>
                      <TableCell><StatusBadge status={w.status} /></TableCell>
                      <TableCell className="text-right">
                        {w.status !== 'DISABLED' && (
                          <Button size="xs" variant="outline" onClick={() => setDisableId(w.id)}>
                            <ShieldOff className="h-3.5 w-3.5 mr-1" /> Disable
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">2-of-2 DKLs23 MPC Signer Profiles</CardTitle>
            <CardDescription>Threshold ECDSA intent signing identities bound to proposer agents.</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-20 w-full" />
            ) : signers.length === 0 ? (
              <EmptyState icon={ShieldCheck} title="No MPC signer profiles" description="Start a 2-of-2 DKG ceremony from an agent's detail page." />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Agent</TableHead>
                    <TableHead>Threshold Address (M)</TableHead>
                    <TableHead>Epoch</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Manage</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {signers.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="font-medium">{s.agent?.name ?? shortHex(s.agentId)}</TableCell>
                      <TableCell className="font-mono text-xs">
                        <span className="inline-flex items-center gap-1">
                          {shortHex(s.publicAddress)}
                          <CopyButton value={s.publicAddress} />
                        </span>
                      </TableCell>
                      <TableCell>v{s.keyEpoch}</TableCell>
                      <TableCell><StatusBadge status={s.status} /></TableCell>
                      <TableCell className="text-right">
                        <Button size="xs" variant="outline" render={<Link href={`/agents/${s.agentId}?tab=mpc`} />}>
                          Inspect MPC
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

      <AlertDialog open={Boolean(disableId)} onOpenChange={(o) => !o && setDisableId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disable Wallet Link?</AlertDialogTitle>
            <AlertDialogDescription>
              This disables the wallet link for future policy publications. Existing on-chain policies remain immutable until revoked.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => disableId && handleDisable(disableId)}>Disable</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
