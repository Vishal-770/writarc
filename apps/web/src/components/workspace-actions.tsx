'use client';

import { FolderPlus, Loader2, UserPlus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { useWorkspace } from '@/components/app-shell';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiFetch, setActiveWorkspaceId } from '@/lib/api';

export function WorkspaceAction({ invite = false }: { invite?: boolean }) {
  const { workspace, refreshSession } = useWorkspace();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const title = invite ? 'Invite approver' : 'Create workspace';
  const field = invite ? 'Wallet address' : 'Workspace name';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!value.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      if (invite && workspace?.role === 'OWNER') {
        await apiFetch(`/workspaces/${workspace.workspaceId}/members`, {
          method: 'POST', body: JSON.stringify({ walletAddress: value.trim(), role: 'APPROVER' }),
        });
      } else if (!invite) {
        const created = await apiFetch<{ id: string }>('/workspaces', {
          method: 'POST', body: JSON.stringify({ name: value.trim() }),
        });
        setActiveWorkspaceId(created.id);
        await refreshSession();
        router.push('/dashboard');
      }
      toast.success(invite ? 'Approver added' : 'Workspace created');
      setValue('');
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) { setOpen(next); setError(''); } }}>
      <DialogTrigger render={<Button variant={workspace ? 'outline' : 'default'} disabled={invite && workspace?.role !== 'OWNER'} />}>
        {invite ? <UserPlus /> : <FolderPlus />}{title}
      </DialogTrigger>
      <DialogContent>
        <form className="space-y-4" onSubmit={submit}>
          <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>
            {invite ? 'Grant a separate wallet permission to review protected operations.' : 'Keep workflows, agents, and connections together in a workspace you own.'}
          </DialogDescription></DialogHeader>
          <div className="grid gap-2"><Label htmlFor={invite ? 'approver-wallet' : 'workspace-name'}>{field}</Label>
            <Input id={invite ? 'approver-wallet' : 'workspace-name'} autoComplete="off" required value={value} onChange={(e) => setValue(e.target.value)} placeholder={invite ? '0x…' : 'Engineering'} />
          </div>
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          <DialogFooter><Button type="submit" disabled={busy || !value.trim()}>{busy && <Loader2 className="animate-spin" />}{title}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
