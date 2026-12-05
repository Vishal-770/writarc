'use client';

import { ArrowRight, Bot, Check, KeyRound, Loader2, Plus, Terminal } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CopyButton, EmptyState, PageHeader, PageSkeleton, shortHex, StatusBadge } from '@/components/shared';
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
import { dateTime } from '@/lib/workspace-resources';
import { apiFetch, getActiveWorkspaceId } from '@/lib/api';

export default function AgentsPage() {
  const [wsId, setWsId] = useState('');
  const [loading, setLoading] = useState(true);
  const [agents, setAgents] = useState<any[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [provider, setProvider] = useState('CLAUDE_CODE');
  const [role, setRole] = useState('GENERAL');
  const [intentAddress, setIntentAddress] = useState('');
  const [pairingInfo, setPairingInfo] = useState<{ agentId: string; pairingId: string; pairingCode: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState('');

  async function load(id?: string) {
    const active = id ?? wsId;
    if (!active) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const d = await apiFetch(`/agents?workspaceId=${active}`);
      setAgents(d.agents ?? []);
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

  async function addAgent(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setSubmitting(true);
    try {
      const trimmedAddr = intentAddress.trim();
      await apiFetch('/agents', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId: wsId,
          name,
          provider,
          role,
          ...(trimmedAddr ? { intentAddress: trimmedAddr, nativeAddress: role === 'PROPOSER' ? trimmedAddr : undefined } : {}),
        }),
      });
      setName('');
      setIntentAddress('');
      setCreateOpen(false);
      toast.success('Agent registered');
      await load();
    } catch (e: any) {
      setErr(e.message);
      toast.error(e.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function generatePairing(agentId: string) {
    setErr('');
    try {
      const p = await apiFetch(`/agents/${agentId}/pairings`, { method: 'POST', body: '{}' });
      setPairingInfo({ agentId, pairingId: p.pairingId, pairingCode: p.pairingCode });
      toast.success('Generated one-time pairing code');
      await load();
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  async function confirmPairing(agentId: string, pairingId: string) {
    setErr('');
    try {
      await apiFetch(`/agents/${agentId}/pairings/${pairingId}/confirm`, { method: 'POST', body: '{}' });
      toast.success('Pairing confirmed! Run connector redeem locally.');
      await load();
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  if (loading) return <PageSkeleton />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Agent Hub"
        description="Register external BYOA agents, pair local MCP connectors, and configure 2-of-2 DKLs23 MPC signers."
        actions={
          <Dialog open={createOpen} onOpenChange={setCreateOpen}>
            <DialogTrigger
              render={
                <Button size="sm" disabled={!wsId}>
                  <Plus className="mr-1.5 h-4 w-4" />
                  Register Agent
                </Button>
              }
            />
            <DialogContent>
              <form onSubmit={addAgent}>
                <DialogHeader>
                  <DialogTitle>Register External Agent</DialogTitle>
                  <DialogDescription>
                    Bind an external agent identity. No private keys or model API keys are uploaded.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4 py-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="agent-name">Agent Label</Label>
                    <Input
                      id="agent-name"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="proposer-antigravity"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label>Client Provider</Label>
                      <Select value={provider} onValueChange={(v) => v && setProvider(v)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="CLAUDE_CODE">Claude Code</SelectItem>
                          <SelectItem value="CODEX">Codex CLI</SelectItem>
                          <SelectItem value="ANTIGRAVITY">Antigravity</SelectItem>
                          <SelectItem value="CUSTOM">Custom SDK</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label>Agent Role</Label>
                      <Select value={role} onValueChange={(v) => v && setRole(v)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="GENERAL">General Worker (Walletless)</SelectItem>
                          <SelectItem value="TASK_EXECUTOR">Task Executor (Ordinary BYOA)</SelectItem>
                          <SelectItem value="PROPOSER">Financial Proposer (P)</SelectItem>
                          <SelectItem value="RISK_REVIEWER">Risk Reviewer (R)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="agent-addr">Signer Public Address (Optional — for financial roles)</Label>
                    <Input
                      id="agent-addr"
                      value={intentAddress}
                      onChange={(e) => setIntentAddress(e.target.value)}
                      placeholder="0x... (optional for walletless agents)"
                      className="font-mono text-xs"
                    />
                  </div>
                </div>
                <DialogFooter>
                  <Button type="submit" disabled={submitting}>
                    {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    Register Agent
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        }
      />

      {!wsId && (
        <Alert>
          <AlertTitle>No Workspace Selected</AlertTitle>
          <AlertDescription>Sign in via SIWE and select or create a workspace on Overview first.</AlertDescription>
        </Alert>
      )}

      {err && (
        <Alert variant="destructive">
          <AlertDescription>{err}</AlertDescription>
        </Alert>
      )}

      {pairingInfo && (() => {
        const pairedAgent = agents.find((a) => a.id === pairingInfo.agentId);
        const isWalletless = !pairedAgent?.intentAddress && !pairedAgent?.nativeAddress;
        const slug = pairingInfo.agentId.slice(0, 8);
        const apiOrigin =
          process.env.NEXT_PUBLIC_API_ORIGIN ||
          (typeof window !== 'undefined'
            ? window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
              ? `${window.location.protocol}//${window.location.hostname}:4000`
              : window.location.origin
            : '');
        const fullPairCmd = `writarc-connector pair --profile ${slug} --code ${pairingInfo.pairingCode}${isWalletless ? ' --walletless' : ' --with-wallet'}${apiOrigin ? ` --api ${apiOrigin}` : ''}`;
        const fullRedeemCmd = `writarc-connector redeem --profile ${slug} --handle '<redemptionHandle>'`;
        return (
          <Alert>
            <Terminal className="h-4 w-4" />
            <AlertTitle className="flex items-center justify-between">
              <span>Step-by-Step Pairing ({pairedAgent?.name ?? slug})</span>
              <Link href={`/agents/${pairingInfo.agentId}?tab=mcp`} className="text-xs font-medium text-primary-text hover:underline">
                Open Connect &amp; Run →
              </Link>
            </AlertTitle>
            <AlertDescription className="mt-2 space-y-2.5">
              <div className="text-xs text-muted-foreground">
                1. Install once: <code>npm install -g @writarc/agent-connector@0.1.1</code>
              </div>
              <div className="flex items-center justify-between gap-2 rounded bg-muted px-3 py-2 font-mono text-xs break-all">
                <span>2. {fullPairCmd}</span>
                <CopyButton value={fullPairCmd} label="Copied pair command" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  3. Click <strong>Confirm Pairing</strong>, then run <code>redeem</code>:
                </span>
                <Button size="sm" onClick={() => confirmPairing(pairingInfo.agentId, pairingInfo.pairingId)}>
                  <Check className="mr-1.5 h-3.5 w-3.5" />
                  Confirm Pairing
                </Button>
              </div>
              <div className="flex items-center justify-between gap-2 rounded bg-muted px-3 py-2 font-mono text-xs break-all">
                <span>4. {fullRedeemCmd}</span>
                <CopyButton value={fullRedeemCmd} label="Copied redeem command" />
              </div>
            </AlertDescription>
          </Alert>
        );
      })()}

      {agents.length === 0 ? (
        <EmptyState
          icon={Bot}
          title="No agents registered"
          description="Register an existing agent, then pair its local MCP connector or configure a task runner."
          action={
            wsId && (
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="mr-1.5 h-4 w-4" />
                Register Agent
              </Button>
            )
          }
        />
      ) : (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Provider</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Signer Scheme</TableHead>
                <TableHead>Intent Address</TableHead>
                <TableHead>Connection</TableHead>
                <TableHead>Last heartbeat</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {agents.map((a) => {
                const installation = a.installations?.[0];
                const connectionStatus = a.lifecycle === 'DISABLED' ? 'Revoked'
                  : a.lifecycle === 'PAIRING' ? 'Pending pairing'
                  : installation?.lastSeen ? installation.health : installation ? 'Awaiting heartbeat' : 'Disconnected';
                return <TableRow key={a.id}>
                  <TableCell className="font-medium">{a.name}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className="font-mono text-[11px]">
                      {a.provider}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{a.role}</TableCell>
                  <TableCell>
                    <Badge variant="secondary" className="font-mono text-[11px]">
                      {a.signerScheme === 'mpc' ? '2-of-2 MPC' : 'EOA'}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    <span className="inline-flex items-center gap-1">
                      {shortHex(a.intentAddress, 8, 6)}
                      <CopyButton value={a.intentAddress} label="Copied signer address" />
                    </span>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={connectionStatus} />
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{installation?.lastSeen ? dateTime.format(new Date(installation.lastSeen)) : '—'}</TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center gap-2">
                      <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => generatePairing(a.id)}>
                        <KeyRound className="mr-1 h-3 w-3" />
                        Pair
                      </Button>
                      <Button render={<Link href={`/agents/${a.id}`} />} nativeButton={false} size="sm" variant="secondary" className="h-7 text-xs">
                        Configure
                        <ArrowRight className="ml-1 h-3 w-3" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>;
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
