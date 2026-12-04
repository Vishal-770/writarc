import { isAddress, type Address, type Hex } from 'viem';

export const UINT256_MAX = (1n << 256n) - 1n;
export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const;

export function isNonZeroAddress(value: string): value is Address {
  return isAddress(value, { strict: false }) && value.toLowerCase() !== ZERO_ADDRESS;
}

export function normalizeAddress(value: Address): Address {
  return value.toLowerCase() as Address;
}

export function isUintDecimalString(value: string): boolean {
  return /^(0|[1-9][0-9]*)$/.test(value);
}

export function parseUint256(value: string): bigint | null {
  if (!isUintDecimalString(value)) return null;
  const n = BigInt(value);
  if (n < 0n || n > UINT256_MAX) return null;
  return n;
}

export function isBytes32Hex(value: string): value is Hex {
  return /^0x[0-9a-fA-F]{64}$/.test(value);
}
