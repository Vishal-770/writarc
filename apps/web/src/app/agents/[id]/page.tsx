'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

export default function AgentDetailPage() {
  const params = useParams<{ id: string }>();
  const agentId = params.id;
  const [data, setData] = useState<any>(null);
  const [pairing, setPairing] = useState<{ pairingCode: string; expiresAt: string } | null>(null);
  const [rotatedToken, setRotatedToken] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<any>(null);
  const [instructions, setInstructions] = useState('');
  const [signerScheme, setSignerScheme] = useState<'eoa' | 'mpc'>('eoa');
  const [peer0Id, setPeer0Id] = useState('party-0-operator');
  const [peer1Id, setPeer1Id] = useState('party-1-cosigner');
  const [mpcAddr, setMpcAddr] = useState('');
  const [mpcFingerprint, setMpcFingerprint] = useState('');
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');

  async function load() {
    try {
      const res = await apiFetch(`/agents/${agentId}`);
      setData(res);
      setSignerScheme(res.agent?.signerScheme ?? 'eoa');
      const latestCfg = res.agent?.profiles?.[0]?.config as any;
      setInstructions(latestCfg?.instructions ?? '');
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    void load();
  }, [agentId]);

  async function handleCreatePairing() {
    setErr('');
    try {
      const res = await apiFetch(`/agents/${agentId}/pairings`, { method: 'POST' });
      setPairing(res);
      setStatus('Generated one-time pairing code.');
      await load();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function handleRotateToken() {
    setErr('');
    try {
      const res = await apiFetch(`/agents/${agentId}/rotate-token`, { method: 'POST' });
      setRotatedToken(res.token);
      setStatus('Rotated installation token. Copy it now; it will not be shown again.');
      await load();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function handleRevokeInstallation(instId: string) {
    setErr('');
    try {
      await apiFetch(`/agents/${agentId}/installations/${instId}/revoke`, { method: 'POST' });
      setStatus(`Revoked installation ${instId}.`);
      await load();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch(`/agents/${agentId}/profile`, {
        method: 'PATCH',
        body: JSON.stringify({ instructions, signerScheme }),
      });
      setStatus('Saved new immutable AgentProfile version.');
      await load();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function handleTestConnection() {
    setErr('');
    try {
      const res = await apiFetch(`/agents/${agentId}/test`, { method: 'POST' });
      setTestResult(res);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  if (!data) {
    return <div className="text-sm text-zinc-400">{err || 'Loading agent...'}</div>;
  }

  const { agent, signerProfile, allowedScopes } = data;
  const connectorCmd = `node packages/agent-connector/dist/cli.js mcp --profile ${agent.name.toLowerCase().replace(/[^a-z0-9-_]/g, '-')}`;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <Link href="/agents" className="text-xs text-zinc-400 hover:text-zinc-200">
            ← Back to Agent Hub
          </Link>
          <h1 className="mt-1 text-xl font-semibold">
            {agent.name}{' '}
            <span className="ml-2 rounded bg-zinc-800 px-2 py-0.5 font-mono text-xs">{agent.role}</span>
            <span className="ml-2 rounded bg-emerald-950 px-2 py-0.5 font-mono text-xs text-emerald-300">
              {agent.lifecycle}
            </span>
          </h1>
          <div className="mt-1 font-mono text-xs text-zinc-400">
            Intent Signer ({agent.signerScheme.toUpperCase()}): {agent.intentAddress}
            {agent.nativeAddress ? ` | Native Signer: ${agent.nativeAddress}` : ''}
          </div>
        </div>
        <div className="flex gap-2">
          <button onClick={handleTestConnection} className="rounded border border-zinc-700 px-3 py-1.5 text-sm hover:bg-zinc-900">
            Test Connectivity
          </button>
          <button onClick={handleCreatePairing} className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500">
            Generate Pairing Code
          </button>
        </div>
      </div>

      {err && <div className="rounded border border-red-800 bg-red-950/40 p-3 text-sm text-red-300">{err}</div>}
      {status && <div className="rounded border border-emerald-800 bg-emerald-950/40 p-3 text-sm text-emerald-300">{status}</div>}

      {pairing && (
        <div className="rounded border border-amber-700/60 bg-amber-950/30 p-4 space-y-2">
          <div className="text-sm font-medium text-amber-200">One-Time Pairing Code (expires {new Date(pairing.expiresAt).toLocaleTimeString()})</div>
          <pre className="overflow-x-auto rounded bg-zinc-950 p-2 font-mono text-xs text-amber-300">
            node packages/agent-connector/dist/cli.js pair --api http://127.0.0.1:4000 --code {pairing.pairingCode}
          </pre>
        </div>
      )}

      {rotatedToken && (
        <div className="rounded border border-emerald-700/60 bg-emerald-950/30 p-4 space-y-1">
          <div className="text-sm font-medium text-emerald-200">New Scoped Agent Token (shown once)</div>
          <div className="font-mono text-xs text-emerald-300 break-all">{rotatedToken}</div>
        </div>
      )}

      {testResult && (
        <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 font-mono text-xs space-y-1">
          <div className="font-sans text-sm font-medium text-zinc-200">Connectivity Check</div>
          <div>OK: {String(testResult.ok)} | Health: {testResult.health} | Active Credentials: {testResult.activeCredentialCount}</div>
          <div>Last Seen: {testResult.lastSeen ?? 'Never'}</div>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <form onSubmit={handleSaveProfile} className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
          <h2 className="text-sm font-medium">Signer Mode & Agent Instructions</h2>
          <div className="space-y-1">
            <label className="text-xs text-zinc-400">Intent Signer Scheme</label>
            <select
              value={signerScheme}
              onChange={(e) => setSignerScheme(e.target.value as 'eoa' | 'mpc')}
              className="w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm"
            >
              <option value="eoa">EOA (Local Private Key)</option>
              <option value="mpc">2-of-2 DKLs23 MPC Threshold ECDSA</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs text-zinc-400">Policy Instructions</label>
            <textarea
              rows={3}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              className="w-full rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm"
            />
          </div>
          <button type="submit" className="rounded bg-zinc-800 px-3 py-1.5 text-sm hover:bg-zinc-700">
            Save Profile Version
          </button>
        </form>

        <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
          <h2 className="text-sm font-medium">Allowed Scopes & Assigned Workflows</h2>
          <div className="flex flex-wrap gap-1.5">
            {allowedScopes.map((s: string) => (
              <span key={s} className="rounded bg-zinc-950 px-2 py-0.5 font-mono text-xs text-zinc-300">
                {s}
              </span>
            ))}
          </div>
          <div className="pt-2 space-y-1.5">
            <div className="text-xs text-zinc-400">Assigned Deployments:</div>
            {agent.bindings.length === 0 ? (
              <div className="text-xs text-zinc-500">Not bound to any deployment yet.</div>
            ) : (
              agent.bindings.map((b: any) => (
                <div key={b.id} className="flex items-center justify-between rounded bg-zinc-950 px-2.5 py-1.5 text-xs">
                  <span>{b.deployment.version.workflow.name}</span>
                  <Link href={`/deployments/${b.deploymentId}`} className="font-mono text-emerald-400 hover:underline">
                    {b.deployment.state} →
                  </Link>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">Paired Installations & Credential Management</h2>
          <button onClick={handleRotateToken} className="rounded border border-zinc-700 px-2.5 py-1 text-xs hover:bg-zinc-800">
            Rotate Active Token
          </button>
        </div>
        {agent.installations.length === 0 ? (
          <div className="text-xs text-zinc-500">No installations paired yet.</div>
        ) : (
          <div className="space-y-2">
            {agent.installations.map((inst: any) => (
              <div key={inst.id} className="flex items-center justify-between rounded border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs">
                <div className="space-y-0.5">
                  <div className="font-mono">
                    {inst.id} ({inst.transport}) — <span className="text-emerald-400">{inst.health}</span>
                  </div>
                  <div className="text-zinc-400">
                    Last seen: {inst.lastSeen ? new Date(inst.lastSeen).toLocaleString() : 'Never'} | Credentials:{' '}
                    {inst.credentials?.filter((c: any) => !c.revokedAt).length ?? 0} active
                  </div>
                </div>
                {inst.revokedAt ? (
                  <span className="font-mono text-red-400">REVOKED</span>
                ) : (
                  <button
                    onClick={() => handleRevokeInstallation(inst.id)}
                    className="rounded border border-red-800 px-2.5 py-1 text-red-300 hover:bg-red-950"
                  >
                    Revoke & Unpair
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium">2-of-2 DKLs23 MPC Key Ceremony</h2>
          <div className="flex flex-wrap gap-2">
            <input
              value={peer0Id}
              onChange={(e) => setPeer0Id(e.target.value)}
              placeholder="Party 0 peer ID"
              className="w-36 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-xs"
            />
            <input
              value={peer1Id}
              onChange={(e) => setPeer1Id(e.target.value)}
              placeholder="Party 1 peer ID"
              className="w-36 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-xs"
            />
            <button
              onClick={async () => {
                setErr('');
                try {
                  const res = await apiFetch('/signers/ceremonies', {
                    method: 'POST',
                    body: JSON.stringify({ agentId, participant0PeerId: peer0Id, participant1PeerId: peer1Id }),
                  });
                  setStatus(`Started MPC ceremony ${res.ceremony.id}. Run CLI keygen next.`);
                  await load();
                } catch (e: any) {
                  setErr(e.message);
                }
              }}
              className="rounded bg-emerald-700 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-600"
            >
              Start MPC Ceremony
            </button>
          </div>
        </div>

        {signerProfile ? (
          <div className="space-y-3">
            <div className="font-mono text-xs text-zinc-400">
              Epoch {signerProfile.keyEpoch} | Threshold Address: {signerProfile.publicAddress} | Status:{' '}
              <span className="text-emerald-400">{signerProfile.status}</span> | Library: {signerProfile.libraryRelease}
            </div>
            {signerProfile.status === 'KEYGEN_RUNNING' && (
              <div className="rounded border border-amber-800/60 bg-amber-950/30 p-3 space-y-2 text-xs">
                <div className="text-amber-200">1. Run 2-process DKLs23 keygen against your two participant servers:</div>
                <pre className="overflow-x-auto rounded bg-zinc-950 p-2 font-mono text-amber-300">
                  {`node packages/mpc-participant/dist/cli.js keygen --ceremony ${signerProfile.ceremonyId} --key-id ${signerProfile.ceremonyId}`}
                </pre>
                <div className="text-amber-200">2. Paste the resulting shared address (M) &amp; publicKeyHex fingerprint to confirm:</div>
                <div className="flex flex-wrap gap-2">
                  <input
                    value={mpcAddr}
                    onChange={(e) => setMpcAddr(e.target.value)}
                    placeholder="0x... threshold address M"
                    className="flex-1 min-w-52 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-xs"
                  />
                  <input
                    value={mpcFingerprint}
                    onChange={(e) => setMpcFingerprint(e.target.value)}
                    placeholder="publicKeyHex fingerprint"
                    className="flex-1 min-w-52 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-xs"
                  />
                  <button
                    onClick={async () => {
                      setErr('');
                      try {
                        await apiFetch(`/signers/ceremonies/${signerProfile.ceremonyId}/result`, {
                          method: 'POST',
                          body: JSON.stringify({ publicAddress: mpcAddr, publicKeyFingerprint: mpcFingerprint }),
                        });
                        await apiFetch(`/signers/ceremonies/${signerProfile.ceremonyId}/confirm`, {
                          method: 'POST',
                          body: '{}',
                        });
                        setStatus(`Confirmed threshold address ${mpcAddr} on agent.`);
                        await load();
                      } catch (e: any) {
                        setErr(e.message);
                      }
                    }}
                    className="rounded bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-500"
                  >
                    Record &amp; Confirm M
                  </button>
                </div>
              </div>
            )}
            <div className="grid gap-2 md:grid-cols-2">
              {signerProfile.participants.map((p: any) => (
                <div key={p.id} className="rounded border border-zinc-800 bg-zinc-950 p-2.5 font-mono text-xs">
                  <div>Party {p.participantIndex} ({p.status})</div>
                  <div className="text-zinc-400 truncate">Identity: {p.publicPeerIdentity}</div>
                </div>
              ))}
            </div>
            {signerProfile.signingSessions?.length > 0 && (
              <div className="space-y-1">
                <div className="text-xs text-zinc-400">Recent Signing Sessions:</div>
                {signerProfile.signingSessions.map((s: any) => (
                  <div key={s.id} className="flex justify-between rounded bg-zinc-950 px-2.5 py-1 font-mono text-xs">
                    <span>{s.id.slice(0, 12)}... ({s.status})</span>
                    <span className="text-zinc-400">digest: {s.digest.slice(0, 14)}...</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="text-xs text-zinc-500">No MPC ceremony created yet. Click Start MPC Ceremony to generate a 2-of-2 threshold address.</div>
        )}
      </div>

      <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
        <h2 className="text-sm font-medium">Client Connection Instructions (MCP stdio)</h2>
        <div className="grid gap-3 md:grid-cols-3 text-xs">
          <div className="rounded border border-zinc-800 bg-zinc-950 p-3 space-y-1.5">
            <div className="font-medium text-emerald-400">Claude Code</div>
            <pre className="overflow-x-auto text-zinc-300">{`claude mcp add gwc-agent -- ${connectorCmd}`}</pre>
          </div>
          <div className="rounded border border-zinc-800 bg-zinc-950 p-3 space-y-1.5">
            <div className="font-medium text-emerald-400">Codex CLI</div>
            <pre className="overflow-x-auto text-zinc-300">{`# ~/.codex/config.toml\n[mcp_servers.gwc_agent]\ncommand = "node"\nargs = ["packages/agent-connector/dist/cli.js", "mcp"]`}</pre>
          </div>
          <div className="rounded border border-zinc-800 bg-zinc-950 p-3 space-y-1.5">
            <div className="font-medium text-emerald-400">Antigravity</div>
            <pre className="overflow-x-auto text-zinc-300">{`// mcp_config.json\n{"mcpServers":{"gwc-agent":{"command":"node","args":["packages/agent-connector/dist/cli.js","mcp"]}}}`}</pre>
          </div>
        </div>
      </div>
    </div>
  );
}
