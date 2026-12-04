'use client';

import { ConnectButton } from '@rainbow-me/rainbowkit';
import { AlertCircle, KeyRound, Loader2, ShieldAlert, Wallet } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAccount, useChainId, useSignMessage, useSwitchChain } from 'wagmi';
import { baseSepolia } from 'wagmi/chains';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { apiFetch, setCsrfToken } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { switchChain } = useSwitchChain();
  const { signMessageAsync } = useSignMessage();
  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    setMounted(true);
  }, []);

  async function handleSiwe() {
    if (!address) return;
    setErr('');
    setLoading(true);
    setStatus('Requesting SIWE challenge...');
    try {
      const ch = await apiFetch('/auth/challenge', {
        method: 'POST',
        body: JSON.stringify({ walletAddress: address, chainId }),
      });
      setStatus('Awaiting wallet signature...');
      const signature = await signMessageAsync({ message: ch.message });
      const verified = await apiFetch('/auth/verify', {
        method: 'POST',
        body: JSON.stringify({ challengeId: ch.challengeId, signature, message: ch.message }),
      });
      setCsrfToken(verified.csrfToken);
      toast.success(`Signed in as ${verified.user.walletAddress.slice(0, 8)}...`);
      router.push('/');
    } catch (e: any) {
      const message = e?.message ?? 'SIWE authentication failed';
      setErr(message);
      toast.error(message);
      setStatus('');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-md items-center justify-center px-4">
      <Card className="w-full">
        <CardHeader className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-lg">
              <KeyRound className="h-4 w-4 text-primary" />
              Sign-In With Ethereum
            </CardTitle>
            <Badge variant="outline" className="font-mono text-[11px]">
              EIP-4361
            </Badge>
          </div>
          <CardDescription>
            Connect your wallet with RainbowKit and sign a one-time SIWE message. Grants local session access only.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="flex justify-center py-1">
            {mounted && <ConnectButton showBalance={false} />}
          </div>

          {mounted && !isConnected && (
            <Alert>
              <Wallet className="h-4 w-4" />
              <AlertTitle>Wallet Required</AlertTitle>
              <AlertDescription>Use RainbowKit above to connect on Base Sepolia (84532).</AlertDescription>
            </Alert>
          )}

          {mounted && isConnected && chainId !== 84532 && (
            <Alert variant="destructive">
              <ShieldAlert className="h-4 w-4" />
              <AlertTitle>Wrong Network ({chainId})</AlertTitle>
              <AlertDescription className="flex items-center justify-between gap-2 pt-1">
                <span>Switch to Base Sepolia (84532).</span>
                <Button size="sm" variant="outline" onClick={() => switchChain?.({ chainId: baseSepolia.id })}>
                  Switch Network
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {mounted && isConnected && chainId === 84532 && (
            <div className="rounded-md border bg-muted/40 p-3 font-mono text-xs">
              <div className="text-muted-foreground">Connected Wallet</div>
              <div className="mt-1 break-all text-foreground">{address}</div>
            </div>
          )}

          {err && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{err}</AlertDescription>
            </Alert>
          )}

          {status && !err && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>{status}</span>
            </div>
          )}
        </CardContent>

        <CardFooter>
          <Button
            className="w-full"
            disabled={!mounted || !isConnected || chainId !== 84532 || loading}
            onClick={handleSiwe}
          >
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Sign SIWE Message
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
