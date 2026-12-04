'use client';

import {
  Bot,
  CheckCircle2,
  ChevronDown,
  FileCode2,
  GitBranch,
  KeyRound,
  LayoutDashboard,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
  Wallet,
  Workflow,
} from 'lucide-react';
import { useTheme } from 'next-themes';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useAccount, useChainId, useConnect, useDisconnect, useSwitchChain } from 'wagmi';
import { baseSepolia } from 'wagmi/chains';
import { shortHex } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar';
import { apiFetch, getActiveWorkspaceId, setActiveWorkspaceId, setCsrfToken } from '@/lib/api';

const NAV_ITEMS = [
  { href: '/', label: 'Overview', icon: LayoutDashboard },
  { href: '/accounts', label: 'Accounts', icon: ShieldCheck },
  { href: '/contracts', label: 'Contracts', icon: FileCode2 },
  { href: '/agents', label: 'Agents & MPC', icon: Bot },
  { href: '/approvals', label: 'Approvals', icon: CheckCircle2 },
  { href: '/settings/email', label: 'Email Settings', icon: Mail },
];

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { connect, connectors } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();

  const [me, setMe] = useState<any>(null);
  const [wsId, setWsId] = useState('');
  const [latestWorkflowId, setLatestWorkflowId] = useState<string | null>(null);
  const [latestDeploymentId, setLatestDeploymentId] = useState<string | null>(null);
  const [latestRunId, setLatestRunId] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const saved = getActiveWorkspaceId();
    if (saved) setWsId(saved);
    apiFetch('/me')
      .then((d) => {
        setMe(d);
        const active = saved || d.memberships?.[0]?.workspaceId || '';
        if (active) {
          setWsId(active);
          setActiveWorkspaceId(active);
          return apiFetch(`/workflows?workspaceId=${active}`).then((wfs) => {
            const first = wfs.workflows?.[0];
            if (first) {
              setLatestWorkflowId(first.id);
              const dep = first.versions?.[0]?.deployments?.[0];
              if (dep) {
                setLatestDeploymentId(dep.id);
                if (dep.run?.id) setLatestRunId(dep.run.id);
              }
            }
          });
        }
      })
      .catch(() => {
        setMe(null);
      });
  }, [pathname]);

  const activeWorkspace = me?.memberships?.find((m: any) => m.workspaceId === wsId);

  const segments = pathname.split('/').filter(Boolean);
  const pageTitleMap: Record<string, string> = {
    accounts: 'Accounts',
    agents: 'Agents & MPC',
    studio: 'Policy Studio',
    deployments: 'Deployments',
    approvals: 'Approval Centre',
    runs: 'Execution Explorer',
    settings: 'Settings',
    email: 'Email Notifications',
    login: 'SIWE Authentication',
  };

  async function handleLogout() {
    try {
      await apiFetch('/auth/logout', { method: 'POST', body: '{}' });
    } catch {}
    setCsrfToken('');
    setMe(null);
    toast.success('Signed out of local session');
    router.push('/login');
  }

  function handleConnectWallet() {
    if (typeof window !== 'undefined' && !(window as any).ethereum) {
      toast.error('No injected browser wallet found. Install MetaMask or Rabby.');
      return;
    }
    if (connectors[0]) {
      connect({ connector: connectors[0] });
    }
  }

  if (pathname.startsWith('/studio/')) {
    return <>{children}</>;
  }

  return (
    <SidebarProvider>
      <Sidebar collapsible="icon">
        <SidebarHeader className="border-b px-3 py-2.5">
          <div className="flex items-center gap-2 px-1 py-1">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground font-mono text-xs font-bold">
              W
            </div>
            <div className="flex flex-col overflow-hidden group-data-[collapsible=icon]:hidden">
              <span className="truncate text-sm font-semibold tracking-tight">Writarc</span>
              <span className="truncate font-mono text-[10px] text-muted-foreground">Bloxchain // Base Sepolia</span>
            </div>
          </div>

          {me?.memberships?.length > 0 && (
            <div className="mt-1 group-data-[collapsible=icon]:hidden">
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<Button variant="outline" size="sm" className="w-full justify-between font-normal text-xs" />}
                >
                  <span className="truncate">
                    {activeWorkspace ? `${activeWorkspace.workspaceName} (${activeWorkspace.role})` : 'Select workspace'}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-56" align="start">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="text-xs">Workspaces</DropdownMenuLabel>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  {me.memberships.map((m: any) => (
                    <DropdownMenuItem
                      key={m.workspaceId}
                      onClick={() => {
                        setActiveWorkspaceId(m.workspaceId);
                        setWsId(m.workspaceId);
                        toast.success(`Switched workspace to ${m.workspaceName}`);
                        window.location.reload();
                      }}
                    >
                      <span className="truncate">{m.workspaceName}</span>
                      <Badge variant="secondary" className="ml-auto font-mono text-[10px]">
                        {m.role}
                      </Badge>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </SidebarHeader>

        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>Platform</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {NAV_ITEMS.map((item) => {
                  const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton render={<Link href={item.href} />} isActive={active} tooltip={item.label}>
                        <item.icon className="h-4 w-4" />
                        <span>{item.label}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>

          <SidebarGroup>
            <SidebarGroupLabel>Governance Pipeline</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    render={<Link href={latestWorkflowId ? `/studio/${latestWorkflowId}` : '/'} />}
                    isActive={pathname.startsWith('/studio')}
                    tooltip="Policy Studio"
                  >
                    <Workflow className="h-4 w-4" />
                    <span>Policy Studio</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    render={<Link href={latestDeploymentId ? `/deployments/${latestDeploymentId}` : '/'} />}
                    isActive={pathname.startsWith('/deployments')}
                    tooltip="Deployments"
                  >
                    <GitBranch className="h-4 w-4" />
                    <span>Deployments</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    render={<Link href={latestRunId ? `/runs/${latestRunId}` : '/'} />}
                    isActive={pathname.startsWith('/runs')}
                    tooltip="Execution Explorer"
                  >
                    <LayoutDashboard className="h-4 w-4" />
                    <span>Execution Explorer</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter className="border-t p-2">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton render={<Link href="/login" />} isActive={pathname === '/login'} tooltip="SIWE Session">
                <KeyRound className="h-4 w-4" />
                <span>{me ? `SIWE: ${shortHex(me.user.walletAddress)}` : 'SIWE Login'}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="min-w-0 overflow-x-hidden">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-2 border-b bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <div className="flex items-center gap-2 min-w-0">
            <SidebarTrigger className="-ml-1 shrink-0" />
            <Separator orientation="vertical" className="mr-2 h-4 shrink-0" />
            <Breadcrumb className="hidden lg:block min-w-0">
              <BreadcrumbList className="flex-nowrap">
                <BreadcrumbItem>
                  <BreadcrumbLink render={<Link href="/" />}>Writarc</BreadcrumbLink>
                </BreadcrumbItem>
                {segments.map((seg, i) => {
                  const rawHref = '/' + segments.slice(0, i + 1).join('/');
                  const href = rawHref === '/settings' ? '/settings/email' : rawHref;
                  const isLast = i === segments.length - 1;
                  const label = pageTitleMap[seg] ?? shortHex(seg, 6, 4);
                  return (
                    <span key={rawHref} className="inline-flex items-center gap-1.5">
                      <BreadcrumbSeparator />
                      <BreadcrumbItem>
                        {isLast ? (
                          <BreadcrumbPage>{label}</BreadcrumbPage>
                        ) : (
                          <BreadcrumbLink render={<Link href={href} />}>{label}</BreadcrumbLink>
                        )}
                      </BreadcrumbItem>
                    </span>
                  );
                })}
              </BreadcrumbList>
            </Breadcrumb>
          </div>

          <div className="flex items-center gap-2">
            {mounted && isConnected && chainId !== 84532 ? (
              <Button
                variant="destructive"
                size="sm"
                className="h-8 text-xs"
                onClick={() => switchChain?.({ chainId: baseSepolia.id })}
              >
                Wrong Network ({chainId}) — Switch to Base Sepolia
              </Button>
            ) : (
              <Badge variant="outline" className="hidden md:inline-flex font-mono text-[11px]">
                Base Sepolia (84532)
              </Badge>
            )}

            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label="Toggle theme"
            >
              <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
              <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
            </Button>

            {mounted && isConnected ? (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button variant="outline" size="sm" className="h-8 font-mono text-xs gap-1.5">
                      <Wallet className="h-3.5 w-3.5" />
                      <span>{shortHex(address ?? '')}</span>
                    </Button>
                  }
                />
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel className="font-mono text-xs">{address}</DropdownMenuLabel>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={async () => {
                      if (address) {
                        await navigator.clipboard.writeText(address);
                        toast.success('Wallet address copied');
                      }
                    }}
                  >
                    Copy Address
                  </DropdownMenuItem>
                  <DropdownMenuItem render={<Link href="/login" />}>SIWE Session</DropdownMenuItem>
                  {me && (
                    <DropdownMenuItem onClick={handleLogout}>
                      Sign Out Session
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-destructive" onClick={() => disconnect()}>
                    Disconnect Wallet
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button size="sm" className="h-8 text-xs gap-1.5" onClick={handleConnectWallet}>
                <Wallet className="h-3.5 w-3.5" />
                <span>Connect Wallet</span>
              </Button>
            )}
          </div>
        </header>

        <main className={pathname.startsWith('/studio/') ? 'flex-1 min-h-0 p-0 overflow-hidden' : 'flex-1 p-4 md:p-6'}>
          <div className={pathname.startsWith('/studio/') ? 'h-full w-full' : 'mx-auto w-full max-w-7xl'}>
            {children}
          </div>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}
