'use client';

import { useState } from 'react';
import { CircleAlert, CircleCheck, LockKeyhole, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const limit = 50_000;

function toCents(value: string) {
  const match = value.trim().match(/^(\d{1,7})(?:\.(\d{1,2}))?$/);
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : null;
}

export function PolicyPlayground() {
  const [amount, setAmount] = useState('420');
  const [reviewed, setReviewed] = useState(false);
  const [approved, setApproved] = useState(false);
  const cents = toCents(amount);
  const valid = cents !== null && cents > 0;
  const withinLimit = valid && cents <= limit;
  const qualified = withinLimit && reviewed && approved;
  const outcome = !valid ? 'Enter a positive payment amount' : !withinLimit ? 'Blocked by spending limit'
    : qualified ? 'All example checks passed' : 'Waiting for approval';
  const detail = !valid ? 'Use an amount such as 420 or 420.50.' : !withinLimit ? 'The request exceeds the 500 USDC limit.'
    : qualified ? 'This request meets the amount and approval rules shown here.' : 'Complete the independent review and human approval checks.';
  const OutcomeIcon = qualified ? CircleCheck : valid && !withinLimit ? CircleAlert : LockKeyhole;

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-3.5 sm:px-6">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-4 text-primary-text" />Payment policy example</h3>
        <span className="font-mono text-xs text-muted-foreground">Limit · 500 USDC</span>
      </div>
      <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-2">
        <div className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="example-payment-amount">Requested amount</Label>
            <div className="relative">
              <Input id="example-payment-amount" type="text" inputMode="decimal" maxLength={10} value={amount} onChange={(event) => setAmount(event.target.value)} className="h-11 pr-[4.5rem] font-mono" />
              <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">USDC</span>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="xs" onClick={() => setAmount('420')}>Try 420 USDC</Button>
              <Button variant="outline" size="xs" onClick={() => setAmount('680')}>Try 680 USDC</Button>
            </div>
          </div>
          <div className="grid gap-3">
            <Label className="flex items-center gap-2.5 font-normal"><Checkbox checked={reviewed} onCheckedChange={setReviewed} />Risk review complete</Label>
            <Label className="flex items-center gap-2.5 font-normal"><Checkbox checked={approved} onCheckedChange={setApproved} />Human approval recorded</Label>
          </div>
        </div>
        <div className="self-start rounded-lg border bg-muted/45 p-4 sm:p-5" aria-live="polite">
          <OutcomeIcon className={qualified ? 'size-5 text-success' : valid && !withinLimit ? 'size-5 text-destructive' : 'size-5 text-primary-text'} />
          <p className="mt-3 text-base font-semibold">{outcome}</p>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{detail}</p>
          <p className="mt-4 border-t pt-3 text-xs leading-relaxed text-muted-foreground">Interactive example. Live settlement also requires valid signatures and the Bloxchain request and approval.</p>
        </div>
      </div>
    </div>
  );
}
