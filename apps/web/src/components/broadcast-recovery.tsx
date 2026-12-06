'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function BroadcastRecovery({ onResolve }: { onResolve: (hash: string) => void }) {
  const [hash, setHash] = useState('');
  return (
    <div className="space-y-2 rounded-md border p-3 text-sm">
      <p>The submission status is unknown. Check wallet or broadcaster activity on BaseScan before continuing.</p>
      <Input aria-label="Existing transaction hash" placeholder="Transaction hash (0x…)" value={hash} onChange={event => setHash(event.target.value.trim())} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={!/^0x[0-9a-f]{64}$/i.test(hash)} onClick={() => onResolve(hash)}>Use existing transaction</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => onResolve('')}>I verified nothing was submitted</Button>
      </div>
    </div>
  );
}
