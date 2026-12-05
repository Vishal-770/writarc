import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@writarc/policy-ir', '@writarc/compiler'],
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      '@coinbase/cdp-sdk': false,
      '@x402/evm': false,
      '@x402/svm/exact/client': false,
    };
    return config;
  },
};

export default nextConfig;
