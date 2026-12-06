'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Globe, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import { EmptyState } from '@/components/shared';
import { Skeleton } from '@/components/ui/skeleton';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';

export default function ConnectionsPage() {
  const [workspaceId, setWorkspaceId] = useState('');
  const [connections, setConnections] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [origin, setOrigin] = useState('');
  const [authType, setAuthType] = useState<'NONE' | 'BEARER'>('NONE');
  const [bearerToken, setBearerToken] = useState('');
  const [revokeId, setRevokeId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testPaths, setTestPaths] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const me = await apiFetch('/me');
      const ws = localStorage.getItem('gwc_workspace_id') || me.memberships?.[0]?.workspaceId || '';
      setWorkspaceId(ws);
      if (!ws) return;
      const res = await apiFetch(`/connections?workspaceId=${ws}`);
      setConnections(res.connections ?? []);
    } catch {
      setConnections([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!workspaceId) return;
    setBusy(true);
    try {
      let normalizedOrigin = origin.trim();
      let initialPath = '/';
      try {
        const parsed = new URL(normalizedOrigin);
        normalizedOrigin = parsed.origin;
        const p = `${parsed.pathname}${parsed.search}`;
        if (p && p !== '/') initialPath = p;
      } catch {
        // Let backend validation return its structured INVALID_ORIGIN message
      }
      const created = await apiFetch<{ connection?: { id: string } }>('/connections', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId,
          name: name.trim(),
          origin: normalizedOrigin,
          authType,
          ...(authType === 'BEARER' ? { bearerToken: bearerToken.trim() } : {}),
        }),
      });
      if (created?.connection?.id && initialPath !== '/') {
        setTestPaths((prev) => ({ ...prev, [created.connection!.id]: initialPath }));
      }
      toast.success('HTTP connection saved');
      setOpen(false);
      setName('');
      setOrigin('');
      setBearerToken('');
      await load();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleTest(id: string, fallbackPath = '/') {
    const path = (testPaths[id] ?? fallbackPath).trim() || '/';
    try {
      const res = await apiFetch(`/connections/${id}/test`, { method: 'POST', body: JSON.stringify({ path }) });
      toast.success(`HTTP ${res.status} at ${res.observedAt}`);
    } catch (err: any) {
      toast.error(err.message);
    }
  }

  async function handleRevoke(id: string) {
    try {
      await apiFetch(`/connections/${id}/revoke`, { method: 'POST', body: '{}' });
      toast.success('Connection revoked');
      setRevokeId(null);
      await load();
    } catch (err: any) {
      toast.error(err.message);
    }
  }

  return (
    <>
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">HTTP Read Connections</h1>
            <p className="text-sm text-muted-foreground">
              Owner-approved HTTPS origins for `http.read` nodes with SSRF blocking, disabled redirects, and encrypted write-only bearer tokens.
            </p>
          </div>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger render={<Button size="sm" disabled={!workspaceId} />}>
              <Plus className="h-4 w-4 mr-1.5" /> Add HTTPS Origin
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Add Approved HTTPS Origin</DialogTitle>
                <DialogDescription>
                  Only public `https://` origins are permitted. Loopback, private, and link-local IPs are blocked.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleCreate} className="space-y-3">
                <div className="space-y-1">
                  <Label className="text-xs">Name</Label>
                  <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="CoinGecko Price Feed" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">HTTPS Origin or Full URL</Label>
                  <Input required value={origin} onChange={(e) => setOrigin(e.target.value)} placeholder="https://api.example.com/data.json" className="font-mono text-xs" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Authentication</Label>
                  <Select value={authType} onValueChange={(v) => v && setAuthType(v as 'NONE' | 'BEARER')}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="NONE">None (Public JSON)</SelectItem>
                      <SelectItem value="BEARER">Bearer Token (AES-GCM Encrypted)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {authType === 'BEARER' && (
                  <div className="space-y-1">
                    <Label className="text-xs">Bearer Token (write-only)</Label>
                    <Input type="password" required value={bearerToken} onChange={(e) => setBearerToken(e.target.value)} />
                  </div>
                )}
                <DialogFooter>
                  <Button type="submit" disabled={busy}>Save Origin</Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Globe className="h-4 w-4" /> Approved Connections
            </CardTitle>
            <CardDescription>Secrets are never returned by API or exposed in workflow definitions.</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-24 w-full" />
            ) : connections.length === 0 ? (
              <EmptyState icon={Globe} title="No HTTP connections" description="Add an approved HTTPS origin to use HTTP Read nodes." />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Origin</TableHead>
                    <TableHead>Auth</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {connections.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium">{c.name}</TableCell>
                      <TableCell className="font-mono text-xs">{c.origin}</TableCell>
                      <TableCell><Badge variant="outline">{c.authType}</Badge></TableCell>
                      <TableCell className="text-right space-x-1">
                        <div className="inline-flex items-center gap-1">
                          <Input
                            aria-label={`Test path for ${c.name}`}
                            placeholder="/endpoint.json"
                            value={testPaths[c.id] ?? '/'}
                            onChange={(e) => setTestPaths((prev) => ({ ...prev, [c.id]: e.target.value }))}
                            className="h-7 w-40 font-mono text-xs"
                          />
                          <Button size="xs" variant="outline" onClick={() => handleTest(c.id)}>Test GET</Button>
                        </div>
                        <Button size="xs" variant="outline" onClick={() => setRevokeId(c.id)}>
                          <Trash2 className="h-3.5 w-3.5 mr-1" /> Revoke
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <AlertDialog open={Boolean(revokeId)} onOpenChange={(o) => !o && setRevokeId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2"><ShieldAlert className="h-4 w-4 text-destructive" /> Revoke Connection?</AlertDialogTitle>
            <AlertDialogDescription>
              Revoking deletes stored bearer credentials and blocks future `http.read` calls using this connection.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => revokeId && handleRevoke(revokeId)}>Revoke</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
