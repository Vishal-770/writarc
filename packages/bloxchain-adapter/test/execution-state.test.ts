import test from 'node:test';
import assert from 'node:assert/strict';
import { TxStatus } from '@bloxchain/sdk';
import { executionState, type NativeOutcome } from '../src/reconcile.js';

test('settlement requires a successful receipt and a completed matching record', () => {
  const classify = (recordStatus: number, inner?: number, txId = 4n, outerStatus = 'success') =>
    executionState({ recordStatus, outerStatus, innerOutcomes: inner === undefined ? [] : [{ txId, status: inner }] } as NativeOutcome, 4n);
  assert.equal(classify(TxStatus.COMPLETED), 'confirmed');
  assert.equal(classify(TxStatus.COMPLETED, TxStatus.FAILED), 'failed');
  assert.equal(classify(TxStatus.COMPLETED, TxStatus.FAILED, 5n), 'confirmed');
  assert.equal(classify(TxStatus.COMPLETED, undefined, 4n, 'reverted'), 'failed');
  assert.equal(classify(TxStatus.CANCELLED), 'cancelled');
  assert.equal(classify(TxStatus.EXECUTING), 'pending');
  assert.equal(classify(TxStatus.PROCESSING_PAYMENT), 'pending');
});

test('a successful outer receipt without inner completion does not confirm a relay', async () => {
  const { ConfirmedRevert, waitForCompletedExecution } = await import('../src/reconcile.js');
  type Client = Parameters<typeof waitForCompletedExecution>[0];
  const hash = `0x${'abcd'.repeat(16)}` as const;
  const options = { address: '0x1111111111111111111111111111111111111111', abi: [] } as const;
  const client = (status: string) => ({
    waitForTransactionReceipt: async () => ({ status, logs: [], transactionHash: hash }),
  }) as unknown as Client;
  await assert.rejects(waitForCompletedExecution(client('success'), hash, options), /Inner execution has not been confirmed/);
  await assert.rejects(waitForCompletedExecution(client('reverted'), hash, options), ConfirmedRevert);
});
