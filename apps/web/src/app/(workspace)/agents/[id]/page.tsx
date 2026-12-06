'use client';

import { useOperation } from '@/lib/use-operation';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  RefreshCw,
  Shield,
  Terminal,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CopyButton, EmptyState, PageHeader, PageSkeleton, shortHex, StatusBadge } from '@/components/shared';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { apiFetch } from '@/lib/api';

export default function AgentDetailPage() {
  const params = useParams<{ id: string }>();
  const agentId = params.id;
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('overview');
  const [data, setData] = useState<any>(null);
  const [pairing, setPairing] = useState<{ pairingId: string; pairingCode: string; expiresAt: string } | null>(null);
  const [rotatedToken, setRotatedToken] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<any>(null);
  const [instructions, setInstructions] = useState('');
  const [workspaceSigners, setWorkspaceSigners] = useState<any[]>([]);
  const [selectedSignerId, setSelectedSignerId] = useState('');
  const [peer0Id, setPeer0Id] = useState('party-0-operator');
  const [peer1Id, setPeer1Id] = useState('party-1-cosigner');
  const [peer0Endpoint, setPeer0Endpoint] = useState(() =>
    process.env.NEXT_PUBLIC_MPC_PEER0_URL ||
    (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
      ? 'http://127.0.0.1:4210'
      : '')
  );
  const [peer1Endpoint, setPeer1Endpoint] = useState(() =>
    process.env.NEXT_PUBLIC_MPC_PEER1_URL ||
    (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
      ? 'http://127.0.0.1:4211'
      : '')
  );
  const [mpcAddr, setMpcAddr] = useState('');
  const [mpcFingerprint, setMpcFingerprint] = useState('');
  const [mpcChallengeSig, setMpcChallengeSig] = useState('');
  const { busy, begin, end } = useOperation();
  const [signerDetail, setSignerDetail] = useState<{ challengeMessage?: string | null; ceremonies?: { id: string; expiresAt: string }[]; signingSessions?: { id: string; status: string; createdAt: string }[] }>();
  const [signerError, setSignerError] = useState('');
  const [err, setErr] = useState('');

  async function load() {
    setLoading(true);
    try {
      const res = await apiFetch(`/agents/${agentId}`);
      setData(res);
      setSelectedSignerId(res.agent?.signerProfileId ?? '');
      const latestCfg = res.agent?.profiles?.[0]?.config as any;
      setInstructions(latestCfg?.instructions ?? '');
      if (res.agent?.workspaceId) {
        apiFetch(`/signers?workspaceId=${res.agent.workspaceId}`)
          .then((s) => setWorkspaceSigners((s.signers ?? []).filter((x: any) => x.status === 'VERIFIED')))
          .catch(() => setWorkspaceSigners([]));
      }
      setErr('');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    setTab(requested === 'mpc' ? 'mpc' : 'overview');
    void load();
  }, [agentId]);

  const signerId = data?.signerProfile?.id;
  const signerState = data?.signerProfile?.status;
  useEffect(() => {
    setSignerDetail(undefined);
    setSignerError('');
    if (!signerId) return;
    const controller = new AbortController();
    apiFetch(`/signers/${signerId}`, { signal: controller.signal }).then(({ signerProfile }) => {
      if (!controller.signal.aborted) setSignerDetail(signerProfile);
    }).catch((cause) => {
      if (!controller.signal.aborted) setSignerError(cause instanceof Error ? cause.message : 'Unable to inspect signer.');
    });
    return () => controller.abort();
  }, [signerId, signerState]);

  async function handleCreatePairing() {
    setErr('');
    if (!begin()) return;
    try {
      const res = await apiFetch(`/agents/${agentId}/pairings`, { method: 'POST', body: '{}' });
      setPairing(res);
      setTab('mcp');
      toast.success('Generated one-time pairing code');
      await load();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      end();
    }
  }

  async function handleConfirmPairing() {
    if (!pairing) return;
    if (!begin()) return;
    try {
      await apiFetch(`/agents/${agentId}/pairings/${pairing.pairingId}/confirm`, { method: 'POST', body: '{}' });
      toast.success('Pairing confirmed! Run redeem locally.');
      await load();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      end();
    }
  }

  async function handleRotateToken() {
    setErr('');
    if (!begin()) return;
    try {
      const res = await apiFetch(`/agents/${agentId}/rotate-token`, { method: 'POST', body: '{}' });
      setRotatedToken(res.token);
      toast.success('Rotated installation token');
      await load();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      end();
    }
  }

  async function handleRevokeInstallation(instId: string) {
    setErr('');
    if (!begin()) return;
    try {
      await apiFetch(`/agents/${agentId}/installations/${instId}/revoke`, { method: 'POST', body: '{}' });
      toast.success('Installation revoked and unpaired');
      await load();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      end();
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!begin()) return;
    try {
      await apiFetch(`/agents/${agentId}/profile`, {
        method: 'PATCH',
        body: JSON.stringify({ instructions }),
      });
      toast.success('Saved new immutable AgentProfile version');
      await load();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      end();
    }
  }

  async function handleAssignSigner() {
    if (!selectedSignerId) return;
    if (!begin()) return;
    try {
      await apiFetch(`/agents/${agentId}/assign-signer`, {
        method: 'POST',
        body: JSON.stringify({ signerProfileId: selectedSignerId }),
      });
      toast.success('Assigned verified signer to agent');
      await load();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      end();
    }
  }

  async function handleTestConnection() {
    if (!begin()) return;
    try {
      const res = await apiFetch(`/agents/${agentId}/test`, { method: 'POST', body: '{}' });
      setTestResult(res);
      if (res.ok) toast.success('Agent connectivity verified');
      else toast.warning('Agent is not actively connected');
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      end();
    }
  }

  if (loading && data?.agent?.id !== agentId) return <PageSkeleton />;
  if (!data) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertDescription>{err || 'Agent not found'}</AlertDescription>
      </Alert>
    );
  }

  const { agent, signerProfile, allowedScopes } = data;
  const profileSlug = agentId.slice(0, 8);
  const apiOrigin =
    process.env.NEXT_PUBLIC_API_ORIGIN ||
    (typeof window !== 'undefined'
      ? window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
        ? `${window.location.protocol}//${window.location.hostname}:4000`
        : window.location.origin
      : '');
  const peer0Url = peer0Endpoint.trim() || '<peer0-url>';
  const peer1Url = peer1Endpoint.trim() || '<peer1-url>';
  const connectorCmd = `writarc-connector mcp --profile ${profileSlug}`;
  const isWalletless = !agent.intentAddress && !agent.nativeAddress;
  const apiFlag = apiOrigin ? ` --api ${apiOrigin}` : '';
  const pairCommand =
    pairing &&
    `writarc-connector pair --profile ${profileSlug} --code ${pairing.pairingCode}${isWalletless ? ' --walletless' : ' --with-wallet'}${apiFlag}`;
  const redeemCommand = `writarc-connector redeem --profile ${profileSlug} --handle '<redemptionHandle>'`;
  const runnerCommand = `writarc-connector runner --profile ${profileSlug}`;
  const ceremony = signerDetail?.ceremonies?.find((entry) => entry.id === signerProfile?.ceremonyId);
  const keygenCommand = signerProfile && `writarc-mpc keygen --ceremony ${signerProfile.ceremonyId} --peer0 ${peer0Url} --peer1 ${peer1Url}`;
  const challengeMessage =
    signerDetail?.challengeMessage ??
    (signerProfile?.ceremonyId && signerProfile?.publicAddress
      ? `Writarc MPC Ceremony Proof ${signerProfile.ceremonyId} (profile:${signerProfile.id}, address:${String(signerProfile.publicAddress).toLowerCase()})`
      : '');
  const signChallengeCommand =
    signerProfile &&
    `writarc-mpc sign-challenge --ceremony ${signerProfile.ceremonyId} --profile ${signerProfile.id} --address ${signerProfile.publicAddress} --peer0 ${peer0Url} --peer1 ${peer1Url}`;

  async function changeSigner(action: 'create' | 'record' | 'confirm' | 'revoke') {
    if (busy) return;
    if (!begin()) return;
    setSignerError('');
    try {
      if (action === 'create') {
        await apiFetch('/signers/ceremonies', {
          method: 'POST', body: JSON.stringify({ agentId, participant0PeerId: peer0Id.trim(), participant1PeerId: peer1Id.trim() }),
        });
      } else if (action === 'record') {
        await apiFetch(`/signers/ceremonies/${signerProfile.ceremonyId}/result`, {
          method: 'POST', body: JSON.stringify({ publicAddress: mpcAddr.trim(), publicKeyFingerprint: mpcFingerprint.trim() }),
        });
      } else if (action === 'confirm') {
        await apiFetch(`/signers/ceremonies/${signerProfile.ceremonyId}/confirm`, {
          method: 'POST',
          body: JSON.stringify({
            challengeMessage,
            challengeSignature: mpcChallengeSig.trim(),
          }),
        });
      } else {
        await apiFetch(`/signers/${signerProfile.id}/revoke`, { method: 'POST', body: '{}' });
      }
      toast.success({ create: 'Key ceremony started', record: 'Public result recorded', confirm: 'Threshold address confirmed', revoke: 'Signer revoked' }[action]);
      await load();
    } catch (cause) {
      setSignerError(cause instanceof Error ? cause.message : 'Unable to update signer.');
    } finally {
      end();
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={agent.name}
        description={`${agent.role} · ${agent.provider} · ${agent.intentAddress ? `Intent Signer (${agent.signerScheme.toUpperCase()}): ${agent.intentAddress}` : 'Walletless Off-Chain Agent'}`}
        actions={
          <>
            <StatusBadge status={agent.lifecycle} />
            <Button variant="outline" size="sm" disabled={busy} onClick={handleTestConnection}>
              <Activity className="mr-1.5 h-3.5 w-3.5" />
              Test Connectivity
            </Button>
            <Button size="sm" disabled={busy} onClick={handleCreatePairing}>
              <KeyRound className="mr-1.5 h-3.5 w-3.5" />
              Generate Pairing Code
            </Button>
          </>
        }
      />

      {err && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{err}</AlertDescription>
        </Alert>
      )}

      {rotatedToken && (
        <Alert>
          <KeyRound className="h-4 w-4" />
          <AlertTitle className="flex items-center justify-between">
            <span>New Scoped Agent Token (shown once)</span>
            <CopyButton value={rotatedToken} label="Copied agent token" />
          </AlertTitle>
          <AlertDescription className="mt-1 font-mono text-xs break-all">{rotatedToken}</AlertDescription>
        </Alert>
      )}

      {testResult && (
        <Alert variant={testResult.ok ? 'default' : 'destructive'}>
          <Activity className="h-4 w-4" />
          <AlertTitle>{testResult.health === 'ONLINE' && testResult.lastSeen ? 'Connector reported online' : testResult.ok ? 'Credential available · waiting for heartbeat' : 'Connector disconnected'}</AlertTitle>
          <AlertDescription className="font-mono text-xs">
            Health: {testResult.health} | Active Credentials: {testResult.activeCredentialCount} | Last Seen:{' '}
            {testResult.lastSeen ?? 'Never'}
          </AlertDescription>
        </Alert>
      )}

      <Tabs value={tab} onValueChange={(value) => setTab(value)} className="space-y-4">
        <TabsList className="grid h-auto w-full grid-cols-2 sm:w-fit sm:grid-cols-4">
          <TabsTrigger value="overview">Overview &amp; Scopes</TabsTrigger>
          <TabsTrigger value="mcp">Connect &amp; Run</TabsTrigger>
          <TabsTrigger value="mpc">2-of-2 MPC</TabsTrigger>
          <TabsTrigger value="installations">Installations</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            <div className="space-y-4">
              <form onSubmit={handleSaveProfile} className="rounded-lg border p-4 space-y-4">
                <div className="text-sm font-medium">Policy Instructions</div>
                <div className="space-y-1.5">
                  <Label>Advisory Instructions</Label>
                  <Textarea rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
                </div>
                <Button type="submit" size="sm" disabled={busy}>
                  {busy && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                  Save Profile Version
                </Button>
              </form>

              <div className="rounded-lg border p-4 space-y-3">
                <div className="text-sm font-medium">Verified Signing Identity</div>
                <p className="text-xs text-muted-foreground">
                  Optional for off-chain tasks. Required only when this agent authorizes financial intents.
                </p>
                <div className="flex gap-2">
                  <Select value={selectedSignerId} onValueChange={(v) => setSelectedSignerId(v ?? '')}>
                    <SelectTrigger className="font-mono text-xs">
                      <SelectValue placeholder="Select verified EOA or MPC signer" />
                    </SelectTrigger>
                    <SelectContent>
                      {workspaceSigners.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {(s.label || s.scheme)} · {shortHex(s.publicAddress)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button type="button" size="sm" variant="secondary" disabled={busy || !selectedSignerId} onClick={handleAssignSigner}>
                    Assign Signer
                  </Button>
                </div>
              </div>
            </div>

            <div className="rounded-lg border p-4 space-y-4">
              <div className="text-sm font-medium">Allowed Scopes</div>
              <div className="flex flex-wrap gap-1.5">
                {allowedScopes.map((s: string) => (
                  <Badge key={s} variant="secondary" className="font-mono text-[11px]">
                    {s}
                  </Badge>
                ))}
              </div>
              <div className="border-t pt-3 space-y-2">
                <div className="text-sm font-medium">Assigned Deployments</div>
                {agent.bindings.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Not bound to any published deployment yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {agent.bindings.map((b: any) => (
                      <div key={b.id} className="flex items-center justify-between rounded-md border px-3 py-2 text-xs">
                        <span className="font-medium">{b.deployment.version.workflow.name}</span>
                        <Link href={`/deployments/${b.deploymentId}`} className="font-mono text-primary-text hover:underline">
                          <StatusBadge status={b.deployment.state} />
                        </Link>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="mcp" className="space-y-4">
          <section className="rounded-lg border bg-card p-4 space-y-2">
            <div className="text-sm font-semibold">Step 1 · Install the Connector CLI (once)</div>
            <p className="text-xs text-muted-foreground">
              Install globally from npm (or run with <code>npx @writarc/agent-connector@0.1.2</code>).
            </p>
            <div className="flex items-center justify-between gap-2 rounded bg-muted p-2">
              <code className="min-w-0 break-all text-xs">npm install -g @writarc/agent-connector@0.1.3</code>
              <CopyButton value="npm install -g @writarc/agent-connector@0.1.3" />
            </div>
          </section>

          <section className="rounded-lg border bg-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold">Step 2 · Pair This Machine</div>
                <p className="text-xs text-muted-foreground">
                  Generate a 10-minute one-time code, then run the command on your agent machine.
                </p>
              </div>
              <Button size="sm" disabled={busy} onClick={handleCreatePairing}>
                <KeyRound className="mr-1.5 h-3.5 w-3.5" />
                {pairing ? 'Regenerate Code' : 'Generate Pairing Code'}
              </Button>
            </div>
            {pairing ? (
              <div className="space-y-1.5">
                <p className="text-xs text-muted-foreground">
                  Expires {new Date(pairing.expiresAt).toLocaleTimeString()} · Mode: {isWalletless ? 'Walletless (Ed25519)' : 'EOA Signer'}
                </p>
                {pairCommand && (
                  <div className="flex items-center justify-between gap-2 rounded bg-muted p-2">
                    <code className="min-w-0 break-all text-xs">{pairCommand}</code>
                    <CopyButton value={pairCommand} />
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Click &quot;Generate Pairing Code&quot; to get your pairing command.</p>
            )}
          </section>

          <section className="rounded-lg border bg-card p-4 space-y-3">
            <div className="text-sm font-semibold">Step 3 · Confirm in UI &amp; Redeem Credential</div>
            <p className="text-xs text-muted-foreground">
              After Step 2 prints a <code>redemptionHandle</code>, click <strong>Confirm Pairing</strong> first, then run <code>redeem</code>.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" disabled={busy || !pairing} onClick={handleConfirmPairing}>
                <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
                Confirm Pairing
              </Button>
            </div>
            <div className="flex items-center justify-between gap-2 rounded bg-muted p-2">
              <code className="min-w-0 break-all text-xs">{redeemCommand}</code>
              <CopyButton value={redeemCommand} />
            </div>
          </section>

          <section className="rounded-lg border bg-card p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-sm font-semibold">Step 4 · Connect via MCP or Autonomous Runner</div>
                <p className="text-xs text-muted-foreground">
                  Choose interactive MCP (Claude Code, Codex CLI, Antigravity) or continuous autonomous polling.
                </p>
              </div>
              <Button variant="outline" size="sm" disabled={busy} onClick={handleTestConnection}>
                <Activity className="mr-1.5 h-3.5 w-3.5" />
                Test Connectivity
              </Button>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              {[
                {
                  title: 'Claude Code (MCP)',
                  cmd: `claude mcp add writarc-agent -- ${connectorCmd}`,
                },
                {
                  title: 'Codex CLI (~/.codex/config.toml)',
                  cmd: `[mcp_servers.writarc_agent]\ncommand = "writarc-connector"\nargs = ["mcp", "--profile", "${profileSlug}"]`,
                },
                {
                  title: 'Antigravity (mcp_config.json)',
                  cmd: JSON.stringify(
                    {
                      mcpServers: {
                        writarc: {
                          command: 'writarc-connector',
                          args: ['mcp', '--profile', profileSlug],
                        },
                      },
                    },
                    null,
                    2
                  ),
                },
              ].map((item) => (
                <div key={item.title} className="rounded-lg border p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">{item.title}</span>
                    <CopyButton value={item.cmd} label={`Copied ${item.title} config`} />
                  </div>
                  <pre className="overflow-x-auto rounded bg-muted p-2.5 font-mono text-[11px]">{item.cmd}</pre>
                </div>
              ))}
            </div>

            <div className="space-y-1.5 border-t pt-3">
              <div className="text-xs font-semibold">Autonomous Runner (Polling)</div>
              <div className="flex items-center justify-between gap-2 rounded bg-muted p-2">
                <code className="min-w-0 break-all text-xs">{runnerCommand}</code>
                <CopyButton value={runnerCommand} />
              </div>
            </div>
          </section>

          <section className="rounded-lg border bg-card p-4 space-y-2">
            <div className="text-sm font-semibold">Step 5 · Optional: Financial Signer &amp; Local Policy Authorization</div>
            <p className="text-xs text-muted-foreground">
              Only required for protected financial workflows. Assign a verified EOA signer (in <strong>Overview &amp; Scopes</strong>) or enroll <strong>2-of-2 MPC</strong>, then authorize each deployment locally before signing:
            </p>
            <div className="flex items-center justify-between gap-2 rounded bg-muted p-2">
              <code className="min-w-0 break-all text-xs">writarc-connector policy authorize --profile {profileSlug} --deployment &lt;deploymentId&gt;</code>
              <CopyButton value={`writarc-connector policy authorize --profile ${profileSlug} --deployment <deploymentId>`} />
            </div>
          </section>
        </TabsContent>

        <TabsContent value="mpc" className="space-y-4">
          <section className="space-y-4 rounded-md border bg-card p-4">
            <div>
              <h3 className="text-base font-semibold">Threshold signer</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Two independent participants create the key. Their encrypted shares stay on the participant machines. Install via <code>npm install -g @writarc/mpc-participant@0.1.0</code> (non-commercial SLL dependency notice applies).
              </p>
            </div>
            {signerError && <Alert variant="destructive"><AlertDescription>{signerError}</AlertDescription></Alert>}
            <div className="space-y-2 border-t pt-3">
              <h4 className="text-sm font-semibold">1. Register participants</h4>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="grid gap-1"><Label htmlFor="peer-0">Participant 1 public identity</Label><Input id="peer-0" value={peer0Id} onChange={(e) => setPeer0Id(e.target.value)} className="font-mono text-xs" /></div>
                <div className="grid gap-1"><Label htmlFor="peer-1">Participant 2 public identity</Label><Input id="peer-1" value={peer1Id} onChange={(e) => setPeer1Id(e.target.value)} className="font-mono text-xs" /></div>
              </div>
              <Button size="sm" onClick={() => changeSigner('create')} disabled={busy || !peer0Id.trim() || !peer1Id.trim() || peer0Id.trim() === peer1Id.trim()}>
                {signerProfile ? 'Start new key ceremony' : 'Start key ceremony'}
              </Button>
            </div>
            {signerProfile && <>
              <div className="space-y-2 border-t pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h4 className="text-sm font-semibold">2. Generate the key locally</h4><StatusBadge status={signerProfile.status} />
                </div>
                <p className="text-xs text-muted-foreground">Key epoch {signerProfile.keyEpoch}{ceremony ? ` · Ceremony expires ${new Date(ceremony.expiresAt).toLocaleString()}` : ''}</p>
                {signerProfile.status === 'KEYGEN_RUNNING' && <>
                  <p className="text-sm text-muted-foreground">Start both independent participant services first, then enter their reachable local or private-network URLs to generate the exact CLI command.</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="grid gap-1">
                      <Label htmlFor="peer-0-url">Participant 1 URL</Label>
                      <Input id="peer-0-url" value={peer0Endpoint} onChange={(e) => setPeer0Endpoint(e.target.value)} placeholder="http://127.0.0.1:4210" className="font-mono text-xs" />
                    </div>
                    <div className="grid gap-1">
                      <Label htmlFor="peer-1-url">Participant 2 URL</Label>
                      <Input id="peer-1-url" value={peer1Endpoint} onChange={(e) => setPeer1Endpoint(e.target.value)} placeholder="http://127.0.0.1:4211" className="font-mono text-xs" />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded bg-muted p-2"><code className="min-w-0 break-all text-xs">{keygenCommand}</code><CopyButton value={keygenCommand} /></div>
                </>}
                <ul className="divide-y rounded-md border">
                  {signerProfile.participants?.map((participant: { id: string; participantIndex: number; publicPeerIdentity: string; status: string }) => (
                    <li key={participant.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                      <span className="break-all">Participant {participant.participantIndex + 1} · <span className="font-mono">{participant.publicPeerIdentity}</span></span><StatusBadge status={participant.status} />
                    </li>
                  ))}
                </ul>
              </div>
              <div className="space-y-2 border-t pt-3">
                <h4 className="text-sm font-semibold">3. Record and confirm the public address</h4>
                {signerProfile.status === 'KEYGEN_RUNNING' ? <>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="grid gap-1"><Label htmlFor="mpc-address">Threshold address</Label><Input id="mpc-address" value={mpcAddr} onChange={(e) => setMpcAddr(e.target.value)} placeholder="0x…" className="font-mono text-xs" /></div>
                    <div className="grid gap-1"><Label htmlFor="mpc-fingerprint">Public key fingerprint</Label><Input id="mpc-fingerprint" value={mpcFingerprint} onChange={(e) => setMpcFingerprint(e.target.value)} className="font-mono text-xs" /></div>
                  </div>
                  <Button size="sm" disabled={busy || !mpcAddr.trim() || !mpcFingerprint.trim()} onClick={() => changeSigner('record')}>Record public result</Button>
                </> : <>
                  <div className="flex items-center gap-2"><span className="min-w-0 break-all font-mono text-xs">{signerProfile.publicAddress}</span><CopyButton value={signerProfile.publicAddress} /></div>
                  {signerProfile.status === 'AWAITING_PROOF' && (
                    <div className="space-y-3 pt-2">
                      <p className="text-xs text-muted-foreground">
                        Both MPC participants must jointly sign the ceremony verification challenge before this signer can be confirmed:
                      </p>
                      {signChallengeCommand && (
                        <div className="flex items-center justify-between gap-2 rounded bg-muted p-2">
                          <code className="min-w-0 break-all text-xs">{signChallengeCommand}</code>
                          <CopyButton value={signChallengeCommand} />
                        </div>
                      )}
                      <div className="grid gap-1">
                        <Label htmlFor="mpc-challenge-sig">Threshold Challenge Signature (0x...)</Label>
                        <Input
                          id="mpc-challenge-sig"
                          value={mpcChallengeSig}
                          onChange={(e) => setMpcChallengeSig(e.target.value)}
                          placeholder="0x..."
                          className="font-mono text-xs"
                        />
                      </div>
                      <Button size="sm" disabled={busy || !/^0x[0-9a-fA-F]+$/.test(mpcChallengeSig.trim())} onClick={() => changeSigner('confirm')}>
                        Verify &amp; Confirm Threshold Address
                      </Button>
                    </div>
                  )}
                </>}
              </div>
              <div className="space-y-2 border-t pt-3">
                <h4 className="text-sm font-semibold">Signing sessions</h4>
                {signerDetail?.signingSessions?.length ? <ul className="divide-y rounded-md border">
                  {signerDetail.signingSessions.map((entry) => <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"><span className="font-mono">{shortHex(entry.id)}</span><StatusBadge status={entry.status} /><time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString()}</time></li>)}
                </ul> : <p className="text-sm text-muted-foreground">{signerDetail ? 'No signing sessions yet.' : 'Signing sessions unavailable.'}</p>}
              </div>
              {signerProfile.status !== 'REVOKED' && <AlertDialog>
                <AlertDialogTrigger render={<Button variant="destructive" size="sm" disabled={busy} />}>Revoke signer</AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader><AlertDialogTitle>Revoke this threshold signer?</AlertDialogTitle><AlertDialogDescription>The signer profile is marked revoked in Writarc. Existing on-chain deployments still require separate management.</AlertDialogDescription></AlertDialogHeader>
                  <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction disabled={busy} onClick={() => changeSigner('revoke')}>Revoke signer</AlertDialogAction></AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>}
            </>}
          </section>
        </TabsContent>

        <TabsContent value="installations" className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium">Paired Installations</h3>
            <AlertDialog>
              <AlertDialogTrigger
                render={
                  <Button variant="outline" size="sm">
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                    Rotate Active Token
                  </Button>
                }
              />
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Rotate Agent Credential?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This immediately revokes the current active installation token and issues a new one-time token.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction disabled={busy} onClick={handleRotateToken}>Rotate Token</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>

          {agent.installations.length === 0 ? (
            <EmptyState
              icon={KeyRound}
              title="No installations paired"
              description="Generate a pairing code above and pair your local connector."
            />
          ) : (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Installation</TableHead>
                    <TableHead>Transport</TableHead>
                    <TableHead>Health</TableHead>
                    <TableHead>Last Seen</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {agent.installations.map((inst: any) => (
                    <TableRow key={inst.id}>
                      <TableCell className="font-mono text-xs">{shortHex(inst.id, 8, 6)}</TableCell>
                      <TableCell className="font-mono text-xs">{inst.transport}</TableCell>
                      <TableCell><StatusBadge status={inst.revokedAt ? 'REVOKED' : inst.health} /></TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {inst.lastSeen ? new Date(inst.lastSeen).toLocaleString() : 'Never'}
                      </TableCell>
                      <TableCell className="text-right">
                        {inst.revokedAt ? (
                          <span className="font-mono text-xs text-muted-foreground">Revoked</span>
                        ) : (
                          <AlertDialog>
                            <AlertDialogTrigger
                              render={
                                <Button variant="destructive" size="sm" className="h-7 text-xs">
                                  <Trash2 className="mr-1 h-3 w-3" />
                                  Revoke
                                </Button>
                              }
                            />
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Revoke &amp; Unpair Installation?</AlertDialogTitle>
                                <AlertDialogDescription>
                                  This revokes all API credentials for installation {shortHex(inst.id)}. On-chain roles
                                  must be revoked separately through governed Bloxchain admin if applicable.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction disabled={busy} onClick={() => handleRevokeInstallation(inst.id)}>
                                  Revoke Installation
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
