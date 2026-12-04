'use client';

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
  const [data, setData] = useState<any>(null);
  const [pairing, setPairing] = useState<{ pairingId: string; pairingCode: string; expiresAt: string } | null>(null);
  const [rotatedToken, setRotatedToken] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<any>(null);
  const [instructions, setInstructions] = useState('');
  const [signerScheme, setSignerScheme] = useState<'eoa' | 'mpc'>('eoa');
  const [peer0Id, setPeer0Id] = useState('party-0-operator');
  const [peer1Id, setPeer1Id] = useState('party-1-cosigner');
  const [mpcAddr, setMpcAddr] = useState('');
  const [mpcFingerprint, setMpcFingerprint] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function load() {
    setLoading(true);
    try {
      const res = await apiFetch(`/agents/${agentId}`);
      setData(res);
      setSignerScheme(res.agent?.signerScheme ?? 'eoa');
      const latestCfg = res.agent?.profiles?.[0]?.config as any;
      setInstructions(latestCfg?.instructions ?? '');
      setErr('');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [agentId]);

  async function handleCreatePairing() {
    setErr('');
    try {
      const res = await apiFetch(`/agents/${agentId}/pairings`, { method: 'POST', body: '{}' });
      setPairing(res);
      toast.success('Generated one-time pairing code');
      await load();
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  async function handleConfirmPairing() {
    if (!pairing) return;
    try {
      await apiFetch(`/agents/${agentId}/pairings/${pairing.pairingId}/confirm`, { method: 'POST', body: '{}' });
      toast.success('Pairing confirmed! Run redeem locally.');
      await load();
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  async function handleRotateToken() {
    setErr('');
    try {
      const res = await apiFetch(`/agents/${agentId}/rotate-token`, { method: 'POST', body: '{}' });
      setRotatedToken(res.token);
      toast.success('Rotated installation token');
      await load();
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  async function handleRevokeInstallation(instId: string) {
    setErr('');
    try {
      await apiFetch(`/agents/${agentId}/installations/${instId}/revoke`, { method: 'POST', body: '{}' });
      toast.success('Installation revoked and unpaired');
      await load();
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch(`/agents/${agentId}/profile`, {
        method: 'PATCH',
        body: JSON.stringify({ instructions, signerScheme }),
      });
      toast.success('Saved new immutable AgentProfile version');
      await load();
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleTestConnection() {
    try {
      const res = await apiFetch(`/agents/${agentId}/test`, { method: 'POST', body: '{}' });
      setTestResult(res);
      if (res.ok) toast.success('Agent connectivity verified');
      else toast.warning('Agent is not actively connected');
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  if (loading) return <PageSkeleton />;
  if (!data) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertDescription>{err || 'Agent not found'}</AlertDescription>
      </Alert>
    );
  }

  const { agent, signerProfile, allowedScopes } = data;
  const profileSlug = agent.name.toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const connectorCmd = `node packages/agent-connector/dist/cli.js mcp --profile ${profileSlug}`;

  return (
    <div className="space-y-6">
      <PageHeader
        title={agent.name}
        description={`${agent.role} · ${agent.provider} · Intent Signer (${agent.signerScheme.toUpperCase()}): ${agent.intentAddress}`}
        actions={
          <>
            <StatusBadge status={agent.lifecycle} />
            <Button variant="outline" size="sm" onClick={handleTestConnection}>
              <Activity className="mr-1.5 h-3.5 w-3.5" />
              Test Connectivity
            </Button>
            <Button size="sm" onClick={handleCreatePairing}>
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

      {pairing && (
        <Alert>
          <Terminal className="h-4 w-4" />
          <AlertTitle>One-Time Pairing Code (expires {new Date(pairing.expiresAt).toLocaleTimeString()})</AlertTitle>
          <AlertDescription className="mt-2 space-y-2">
            <div className="flex items-center justify-between rounded bg-muted px-3 py-2 font-mono text-xs">
              <span>
                node packages/agent-connector/dist/cli.js pair --api http://127.0.0.1:4000 --code {pairing.pairingCode}
              </span>
              <CopyButton value={pairing.pairingCode} label="Copied pairing code" />
            </div>
            <Button size="sm" variant="secondary" onClick={handleConfirmPairing}>
              <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
              Confirm Pairing
            </Button>
          </AlertDescription>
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
          <AlertTitle>Connectivity Status: {testResult.ok ? 'Healthy' : 'Disconnected / Unverified'}</AlertTitle>
          <AlertDescription className="font-mono text-xs">
            Health: {testResult.health} | Active Credentials: {testResult.activeCredentialCount} | Last Seen:{' '}
            {testResult.lastSeen ?? 'Never'}
          </AlertDescription>
        </Alert>
      )}

      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList>
          <TabsTrigger value="overview">Overview &amp; Scopes</TabsTrigger>
          <TabsTrigger value="mcp">MCP Setup</TabsTrigger>
          <TabsTrigger value="mpc">2-of-2 MPC</TabsTrigger>
          <TabsTrigger value="installations">Installations &amp; Tokens</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          <div className="grid gap-6 md:grid-cols-2">
            <form onSubmit={handleSaveProfile} className="rounded-lg border p-4 space-y-4">
              <div className="text-sm font-medium">Signer Mode &amp; Policy Instructions</div>
              <div className="space-y-1.5">
                <Label>Intent Signer Scheme</Label>
                <Select value={signerScheme} onValueChange={(v) => setSignerScheme(v as 'eoa' | 'mpc')}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="eoa">EOA (Encrypted Local Keystore)</SelectItem>
                    <SelectItem value="mpc">2-of-2 DKLs23 MPC Threshold ECDSA</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Advisory Instructions</Label>
                <Textarea rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
              </div>
              <Button type="submit" size="sm" disabled={busy}>
                {busy && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                Save Profile Version
              </Button>
            </form>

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
                        <Link href={`/deployments/${b.deploymentId}`} className="font-mono text-primary hover:underline">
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
          <div className="grid gap-4 md:grid-cols-3">
            {[
              {
                title: 'Claude Code',
                cmd: `claude mcp add gwc-agent -- ${connectorCmd}`,
              },
              {
                title: 'Codex CLI (~/.codex/config.toml)',
                cmd: `[mcp_servers.gwc_agent]\ncommand = "node"\nargs = ["packages/agent-connector/dist/cli.js", "mcp", "--profile", "${profileSlug}"]`,
              },
              {
                title: 'Antigravity (mcp_config.json)',
                cmd: JSON.stringify(
                  {
                    mcpServers: {
                      writarc: {
                        command: 'node',
                        args: ['packages/agent-connector/dist/cli.js', 'mcp', '--profile', profileSlug],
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
        </TabsContent>

        <TabsContent value="mpc" className="space-y-4">
          <div className="rounded-lg border p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-medium flex items-center gap-1.5">
                  <Shield className="h-4 w-4 text-muted-foreground" />
                  2-of-2 DKLs23 Key Ceremony
                </h3>
                <p className="text-xs text-muted-foreground">
                  Shares stay encrypted locally on participant processes; the central API stores only public metadata.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Input value={peer0Id} onChange={(e) => setPeer0Id(e.target.value)} className="h-8 w-36 font-mono text-xs" />
                <Input value={peer1Id} onChange={(e) => setPeer1Id(e.target.value)} className="h-8 w-36 font-mono text-xs" />
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      const res = await apiFetch('/signers/ceremonies', {
                        method: 'POST',
                        body: JSON.stringify({ agentId, participant0PeerId: peer0Id, participant1PeerId: peer1Id }),
                      });
                      toast.success(`Started ceremony ${shortHex(res.ceremony.id)}`);
                      await load();
                    } catch (e: any) {
                      toast.error(e.message);
                    }
                  }}
                >
                  Start Ceremony
                </Button>
              </div>
            </div>

            {signerProfile ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/30 p-3 font-mono text-xs">
                  <span>Epoch {signerProfile.keyEpoch}</span>
                  <span>Address: {signerProfile.publicAddress}</span>
                  <StatusBadge status={signerProfile.status} />
                </div>

                {signerProfile.status === 'KEYGEN_RUNNING' && (
                  <Alert>
                    <Terminal className="h-4 w-4" />
                    <AlertTitle>Run Local 2-Process DKLs23 Keygen</AlertTitle>
                    <AlertDescription className="mt-2 space-y-3">
                      <pre className="overflow-x-auto rounded bg-muted p-2 font-mono text-xs">
                        {`node packages/mpc-participant/dist/cli.js keygen --ceremony ${signerProfile.ceremonyId} --key-id ${signerProfile.ceremonyId}`}
                      </pre>
                      <div className="flex flex-wrap gap-2">
                        <Input
                          value={mpcAddr}
                          onChange={(e) => setMpcAddr(e.target.value)}
                          placeholder="0x... threshold address M"
                          className="h-8 flex-1 min-w-52 font-mono text-xs"
                        />
                        <Input
                          value={mpcFingerprint}
                          onChange={(e) => setMpcFingerprint(e.target.value)}
                          placeholder="publicKeyHex fingerprint"
                          className="h-8 flex-1 min-w-52 font-mono text-xs"
                        />
                        <Button
                          size="sm"
                          onClick={async () => {
                            try {
                              await apiFetch(`/signers/ceremonies/${signerProfile.ceremonyId}/result`, {
                                method: 'POST',
                                body: JSON.stringify({ publicAddress: mpcAddr, publicKeyFingerprint: mpcFingerprint }),
                              });
                              await apiFetch(`/signers/ceremonies/${signerProfile.ceremonyId}/confirm`, {
                                method: 'POST',
                                body: '{}',
                              });
                              toast.success('Confirmed threshold address M');
                              await load();
                            } catch (e: any) {
                              toast.error(e.message);
                            }
                          }}
                        >
                          Record &amp; Confirm M
                        </Button>
                      </div>
                    </AlertDescription>
                  </Alert>
                )}

                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Party</TableHead>
                        <TableHead>Peer Identity</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {signerProfile.participants.map((p: any) => (
                        <TableRow key={p.id}>
                          <TableCell className="font-mono text-xs">Party {p.participantIndex}</TableCell>
                          <TableCell className="font-mono text-xs">{p.publicPeerIdentity}</TableCell>
                          <TableCell><StatusBadge status={p.status} /></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            ) : (
              <EmptyState
                icon={Shield}
                title="No MPC ceremony created"
                description="Click Start Ceremony above to initialize a 2-of-2 DKLs23 threshold signer profile."
              />
            )}
          </div>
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
                  <AlertDialogAction onClick={handleRotateToken}>Rotate Token</AlertDialogAction>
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
                                <AlertDialogAction onClick={() => handleRevokeInstallation(inst.id)}>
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
