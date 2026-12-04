'use client';

import { useEffect, useState } from 'react';
import { apiFetch, getActiveWorkspaceId } from '@/lib/api';

export default function EmailSettingsPage() {
  const [workspaceId, setWorkspaceId] = useState('');
  const [gmail, setGmail] = useState<{ enabled: boolean; configured: boolean; authMode: string; sender: string | null } | null>(null);
  const [recipients, setRecipients] = useState<any[]>([]);
  const [outbox, setOutbox] = useState<any[]>([]);
  const [email, setEmail] = useState('');
  const [verifyEmail, setVerifyEmail] = useState('');
  const [code, setCode] = useState('');
  const [previewCode, setPreviewCode] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');

  async function load(wsId: string) {
    if (!wsId) return;
    try {
      const data = await apiFetch(`/settings/email?workspaceId=${wsId}`);
      setGmail(data.gmail);
      setRecipients(data.recipients ?? []);
      setOutbox(data.outbox ?? []);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  useEffect(() => {
    const ws = getActiveWorkspaceId();
    setWorkspaceId(ws);
    if (ws) void load(ws);
  }, []);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setStatus('');
    try {
      const res = await apiFetch(`/settings/email?workspaceId=${workspaceId}`, {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setVerifyEmail(email);
      setPreviewCode(res.localVerificationCodePreview ?? null);
      setStatus(`Verification initiated (${res.outboxStatus}). Enter the 6-digit code below.`);
      await load(workspaceId);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setStatus('');
    try {
      await apiFetch(`/settings/email/verify?workspaceId=${workspaceId}`, {
        method: 'POST',
        body: JSON.stringify({ email: verifyEmail, code }),
      });
      setStatus(`Recipient ${verifyEmail} verified.`);
      setPreviewCode(null);
      setCode('');
      await load(workspaceId);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function handleTest() {
    setErr('');
    setStatus('');
    try {
      const res = await apiFetch(`/settings/email/test?workspaceId=${workspaceId}`, { method: 'POST' });
      setStatus(`Test notification processed (${Array.isArray(res) ? res.length : 1} outbox entries).`);
      await load(workspaceId);
    } catch (e: any) {
      setErr(e.message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Gmail Notification Settings</h1>
          <p className="text-sm text-zinc-400">
            Notifications use Google Gmail SMTP (App Password or OAuth2) with verified recipient codes and outbox deduplication.
          </p>
        </div>
        <button
          disabled={!workspaceId}
          onClick={handleTest}
          className="rounded bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
        >
          Send Test Email
        </button>
      </div>

      {err && <div className="rounded border border-red-800 bg-red-950/40 p-3 text-sm text-red-300">{err}</div>}
      {status && <div className="rounded border border-emerald-800 bg-emerald-950/40 p-3 text-sm text-emerald-300">{status}</div>}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-2">
          <h2 className="text-sm font-medium text-zinc-200">Gmail Transport Status</h2>
          {gmail ? (
            <div className="font-mono text-xs text-zinc-400 space-y-1">
              <div>GMAIL_ENABLED: {String(gmail.enabled)}</div>
              <div>CONFIGURED: {String(gmail.configured)}</div>
              <div>AUTH_MODE: {gmail.authMode}</div>
              <div>SENDER: {gmail.sender ?? 'Not configured'}</div>
            </div>
          ) : (
            <div className="text-xs text-zinc-500">Sign in via SIWE to load workspace settings.</div>
          )}
        </div>

        <form onSubmit={handleAdd} className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
          <h2 className="text-sm font-medium text-zinc-200">Add / Re-verify Recipient</h2>
          <div className="flex gap-2">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="approver@gmail.com"
              className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm"
            />
            <button
              type="submit"
              disabled={!workspaceId}
              className="rounded bg-zinc-800 px-3 py-1.5 text-sm hover:bg-zinc-700 disabled:opacity-40"
            >
              Send Code
            </button>
          </div>
          {previewCode && (
            <div className="rounded bg-zinc-950 p-2 font-mono text-xs text-amber-300">
              Local dev preview (GMAIL_ENABLED=false): verification code = {previewCode}
            </div>
          )}
        </form>
      </div>

      <form onSubmit={handleVerify} className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
        <h2 className="text-sm font-medium text-zinc-200">Verify Recipient Code</h2>
        <div className="flex flex-wrap gap-2">
          <input
            type="email"
            required
            value={verifyEmail}
            onChange={(e) => setVerifyEmail(e.target.value)}
            placeholder="Recipient email"
            className="rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-sm"
          />
          <input
            type="text"
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="6-digit code"
            className="w-40 rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 font-mono text-sm"
          />
          <button
            type="submit"
            disabled={!workspaceId}
            className="rounded bg-emerald-700 px-3 py-1.5 text-sm text-white hover:bg-emerald-600 disabled:opacity-40"
          >
            Verify Code
          </button>
        </div>
      </form>

      <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
        <h2 className="text-sm font-medium text-zinc-200">Configured Recipients</h2>
        {recipients.length === 0 ? (
          <div className="text-xs text-zinc-500">No recipients added yet.</div>
        ) : (
          <div className="space-y-2">
            {recipients.map((r) => (
              <div key={r.id} className="flex items-center justify-between rounded border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm">
                <div>
                  <span className="font-mono">{r.email}</span>
                  <span className="ml-3 text-xs text-zinc-400">Events: {Array.isArray(r.events) ? r.events.join(', ') : ''}</span>
                </div>
                <span className={r.verifiedAt ? 'text-xs text-emerald-400' : 'text-xs text-amber-400'}>
                  {r.verifiedAt ? `Verified ${new Date(r.verifiedAt).toLocaleString()}` : 'Pending Verification'}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
        <h2 className="text-sm font-medium text-zinc-200">Notification Outbox (Deduplicated)</h2>
        {outbox.length === 0 ? (
          <div className="text-xs text-zinc-500">No notification events logged yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-800 text-zinc-400">
                <tr>
                  <th className="py-2 pr-3">Event</th>
                  <th className="py-2 pr-3">Recipient</th>
                  <th className="py-2 pr-3">Subject</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/60">
                {outbox.map((o) => (
                  <tr key={o.id}>
                    <td className="py-2 pr-3 font-mono">{o.eventType}</td>
                    <td className="py-2 pr-3 font-mono">{o.recipient}</td>
                    <td className="py-2 pr-3">{o.subject}</td>
                    <td className="py-2 pr-3 font-mono">{o.status}</td>
                    <td className="py-2 text-zinc-400">{o.lastError ?? (o.sentAt ? new Date(o.sentAt).toLocaleString() : '-')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
