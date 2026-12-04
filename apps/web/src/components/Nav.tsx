'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAccount, useChainId, useConnect, useDisconnect } from 'wagmi';

const LINKS = [
  { href: '/', label: 'Overview' },
  { href: '/accounts', label: 'Accounts' },
  { href: '/agents', label: 'Agents' },
  { href: '/approvals', label: 'Approvals' },
  { href: '/settings/email', label: 'Email' },
  { href: '/login', label: 'SIWE Login' },
];

export function Nav() {
  const pathname = usePathname();
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { connect, connectors, error: connectError } = useConnect();
  const { disconnect } = useDisconnect();

  return (
    <header className="border-b border-zinc-800 bg-zinc-950 text-zinc-100">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3">
        <div className="flex items-center gap-6">
          <Link href="/" className="font-mono text-sm font-bold tracking-tight text-emerald-400">
            GWC // Bloxchain
          </Link>
          <nav className="flex items-center gap-4 text-sm">
            {LINKS.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className={pathname === l.href ? 'text-white font-medium' : 'text-zinc-400 hover:text-zinc-200'}
              >
                {l.label}
              </Link>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-3 font-mono text-xs">
          <span className="rounded bg-zinc-900 px-2 py-1 text-zinc-300">
            Chain: {chainId === 84532 ? 'Base Sepolia (84532)' : `${chainId} (Switch to 84532)`}
          </span>
          {isConnected ? (
            <button
              onClick={() => disconnect()}
              className="rounded border border-zinc-700 px-2.5 py-1 hover:bg-zinc-900"
            >
              {address?.slice(0, 6)}...{address?.slice(-4)} (Disconnect)
            </button>
          ) : (
            <button
              onClick={() => {
                if (typeof window !== 'undefined' && !(window as any).ethereum) {
                  window.alert('No injected browser wallet detected. Install MetaMask/Rabby or open in a wallet-enabled browser.');
                  return;
                }
                if (connectors[0]) connect({ connector: connectors[0] });
              }}
              className="rounded bg-emerald-600 px-3 py-1 font-sans font-medium text-white hover:bg-emerald-500"
            >
              Connect Wallet
            </button>
          )}
          {connectError && <span className="text-red-400">{connectError.message}</span>}
        </div>
      </div>
    </header>
  );
}
