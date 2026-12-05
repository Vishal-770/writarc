'use client';

import { useEffect, useState } from 'react';
import { useTheme } from 'next-themes';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const options = [
  { label: 'System', value: 'system' },
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
];

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  return (
    <Select items={options} value={mounted ? theme ?? 'system' : 'system'} disabled={!mounted} onValueChange={(value) => value && setTheme(value)}>
      <SelectTrigger aria-label="Color theme" className="w-32"><SelectValue /></SelectTrigger>
      <SelectContent>{options.map(({ label, value }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
    </Select>
  );
}
