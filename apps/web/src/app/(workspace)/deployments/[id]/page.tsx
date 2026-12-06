'use client';

import { BroadcastRecovery } from '@/components/broadcast-recovery';
import { reconcileWalletTransaction, trackBroadcast, unknownBroadcast } from '@/lib/receipt';
import { publicError } from '@writarc/policy-ir/transaction-message';
import { useOperation } from '@/lib/use-operation';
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
import { useAccount, useSendTransaction, useSignTypedData } from 'wagmi';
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
  const { address, chainId } = useAccount();
  const { sendTransactionAsync } = useSendTransaction();
  const { signTypedDataAsync } = useSignTypedData();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [vaultState, setVaultState] = useState<any>(null);
  const [fundAmount, setFundAmount] = useState('10000000');
  const { busy, begin, end } = useOperation();
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');

  const [hash, setHash] = useState('');
  const [pending, setPending] = useState('');
  const prefix = `deployment:${id}:`;
  function restorePending() {
    const action = ['deploy', 'fund', 'guard', 'role', 'revoke', 'refund'].find(kind => localStorage.getItem(prefix + kind)) ?? '';
    setPending(action);
    if (action) setHash(localStorage.getItem(prefix + action)!);
  }
  useEffect(() => { setHash(''); restorePending(); }, [prefix]);

  async function load() {
    setLoading(true);
    try {
      const res = await apiFetch(`/deployments/${id}`);
      setData(res);
      if (res.deployment?.vaultAddress) {
        const vs = await apiFetch(`/deployments/${id}/vault-state`).catch(() => null);
        setVaultState(vs ?? res.chainState);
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

  async function walletTransaction(kind: 'deploy' | 'fund', checkOnly = false) {
    if (!begin()) return;
    setErr('');
    setStatus('Preparing transaction…');
    const endpoint = `/deployments/${id}${kind === 'fund' ? '/fund' : ''}`;
    try {
      await reconcileWalletTransaction(localStorage, prefix + kind, async () => {
        if (checkOnly) throw new Error('Confirmation was already checked. Refresh the deployment.');
        const prep = await apiFetch(`${endpoint}/prepare`, {
          method: 'POST', body: JSON.stringify(kind === 'fund' ? { amount: fundAmount } : {}),
        });
        setStatus('Waiting for wallet confirmation…');
        return trackBroadcast(localStorage, prefix + kind, () => sendTransactionAsync({ chainId: 84532, to: prep.to, data: prep.data }));
      }, txHash => apiFetch(`${endpoint}/reconcile`, {
        method: 'POST', body: JSON.stringify({ txHash }),
      }), txHash => {
        setHash(txHash);
        setStatus('Transaction submitted. Confirming on-chain…');
      });
      toast.success(kind === 'fund' ? 'Vault funding confirmed' : 'Vault deployment confirmed');
      await load();
    } catch (error) {
      setErr(publicError(error));
    } finally {
      restorePending();
      setStatus('');
      end();
    }
  }

  type RelayKind = 'guard' | 'role' | 'refund' | 'revoke';

  async function relay(kind: RelayKind, submit: () => Promise<string>) {
    await reconcileWalletTransaction(localStorage, prefix + kind, submit, hash =>
      apiFetch(`/deployments/${id}/relay-confirm`, {
        method: 'POST', body: JSON.stringify({ kind, hash }),
      }), hash => {
      setHash(hash);
      setStatus('Transaction submitted. Confirming guarded execution on-chain…');
    });
  }

  async function governedAction(kind: 'configure' | 'revoke' | 'refund') {
    if (!begin()) return;
    setErr('');
    try {
      const batches: RelayKind[] = kind === 'configure'
        ? ['guard', 'role'] : [kind];
      for (const batch of batches) {
        const config = batch === 'guard' || batch === 'role';
        if (localStorage.getItem(prefix + batch)) {
          await relay(batch, () => { throw new Error('Confirmation hash is missing.'); });
          continue;
        }
        setStatus(`Preparing ${batch} authorization…`);
        const endpoint = `/deployments/${id}/${config ? 'config' : batch}`;
        const prepared = await apiFetch(`${endpoint}/prepare`, {
          method: 'POST', body: JSON.stringify(config ? { kind: batch } : {}),
        });
        const prep = config ? prepared[batch] : prepared;
        if (config && !prep?.actionsCount) continue;
        await relay(batch, async () => {
          setStatus(`Waiting for your ${batch} signature…`);
          const signature = await signTypedDataAsync(prep.typedData);
          setStatus('Submitting signed authorization…');
          return trackBroadcast(localStorage, prefix + batch, async () => {
            const result = await apiFetch(`${endpoint}/${config ? 'submit' : 'reconcile'}`, {
              method: 'POST',
              body: JSON.stringify({ kind: batch, signedMetaTx: { ...prep.unsignedMetaTx, signature }, submitOnly: true }),
            });
            return result.txHash;
          });
        });
      }
      if (kind === 'configure') {
        setStatus('Verifying on-chain permissions…');
        const result = await apiFetch(`/deployments/${id}/verify`, { method: 'POST', body: '{}' });
        if (!result.ok) {
          await load();
          setErr('On-chain permissions differ from this policy. Review the configuration.');
          return;
        }
      }
      toast.success(kind === 'configure' ? 'On-chain permissions verified' : `Vault ${kind} confirmed`);
      await load();
    } catch (error) {
      setErr(publicError(error));
    } finally {
      restorePending();
      setStatus('');
      end();
    }
  }

  async function checkPending() {
    if (pending === 'deploy' || pending === 'fund') return walletTransaction(pending, true);
    if (!pending || !begin()) return;
    setErr('');
    try {
      await relay(pending as RelayKind, () => { throw new Error('Confirmation hash is missing.'); });
      toast.success('Guarded execution confirmed');
      await load();
    } catch (error) {
      setErr(publicError(error));
    } finally {
      restorePending();
      setStatus('');
      end();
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

  const cannotSubmit = busy || !!pending || !address || chainId !== 84532;
  const isOwner = address?.toLowerCase() === dep.account.owner?.toLowerCase();
  const revoked = vaultState?.revoked || dep.state === 'REVOKED';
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

      {hash === unknownBroadcast && pending && !busy && <BroadcastRecovery onResolve={value => {
        if (value) localStorage.setItem(prefix + pending, value);
        else localStorage.removeItem(prefix + pending);
        setHash(value);
        setErr('');
        restorePending();
      }} />}
      {hash && hash !== unknownBroadcast && <ExplorerLink kind="tx" value={hash} />}
      {pending && hash !== unknownBroadcast && !busy && <Button variant="outline" onClick={checkPending}>Check transaction confirmation</Button>}
      {(!address || chainId !== 84532) && <p className="text-sm text-muted-foreground">Connect a wallet on Base Sepolia to submit transactions.</p>}
      {address && !isOwner && <p className="text-sm text-muted-foreground">Connect the account owner wallet to manage permissions, revoke, or refund.</p>}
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
                  <Button disabled={cannotSubmit}>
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
                  <AlertDialogAction onClick={() => walletTransaction('deploy')}>Deploy Contract</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}

          {dep.vaultAddress && dep.state !== 'ACTIVE' && dep.state !== 'REVOKED' && (
            <AlertDialog>
              <AlertDialogTrigger
                render={
                  <Button disabled={cannotSubmit || !isOwner}>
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
                  <AlertDialogAction onClick={() => governedAction('configure')}>Sign &amp; Verify</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}

          {dep.state === 'ACTIVE' && !revoked && (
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
                  <Button variant="secondary" size="sm" disabled={!/^[1-9][0-9]*$/.test(fundAmount) || cannotSubmit || revoked}>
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
                  <AlertDialogAction onClick={() => walletTransaction('fund')}>Confirm Transfer</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <AlertDialog>
              <AlertDialogTrigger
                render={
                  <Button variant="destructive" size="sm" disabled={cannotSubmit || !isOwner || revoked}>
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
                  <AlertDialogAction onClick={() => governedAction('revoke')}>Sign Revoke</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            <AlertDialog>
              <AlertDialogTrigger
                render={
                  <Button variant="outline" size="sm" disabled={cannotSubmit || !isOwner || !revoked || vaultState?.tokenBalance === '0'}>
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
                  <AlertDialogAction onClick={() => governedAction('refund')}>Sign Refund</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
      )}
    </div>
  );
}
