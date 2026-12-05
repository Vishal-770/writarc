'use client';

import { ConnectButton } from '@rainbow-me/rainbowkit';
import { ArrowRight, Loader2, Wallet } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { BaseError, UserRejectedRequestError } from 'viem';
import { useAccount, useSignMessage, useSwitchChain } from 'wagmi';
import { baseSepolia } from 'wagmi/chains';
import { Brand } from '@/components/brand';
import { ThemeToggle } from '@/components/theme-toggle';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { apiFetch, setCsrfToken } from '@/lib/api';

const workspacePath = /^\/(?:dashboard|workflows|studio|agents|wallets|accounts|contracts|deployments|approvals|runs|connections|settings)(?:[/?#]|$)/;

function loginDestination() {
  const next = new URLSearchParams(window.location.search).get('next');
  return next && workspacePath.test(next) && !next.includes('\\') ? next : '/dashboard';
}

export default function LoginPage() {
  const router = useRouter();
  const { address, isConnected, chainId } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const { signMessageAsync } = useSignMessage();
  const [mounted, setMounted] = useState(false);
  const [phase, setPhase] = useState('');
  const [error, setError] = useState('');
  const wrongNetwork = isConnected && chainId !== baseSepolia.id;

  useEffect(() => {
    setMounted(true);
    const controller = new AbortController();
    apiFetch('/me', { signal: controller.signal })
      .then(() => { if (!controller.signal.aborted) router.replace(loginDestination()); })
      .catch(() => {});
    return () => controller.abort();
  }, [router]);

  async function signIn() {
    if (!address || chainId !== baseSepolia.id || phase) return;
    setError('');
    setPhase('Requesting a sign-in message…');
    try {
      const { message, challengeId } = await apiFetch<{ message: string; challengeId: string }>('/auth/challenge', {
        method: 'POST', body: JSON.stringify({ walletAddress: address, chainId }),
      });
      setPhase('Waiting for your wallet signature…');
      const signature = await signMessageAsync({ message });
      setPhase('Verifying your signature…');
      const verified = await apiFetch<{ csrfToken: string }>('/auth/verify', {
        method: 'POST', body: JSON.stringify({ challengeId, signature, message }),
      });
      setCsrfToken(verified.csrfToken);
      toast.success('Signed in');
      router.replace(loginDestination());
    } catch (cause) {
      const rejected = cause instanceof BaseError && cause.walk((entry) => entry instanceof UserRejectedRequestError) instanceof UserRejectedRequestError;
      setError(rejected ? 'You declined the signature. Select Sign in with Ethereum to try again.' : cause instanceof Error ? cause.message : 'Unable to sign in.');
      setPhase('');
    }
  }

  async function switchNetwork() {
    if (phase) return;
    setError('');
    setPhase('Waiting for your wallet to switch networks…');
    try {
      await switchChainAsync({ chainId: baseSepolia.id });
    } catch {
      setError('Switch to Base Sepolia in your wallet, then try again.');
    } finally {
      setPhase('');
    }
  }

  return (
    <>
      <header className="border-b bg-card">
        <div className="mx-auto flex h-16 max-w-[76rem] items-center justify-between px-4 sm:px-8"><Brand /><ThemeToggle /></div>
      </header>
      <main className="mx-auto flex w-full max-w-md flex-col px-4 py-12 sm:py-20">
        <div className="rounded-lg border bg-card p-5 sm:p-7">
          <span className="grid size-10 place-items-center rounded-md bg-accent text-accent-foreground"><Wallet className="size-5" /></span>
          <h1 className="mt-4 text-2xl font-semibold tracking-tight">Sign in to Writarc</h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">Connect your wallet and sign a one-time message to access your workspace. Signing in costs no gas.</p>
          <div className="mt-5 flex justify-between gap-3 border-y py-3 text-sm">
            <span className="text-muted-foreground">Supported network</span>
            <span className="font-medium">Base Sepolia <span className="font-mono text-xs text-muted-foreground">84532</span></span>
          </div>
          <div className="mt-4 grid gap-3">
            <ConnectButton.Custom>
              {({ openConnectModal, openAccountModal }) => !mounted || !isConnected
                ? <Button size="lg" disabled={!mounted} onClick={openConnectModal}><Wallet /> Connect wallet</Button>
                : <Button variant="outline" className="min-w-0 justify-start" onClick={openAccountModal}><Wallet /><span className="truncate font-mono text-xs">{address}</span></Button>}
            </ConnectButton.Custom>
            {mounted && wrongNetwork && (
              <Alert><AlertTitle>Switch networks</AlertTitle><AlertDescription>Your wallet is connected to a different network.</AlertDescription></Alert>
            )}
            {mounted && isConnected && (
              <Button size="lg" disabled={Boolean(phase)} onClick={wrongNetwork ? switchNetwork : signIn}>
                {phase && <Loader2 className="animate-spin" />}
                {wrongNetwork ? 'Switch to Base Sepolia' : 'Sign in with Ethereum'}
                {!phase && <ArrowRight />}
              </Button>
            )}
            {phase && <p className="text-sm text-muted-foreground" role="status">{phase}</p>}
            {error && <Alert variant="destructive" role="alert"><AlertTitle>Sign-in needs attention</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
          </div>
        </div>
      </main>
    </>
  );
}
