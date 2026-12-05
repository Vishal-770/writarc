'use client';

import { Workflow } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { apiFetch } from '@/lib/api';
import type { WorkflowSummary } from '@/lib/workspace-resources';

export type ContractNodeOption = { kind: 'chain.read' | 'chain.simulate' | 'trigger.blockchainEvent'; label: string };

export function AddContractToWorkflow({ workspaceId, revisionId, signature, options }: {
  workspaceId: string; revisionId: string; signature: string; options: ContractNodeOption[];
}) {
  const [open, setOpen] = useState(false);
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>();
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  const [kind, setKind] = useState<ContractNodeOption['kind']>(options[0].kind);
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setWorkflows(undefined);
    setSelected('');
    setKind(options[0].kind);
    setError('');
    apiFetch<{ workflows: WorkflowSummary[] }>(`/workflows?workspaceId=${encodeURIComponent(workspaceId)}`, { signal: controller.signal })
      .then(({ workflows: data }) => {
        if (!controller.signal.aborted) setWorkflows(data.filter((workflow) => workflow.draftSource?.schemaVersion === 3));
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Unable to load workflows.');
      });
    return () => controller.abort();
  }, [open, workspaceId, options]);

  function add() {
    if (!selected) return;
    const query = new URLSearchParams({ contract: revisionId, signature, node: kind });
    setOpen(false);
    router.push(`/studio/${selected}?${query}`);
  }

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger render={<Button size="sm" variant="outline" />}><Workflow />Add to workflow</DialogTrigger>
    <DialogContent>
      <DialogHeader><DialogTitle>Add to workflow</DialogTitle><DialogDescription>Open an existing draft and add a node for this contract revision.</DialogDescription></DialogHeader>
      {error ? <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert> : !workflows ? <p role="status" className="text-sm text-muted-foreground">Loading workflows…</p> : !workflows.length ? <p className="text-sm text-muted-foreground">Create a workflow before adding a contract node.</p> : <>
        <div className="grid gap-2"><Label htmlFor="contract-node-kind">Node</Label>
          <Select value={kind} onValueChange={(value) => value && setKind(value)} items={options.map((option) => ({ label: option.label, value: option.kind }))}>
            <SelectTrigger id="contract-node-kind" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{options.map((option) => <SelectItem key={option.kind} value={option.kind}>{option.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="grid gap-2"><Label htmlFor="contract-node-workflow">Workflow</Label>
          <Select value={selected || null} onValueChange={(value) => value && setSelected(value)} items={workflows.map((workflow) => ({ label: workflow.name, value: workflow.id }))}>
            <SelectTrigger id="contract-node-workflow" className="w-full"><SelectValue placeholder="Choose a workflow" /></SelectTrigger>
            <SelectContent>{workflows.map((workflow) => <SelectItem key={workflow.id} value={workflow.id}>{workflow.name}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </>}
      <DialogFooter><Button disabled={!selected} onClick={add}>Add and open Studio</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
