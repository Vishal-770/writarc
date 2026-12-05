'use client';

import { ConnectButton } from '@rainbow-me/rainbowkit';
import { ArrowLeft, ArrowRight, Check, ChevronDown, Loader2, ShieldCheck, Wallet } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { BaseError, UserRejectedRequestError } from 'viem';
import { useAccount, useSignMessage, useSwitchChain } from 'wagmi';
import { baseSepolia } from 'wagmi/chains';
import { Brand } from '@/components/brand';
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
  const signInStep = mounted && isConnected && !wrongNetwork ? 1 : 0;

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
    <div className="flex min-h-svh flex-col">
      <header className="border-b bg-background">
        <div className="marketing-shell flex h-16 items-center justify-between gap-4 sm:h-[4.5rem]">
          <Brand />
          <Link href="/" className="inline-flex min-h-10 items-center gap-2 rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground">
            <ArrowLeft className="size-4" />Back to site
          </Link>
        </div>
      </header>

      <main className="marketing-shell grid flex-1 items-center gap-10 py-12 sm:py-16 lg:grid-cols-[.75fr_1fr] lg:gap-16 lg:py-9 xl:gap-24">
        <section aria-labelledby="login-heading" className="mx-auto w-full max-w-md py-3 sm:py-8 lg:mx-0">
          <h1 id="login-heading" className="max-w-[12ch] text-[clamp(2.85rem,5vw,4.5rem)] font-semibold leading-[1.01] tracking-[-0.068em]">Sign in to Writarc.</h1>
          <p className="mt-5 max-w-[34ch] text-base leading-relaxed text-muted-foreground">
            Connect your wallet and sign a message to unlock your workspace.
          </p>

          <ol className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-4 text-sm" aria-label="Sign-in steps">
            {['Connect wallet', 'Sign message'].map((step, index) => (
              <li key={step} aria-current={signInStep === index ? 'step' : undefined} className="flex items-center gap-2 text-muted-foreground aria-current:font-medium aria-current:text-foreground">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted font-mono text-xs">
                  {index < signInStep ? <Check className="size-3.5 text-success" /> : index + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          <div className="mt-6 grid gap-3">
            <ConnectButton.Custom>
              {({ openConnectModal, openAccountModal }) => !mounted || !isConnected
                ? <Button size="lg" disabled={!mounted} onClick={openConnectModal} className="w-full justify-between">
                    <span className="flex items-center gap-2"><Wallet />Connect wallet</span><ArrowRight />
                  </Button>
                : <Button variant="outline" size="lg" className="w-full min-w-0 justify-start" onClick={openAccountModal}>
                    <Wallet /><span className="truncate font-mono text-xs">{address}</span>
                  </Button>}
            </ConnectButton.Custom>
            {mounted && wrongNetwork && (
              <Alert><AlertTitle>Switch networks</AlertTitle><AlertDescription>Your wallet is connected to a different network.</AlertDescription></Alert>
            )}
            {mounted && isConnected && (
              <Button size="lg" className="justify-between" disabled={Boolean(phase)} onClick={wrongNetwork ? switchNetwork : signIn}>
                {wrongNetwork ? 'Switch to Base Sepolia' : 'Sign in with Ethereum'}
                {phase ? <Loader2 className="animate-spin" /> : <ArrowRight />}
              </Button>
            )}
            {phase && <p className="text-sm text-muted-foreground" role="status">{phase}</p>}
            {error && <Alert variant="destructive" role="alert"><AlertTitle>Sign-in needs attention</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
          </div>
          <details className="group mt-5 text-sm text-muted-foreground">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-sm hover:text-foreground [&::-webkit-details-marker]:hidden">
              <ShieldCheck className="size-4 shrink-0 text-primary-text" />
              What am I signing?
              <ChevronDown className="size-4 group-open:rotate-180" />
            </summary>
            <p className="pl-6 leading-relaxed">Your signature proves you own this wallet and opens a Writarc session. It costs no gas and grants no spending permission.</p>
          </details>
        </section>
        <div className="relative hidden min-h-[min(680px,calc(100svh-9rem))] overflow-hidden rounded-[1.1rem] isolate bg-secondary lg:block">
          <Image src="/brand/routing-study.webp" alt="" fill priority sizes="50vw" className="object-cover object-[61%_center] grayscale mix-blend-luminosity" />
        </div>
      </main>
    </div>
  );
}
