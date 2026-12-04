'use client';

import {
  AlertCircle,
  ArrowRight,
  FolderPlus,
  Loader2,
  Plus,
  UserPlus,
  Workflow as WorkflowIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, PageHeader, PageSkeleton, shortHex, StatusBadge } from '@/components/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch, getActiveWorkspaceId, setActiveWorkspaceId } from '@/lib/api';

export default function HomePage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [me, setMe] = useState<any>(null);
  const [wsId, setWsId] = useState('');
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [wsName, setWsName] = useState('');
  const [wfName, setWfName] = useState('');
  const [wfTemplate, setWfTemplate] = useState<'v3-blank' | 'v3-starter' | 'v3-governed'>('v3-starter');
  const [approverAddr, setApproverAddr] = useState('');
  const [wsDialogOpen, setWsDialogOpen] = useState(false);
  const [wfDialogOpen, setWfDialogOpen] = useState(false);
  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState('');

  async function load() {
    setLoading(true);
    try {
      const data = await apiFetch('/me');
      setMe(data);
      const saved = getActiveWorkspaceId() || data.memberships?.[0]?.workspaceId || '';
      if (saved) {
        setWsId(saved);
        setActiveWorkspaceId(saved);
        const wfs = await apiFetch(`/workflows?workspaceId=${saved}`);
        setWorkflows(wfs.workflows ?? []);
      }
      setErr('');
    } catch (e: any) {
      setMe(null);
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function createWorkspace(e: React.FormEvent) {
    e.preventDefault();
    if (!wsName.trim()) return;
    setSubmitting(true);
    try {
      const ws = await apiFetch('/workspaces', { method: 'POST', body: JSON.stringify({ name: wsName.trim() }) });
      setActiveWorkspaceId(ws.id);
      setWsId(ws.id);
      setWsName('');
      setWsDialogOpen(false);
      toast.success(`Created workspace "${ws.name}"`);
      await load();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function createWorkflow(e: React.FormEvent) {
    e.preventDefault();
    if (!wsId) return;
    setSubmitting(true);
    try {
      const name = wfName.trim() || (wfTemplate === 'v3-governed' ? 'Governed Payout' : 'V3 Workflow');
      const v3Blank = {
        schemaVersion: 3,
        name,
        nodes: [],
        edges: [],
      };
      const v3Starter = {
        schemaVersion: 3,
        name,
        nodes: [
          {
            id: 'start',
            kind: 'trigger.manual',
            version: 1,
            label: 'Manual Trigger',
            config: {
              inputSchema: {
                type: 'object',
                properties: {
                  message: { type: 'string', minLength: 1, maxLength: 200 },
                  amount: { type: 'string', pattern: '^[0-9]+(\\.[0-9]+)?$' },
                },
                required: ['message', 'amount'],
                additionalProperties: false,
              },
              helpText: 'Provide message and decimal amount (6 decimals).',
              defaultInput: { message: 'Invoice #101', amount: '12.50' },
            },
            bindings: {},
            settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
          },
          {
            id: 'transform',
            kind: 'data.set',
            version: 1,
            label: 'Edit Fields',
            config: {
              fields: [
                {
                  targetKey: 'summary',
                  type: 'string',
                  valueBinding: { kind: 'ref', nodeId: 'start', port: 'out', path: ['input', 'message'] },
                },
                {
                  targetKey: 'amountBaseUnits',
                  type: 'decimal',
                  decimals: 6,
                  valueBinding: { kind: 'ref', nodeId: 'start', port: 'out', path: ['input', 'amount'] },
                },
              ],
            },
            bindings: {},
            settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
          },
          {
            id: 'output',
            kind: 'data.output',
            version: 1,
            label: 'Output',
            config: {
              fields: [
                {
                  targetKey: 'summary',
                  valueBinding: { kind: 'ref', nodeId: 'transform', port: 'out', path: ['summary'] },
                },
                {
                  targetKey: 'amountBaseUnits',
                  valueBinding: { kind: 'ref', nodeId: 'transform', port: 'out', path: ['amountBaseUnits'] },
                },
              ],
            },
            bindings: {},
            settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
          },
        ],
        edges: [
          { id: 'e_start_transform', from: 'start', fromPort: 'out', to: 'transform', toPort: 'in' },
          { id: 'e_transform_output', from: 'transform', fromPort: 'out', to: 'output', toPort: 'in' },
        ],
      };
      const v3Governed = {
        schemaVersion: 3,
        name,
        financial: {
          account: '0x0000000000000000000000000000000000000001',
          token: '0x693e2b15488998243ad64255cba0e1f58bd7786c',
          proposer: '0x0000000000000000000000000000000000000003',
          nativeRequester: '0x0000000000000000000000000000000000000003',
          riskReviewer: '0x0000000000000000000000000000000000000004',
          humanApprover: '0x0000000000000000000000000000000000000005',
          broadcaster: '0x0000000000000000000000000000000000000006',
          signerScheme: 'eoa',
          globalCapBaseUnits: '70000000',
          expiryUnix: Math.floor(Date.now() / 1000) + 86400,
        },
        nodes: [
          {
            id: 'start',
            kind: 'trigger.manual',
            version: 1,
            label: 'Manual Trigger',
            config: { inputSchema: { type: 'object' } },
            bindings: {},
            settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
          },
          {
            id: 'pay_A',
            kind: 'chain.protectedPayment',
            version: 1,
            label: 'Payment A',
            config: {
              actionId: 'A',
              recipient: '0x3333333333333333333333333333333333333333',
              maxAmountBaseUnits: '20000000',
              riskPrompt: 'Verify payout A matches invoice.',
            },
            bindings: {},
            settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
          },
          {
            id: 'pay_B',
            kind: 'chain.protectedPayment',
            version: 1,
            label: 'Payment B',
            config: {
              actionId: 'B',
              recipient: '0x4444444444444444444444444444444444444444',
              maxAmountBaseUnits: '50000000',
              riskPrompt: 'Verify payout B after A settles.',
            },
            bindings: {},
            settings: { timeoutMs: 30000, maxAttempts: 1, retryBackoffMs: 0, onError: 'stop' },
          },
        ],
        edges: [
          { id: 'e_start_A', from: 'start', fromPort: 'out', to: 'pay_A', toPort: 'in' },
          { id: 'e_A_B', from: 'pay_A', fromPort: 'out', to: 'pay_B', toPort: 'in' },
        ],
      };
      const source = wfTemplate === 'v3-blank' ? v3Blank : wfTemplate === 'v3-starter' ? v3Starter : v3Governed;
      const created = await apiFetch('/workflows', {
        method: 'POST',
        body: JSON.stringify({ workspaceId: wsId, name, source }),
      });
      setWfName('');
      setWfDialogOpen(false);
      toast.success('Policy draft created');
      router.push(`/studio/${created.workflow.id}`);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function inviteApprover(e: React.FormEvent) {
    e.preventDefault();
    if (!wsId || !approverAddr.trim()) return;
    setSubmitting(true);
    try {
      await apiFetch(`/workspaces/${wsId}/members`, {
        method: 'POST',
        body: JSON.stringify({ walletAddress: approverAddr.trim(), role: 'APPROVER' }),
      });
      toast.success(`Invited ${shortHex(approverAddr.trim())} as APPROVER`);
      setApproverAddr('');
      setInviteDialogOpen(false);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <PageSkeleton />;

  const activeMembership = me?.memberships?.find((m: any) => m.workspaceId === wsId);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Governance Overview"
        description="Author deterministic financial policies, compile Bloxchain permissions, and monitor live runs."
        actions={
          me ? (
            <>
              <Dialog open={wsDialogOpen} onOpenChange={setWsDialogOpen}>
                <DialogTrigger
                  render={
                    <Button variant="outline" size="sm">
                      <FolderPlus className="mr-1.5 h-4 w-4" />
                      New Workspace
                    </Button>
                  }
                />
                <DialogContent>
                  <form onSubmit={createWorkspace}>
                    <DialogHeader>
                      <DialogTitle>Create Workspace</DialogTitle>
                      <DialogDescription>You will be assigned OWNER of the new workspace.</DialogDescription>
                    </DialogHeader>
                    <div className="py-4 space-y-2">
                      <Label htmlFor="ws-name">Workspace Name</Label>
                      <Input
                        id="ws-name"
                        required
                        value={wsName}
                        onChange={(e) => setWsName(e.target.value)}
                        placeholder="writarc-treasury"
                      />
                    </div>
                    <DialogFooter>
                      <Button type="submit" disabled={submitting}>
                        {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Create Workspace
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>

              <Dialog open={inviteDialogOpen} onOpenChange={setInviteDialogOpen}>
                <DialogTrigger
                  render={
                    <Button variant="outline" size="sm" disabled={!wsId || activeMembership?.role !== 'OWNER'}>
                      <UserPlus className="mr-1.5 h-4 w-4" />
                      Invite Approver (H)
                    </Button>
                  }
                />
                <DialogContent>
                  <form onSubmit={inviteApprover}>
                    <DialogHeader>
                      <DialogTitle>Invite Human Approver (H)</DialogTitle>
                      <DialogDescription>
                        Grant APPROVER access to a separate wallet address for dual application + native review.
                      </DialogDescription>
                    </DialogHeader>
                    <div className="py-4 space-y-2">
                      <Label htmlFor="h-addr">Approver Wallet Address</Label>
                      <Input
                        id="h-addr"
                        required
                        value={approverAddr}
                        onChange={(e) => setApproverAddr(e.target.value)}
                        placeholder="0x..."
                        className="font-mono text-xs"
                      />
                    </div>
                    <DialogFooter>
                      <Button type="submit" disabled={submitting}>
                        {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Add Approver
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>

              <Dialog open={wfDialogOpen} onOpenChange={setWfDialogOpen}>
                <DialogTrigger
                  render={
                    <Button size="sm" disabled={!wsId || activeMembership?.role !== 'OWNER'}>
                      <Plus className="mr-1.5 h-4 w-4" />
                      New Policy Draft
                    </Button>
                  }
                />
                <DialogContent>
                  <form onSubmit={createWorkflow}>
                    <DialogHeader>
                      <DialogTitle>Create Policy Draft</DialogTitle>
                      <DialogDescription>
                        Creates a new draft policy and opens Policy Studio for DAG editing and compilation.
                      </DialogDescription>
                    </DialogHeader>
                    <div className="py-4 space-y-2">
                      <Label htmlFor="wf-name">Workflow Name</Label>
                      <Input
                        id="wf-name"
                        required
                        value={wfName}
                        onChange={(e) => setWfName(e.target.value)}
                        placeholder="Invoice Extraction or Sequential Payout"
                      />
                      <div className="pt-2 space-y-2">
                        <Label>Starting Template</Label>
                        <Select value={wfTemplate} onValueChange={(v) => v && setWfTemplate(v as any)}>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="v3-starter">V3 Starter: Manual → Edit Fields → Output</SelectItem>
                            <SelectItem value="v3-blank">V3 Blank Canvas (Add nodes in Studio)</SelectItem>
                            <SelectItem value="v3-governed">V3 Governed Sequential Payment (WorkflowVault)</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <DialogFooter>
                      <Button type="submit" disabled={submitting}>
                        {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Create &amp; Open Studio
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            </>
          ) : (
            <Button render={<Link href="/login" />} nativeButton={false} size="sm">
              Sign in with Ethereum
            </Button>
          )
        }
      />

      {!me && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>SIWE Session Required</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span>{err || 'Connect your wallet and sign a SIWE message to manage accounts, agents, and policies.'}</span>
            <Button render={<Link href="/login" />} nativeButton={false} size="sm" variant="outline">
              Go to SIWE Login
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {me && activeMembership && activeMembership.role !== 'OWNER' && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Approver-Only Workspace Access</AlertTitle>
          <AlertDescription>
            Your wallet has role <strong>{activeMembership.role}</strong> in{' '}
            <strong>{activeMembership.workspaceName}</strong>. Switch workspaces in the sidebar or create a new workspace
            to author and deploy policies.
          </AlertDescription>
        </Alert>
      )}

      {me && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-muted-foreground">Policies &amp; Deployments</h2>
            {activeMembership && (
              <Badge variant="outline" className="font-mono text-xs">
                {activeMembership.workspaceName} · {activeMembership.role}
              </Badge>
            )}
          </div>

          {workflows.length === 0 ? (
            <EmptyState
              icon={WorkflowIcon}
              title="No workflows in this workspace"
              description="Create your first governed policy draft to design an action DAG, compile Bloxchain permissions, and deploy a WorkflowVault."
              action={
                activeMembership?.role === 'OWNER' && (
                  <Button size="sm" onClick={() => setWfDialogOpen(true)}>
                    <Plus className="mr-1.5 h-4 w-4" />
                    New Policy Draft
                  </Button>
                )
              }
            />
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Workflow</TableHead>
                    <TableHead>Revision</TableHead>
                    <TableHead>Latest Deployment</TableHead>
                    <TableHead>Run Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {workflows.map((wf) => {
                    const dep = wf.versions?.[0]?.deployments?.[0];
                    return (
                      <TableRow key={wf.id}>
                        <TableCell className="font-medium">{wf.name}</TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">rev {wf.draftRevision}</TableCell>
                        <TableCell>
                          {dep ? <StatusBadge status={dep.state} /> : <span className="text-xs text-muted-foreground">Not published</span>}
                        </TableCell>
                        <TableCell>
                          {dep?.run ? <StatusBadge status={dep.run.status} /> : <span className="text-xs text-muted-foreground">—</span>}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="inline-flex items-center gap-2">
                            <Button render={<Link href={`/studio/${wf.id}`} />} nativeButton={false} variant="outline" size="sm" className="h-7 text-xs">
                              Studio
                              <ArrowRight className="ml-1 h-3 w-3" />
                            </Button>
                            {dep && (
                              <Button render={<Link href={`/deployments/${dep.id}`} />} nativeButton={false} variant="secondary" size="sm" className="h-7 text-xs">
                                Deployment
                              </Button>
                            )}
                            {dep?.run && (
                              <Button render={<Link href={`/runs/${dep.run.id}`} />} nativeButton={false} variant="ghost" size="sm" className="h-7 text-xs">
                                Run
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
