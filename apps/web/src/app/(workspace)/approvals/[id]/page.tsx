'use client';

import { publicError, transactionMessage } from '@writarc/policy-ir/transaction-message';
import { useOperation } from '@/lib/use-operation';
import { AlertCircle, CheckCircle2, Loader2, ShieldAlert, XCircle } from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAccount, useSignTypedData } from 'wagmi';
import { baseSepolia } from 'wagmi/chains';
import { ExplorerLink, PageHeader, PageSkeleton, StatusBadge } from '@/components/shared';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api';

export default function ApprovalDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { address, chainId } = useAccount();
  const { signTypedDataAsync } = useSignTypedData();
  const [loading, setLoading] = useState(true);
  const [approval, setApproval] = useState<any>(null);
  const { busy: busy, begin, end } = useOperation();
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');

  async function load() {
    setLoading(true);
    try {
      const d = await apiFetch(`/approvals/${id}`);
      setApproval(d.approval);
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

  async function signApproval() {
    if (busy || !address || chainId !== baseSepolia.id || wrongWallet || Date.now() >= Date.parse(approval.deadline)) return;
    setErr('');
    if (!begin()) return;
    setStatus('Preparing fresh EIP-712 typed data...');
    try {
      const prep = await apiFetch(`/approvals/${id}/prepare-signature`, { method: 'POST', body: '{}' });
      setStatus(`Awaiting ${approval.kind} wallet signature...`);
      const signature = await signTypedDataAsync(prep.typedData);
      setStatus('Submitting your approval…');
      await apiFetch(`/approvals/${id}/signature`, {
        method: 'POST',
        body: JSON.stringify({
          signature,
          ...(prep.unsignedMetaTx ? { unsignedMetaTx: prep.unsignedMetaTx } : {}),
        }),
      });
      setApproval((current: any) => ({ ...current, status: 'SIGNED' }));
      toast.success(`${approval.kind} approval signed and submitted`);
      router.push(`/runs/${approval.intent.actionRun.runId}`);
    } catch (e: any) {
      setErr(e instanceof Error && e.name === 'ApiError' ? publicError(e) : transactionMessage(e));
      setStatus('');
    } finally {
      setStatus('');
      end();
    }
  }

  async function decline() {
    if (busy) return;
    setErr('');
    if (!begin()) return;
    setStatus('Submitting your rejection…');
    try {
      await apiFetch(`/approvals/${id}/decline`, { method: 'POST', body: '{}' });
      toast.info('Approval rejected');
      await load();
    } catch (e: any) {
      setErr(e instanceof Error && e.name === 'ApiError' ? publicError(e) : transactionMessage(e));
    } finally {
      end();
      setStatus('');
    }
  }

  if (loading) return <PageSkeleton />;
  if (!approval) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{err || 'Approval not found'}</AlertDescription>
      </Alert>
    );
  }

  const wrongWallet = Boolean(address && approval.expectedSigner.toLowerCase() !== address.toLowerCase());
  const expired = new Date(approval.deadline).getTime() < Date.now();
  const intent = approval.intent;
  const fields = intent.typedFields ?? {};
  const workflow = intent.actionRun?.run?.deployment?.version?.workflow;
  const token = fields.token;
  const application = approval.kind === 'APPLICATION';

  return (
    <div className="space-y-6">
      <PageHeader
        title={application ? 'Application approval' : 'Bloxchain approval'}
        description={
          application
            ? 'Step 1 of 2. Review the proposed operation before Writarc requests native approval.'
            : 'Step 2 of 2. Review the pending on-chain request before authorizing Bloxchain execution.'
        }
        actions={
          <>
            <Badge variant="outline" className="font-mono text-xs">{approval.kind}</Badge>
            <StatusBadge status={approval.status} />
          </>
        }
      />

      {err && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{err}</AlertDescription>
        </Alert>
      )}

      {wrongWallet && (
        <Alert variant="destructive">
          <ShieldAlert className="h-4 w-4" />
          <AlertTitle>Wallet Mismatch</AlertTitle>
          <AlertDescription>
            Switch to the approver wallet shown below.
          </AlertDescription>
        </Alert>
      )}

      {approval.status === 'PENDING' && (!address || chainId !== baseSepolia.id) && (
        <Alert><AlertTitle>{address ? 'Switch to Base Sepolia' : 'Connect the approver wallet'}</AlertTitle><AlertDescription>Use the wallet menu to connect on Base Sepolia before signing.</AlertDescription></Alert>
      )}

      {expired && approval.status === 'PENDING' && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Approval Deadline Elapsed</AlertTitle>
          <AlertDescription>This approval has expired and cannot be signed.</AlertDescription>
        </Alert>
      )}

      {status && (
        <Alert>
          <Loader2 className="h-4 w-4 animate-spin" />
          <AlertDescription>{status}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <section className="min-w-0 rounded-md border bg-card p-4">
          <h2 className="mb-3 text-sm font-semibold">Operation details</h2>
          <dl className="grid grid-cols-[minmax(6rem,auto)_minmax(0,1fr)] items-center gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Workflow</dt><dd className="break-words">{workflow?.name ?? 'Unavailable'}</dd>
            <dt className="text-muted-foreground">Action</dt><dd className="break-all font-mono text-xs">{intent.actionRun?.actionId ?? 'Unavailable'}</dd>
            <dt className="text-muted-foreground">Network</dt><dd>Base Sepolia</dd>
            {fields.recipient && <><dt className="text-muted-foreground">Recipient</dt><dd><ExplorerLink kind="address" value={fields.recipient} /></dd></>}
            {fields.amount !== undefined && <><dt className="text-muted-foreground">Amount</dt><dd className="break-all font-mono text-xs">{fields.amount} <span className="font-sans text-muted-foreground">base units</span></dd></>}
            {token && <><dt className="text-muted-foreground">Token contract</dt><dd><ExplorerLink kind="address" value={token} /></dd></>}
            <dt className="text-muted-foreground">Proposer wallet</dt><dd><ExplorerLink kind="address" value={intent.proposerAddress} /></dd>
            <dt className="text-muted-foreground">Approver wallet</dt><dd><ExplorerLink kind="address" value={approval.expectedSigner} /></dd>
            <dt className="text-muted-foreground">Expires</dt><dd>{new Date(approval.deadline).toLocaleString()}</dd>
          </dl>
        </section>

        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Risk review</AlertTitle>
          <AlertDescription className="mt-2 space-y-1 break-words text-sm">
            <div>Decision: <strong>{approval.intent.riskReview?.decision ?? 'N/A'}</strong></div>
            <div>Rationale: {approval.intent.riskReview?.rationale ?? 'N/A'}</div>
            <div className="break-all font-mono text-xs text-muted-foreground">
              Signer: {approval.intent.riskReview?.recoveredAddress ?? 'N/A'}
            </div>
          </AlertDescription>
        </Alert>
      </div>

      <Accordion className="rounded-lg border px-4">
        <AccordionItem value="typed-data" className="border-none">
          <AccordionTrigger className="text-xs font-medium">Inspect Raw EIP-712 Typed Data</AccordionTrigger>
          <AccordionContent>
            <pre className="max-h-72 overflow-auto rounded bg-muted p-3 font-mono text-xs">
              {JSON.stringify(approval.typedData, null, 2)}
            </pre>
          </AccordionContent>
        </AccordionItem>
      </Accordion>

      {approval.status === 'PENDING' && (
        <div className="flex flex-wrap gap-3">
          <AlertDialog>
            <AlertDialogTrigger
              render={
                <Button disabled={!address || chainId !== baseSepolia.id || wrongWallet || expired || busy}>
                  {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
                  Approve
                </Button>
              }
            />
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Approve this operation?</AlertDialogTitle>
                <AlertDialogDescription>
                  Your wallet will sign an authorization on Base Sepolia.
                  {fields.amount !== undefined && <> Amount: {fields.amount} base units.</>}
                  {fields.recipient && <> Recipient: <span className="break-all font-mono">{fields.recipient}</span>.</>}
                  {token && <> Token: <span className="break-all font-mono">{token}</span>.</>}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={signApproval}>Sign approval</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog>
            <AlertDialogTrigger
              render={
                <Button variant="destructive" disabled={busy}>
                  <XCircle className="mr-2 h-4 w-4" />
                  Reject
                </Button>
              }
            />
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Reject this operation?</AlertDialogTitle>
                <AlertDialogDescription>
                  Marks this approval DECLINED locally and stops the action. Existing on-chain native requests must be
                  revoked via Governed Revoke if needed.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={decline}>Reject operation</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      )}
    </div>
  );
}
