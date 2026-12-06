'use client';

import { Archive, ArrowUpRight, Copy, Ellipsis, FileText, Globe, Loader2, Plus, Search, Upload, Workflow } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { useWorkspace } from '@/components/app-shell';
import { EmptyState, PageHeader, PageSkeleton, StatusBadge } from '@/components/shared';
import { WorkspaceAction } from '@/components/workspace-actions';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { apiFetch } from '@/lib/api';
import { workflowTemplate, type WorkflowTemplate } from '@/lib/workflow-templates';
import { dateTime, runWorkflow, workflowKind, type RunSummary, type WorkflowSummary } from '@/lib/workspace-resources';

type Activation = { enabled: boolean; version: { workflow: { id: string } } };
const templates = [
  { value: 'v3-starter', label: 'Manual trigger, edit fields, and output' },
  { value: 'v3-blank', label: 'Blank canvas' },
  { value: 'v3-governed', label: 'Protected sequential payments' },
];

export default function WorkflowsPage() {
  const { workspace } = useWorkspace();
  return workspace ? <WorkspaceWorkflows key={workspace.workspaceId} workspaceId={workspace.workspaceId} owner={workspace.role === 'OWNER'} /> : (
    <div className="space-y-5">
      <PageHeader title="Workflows" />
      <EmptyState icon={Workflow} title="Start with a workspace" description="Create a workspace to build and run your first workflow." action={<WorkspaceAction />} />
    </div>
  );
}

function WorkspaceWorkflows({ workspaceId, owner }: { workspaceId: string; owner: boolean }) {
  const router = useRouter();
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [activations, setActivations] = useState<Activation[]>();
  const [runs, setRuns] = useState<RunSummary[]>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [mutationError, setMutationError] = useState('');
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('All');
  const [sort, setSort] = useState('Updated');
  const [mode, setMode] = useState<'create' | 'import'>();
  const [name, setName] = useState('');
  const [template, setTemplate] = useState<WorkflowTemplate>('v3-starter');
  const [file, setFile] = useState<File>();
  const [archive, setArchive] = useState<WorkflowSummary>();
  const [descTarget, setDescTarget] = useState<WorkflowSummary>();
  const [descText, setDescText] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const params = `?workspaceId=${encodeURIComponent(workspaceId)}`;
    const init = { signal: controller.signal };
    async function load() {
      setLoading(true);
      setLoadError('');
      const [wf, activ, exec] = await Promise.allSettled([
        apiFetch<{ workflows: WorkflowSummary[] }>(`/workflows${params}`, init),
        apiFetch<{ activations: Activation[] }>(`/activations${params}`, init),
        apiFetch<{ runs: RunSummary[] }>(`/runs${params}`, init),
      ]);
      if (controller.signal.aborted) return;
      if (wf.status === 'fulfilled') setWorkflows(wf.value.workflows);
      else setLoadError(wf.reason instanceof Error ? wf.reason.message : 'Unable to load workflows.');
      setActivations(activ.status === 'fulfilled' ? activ.value.activations : undefined);
      setRuns(exec.status === 'fulfilled' ? exec.value.runs : undefined);
      setLoading(false);
    }
    void load();
    return () => controller.abort();
  }, [workspaceId, reload]);

  function openDialog(next: 'create' | 'import') {
    setMutationError('');
    setName('');
    setFile(undefined);
    setMode(next);
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMutationError('');
    try {
      const body = mode === 'import' && file
        ? workflowImport(await file.text())
        : { name: name.trim(), source: workflowTemplate(name.trim(), template) };
      const created = await apiFetch<{ workflow: { id: string } }>(mode === 'import' ? '/workflows/import' : '/workflows', {
        method: 'POST', body: JSON.stringify({ ...body, workspaceId }),
      });
      toast.success(mode === 'import' ? 'Workflow imported' : 'Workflow created');
      setMode(undefined);
      router.push(`/studio/${created.workflow.id}`);
    } catch (cause) {
      setMutationError(cause instanceof Error ? cause.message : 'Unable to create workflow.');
    } finally {
      setBusy(false);
    }
  }

  async function saveDescription(e: FormEvent) {
    e.preventDefault();
    if (!descTarget || busy) return;
    setBusy(true);
    setMutationError('');
    try {
      const res = await apiFetch<{ workflow: { description?: string | null } }>(`/workflows/${descTarget.id}/description`, {
        method: 'POST',
        body: JSON.stringify({ description: descText }),
      });
      setWorkflows((prev) => prev.map((w) => (w.id === descTarget.id ? { ...w, description: res.workflow.description } : w)));
      setDescTarget(undefined);
      toast.success('Workflow description saved');
    } catch (cause) {
      setMutationError(cause instanceof Error ? cause.message : 'Unable to save description.');
    } finally {
      setBusy(false);
    }
  }

  async function togglePublic(workflow: WorkflowSummary) {
    if (busy) return;
    setBusy(true);
    setMutationError('');
    const next = !workflow.isPublic;
    try {
      await apiFetch(`/workflows/${workflow.id}/public`, { method: 'POST', body: JSON.stringify({ isPublic: next }) });
      setWorkflows((prev) => prev.map((w) => (w.id === workflow.id ? { ...w, isPublic: next } : w)));
      toast.success(next ? 'Workflow is now public on /showcase' : 'Workflow is now private');
    } catch (cause) {
      setMutationError(cause instanceof Error ? cause.message : 'Unable to update public visibility.');
    } finally {
      setBusy(false);
    }
  }

  async function update(workflow: WorkflowSummary, action: 'clone' | 'archive') {
    if (busy) return;
    setBusy(true);
    setMutationError('');
    try {
      await apiFetch(`/workflows/${workflow.id}/${action}`, { method: 'POST', body: '{}' });
      if (action === 'archive') setWorkflows((previous) => previous.filter(({ id }) => id !== workflow.id));
      setArchive(undefined);
      if (action === 'clone') setReload((previous) => previous + 1);
      toast.success(action === 'archive' ? 'Workflow archived' : 'Workflow duplicated');
    } catch (cause) {
      setMutationError(cause instanceof Error ? cause.message : 'Unable to update workflow.');
    } finally {
      setBusy(false);
    }
  }

  const activeIds = new Set(activations?.filter((activation) => activation.enabled).map((activation) => activation.version.workflow.id));
  const latestRuns = new Map<string, RunSummary>();
  for (const run of runs ?? []) {
    const id = runWorkflow(run)?.id;
    if (id && !latestRuns.has(id)) latestRuns.set(id, run);
  }
  const rows = workflows.filter((workflow) => workflow.name.toLowerCase().includes(search.trim().toLowerCase()) && (kind === 'All' || workflowKind(workflow) === kind))
    .sort((a, b) => sort === 'Name' ? a.name.localeCompare(b.name) : b.updatedAt.localeCompare(a.updatedAt));

  return (
    <div className="space-y-5">
      <PageHeader title="Workflows" description="Create, publish, and manage workflows in this workspace." actions={owner && <>
        <Button variant="outline" onClick={() => openDialog('import')}><Upload />Import workflow</Button>
        <Button onClick={() => openDialog('create')}><Plus />Create workflow</Button>
      </>} />
      {loadError ? <Alert variant="destructive"><AlertTitle>Workflows unavailable</AlertTitle><AlertDescription>{loadError}<Button size="sm" variant="outline" onClick={() => setReload(reload + 1)}>Try again</Button></AlertDescription></Alert>
        : loading ? <PageSkeleton />
        : workflows.length === 0 ? <EmptyState icon={Workflow} title="No workflows yet" description="Create a workflow to connect a trigger, an agent, and the steps that follow." action={owner && <Button onClick={() => openDialog('create')}><Plus />Create workflow</Button>} />
        : <>
          <div className="flex flex-wrap gap-2">
            <label className="relative flex min-w-44 flex-1 items-center sm:max-w-80"><Search className="pointer-events-none absolute left-2.5 size-4 text-muted-foreground" /><span className="sr-only">Search workflows</span><Input className="pl-8" placeholder="Search workflows" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
            <Select value={kind} onValueChange={(value) => value && setKind(value)}><SelectTrigger aria-label="Workflow type"><SelectValue /></SelectTrigger><SelectContent>{['All', 'Ordinary', 'Protected', 'Legacy'].map((type) => <SelectItem key={type} value={type}>{type === 'All' ? 'All types' : type}</SelectItem>)}</SelectContent></Select>
            <Select value={sort} onValueChange={(value) => value && setSort(value)}><SelectTrigger aria-label="Sort workflows"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="Updated">Recently modified</SelectItem><SelectItem value="Name">Name</SelectItem></SelectContent></Select>
          </div>
          {(!activations || !runs) && <p role="status" className="text-sm text-muted-foreground">Some execution or activation information is unavailable. <button className="underline" onClick={() => setReload(reload + 1)}>Retry</button></p>}
          <div className="rounded-md border bg-card">
            <Table>
              <TableHeader><TableRow>
                <TableHead>Workflow</TableHead><TableHead>Publication</TableHead><TableHead>Activation</TableHead><TableHead>Type</TableHead><TableHead>Last modified</TableHead><TableHead>Last execution</TableHead><TableHead><span className="sr-only">Actions</span></TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {rows.length === 0 && <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">No workflows match these filters.</TableCell></TableRow>}
                {rows.map((workflow) => {
                  const run = latestRuns.get(workflow.id);
                  return <TableRow key={workflow.id}>
                    <TableCell className="max-w-md">
                      <div className="flex items-center gap-2">
                        <Link href={`/studio/${workflow.id}`} className="font-medium hover:underline">{workflow.name}</Link>
                        {workflow.isPublic && <span className="rounded border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">Public</span>}
                      </div>
                      {workflow.description && (
                        <p className="mt-1 line-clamp-2 whitespace-pre-line text-xs text-muted-foreground">{workflow.description}</p>
                      )}
                    </TableCell>
                    <TableCell><StatusBadge status={workflow.versions?.length ? 'Published' : 'Draft'} /></TableCell>
                    <TableCell>{activations ? <StatusBadge status={activeIds.has(workflow.id) ? 'Active' : 'Inactive'} /> : 'Unavailable'}</TableCell>
                    <TableCell>{workflowKind(workflow)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{dateTime.format(new Date(workflow.updatedAt))}</TableCell>
                    <TableCell>{run ? <Link href={`/runs/${run.id}`}><StatusBadge status={run.status} /></Link> : runs ? '—' : 'Unavailable'}</TableCell>
                    <TableCell className="text-right"><DropdownMenu>
                      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${workflow.name}`} />}><Ellipsis /></DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-40">
                        <DropdownMenuItem onClick={() => router.push(`/studio/${workflow.id}`)}><ArrowUpRight />Open editor</DropdownMenuItem>
                        {owner && <>
                          <DropdownMenuItem disabled={busy} onClick={() => { setMutationError(''); setDescText(workflow.description ?? ''); setDescTarget(workflow); }}><FileText />Edit description</DropdownMenuItem>
                          <DropdownMenuItem disabled={busy} onClick={() => togglePublic(workflow)}><Globe />{workflow.isPublic ? 'Make private' : 'Make public'}</DropdownMenuItem>
                          <DropdownMenuItem disabled={busy} onClick={() => update(workflow, 'clone')}><Copy />Duplicate</DropdownMenuItem>
                          <DropdownMenuItem disabled={busy} variant="destructive" onClick={() => { setMutationError(''); setArchive(workflow); }}><Archive />Archive</DropdownMenuItem>
                        </>}
                      </DropdownMenuContent>
                    </DropdownMenu></TableCell>
                  </TableRow>;
                })}
              </TableBody>
            </Table>
          </div>
        </>}
      {!mode && !archive && mutationError && <Alert variant="destructive"><AlertDescription>{mutationError}</AlertDescription></Alert>}
      <Dialog open={Boolean(mode)} onOpenChange={(open) => { if (!open && !busy) setMode(undefined); }}>
        <DialogContent><form className="space-y-4" onSubmit={create}>
          <DialogHeader><DialogTitle>{mode === 'import' ? 'Import workflow' : 'Create workflow'}</DialogTitle><DialogDescription>
            {mode === 'import' ? 'Import a Writarc JSON export as a new draft.' : 'Choose a starting template and open it in Workflow Studio.'}
          </DialogDescription></DialogHeader>
          {mode === 'import' ? <div className="grid gap-2"><Label htmlFor="workflow-file">Workflow JSON</Label><Input id="workflow-file" type="file" accept=".json,application/json" required onChange={(e) => setFile(e.target.files?.[0])} /></div> : <>
            <div className="grid gap-2"><Label htmlFor="workflow-name">Workflow name</Label><Input id="workflow-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Invoice review" /></div>
            <div className="grid gap-2"><Label htmlFor="workflow-template">Template</Label><Select items={templates} value={template} onValueChange={(value) => value && setTemplate(value as WorkflowTemplate)}>
              <SelectTrigger id="workflow-template" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{templates.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
            </Select></div>
          </>}
          {mutationError && <Alert variant="destructive"><AlertDescription>{mutationError}</AlertDescription></Alert>}
          <DialogFooter><Button type="submit" disabled={busy || !(mode === 'import' ? file : name.trim())}>{busy && <Loader2 className="animate-spin" />}{mode === 'import' ? 'Import and open' : 'Create and open'}</Button></DialogFooter>
        </form></DialogContent>
      </Dialog>
      <Dialog open={Boolean(descTarget)} onOpenChange={(open) => { if (!open && !busy) setDescTarget(undefined); }}>
        <DialogContent className="sm:max-w-lg"><form className="space-y-4" onSubmit={saveDescription}>
          <DialogHeader>
            <DialogTitle>Edit workflow description</DialogTitle>
            <DialogDescription>Describe what {descTarget?.name} does. Multi-line text is displayed on Workflows and the public Showcase.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="workflow-desc">Description</Label>
            <textarea
              id="workflow-desc"
              rows={6}
              maxLength={4000}
              value={descText}
              onChange={(e) => setDescText(e.target.value)}
              placeholder="Describe triggers, AI agents, governance rules, and outputs..."
              className="w-full rounded-md border bg-background px-3 py-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            />
          </div>
          {mutationError && <Alert variant="destructive"><AlertDescription>{mutationError}</AlertDescription></Alert>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setDescTarget(undefined)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />}Save description</Button>
          </DialogFooter>
        </form></DialogContent>
      </Dialog>
      <AlertDialog open={Boolean(archive)} onOpenChange={(open) => { if (!open && !busy) setArchive(undefined); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Archive {archive?.name}?</AlertDialogTitle><AlertDialogDescription>This removes the workflow from the workspace list. Existing activations and deployments are managed separately.</AlertDialogDescription></AlertDialogHeader>
          {mutationError && <Alert variant="destructive"><AlertDescription>{mutationError}</AlertDescription></Alert>}
          <AlertDialogFooter><AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel><Button variant="destructive" disabled={busy} onClick={() => archive && update(archive, 'archive')}>{busy && <Loader2 className="animate-spin" />}Archive workflow</Button></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function workflowImport(text: string) {
  const parsed = JSON.parse(text);
  const source = parsed?.source ?? parsed;
  const name = parsed?.name ?? source?.name;
  if (typeof name !== 'string' || !name.trim() || typeof source !== 'object' || !source) {
    throw new Error('The file needs a workflow name and a Writarc workflow definition.');
  }
  return { name: name.trim(), source, layout: parsed.layout };
}
