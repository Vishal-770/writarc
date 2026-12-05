'use client';

import '@rainbow-me/rainbowkit/styles.css';
import {
  connectorsForWallets,
  darkTheme,
  lightTheme,
  RainbowKitProvider,
} from '@rainbow-me/rainbowkit';
import {
  coinbaseWallet,
  injectedWallet,
  metaMaskWallet,
  rabbyWallet,
} from '@rainbow-me/rainbowkit/wallets';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider, useTheme } from 'next-themes';
import { useState, type ReactNode } from 'react';
import { createConfig, http, WagmiProvider } from 'wagmi';
import { injected } from 'wagmi/connectors';
import { baseSepolia } from 'wagmi/chains';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';

const wcProjectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;
const connectors =
  wcProjectId || process.env.NODE_ENV !== 'production'
    ? connectorsForWallets(
        [
          {
            groupName: 'Recommended',
            wallets: [injectedWallet, metaMaskWallet, rabbyWallet, coinbaseWallet],
          },
        ],
        {
          appName: 'Writarc',
          projectId: wcProjectId || 'writarc-local-dev',
        }
      )
    : [injected()];

export const wagmiConfig = createConfig({
  chains: [baseSepolia],
  connectors,
  ssr: true,
  transports: {
    [baseSepolia.id]: http('https://sepolia.base.org'),
  },
});

function RainbowKitThemed({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme();
  const makeTheme = resolvedTheme === 'light' ? lightTheme : darkTheme;
  const theme = makeTheme({ accentColor: 'var(--primary)', accentColorForeground: 'var(--primary-foreground)', borderRadius: 'small' });
  Object.assign(theme.colors, {
    modalBackground: 'var(--popover)',
    modalText: 'var(--popover-foreground)',
    modalTextSecondary: 'var(--muted-foreground)',
    modalTextDim: 'var(--muted-foreground)',
    modalBorder: 'var(--border)',
    generalBorder: 'var(--border)',
    menuItemBackground: 'var(--accent)',
    profileForeground: 'var(--card)',
    connectButtonBackground: 'var(--card)',
    connectButtonText: 'var(--card-foreground)',
    closeButton: 'var(--muted-foreground)',
    closeButtonBackground: 'var(--muted)',
    modalBackdrop: 'var(--overlay)',
  });
  return (
    <RainbowKitProvider
      appInfo={{ appName: "Writarc", learnMoreUrl: "/" }}
      theme={theme}
    >
      {children}
    </RainbowKitProvider>
  );
}

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <WagmiProvider config={wagmiConfig}>
        <QueryClientProvider client={queryClient}>
          <RainbowKitThemed>
            <TooltipProvider delay={200}>
              {children}
              <Toaster position="bottom-right" />
            </TooltipProvider>
          </RainbowKitThemed>
        </QueryClientProvider>
      </WagmiProvider>
    </ThemeProvider>
  );
}
