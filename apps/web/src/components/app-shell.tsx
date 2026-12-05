'use client';

import { ConnectButton } from '@rainbow-me/rainbowkit';
import {
  Activity, Bot, ChevronDown, ChevronsUpDown, CircleCheck, FileCode2, Globe, Layers, LayoutDashboard,
  LogOut, Settings, ShieldCheck, Wallet, Workflow,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Brand } from '@/components/brand';
import { PageSkeleton, shortHex } from '@/components/shared';
import { ThemeToggle } from '@/components/theme-toggle';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarHeader,
  SidebarInset, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, SidebarTrigger, useSidebar,
} from '@/components/ui/sidebar';
import { apiFetch, ApiError, getActiveWorkspaceId, setActiveWorkspaceId, setCsrfToken } from '@/lib/api';

const groups = [
  { title: 'Workspace', items: [
    { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
    { href: '/workflows', label: 'Workflows', icon: Workflow },
    { href: '/runs', label: 'Executions', icon: Activity },
  ] },
  { title: 'Resources', items: [
    { href: '/agents', label: 'Agents', icon: Bot },
    { href: '/wallets', label: 'Wallets & Signers', icon: Wallet },
    { href: '/contracts', label: 'Contracts', icon: FileCode2 },
    { href: '/connections', label: 'Connections', icon: Globe },
  ] },
  { title: 'Governance', items: [
    { href: '/accounts', label: 'Accounts', icon: ShieldCheck },
    { href: '/deployments', label: 'Deployments', icon: Layers },
    { href: '/approvals', label: 'Approvals', icon: CircleCheck },
  ] },
  { title: 'Preferences', items: [{ href: '/settings', label: 'Settings', icon: Settings }] },
];
const navigation = groups.flatMap((group) => group.items);

type Membership = { workspaceId: string; workspaceName: string; role: string };
type Session = { user: { walletAddress: string }; memberships: Membership[] };
const WorkspaceContext = createContext<{
  session: Session; workspace?: Membership; refreshSession: () => Promise<void>;
} | null>(null);

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('Workspace provider is missing');
  return context;
}

function WorkspaceSidebar({ pathname }: { pathname: string }) {
  const { session, workspace } = useWorkspace();
  const { setOpenMobile } = useSidebar();

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="gap-3 border-b p-2 pt-3">
        <div className="flex min-h-8 items-center px-1 group-data-[collapsible=icon]:px-0"><Brand href="/dashboard" compact /></div>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger render={<SidebarMenuButton tooltip="Switch workspace" aria-label="Switch workspace" />}>
                <ChevronsUpDown />
                <span className="truncate">{workspace?.workspaceName ?? 'No workspace yet'}</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="min-w-52" align="start">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
                  {session.memberships.map((m) => (
                    <DropdownMenuItem key={m.workspaceId} onClick={() => {
                      if (m.workspaceId === workspace?.workspaceId) return;
                      setActiveWorkspaceId(m.workspaceId);
                      window.location.assign('/dashboard');
                    }}>
                      <span className="truncate">{m.workspaceName}</span>
                      {m.workspaceId === workspace?.workspaceId && <CircleCheck className="ml-auto text-primary-text" />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
                {session.memberships.length > 0 && <DropdownMenuSeparator />}
                <DropdownMenuItem render={<Link href="/settings" />} onClick={() => setOpenMobile(false)}>Manage workspaces</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {groups.map((group) => (
          <SidebarGroup key={group.title} className="py-1">
            <SidebarGroupLabel className="text-xs text-muted-foreground">{group.title}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton render={<Link href={item.href} aria-current={active ? 'page' : undefined} />} isActive={active} tooltip={item.label} onClick={() => setOpenMobile(false)}>
                        <item.icon /><span>{item.label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
    </Sidebar>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState<Session>();
  const [workspace, setWorkspace] = useState<Membership>();
  const [error, setError] = useState('');
  const [signingOut, setSigningOut] = useState(false);

  const refreshSession = useCallback(async () => {
    setError('');
    try {
      const next = await apiFetch<Session>('/me');
      const saved = getActiveWorkspaceId();
      const active = next.memberships.find((m) => m.workspaceId === saved) ?? next.memberships[0];
      setActiveWorkspaceId(active?.workspaceId ?? '');
      setWorkspace(active);
      setSession(next);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        router.replace(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
      } else {
        setError(cause instanceof Error ? cause.message : 'Unable to load your workspace.');
      }
    }
  }, [router]);

  useEffect(() => { void refreshSession(); }, [refreshSession]);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await apiFetch('/auth/logout', { method: 'POST', body: '{}' });
      setCsrfToken('');
      setActiveWorkspaceId('');
      setSession(undefined);
      router.replace('/login');
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : 'Unable to sign out.');
      setSigningOut(false);
    }
  }

  if (!session) {
    return <main className="mx-auto max-w-3xl space-y-4 px-4 py-8">
      <Brand />
      {error ? <Alert variant="destructive"><AlertTitle>Unable to load the application</AlertTitle><AlertDescription>
        {error}<Button size="sm" variant="outline" onClick={refreshSession}>Try again</Button>
      </AlertDescription></Alert> : <div role="status" aria-label="Loading workspace"><PageSkeleton /></div>}
    </main>;
  }

  const section = navigation.find((item) => pathname === item.href || pathname.startsWith(`${item.href}/`));
  const detail = section && pathname.slice(section.href.length + 1);

  return (
    <WorkspaceContext.Provider value={{ session, workspace, refreshSession }}>
      {pathname.startsWith('/studio/') ? children : (
        <SidebarProvider style={{ "--sidebar-width": "13.75rem" } as CSSProperties}>
          <WorkspaceSidebar pathname={pathname} />
          <SidebarInset className="min-w-0">
            <a href="#workspace-main" className="sr-only focus:not-sr-only">Skip to content</a>
            <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-2 border-b bg-card px-3 sm:px-5">
              <div className="flex min-w-0 items-center gap-2">
                <SidebarTrigger />
                <Brand href="/dashboard" markOnly className="md:hidden" />
                <Breadcrumb className="min-w-0">
                  <BreadcrumbList className="flex-nowrap">
                    {detail && section ? <>
                      <BreadcrumbItem className="hidden sm:inline-flex"><BreadcrumbLink render={<Link href={section.href} />}>{section.label}</BreadcrumbLink></BreadcrumbItem>
                      <BreadcrumbSeparator className="hidden sm:inline-flex" />
                      <BreadcrumbItem><BreadcrumbPage>{detail === 'email' ? 'Email notifications' : shortHex(detail, 6, 4)}</BreadcrumbPage></BreadcrumbItem>
                    </> : <BreadcrumbItem><BreadcrumbPage>{section?.label ?? 'Workspace'}</BreadcrumbPage></BreadcrumbItem>}
                  </BreadcrumbList>
                </Breadcrumb>
              </div>
              <div className="flex shrink-0 items-center gap-1 sm:gap-2">
                <span className="hidden items-center gap-1.5 text-xs text-muted-foreground lg:flex"><span className="size-1.5 rounded-full bg-primary" />Base Sepolia</span>
                <ThemeToggle />
                <ConnectButton chainStatus="icon" showBalance={false} accountStatus={{ smallScreen: 'avatar', largeScreen: 'address' }} />
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="Session menu" />}><ChevronDown /></DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuGroup><DropdownMenuLabel>Signed in as <span className="font-mono">{shortHex(session.user.walletAddress)}</span></DropdownMenuLabel></DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled={signingOut} onClick={signOut}><LogOut />{signingOut ? 'Signing out…' : 'Sign out'}</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </header>
            <main id="workspace-main" className="mx-auto min-w-0 w-full max-w-7xl flex-1 px-4 py-5 md:px-6 md:py-7">
              {children}
            </main>
          </SidebarInset>
        </SidebarProvider>
      )}
    </WorkspaceContext.Provider>
  );
}
