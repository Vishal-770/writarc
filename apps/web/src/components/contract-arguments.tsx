'use client';

import { isAddress, isHex } from 'viem';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export type ContractInput = { name?: string; type: string };
export type ContractFunction = { signature: string; selector: string; stateMutability: string; inputs: ContractInput[] };

export function ContractArguments({ inputs, values, onChange }: {
  inputs: ContractInput[];
  values: string[];
  onChange: (index: number, value: string) => void;
}) {
  if (!inputs.length) return <p className="text-sm text-muted-foreground">This function takes no arguments.</p>;

  return <fieldset className="grid gap-3 sm:grid-cols-2">
    <legend className="mb-2 text-sm font-medium">Arguments</legend>
    {inputs.map(({ name, type }, index) => {
      const id = `contract-argument-${index}`;
      const value = values[index] ?? '';
      return <div key={id} className="grid min-w-0 gap-1.5">
        <Label htmlFor={id}>{name || `Argument ${index + 1}`} <span className="break-all font-mono text-xs text-muted-foreground">{type}</span></Label>
        {type === 'bool' ? <Select value={value || null} onValueChange={(next) => next && onChange(index, next)}>
          <SelectTrigger id={id} className="w-full"><SelectValue placeholder="Select a value" /></SelectTrigger>
          <SelectContent><SelectItem value="true">True</SelectItem><SelectItem value="false">False</SelectItem></SelectContent>
        </Select> : <Input id={id} value={value} onChange={(event) => onChange(index, event.target.value)}
          autoComplete="off" className="font-mono" placeholder={type === 'address' || type.startsWith('bytes') ? '0x…' : type.includes('[') || type === 'tuple' ? 'JSON value' : undefined} />}
      </div>;
    })}
  </fieldset>;
}

export function readContractArguments(inputs: ContractInput[], values: string[]) {
  return inputs.map(({ name, type }, index): unknown => {
    const raw = values[index] ?? '';
    const value = raw.trim();
    const label = name || `Argument ${index + 1}`;
    if (type === 'string') return raw;
    if (type === 'bool' && ['true', 'false'].includes(value)) return value === 'true';
    if (type === 'address' && isAddress(value)) return value;
    if (/^bytes\d*$/.test(type) && isHex(value)) return value;
    if (/^u?int\d*$/.test(type) && /^-?\d+$/.test(value) && (!type.startsWith('u') || !value.startsWith('-'))) return value;
    if (type.includes('[') || type === 'tuple') {
      try { return JSON.parse(value); } catch { throw new Error(`${label} needs a JSON value for ${type}.`); }
    }
    throw new Error(`${label} needs a valid ${type} value.`);
  });
}
