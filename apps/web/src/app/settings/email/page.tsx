'use client';

import { AlertCircle, CheckCircle2, Loader2, Mail, Send } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, PageHeader, PageSkeleton, StatusBadge } from '@/components/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch, getActiveWorkspaceId } from '@/lib/api';

export default function EmailSettingsPage() {
  const [workspaceId, setWorkspaceId] = useState('');
  const [loading, setLoading] = useState(true);
  const [gmail, setGmail] = useState<{ enabled: boolean; configured: boolean; authMode: string; sender: string | null } | null>(null);
  const [recipients, setRecipients] = useState<any[]>([]);
  const [outbox, setOutbox] = useState<any[]>([]);
  const [email, setEmail] = useState('');
  const [verifyEmail, setVerifyEmail] = useState('');
  const [code, setCode] = useState('');
  const [previewCode, setPreviewCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function load(wsId: string) {
    if (!wsId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await apiFetch(`/settings/email?workspaceId=${wsId}`);
      setGmail(data.gmail);
      setRecipients(data.recipients ?? []);
      setOutbox(data.outbox ?? []);
      setErr('');
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const ws = getActiveWorkspaceId();
    setWorkspaceId(ws);
    void load(ws);
  }, []);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const res = await apiFetch(`/settings/email?workspaceId=${workspaceId}`, {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setVerifyEmail(email);
      setPreviewCode(res.localVerificationCodePreview ?? null);
      toast.success(`Verification initiated (${res.outboxStatus})`);
      await load(workspaceId);
    } catch (e: any) {
      setErr(e.message);
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      await apiFetch(`/settings/email/verify?workspaceId=${workspaceId}`, {
        method: 'POST',
        body: JSON.stringify({ email: verifyEmail, code }),
      });
      toast.success(`Verified ${verifyEmail}`);
      setPreviewCode(null);
      setCode('');
      await load(workspaceId);
    } catch (e: any) {
      setErr(e.message);
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleTest() {
    setErr('');
    setBusy(true);
    try {
      const res = await apiFetch(`/settings/email/test?workspaceId=${workspaceId}`, { method: 'POST', body: '{}' });
      toast.success(`Test notification processed (${Array.isArray(res) ? res.length : 1} entries)`);
      await load(workspaceId);
    } catch (e: any) {
      setErr(e.message);
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <PageSkeleton />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Email Notifications"
        description="Nodemailer Gmail SMTP client (App Password or OAuth2) with verified recipient codes and outbox deduplication."
        actions={
          <Button disabled={!workspaceId || busy} onClick={handleTest} size="sm">
            {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Send className="mr-1.5 h-3.5 w-3.5" />}
            Send Test Email
          </Button>
        }
      />

      {!workspaceId && (
        <Alert>
          <AlertTitle>Workspace Required</AlertTitle>
          <AlertDescription>Sign in via SIWE on Overview to manage email notifications.</AlertDescription>
        </Alert>
      )}

      {err && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{err}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <div className="rounded-lg border p-4 space-y-2">
          <h2 className="text-sm font-medium">Gmail Transport Status</h2>
          {gmail ? (
            <div className="space-y-1 font-mono text-xs text-muted-foreground">
              <div>GMAIL_ENABLED: <strong className="text-foreground">{String(gmail.enabled)}</strong></div>
              <div>CONFIGURED: <strong className="text-foreground">{String(gmail.configured)}</strong></div>
              <div>AUTH_MODE: <strong className="text-foreground">{gmail.authMode}</strong></div>
              <div>SENDER: <strong className="text-foreground">{gmail.sender ?? 'Not configured'}</strong></div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Sign in via SIWE to load workspace settings.</p>
          )}
        </div>

        <form onSubmit={handleAdd} className="rounded-lg border p-4 space-y-3">
          <h2 className="text-sm font-medium">Add / Re-verify Recipient</h2>
          <div className="flex gap-2">
            <Input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="approver@gmail.com"
            />
            <Button type="submit" variant="secondary" disabled={!workspaceId || busy}>
              Send Code
            </Button>
          </div>
          {previewCode && (
            <Alert>
              <AlertTitle>Local Dev Preview (GMAIL_ENABLED=false)</AlertTitle>
              <AlertDescription className="font-mono text-xs">
                Verification code: <strong>{previewCode}</strong>
              </AlertDescription>
            </Alert>
          )}
        </form>
      </div>

      <form onSubmit={handleVerify} className="rounded-lg border p-4 space-y-3">
        <h2 className="text-sm font-medium">Verify Recipient Code</h2>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5 w-full sm:w-64">
            <Label className="text-xs">Recipient Email</Label>
            <Input
              type="email"
              required
              value={verifyEmail}
              onChange={(e) => setVerifyEmail(e.target.value)}
              placeholder="approver@gmail.com"
              className="w-full"
            />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs">6-Digit Code</Label>
            <Input
              type="text"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
              className="w-36 font-mono"
            />
          </div>
          <Button type="submit" disabled={!workspaceId || busy}>
            <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
            Verify Code
          </Button>
        </div>
      </form>

      <div className="space-y-3">
        <h2 className="text-sm font-medium">Configured Recipients</h2>
        {recipients.length === 0 ? (
          <EmptyState
            icon={Mail}
            title="No recipients configured"
            description="Add an email address above and verify the 6-digit code to receive approval and settlement alerts."
          />
        ) : (
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Email</TableHead>
                  <TableHead>Subscribed Events</TableHead>
                  <TableHead>Verification</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recipients.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-mono text-xs">{r.email}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {Array.isArray(r.events) ? r.events.join(', ') : ''}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={r.verifiedAt ? 'VERIFIED' : 'PENDING'} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <div className="space-y-3">
        <h2 className="text-sm font-medium">Notification Outbox (Deduplicated)</h2>
        {outbox.length === 0 ? (
          <div className="rounded-md border border-dashed p-6 text-center text-xs text-muted-foreground">
            No notification events logged yet.
          </div>
        ) : (
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Event</TableHead>
                  <TableHead>Recipient</TableHead>
                  <TableHead>Subject</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {outbox.map((o) => (
                  <TableRow key={o.id}>
                    <TableCell className="font-mono text-xs">{o.eventType}</TableCell>
                    <TableCell className="font-mono text-xs">{o.recipient}</TableCell>
                    <TableCell className="text-xs">{o.subject}</TableCell>
                    <TableCell><StatusBadge status={o.status} /></TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {o.lastError ?? (o.sentAt ? new Date(o.sentAt).toLocaleString() : '—')}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </div>
  );
}
