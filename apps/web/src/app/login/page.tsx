'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAccount, useChainId, useSignMessage } from 'wagmi';
import { apiFetch, setCsrfToken } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { signMessageAsync } = useSignMessage();
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');

  async function handleSiwe() {
    if (!address) return;
    setErr('');
    setStatus('Requesting challenge...');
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
      setStatus(`Signed in as ${verified.user.walletAddress}`);
      router.push('/');
    } catch (e: any) {
      setErr(e.message);
      setStatus('');
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-4 rounded border border-zinc-800 bg-zinc-900/50 p-6">
      <h1 className="text-lg font-semibold">Sign-In With Ethereum (SIWE)</h1>
      <p className="text-sm text-zinc-400">
        Authentication creates a local session only. It grants no on-chain spending authority.
      </p>
      {err && <div className="rounded border border-red-800 bg-red-950/40 p-2 text-xs text-red-300">{err}</div>}
      {status && <div className="rounded border border-emerald-800 bg-emerald-950/40 p-2 text-xs text-emerald-300">{status}</div>}
      <button
        disabled={!isConnected || chainId !== 84532}
        onClick={handleSiwe}
        className="w-full rounded bg-emerald-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
      >
        {isConnected ? 'Sign SIWE Message' : 'Connect Wallet First'}
      </button>
    </div>
  );
}
