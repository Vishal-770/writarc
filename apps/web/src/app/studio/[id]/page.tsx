'use client';

import { ArrowLeft, ArrowUpRight, Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { PageSkeleton } from '@/components/shared';
import { V3Studio } from '@/components/studio/v3-studio';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api';

function convertV1ToV3Draft(wf: any) {
  const src = wf.draftSource ?? {};
  const actions: any[] = src.actions ?? [];
  const nodes: any[] = [
    {
      id: 'start',
      kind: 'trigger.manual',
      version: 1,
      label: 'Manual Trigger',
      config: { inputSchema: { type: 'object' } },
      bindings: {},
      settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
    },
    ...actions.map((a) => ({
      id: `pay_${a.id}`,
      kind: 'chain.protectedPayment',
      version: 1,
      label: `Payment ${a.id}`,
      config: {
        actionId: a.id,
        recipient: a.recipient,
        maxAmountBaseUnits: a.maxAmount,
        riskPrompt: 'Verify payout matches policy constraints.',
      },
      bindings: {},
      settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
    })),
  ];

  const edges: any[] = [];
  for (const a of actions) {
    const reqs: string[] = a.requires ?? [];
    if (reqs.length === 0) {
      edges.push({ id: `e_start_${a.id}`, from: 'start', fromPort: 'out', to: `pay_${a.id}`, toPort: 'in' });
    } else {
      for (const r of reqs) {
        edges.push({ id: `e_${r}_${a.id}`, from: `pay_${r}`, fromPort: 'out', to: `pay_${a.id}`, toPort: 'in' });
      }
    }
  }

  return {
    schemaVersion: 3,
    name: wf.name,
    financial: {
      account: src.account,
      token: src.token,
      proposer: src.actors?.proposer?.address ?? src.actors?.requester,
      nativeRequester: src.actors?.requester,
      riskReviewer: src.actors?.reviewer,
      humanApprover: src.actors?.approver,
      broadcaster: '0x0000000000000000000000000000000000000000',
      signerScheme: src.actors?.proposer?.scheme ?? 'eoa',
      globalCapBaseUnits: src.totalBudget ?? '0',
      expiryUnix: Number(src.expiry ?? Math.floor(Date.now() / 1000) + 86400),
    },
    nodes,
    edges,
  };
}

export default function StudioPage() {
  const { id } = useParams<{ id: string }>();
  const [loading, setLoading] = useState(true);
  const [workflow, setWorkflow] = useState<any>(null);
  const [err, setErr] = useState('');
  const [upgrading, setUpgrading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`/workflows/${id}`);
      setWorkflow(res.workflow);
      setErr('');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function upgradeDraft() {
    if (!workflow) return;
    setUpgrading(true);
    try {
      const v3 = convertV1ToV3Draft(workflow);
      await apiFetch(`/workflows/${id}/draft`, {
        method: 'PUT',
        body: JSON.stringify({
          source: v3,
          layout: {},
          expectedRevision: workflow.draftRevision,
        }),
      });
      toast.success('Upgraded draft to V3 Graph');
      await load();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setUpgrading(false);
    }
  }

  if (loading) {
    return (
      <div className="p-6">
        <PageSkeleton />
      </div>
    );
  }

  if (!workflow) {
    return (
      <div className="p-6 max-w-lg mx-auto space-y-4">
        <Alert variant="destructive">
          <AlertTitle>Unable to load workflow</AlertTitle>
          <AlertDescription>{err || 'Workflow not found'}</AlertDescription>
        </Alert>
        <Button variant="outline" render={<Link href="/" />}>
          <ArrowLeft className="mr-1.5 h-4 w-4" />
          Back to Overview
        </Button>
      </div>
    );
  }

  if (workflow.draftSource?.schemaVersion !== 3) {
    return (
      <div className="p-6 max-w-lg mx-auto space-y-4">
        <Alert>
          <AlertTitle>Legacy v1 Draft Detected</AlertTitle>
          <AlertDescription>
            This workflow draft uses the deprecated v1 action-only format. Upgrade a copy of its draft to V3 to edit it in the V3 Studio.
          </AlertDescription>
        </Alert>
        <div className="flex gap-2">
          <Button variant="outline" render={<Link href="/" />}>
            <ArrowLeft className="mr-1.5 h-4 w-4" />
            Back
          </Button>
          <Button onClick={upgradeDraft} disabled={upgrading}>
            {upgrading && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Upgrade Draft to V3
            <ArrowUpRight className="ml-1.5 h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  }

  return <V3Studio workflowId={id} initialWorkflow={workflow} onReload={load} />;
}
