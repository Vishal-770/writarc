import { z } from 'zod';
import { isNonZeroAddress, parseUint256 } from './wire.js';

export const ACTION_ID_REGEX = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;

const nonZeroAddressSchema = z
  .string()
  .refine(isNonZeroAddress, { message: 'Must be a valid non-zero EVM address' });

const positiveUint256Schema = z
  .string()
  .refine((v) => {
    const n = parseUint256(v);
    return n !== null && n > 0n;
  }, { message: 'Must be a positive base-unit decimal integer string fitting uint256' });

export const sourceActionSchema = z
  .object({
    id: z.string().regex(ACTION_ID_REGEX, {
      message: 'Action id must match ^[A-Za-z][A-Za-z0-9_-]{0,31}$',
    }),
    recipient: nonZeroAddressSchema,
    maxAmount: positiveUint256Schema,
    requires: z.array(z.string()).max(4),
  })
  .strict();

export const sourceActorsSchema = z
  .object({
    requester: nonZeroAddressSchema,
    proposer: z
      .object({
        address: nonZeroAddressSchema,
        scheme: z.enum(['eoa', 'threshold-ecdsa-2of2']),
      })
      .strict(),
    reviewer: nonZeroAddressSchema,
    approver: nonZeroAddressSchema,
  })
  .strict();

export const sourcePolicySchema = z
  .object({
    schemaVersion: z.literal(1),
    chainId: z.number().int().positive(),
    account: nonZeroAddressSchema,
    token: nonZeroAddressSchema,
    actors: sourceActorsSchema,
    totalBudget: positiveUint256Schema,
    expiry: positiveUint256Schema,
    actions: z.array(sourceActionSchema).min(1).max(4),
  })
  .strict();
