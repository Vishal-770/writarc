// Only public transaction hashes are persisted. Checking a receipt must never send a new transaction.
export async function reconcileWalletTransaction<T>(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  key: string,
  send: () => Promise<string>,
  reconcile: (hash: string) => Promise<T>,
  onSubmitted: (hash: string) => void,
) {
  const hash = storage.getItem(key) ?? await send();
  if (hash === unknownBroadcast) throw new Error('Check broadcaster or wallet activity for the transaction hash.');
  storage.setItem(key, hash);
  onSubmitted(hash);
  try {
    const result = await reconcile(hash);
    storage.removeItem(key);
    return result;
  } catch (error) {
    const terminal = ['TX_REVERTED', 'NO_TRANSFER', 'NO_VAULT_EVENT', 'NO_CLONE_EVENT', 'E_POLICY_HASH_MISMATCH', 'E_BROADCASTER_MISMATCH'];
    if (terminal.includes((error as { code?: string })?.code ?? '')) storage.removeItem(key);
    throw error;
  }
}

export const unknownBroadcast = 'awaiting-broadcast-hash';
type ReceiptStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// Persist before handing control to the wallet or relay. Closing the tab during that
// handoff must not make a second transfer look like the first attempt.
export async function trackBroadcast(storage: ReceiptStorage, key: string, broadcast: () => Promise<string>) {
  if (storage.getItem(key)) throw new Error('Check the existing transaction before submitting again.');
  storage.setItem(key, unknownBroadcast);
  try {
    const hash = await broadcast();
    if (!/^0x[0-9a-f]{64}$/i.test(hash)) throw new Error('The broadcaster did not return a transaction hash.');
    storage.setItem(key, hash);
    return hash;
  } catch (error) {
    const e = error as { code?: number; status?: number; name?: string; message?: string };
    // Only clear on an explicit pre-broadcast rejection. Transport failures are ambiguous.
    if (e.code === 4001 || /user rejected|user denied|insufficient funds|chain mismatch|chain of the connector|execution reverted/i.test(e.message ?? '') ||
        (e.status !== undefined && e.status >= 400 && e.status < 500 && e.status !== 408)) {
      storage.removeItem(key);
    }
    throw error;
  }
}
