'use client';
import { useState } from 'react';
import { createOperationLock } from './transaction';

export function useOperation() {
  const [lock] = useState(createOperationLock);
  const [busy, setBusy] = useState(false);
  return {
    busy,
    begin() {
      if (!lock.enter()) return false;
      setBusy(true);
      return true;
    },
    end() {
      lock.release();
      setBusy(false);
    },
  };
}
