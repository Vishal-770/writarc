'use client';

import { Mail } from 'lucide-react';
import Link from 'next/link';
import { useWorkspace } from '@/components/app-shell';
import { CopyButton, PageHeader } from '@/components/shared';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { WorkspaceAction } from '@/components/workspace-actions';

export default function SettingsPage() {
  const { workspace, session } = useWorkspace();
  return (
    <div className="space-y-5">
      <PageHeader title="Settings" description="Manage workspace access, wallet sign-in, and preferences." />
      <div className="divide-y rounded-md border bg-card">
        <section className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
          <div><h2 className="text-sm font-semibold">Workspace</h2><p className="mt-1 text-sm text-muted-foreground">{workspace ? `${workspace.workspaceName} · ${workspace.role}` : 'No workspace selected'}</p></div>
          <div className="flex flex-wrap gap-2">{workspace?.role === 'OWNER' && <WorkspaceAction invite />}<WorkspaceAction /></div>
        </section>
        <section className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
          <div className="min-w-0"><h2 className="text-sm font-semibold">Sign-in wallet</h2><div className="mt-1 flex items-center gap-1.5"><span className="min-w-0 break-all font-mono text-xs text-muted-foreground">{session.user.walletAddress}</span><CopyButton value={session.user.walletAddress} /></div></div>
          <Button variant="outline" render={<Link href="/wallets" />} nativeButton={false}>Wallets &amp; signers</Button>
        </section>
        <section className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
          <div><h2 className="text-sm font-semibold">Email notifications</h2><p className="mt-1 text-sm text-muted-foreground">Verify a Gmail address and send a test email.</p></div>
          <Button variant="outline" render={<Link href="/settings/email" />} nativeButton={false}><Mail />Email settings</Button>
        </section>
        <section className="flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
          <div><h2 className="text-sm font-semibold">Appearance</h2><p className="mt-1 text-sm text-muted-foreground">Follow your device or choose a light or dark theme.</p></div><ThemeToggle />
        </section>
      </div>
    </div>
  );
}
