'use client';

import { AlertCircle, CheckCircle2, Loader2, ShieldAlert, XCircle } from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAccount, useSignTypedData } from 'wagmi';
import { CopyButton, PageHeader, PageSkeleton, StatusBadge } from '@/components/shared';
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
  const { address } = useAccount();
  const { signTypedDataAsync } = useSignTypedData();
  const [loading, setLoading] = useState(true);
  const [approval, setApproval] = useState<any>(null);
  const [busy, setBusy] = useState(false);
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
    setErr('');
    setBusy(true);
    setStatus('Preparing fresh EIP-712 typed data...');
    try {
      const prep = await apiFetch(`/approvals/${id}/prepare-signature`, { method: 'POST', body: '{}' });
      setStatus(`Awaiting ${approval.kind} wallet signature...`);
      const signature = await signTypedDataAsync(prep.typedData);
      await apiFetch(`/approvals/${id}/signature`, {
        method: 'POST',
        body: JSON.stringify({
          signature,
          ...(prep.unsignedMetaTx ? { unsignedMetaTx: prep.unsignedMetaTx } : {}),
        }),
      });
      toast.success(`${approval.kind} approval signed and submitted`);
      router.push(`/runs/${approval.intent.actionRun.runId}`);
    } catch (e: any) {
      setErr(e.message);
      toast.error(e.message);
      setStatus('');
    } finally {
      setBusy(false);
    }
  }

  async function decline() {
    setErr('');
    setBusy(true);
    try {
      await apiFetch(`/approvals/${id}/decline`, { method: 'POST', body: '{}' });
      toast.info('Approval declined locally');
      await load();
    } catch (e: any) {
      setErr(e.message);
      toast.error(e.message);
    } finally {
      setBusy(false);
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

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${approval.kind} Approval Review`}
        description={
          approval.kind === 'APPLICATION'
            ? 'Stage 1/2: Authorizes WorkflowVault application intent digest.'
            : 'Stage 2/2: Authorizes native Bloxchain executeWithTimeLock meta-transaction.'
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
            Connected wallet ({address}) does not match expected Human Approver ({approval.expectedSigner}).
          </AlertDescription>
        </Alert>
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
        <div className="rounded-lg border p-4 space-y-2 text-xs font-mono">
          <div className="font-sans text-sm font-medium">Frozen Financial Parameters</div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Action</span>
            <span>{approval.intent.actionRun?.actionId} (index {approval.intent.actionRun?.actionIndex})</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Recipient</span>
            <span className="inline-flex items-center gap-1">
              {approval.intent.typedFields.recipient}
              <CopyButton value={approval.intent.typedFields.recipient} label="Copied recipient" />
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Amount (base units)</span>
            <span className="font-semibold">{approval.intent.typedFields.amount}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Expected Signer (H)</span>
            <span>{approval.expectedSigner}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Deadline</span>
            <span>{new Date(approval.deadline).toLocaleString()}</span>
          </div>
        </div>

        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Risk Agent Attestation (Untrusted Advisory Text)</AlertTitle>
          <AlertDescription className="mt-2 space-y-1 text-xs">
            <div>Decision: <strong>{approval.intent.riskReview?.decision ?? 'N/A'}</strong></div>
            <div>Rationale: {approval.intent.riskReview?.rationale ?? 'N/A'}</div>
            <div className="font-mono text-[11px] text-muted-foreground">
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
                <Button disabled={wrongWallet || expired || busy}>
                  {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
                  Sign {approval.kind} Approval
                </Button>
              }
            />
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Confirm {approval.kind} Signature?</AlertDialogTitle>
                <AlertDialogDescription>
                  You are signing {approval.kind} authorization for {approval.intent.typedFields.amount} base units to{' '}
                  {approval.intent.typedFields.recipient}.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={signApproval}>Sign Typed Data</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog>
            <AlertDialogTrigger
              render={
                <Button variant="destructive" disabled={busy}>
                  <XCircle className="mr-2 h-4 w-4" />
                  Decline
                </Button>
              }
            />
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Decline Approval?</AlertDialogTitle>
                <AlertDialogDescription>
                  Marks this approval DECLINED locally and stops the action. Existing on-chain native requests must be
                  revoked via Governed Revoke if needed.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction onClick={decline}>Decline Approval</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      )}
    </div>
  );
}
