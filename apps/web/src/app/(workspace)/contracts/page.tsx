'use client';

import { publicError, transactionMessage } from '@writarc/policy-ir/transaction-message';
import { useOperation } from '@/lib/use-operation';
import { FileCode2, Loader2, Play, Plus, Search } from 'lucide-react';
import { AddContractToWorkflow, type ContractNodeOption } from '@/components/add-contract-to-workflow';
import { useWorkspace } from '@/components/app-shell';
import { ContractArguments, readContractArguments, type ContractFunction } from '@/components/contract-arguments';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ExplorerLink, PageHeader, PageSkeleton, shortHex, StatusBadge } from '@/components/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { apiFetch, getActiveWorkspaceId } from '@/lib/api';

const readNodes: ContractNodeOption[] = [{ kind: 'chain.read', label: 'Contract read' }, { kind: 'chain.simulate', label: 'Transaction simulation' }];
const simulateNodes: ContractNodeOption[] = [{ kind: 'chain.simulate', label: 'Transaction simulation' }];
const eventNodes: ContractNodeOption[] = [{ kind: 'trigger.blockchainEvent', label: 'Blockchain event trigger' }];

export default function ContractsPage() {
  const { workspace } = useWorkspace();
  const [loading, setLoading] = useState(true);
  const [wsId, setWsId] = useState('');
  const [contracts, setContracts] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [revisionId, setRevisionId] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [address, setAddress] = useState('');
  const [abiText, setAbiText] = useState('[]');
  const { busy: submitting, begin, end } = useOperation();

  const [testSig, setTestSig] = useState('');
  const [argumentsByIndex, setArgumentsByIndex] = useState<string[]>([]);
  const [fromBlock, setFromBlock] = useState('');
  const [toBlock, setToBlock] = useState('');
  const [detailError, setDetailError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [importError, setImportError] = useState('');
  const [simCaller, setSimCaller] = useState('0x0000000000000000000000000000000000000000');
  const [eventSig, setEventSig] = useState('');
  const [testOutput, setTestOutput] = useState<any>(null);

  async function load() {
    setLoading(true);
    setLoadError('');
    try {
      const me = await apiFetch('/me');
      const saved = getActiveWorkspaceId() || me.memberships?.[0]?.workspaceId || '';
      setWsId(saved);
      if (saved) {
        const res = await apiFetch(`/contracts?workspaceId=${saved}`);
        setContracts(res.contracts ?? []);
      }
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : 'Unable to load contracts.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function importContract(e: React.FormEvent) {
    e.preventDefault();
    if (!wsId || submitting) return;
    setImportError('');
    if (!begin()) return;
    try {
      const parsedAbi = JSON.parse(abiText);
      const abiArray = Array.isArray(parsedAbi) ? parsedAbi : parsedAbi.abi;
      if (!Array.isArray(abiArray)) throw new Error('ABI must be a JSON array or artifact with .abi');
      const res = await apiFetch('/contracts', {
        method: 'POST',
        body: JSON.stringify({
          workspaceId: wsId,
          name: name.trim(),
          description: description.trim(),
          address: address.trim(),
          abi: abiArray,
        }),
      });
      toast.success(`Imported contract "${res.contract.name}" (code verified on Base Sepolia)`);
      setImportOpen(false);
      setName('');
      setDescription('');
      setAddress('');
      setAbiText('[]');
      await load();
    } catch (err: any) {
      setImportError(err.message);
    } finally {
      end();
    }
  }

  async function openDetail(id: string) {
    setDetailError('');
    setArgumentsByIndex([]);
    try {
      const res = await apiFetch(`/contracts/${id}`);
      setSelected(res.contract);
      selectRevision(res.contract.revisions?.[0]);
    } catch (err: any) {
      toast.error(err.message);
    }
  }

  function selectRevision(revision?: { id: string; functions?: ContractFunction[]; events?: { signature: string }[] }) {
    const functions = revision?.functions ?? [];
    setRevisionId(revision?.id ?? '');
    setTestSig((functions.find((fn) => ['view', 'pure'].includes(fn.stateMutability)) ?? functions[0])?.signature ?? '');
    setEventSig(revision?.events?.[0]?.signature ?? '');
    setArgumentsByIndex([]);
    setDetailError('');
    setTestOutput(null);
  }

  async function runTestRead() {
    if (!selected || !testFunction || submitting) return;
    if (!begin()) return;
    setDetailError('');
    setTestOutput(null);
    try {
      const args = readContractArguments(testFunction.inputs ?? [], argumentsByIndex);
      const res = await apiFetch(`/contracts/${selected.id}/test-read`, {
        method: 'POST',
        body: JSON.stringify({ revisionId, signature: testSig, args }),
      });
      setTestOutput(res);
      toast.success('Contract read succeeded');
    } catch (err: any) {
      setDetailError(publicError(err));
    } finally {
      end();
    }
  }

  async function runSimulate() {
    if (!selected || !testFunction || submitting) return;
    if (!begin()) return;
    setDetailError('');
    setTestOutput(null);
    try {
      const args = readContractArguments(testFunction.inputs ?? [], argumentsByIndex);
      const res = await apiFetch(`/contracts/${selected.id}/simulate`, {
        method: 'POST',
        body: JSON.stringify({ revisionId, signature: testSig, caller: simCaller, args }),
      });
      setTestOutput(res.success ? res : null);
      if (res.success) toast.success('Simulation succeeded');
      else setDetailError(transactionMessage(res.revert, 'Simulation reverted. Review the call arguments.'));
    } catch (err: any) {
      setDetailError(publicError(err));
    } finally {
      end();
    }
  }

  async function runTestEvent() {
    if (!selected || !eventSig || submitting) return;
    if (!begin()) return;
    setDetailError('');
    setTestOutput(null);
    try {
      const res = await apiFetch(`/contracts/${selected.id}/test-event`, {
        method: 'POST',
        body: JSON.stringify({ revisionId, eventSignature: eventSig, fromBlock: fromBlock || undefined, toBlock: toBlock || undefined }),
      });
      setTestOutput(res);
      toast.success(`Scanned ${res.count} event(s)`);
    } catch (err: any) {
      setDetailError(publicError(err));
    } finally {
      end();
    }
  }

  if (loading) return <PageSkeleton />;

  const activeRev = selected?.revisions?.find((rev: { id: string }) => rev.id === revisionId) ?? selected?.revisions?.[0];
  const testFunction: ContractFunction | undefined = activeRev?.functions?.find((fn: ContractFunction) => fn.signature === testSig);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Contract Hub"
        description="Import Base Sepolia contract ABIs with live bytecode verification for Contract Read, Simulation, and Event Triggers."
        actions={
          <Dialog open={importOpen} onOpenChange={setImportOpen}>
            <DialogTrigger
              render={
                <Button size="sm" disabled={!wsId}>
                  <Plus className="mr-1.5 h-4 w-4" />
                  Import Contract
                </Button>
              }
            />
            <DialogContent className="max-w-lg">
              <form onSubmit={importContract}>
                <DialogHeader>
                  <DialogTitle>Import Base Sepolia Contract</DialogTitle>
                  <DialogDescription>
                    Validates deployed bytecode on Base Sepolia and freezes an immutable ABI revision.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-3 py-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="contract-name" className="text-xs">Contract Name</Label>
                    <Input id="contract-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Treasury token" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="contract-address" className="text-xs">Deployed Address (Base Sepolia)</Label>
                    <Input id="contract-address" required value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x..." className="font-mono text-xs" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="contract-abi" className="text-xs">ABI JSON (Array or Foundry Artifact)</Label>
                    <Textarea id="contract-abi" rows={6} value={abiText} onChange={(e) => setAbiText(e.target.value)} className="font-mono text-xs" />
                  </div>
                </div>
                {importError && <Alert variant="destructive" className="mb-3"><AlertDescription>{importError}</AlertDescription></Alert>}
                <DialogFooter>
                  <Button type="submit" disabled={submitting}>
                    {submitting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                    Verify &amp; Import
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        }
      />

      {loadError ? <Alert variant="destructive"><AlertTitle>Contracts unavailable</AlertTitle><AlertDescription>{loadError}<Button size="xs" variant="outline" onClick={load}>Retry</Button></AlertDescription></Alert> : contracts.length === 0 ? (
        <EmptyState
          icon={FileCode2}
          title="No contracts imported"
          description="Import an existing Base Sepolia contract address and ABI to enable Contract Read, Simulation, and Event Triggers."
        />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Address</TableHead>
                <TableHead>Revision</TableHead>
                <TableHead>Verification</TableHead>
                <TableHead>Functions / Events</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {contracts.map((c) => {
                const rev = c.revisions?.[0];
                return (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium text-sm">{c.name}</TableCell>
                    <TableCell>
                      {rev ? <ExplorerLink value={rev.address} kind="address" /> : '—'}
                    </TableCell>
                    <TableCell className="font-mono text-xs">rev {rev?.revision ?? 1}</TableCell>
                    <TableCell><StatusBadge status={rev?.verification ?? 'CODE_PRESENT'} /></TableCell>
                    <TableCell className="font-mono text-xs">
                      {(rev?.functions?.length ?? 0)} fn / {(rev?.events?.length ?? 0)} ev
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" onClick={() => openDetail(c.id)}>
                        <Search className="mr-1.5 h-3.5 w-3.5" />
                        Inspect &amp; Test
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {selected && activeRev && (
        <div className="rounded-lg border p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-semibold text-sm">{selected.name} (rev {activeRev.revision})</div>
              <div className="break-all text-xs font-mono text-muted-foreground">
                {activeRev.address} · codeHash {shortHex(activeRev.observedCodeHash)} · block #{activeRev.observedBlock}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">Base Sepolia</Badge>
              {selected.revisions?.length > 1 && <Select value={revisionId} onValueChange={(value) => selectRevision(selected.revisions.find((entry: { id: string }) => entry.id === value))}>
                <SelectTrigger aria-label="Contract revision"><SelectValue /></SelectTrigger>
                <SelectContent>{selected.revisions.map((entry: { id: string; revision: number }) => <SelectItem key={entry.id} value={entry.id}>Revision {entry.revision}</SelectItem>)}</SelectContent>
              </Select>}
            </div>
          </div>

          <Alert>
            <AlertTitle className="text-xs">ABI and network</AlertTitle>
            <AlertDescription className="text-xs">
              ABI provided by user; bytecode verified on Base Sepolia. Reads/simulations use eth_call without signing or sending transactions.
            </AlertDescription>
          </Alert>

          <Tabs defaultValue="read">
            <TabsList>
              <TabsTrigger value="read">Read &amp; Simulate</TabsTrigger>
              <TabsTrigger value="events">Events</TabsTrigger>
              <TabsTrigger value="abi">ABI JSON</TabsTrigger>
            </TabsList>

            <TabsContent value="read" className="space-y-3 pt-3">
              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">Function Signature</Label>
                  <Select value={testSig} onValueChange={(v) => { if (v) { setTestSig(v); setArgumentsByIndex([]); setTestOutput(null); setDetailError(''); } }}>
                    <SelectTrigger className="h-8 text-xs font-mono">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(activeRev.functions ?? []).map((f: any) => (
                        <SelectItem key={f.signature} value={f.signature}>
                          {f.signature} ({f.stateMutability})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Simulation Caller Address</Label>
                  <Input value={simCaller} onChange={(e) => setSimCaller(e.target.value)} className="h-8 text-xs font-mono" />
                </div>
              </div>
              {testFunction && <ContractArguments inputs={testFunction.inputs ?? []} values={argumentsByIndex}
                onChange={(index, value) => setArgumentsByIndex((previous) => Object.assign([...previous], { [index]: value }))} />}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={runTestRead} disabled={submitting || !testFunction || !['view', 'pure'].includes(testFunction.stateMutability)}>
                  <Play className="mr-1.5 h-3.5 w-3.5" />
                  Run read
                </Button>
                <Button size="sm" onClick={runSimulate} disabled={submitting || !testFunction}>
                  <Play className="mr-1.5 h-3.5 w-3.5" />
                  Simulate call
                </Button>
                {workspace?.role === 'OWNER' && testFunction && <AddContractToWorkflow workspaceId={workspace.workspaceId} revisionId={activeRev.id} signature={testSig}
                  options={['view', 'pure'].includes(testFunction.stateMutability) ? readNodes : simulateNodes} />}
              </div>
            </TabsContent>

            <TabsContent value="events" className="space-y-3 pt-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Event Signature</Label>
                <Select value={eventSig} onValueChange={(v) => v && setEventSig(v)}>
                  <SelectTrigger className="h-8 text-xs font-mono">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(activeRev.events ?? []).map((ev: any) => (
                      <SelectItem key={ev.signature} value={ev.signature}>
                        {ev.signature}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5"><Label htmlFor="event-from-block">From block</Label><Input id="event-from-block" inputMode="numeric" value={fromBlock} onChange={(event) => setFromBlock(event.target.value)} placeholder="100 blocks before the end" /></div>
                <div className="grid gap-1.5"><Label htmlFor="event-to-block">To block</Label><Input id="event-to-block" inputMode="numeric" value={toBlock} onChange={(event) => setToBlock(event.target.value)} placeholder="Latest block" /></div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={runTestEvent} disabled={submitting || !eventSig}><Play />Sample event logs</Button>
                {workspace?.role === 'OWNER' && eventSig && <AddContractToWorkflow workspaceId={workspace.workspaceId} revisionId={activeRev.id} signature={eventSig} options={eventNodes} />}
              </div>
            </TabsContent>

            <TabsContent value="abi" className="pt-3">
              <pre className="rounded bg-muted p-3 font-mono text-[11px] max-h-64 overflow-auto">
                {JSON.stringify(activeRev.abi, null, 2)}
              </pre>
            </TabsContent>
          </Tabs>

          {submitting && <p role="status" className="text-sm text-muted-foreground">Processing request…</p>}
          {detailError && <Alert variant="destructive"><AlertDescription>{detailError}</AlertDescription></Alert>}
          {testOutput && (
            <div className="space-y-1">
              <Label className="text-xs">RPC Response</Label>
              <pre className="rounded bg-muted p-3 font-mono text-xs overflow-x-auto">
                {JSON.stringify(testOutput, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
