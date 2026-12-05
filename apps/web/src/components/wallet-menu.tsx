'use client';

import { ConnectButton } from '@rainbow-me/rainbowkit';
import { ChevronDown, CircleAlert, LogOut, Network, Wallet } from 'lucide-react';
import { baseSepolia } from 'wagmi/chains';
import { shortHex } from '@/components/shared';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export function WalletMenu({ sessionAddress, signingOut, onSignOut }: {
  sessionAddress: string;
  signingOut: boolean;
  onSignOut: () => void;
}) {
  return (
    <ConnectButton.Custom>
      {({ account, chain, mounted, openConnectModal, openAccountModal, openChainModal }) => {
        const connected = mounted && Boolean(account && chain);
        const wrongNetwork = connected && chain?.id !== baseSepolia.id;

        return (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger render={<Button variant="outline" className="min-w-28 justify-between gap-2 sm:min-w-36" aria-label="Wallet and account" />}>
              <Wallet className="text-primary-text" />
              <span className="truncate">{connected && account ? shortHex(account.address) : 'Wallet'}</span>
              <ChevronDown className="text-muted-foreground" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={8} className="w-64 max-w-[calc(100vw-2rem)]">
              <DropdownMenuGroup>
                <DropdownMenuLabel className="px-3 py-2.5">
                  <span className="block font-medium text-foreground">Signed in as</span>
                  <span className="mt-0.5 block font-mono text-xs">{shortHex(sessionAddress, 8, 6)}</span>
                </DropdownMenuLabel>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              {connected ? (
                <>
                  <DropdownMenuItem onClick={openAccountModal}><Wallet />Wallet details</DropdownMenuItem>
                  <DropdownMenuItem onClick={openChainModal}>
                    {wrongNetwork ? <CircleAlert className="text-warning" /> : <Network />}
                    <span className="flex-1">{wrongNetwork ? 'Switch network' : baseSepolia.name}</span>
                    <span className="font-mono text-xs text-muted-foreground">{wrongNetwork ? chain?.name ?? 'Unsupported' : baseSepolia.id}</span>
                  </DropdownMenuItem>
                </>
              ) : (
                <>
                  <DropdownMenuItem disabled={!mounted} onClick={openConnectModal}><Wallet />Connect wallet</DropdownMenuItem>
                  <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
                    <Network className="size-4 shrink-0" />
                    <span className="flex-1">Base Sepolia</span><span className="font-mono">{baseSepolia.id}</span>
                  </div>
                </>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={signingOut} onClick={onSignOut}>
                <LogOut />{signingOut ? 'Signing out…' : 'Sign out'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        );
      }}
    </ConnectButton.Custom>
  );
}
