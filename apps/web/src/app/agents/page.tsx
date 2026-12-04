'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiFetch, getActiveWorkspaceId } from '@/lib/api';

export default function AgentsPage() {
  const wsId = getActiveWorkspaceId();
  const [agents, setAgents] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [provider, setProvider] = useState<'CODEX' | 'CLAUDE_CODE' | 'ANTIGRAVITY' | 'CUSTOM'>('CODEX');
  const [role, setRole] = useState<'PROPOSER' | 'RISK_REVIEWER'>('PROPOSER');
  const [intentAddress, setIntentAddress] = useState('');
  const [pairingInfo, setPairingInfo] = useState<any>(null);
  const [err, setErr] = useState('');

  async function load() {
    if (!wsId) return;
    try {
      const data = await apiFetch(`/agents?workspaceId=${wsId}`);
      setAgents(data.agents ?? []);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    void load();
  }, [wsId]);

  async function createAgent() {
    setErr('');
    try {
      await apiFetch('/agents', {
        method: 'POST',
        body: JSON.stringify({ workspaceId: wsId, name, provider, role, intentAddress }),
      });
      setName('');
      setIntentAddress('');
      await load();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function generatePairing(agentId: string) {
    setErr('');
    try {
      const data = await apiFetch(`/agents/${agentId}/pairings`, { method: 'POST', body: '{}' });
      setPairingInfo({ agentId, ...data });
      await load();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function confirmPairing(agentId: string, pairingId: string) {
    setErr('');
    try {
      await apiFetch(`/agents/${agentId}/pairings/${pairingId}/confirm`, { method: 'POST', body: '{}' });
      await load();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">Agent Hub (BYOA)</h1>
      {err && <div className="rounded border border-red-800 bg-red-950/40 p-3 text-xs text-red-300">{err}</div>}

      <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
        <h2 className="text-sm font-semibold">Register External Agent</h2>
        <div className="grid gap-2 md:grid-cols-4">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Agent label"
            className="rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm"
          />
          <select value={provider} onChange={(e) => setProvider(e.target.value as any)} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm">
            <option value="CODEX">CODEX</option>
            <option value="CLAUDE_CODE">CLAUDE_CODE</option>
            <option value="ANTIGRAVITY">ANTIGRAVITY</option>
            <option value="CUSTOM">CUSTOM</option>
          </select>
          <select value={role} onChange={(e) => setRole(e.target.value as any)} className="rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm">
            <option value="PROPOSER">PROPOSER</option>
            <option value="RISK_REVIEWER">RISK_REVIEWER</option>
          </select>
          <input
            value={intentAddress}
            onChange={(e) => setIntentAddress(e.target.value)}
            placeholder="Signer public address (0x...)"
            className="rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 font-mono text-xs"
          />
        </div>
        <button
          disabled={!wsId || !name || !intentAddress}
          onClick={createAgent}
          className="rounded bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40"
        >
          Add Agent
        </button>
      </div>

      {pairingInfo && (
        <div className="rounded border border-emerald-800 bg-emerald-950/30 p-4 font-mono text-xs space-y-1">
          <div className="font-semibold text-emerald-300">One-Time Pairing Code</div>
          <div>Code: {pairingInfo.pairingCode}</div>
          <div className="text-zinc-400">
            Run locally: node packages/agent-connector/dist/cli.js pair --profile {pairingInfo.agentId.slice(0, 8)} --code {pairingInfo.pairingCode} --private-key &lt;KEY&gt;
          </div>
        </div>
      )}

      <div className="space-y-3">
        {agents.map((a) => (
          <div key={a.id} className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <div>
                <span className="font-semibold">{a.name}</span>{' '}
                <span className="font-mono text-xs text-zinc-400">[{a.provider} / {a.role}]</span>
              </div>
              <span className="rounded bg-zinc-800 px-2 py-0.5 font-mono text-xs">{a.lifecycle}</span>
            </div>
            <div className="font-mono text-xs text-zinc-400">
              Scheme: {a.signerScheme ?? 'eoa'} | Intent Signer: {a.intentAddress}
              {a.nativeAddress && a.nativeAddress !== a.intentAddress ? ` | Native Requester: ${a.nativeAddress}` : ''}
            </div>
            <div className="flex gap-2">
              <Link href={`/agents/${a.id}`} className="rounded bg-zinc-800 px-3 py-1 text-xs text-emerald-300 hover:bg-zinc-700">
                Manage Agent &amp; MCP →
              </Link>
              <button onClick={() => generatePairing(a.id)} className="rounded border border-zinc-700 px-3 py-1 text-xs hover:bg-zinc-800">
                Generate Pairing Code
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
