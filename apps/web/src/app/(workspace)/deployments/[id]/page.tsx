'use client';

import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Coins,
  Loader2,
  RotateCcw,
  Shield,
  ShieldOff,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useSendTransaction, useSignTypedData } from 'wagmi';
import { CopyButton, ExplorerLink, PageHeader, PageSkeleton, shortHex, StatusBadge } from '@/components/shared';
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
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFetch } from '@/lib/api';

export default function DeploymentPage() {
  const { id } = useParams<{ id: string }>();
  const { sendTransactionAsync } = useSendTransaction();
  const { signTypedDataAsync } = useSignTypedData();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [vaultState, setVaultState] = useState<any>(null);
  const [fundAmount, setFundAmount] = useState('10000000');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');

  async function load() {
    setLoading(true);
    try {
      const res = await apiFetch(`/deployments/${id}`);
      setData(res);
      if (res.deployment?.vaultAddress) {
        const vs = await apiFetch(`/deployments/${id}/vault-state`).catch(() => null);
        if (vs) setVaultState(vs);
      }
      setErr('');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [id]);

  async function deployVault() {
    if (busy) return;
    setErr('');
    setBusy(true);
    setStatus('Preparing WorkflowVault constructor...');
    try {
      const prep = await apiFetch(`/deployments/${id}/prepare`, { method: 'POST', body: '{}' });
      setStatus('Awaiting wallet signature for WorkflowVault deployment...');
      const txHash = await sendTransactionAsync({ data: prep.data });
      setStatus(`Reconciling vault receipt ${shortHex(txHash)}...`);
      await apiFetch(`/deployments/${id}/reconcile`, {
        method: 'POST',
        body: JSON.stringify({ txHash }),
      });
      toast.success('WorkflowVault deployed!');
      setStatus('');
      await load();
    } catch (e: any) {
      setErr(e.message);
      toast.error(e.message);
      setStatus('');
    } finally {
      setBusy(false);
    }
  }

  async function configureNative() {
    if (busy) return;
    setErr('');
    setBusy(true);
    setStatus('Preparing Bloxchain Guard & Role batches...');
    try {
      const prep = await apiFetch(`/deployments/${id}/config/prepare`, { method: 'POST', body: '{}' });
      if (prep.guard?.actionsCount > 0) {
        setStatus('Sign GuardController batch in wallet (0 gas)...');
        const sig = await signTypedDataAsync(prep.guard.typedData);
        const signedMetaTx = { ...prep.guard.unsignedMetaTx, signature: sig };
        await apiFetch(`/deployments/${id}/config/submit`, {
          method: 'POST',
          body: JSON.stringify({ kind: 'guard', signedMetaTx }),
        });
      }
      if (prep.role?.actionsCount > 0) {
        setStatus('Sign RuntimeRBAC batch in wallet (0 gas)...');
        const sig = await signTypedDataAsync(prep.role.typedData);
        const signedMetaTx = { ...prep.role.unsignedMetaTx, signature: sig };
        await apiFetch(`/deployments/${id}/config/submit`, {
          method: 'POST',
          body: JSON.stringify({ kind: 'role', signedMetaTx }),
        });
      }
      setStatus('Verifying on-chain Bloxchain configuration...');
      const rep = await apiFetch(`/deployments/${id}/verify`, { method: 'POST', body: '{}' });
      if (rep.ok) {
        toast.success('Native Bloxchain configuration verified & ACTIVE');
      } else {
        setErr(`Verification mismatch: ${JSON.stringify(rep.mismatches)}`);
        toast.error('Configuration drift detected');
      }
      setStatus('');
      await load();
    } catch (e: any) {
      setErr(e.message);
      toast.error(e.message);
      setStatus('');
    } finally {
      setBusy(false);
    }
  }

  async function fundVault() {
    if (busy) return;
    setErr('');
    setBusy(true);
    setStatus('Preparing ERC-20 transfer to WorkflowVault...');
    try {
      const prep = await apiFetch(`/deployments/${id}/fund/prepare`, {
        method: 'POST',
        body: JSON.stringify({ amount: fundAmount }),
      });
      setStatus('Confirm TestToken transfer in wallet...');
      const txHash = await sendTransactionAsync({ to: prep.to, data: prep.data });
      setStatus('Reconciling vault balance...');
      await apiFetch(`/deployments/${id}/fund/reconcile`, {
        method: 'POST',
        body: JSON.stringify({ txHash }),
      });
      toast.success(`Funded vault (${shortHex(txHash)})`);
      setStatus('');
      await load();
    } catch (e: any) {
      setErr(e.message);
      toast.error(e.message);
      setStatus('');
    } finally {
      setBusy(false);
    }
  }

  async function runGovernedAdmin(action: 'revoke' | 'refund') {
    if (busy) return;
    setErr('');
    setBusy(true);
    setStatus(`Preparing governed ${action} meta-transaction...`);
    try {
      const prep = await apiFetch(`/deployments/${id}/${action}/prepare`, { method: 'POST', body: '{}' });
      setStatus(`Sign governed ${action} in wallet (0 gas)...`);
      const sig = await signTypedDataAsync(prep.typedData);
      const signedMetaTx = { ...prep.unsignedMetaTx, signature: sig };
      setStatus(`Relaying ${action} through Broadcaster (B)...`);
      const res = await apiFetch(`/deployments/${id}/${action}/reconcile`, {
        method: 'POST',
        body: JSON.stringify({ signedMetaTx }),
      });
      toast.success(`Governed ${action} settled (${shortHex(res.txHash)})`);
      setStatus('');
      await load();
    } catch (e: any) {
      setErr(e.message);
      toast.error(e.message);
      setStatus('');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <PageSkeleton />;
  const dep = data?.deployment;
  if (!dep) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{err || 'Deployment not found'}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Deployment — ${dep.version?.workflow?.name ?? dep.id}`}
        description={`Immutable Policy v${dep.version?.versionNo ?? 1} · Chain ${dep.chainId}`}
        actions={
          <>
            <StatusBadge status={dep.state} />
            {dep.run && (
              <Button render={<Link href={`/runs/${dep.run.id}`} />} nativeButton={false} size="sm" variant="secondary">
                View Run ({dep.run.status})
                <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
              </Button>
            )}
          </>
        }
      />

      {err && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{err}</AlertDescription>
        </Alert>
      )}

      {status && (
        <Alert>
          <Loader2 className="h-4 w-4 animate-spin" />
          <AlertTitle>Transaction In Progress</AlertTitle>
          <AlertDescription>{status}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-lg border p-4 space-y-1 font-mono text-xs">
          <div className="font-sans text-xs text-muted-foreground">Policy Hash</div>
          <div className="flex items-center justify-between">
            <span>{shortHex(dep.policyHash, 10, 8)}</span>
            <CopyButton value={dep.policyHash} label="Copied policyHash" />
          </div>
        </div>
        <div className="rounded-lg border p-4 space-y-1 font-mono text-xs">
          <div className="font-sans text-xs text-muted-foreground">BasicAccount</div>
          <ExplorerLink value={dep.account.address} kind="address" />
        </div>
        <div className="rounded-lg border p-4 space-y-1 font-mono text-xs">
          <div className="font-sans text-xs text-muted-foreground">WorkflowVault</div>
          {dep.vaultAddress ? (
            <ExplorerLink value={dep.vaultAddress} kind="address" />
          ) : (
            <span className="text-muted-foreground">Not deployed yet</span>
          )}
        </div>
      </div>

      <div className="rounded-lg border p-4 space-y-4">
        <div className="text-sm font-medium">1. Lifecycle Setup &amp; Bloxchain Verification</div>
        <div className="flex flex-wrap gap-3">
          {!dep.vaultAddress && (
            <AlertDialog>
              <AlertDialogTrigger
                render={
                  <Button disabled={busy}>
                    {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    1. Deploy WorkflowVault
                  </Button>
                }
              />
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Deploy Immutable WorkflowVault?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Deploys WorkflowVault bound to policyHash {shortHex(dep.policyHash)} on Base Sepolia. Your wallet
                    (Owner O) will sign the constructor transaction.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={deployVault}>Deploy Contract</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}

          {dep.vaultAddress && dep.state !== 'ACTIVE' && dep.state !== 'REVOKED' && (
            <AlertDialog>
              <AlertDialogTrigger
                render={
                  <Button disabled={busy}>
                    <Shield className="mr-2 h-4 w-4" />
                    2. Configure Bloxchain Roles &amp; Verify
                  </Button>
                }
              />
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Apply Bloxchain Roles &amp; Guard Config?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Your Owner (O) wallet will sign the GuardController and RuntimeRBAC meta-transactions (0 gas), and
                    Broadcaster (B) will submit them on-chain.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={configureNative}>Sign &amp; Verify</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}

          {dep.state === 'ACTIVE' && (
            <div className="inline-flex items-center gap-1.5 text-xs text-success font-medium">
              <CheckCircle2 className="h-4 w-4" />
              Bloxchain roles &amp; guard verified on-chain. Ready for agent invocation.
            </div>
          )}
        </div>
      </div>

      {dep.vaultAddress && (
        <div className="rounded-lg border p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-medium">2. Vault Custody, Funding &amp; Emergency Admin</div>
              <p className="text-xs text-muted-foreground">
                Funding transfers TestToken directly to V. Revocation permanently blocks settlements and enables refund to A.
              </p>
            </div>
            {vaultState && (
              <div className="flex flex-wrap gap-3 font-mono text-xs">
                <span>Vault Balance: <strong>{vaultState.tokenBalance}</strong></span>
                <span>Available Budget: <strong>{vaultState.availableBudget}</strong></span>
                <span>Revoked: <strong>{String(vaultState.revoked)}</strong></span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-end gap-3 border-t pt-4">
            <div className="space-y-1.5">
              <Label htmlFor="fund-amt" className="text-xs">Fund Amount (base units)</Label>
              <Input
                id="fund-amt"
                value={fundAmount}
                onChange={(e) => setFundAmount(e.target.value)}
                className="h-9 w-44 font-mono text-xs"
              />
            </div>

            <AlertDialog>
              <AlertDialogTrigger
                render={
                  <Button variant="secondary" size="sm" disabled={busy || dep.state === 'REVOKED'}>
                    <Coins className="mr-1.5 h-3.5 w-3.5" />
                    Fund Vault
                  </Button>
                }
              />
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Fund WorkflowVault?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Send {fundAmount} base units on Base Sepolia to vault <span className="break-all font-mono">{dep.vaultAddress}</span>. Confirm the token and amount in your wallet.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={fundVault}>Confirm Transfer</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <AlertDialog>
              <AlertDialogTrigger
                render={
                  <Button variant="destructive" size="sm" disabled={busy || dep.state === 'REVOKED'}>
                    <ShieldOff className="mr-1.5 h-3.5 w-3.5" />
                    Governed Revoke
                  </Button>
                }
              />
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Permanently Revoke Policy?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently blocks all unsettled payouts on WorkflowVault {shortHex(dep.vaultAddress)}. Confirmed
                    past payouts are not reversed.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => runGovernedAdmin('revoke')}>Sign Revoke</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <AlertDialog>
              <AlertDialogTrigger
                render={
                  <Button variant="outline" size="sm" disabled={busy}>
                    <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                    Governed Refund
                  </Button>
                }
              />
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Refund Remaining Vault Balance to BasicAccount?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Requires the vault to be revoked first. Transfers all remaining TestToken from V back to BasicAccount A.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => runGovernedAdmin('refund')}>Sign Refund</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
      )}
    </div>
  );
}
