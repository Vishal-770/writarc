import assert from 'node:assert/strict';
import test from 'node:test';
import { toFunctionSelector } from 'viem';
import { publicError, transactionMessage } from '@writarc/policy-ir/transaction-message';
import { createOperationLock } from '../src/lib/transaction';
import { reconcileWalletTransaction } from '../src/lib/receipt';

test('nested wallet rejection and encoded vault, token and guard errors', () => {
  assert.match(transactionMessage({ cause: { code: 4001 } }), /cancelled in your wallet/);
  for (const [signature, message] of [
    ['MissingDependency(uint256,uint256)', /previous payment/],
    ['GlobalBudgetExceeded(uint256,uint256)', /spending limit/],
    ['ERC20InsufficientBalance(address,uint256,uint256)', /token balance/],
    ['TargetNotWhitelisted(address,bytes4)', /allowlist/],
    ['MetaTxExpired(uint256,uint256)', /expired/],
  ] as const) {
    assert.match(transactionMessage({ cause: { data: toFunctionSelector(signature) + '00'.repeat(64) } }), message);
  }
  assert.match(transactionMessage('execution reverted'), /contract rejected/);
  assert.doesNotMatch(publicError(new Error('RPC request failed\ncalldata: 0xdeadbeef')), /deadbeef|calldata/);
  assert.equal(publicError('Select a workflow first.'), 'Select a workflow first.');
});

test('concurrent actions cannot enter before React renders; the lock can be reused', () => {
  const lock = createOperationLock();
  assert.equal(lock.enter(), true);
  assert.equal(lock.enter(), false);
  lock.release();
  assert.equal(lock.enter(), true);
});

test('a delayed confirmation resumes by hash, including after remount', async () => {
  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => values.set(k, v), removeItem: (k: string) => values.delete(k) };
  let broadcasts = 0;
  const send = async () => { broadcasts++; return 'hash'; };
  const received: string[] = [];
  const run = (confirm: (hash: string) => Promise<string>) =>
    reconcileWalletTransaction(storage, 'fund', send, confirm, hash => received.push(hash));
  await assert.rejects(run(async () => { throw new Error('Timeout'); }));
  assert.equal(storage.getItem('fund'), 'hash');
  assert.equal(await run(async hash => hash), 'hash');
  assert.deepEqual(received, ['hash', 'hash']);
  assert.equal(broadcasts, 1);
  assert.equal(storage.getItem('fund'), null);
  await assert.rejects(run(async () => { throw Object.assign(new Error(), { code: 'TX_REVERTED' }); }));
  assert.equal(storage.getItem('fund'), null);
});

test('a lost broadcast response preserves uncertainty and prevents a second send', async () => {
  const { trackBroadcast, unknownBroadcast } = await import('../src/lib/receipt');
  let value: string | null = null;
  const storage = { getItem: () => value, setItem: (_: string, v: string) => { value = v; }, removeItem: () => { value = null; } };
  await assert.rejects(trackBroadcast(storage, 'fund', async () => { throw { code: 4001 }; }));
  assert.equal(value, null);
  await assert.rejects(trackBroadcast(storage, 'fund', async () => { throw new Error('RPC timeout'); }));
  assert.equal(value, unknownBroadcast);
  let sends = 0;
  await assert.rejects(trackBroadcast(storage, 'fund', async () => { sends++; return 'unreachable'; }));
  assert.equal(sends, 0);
});
