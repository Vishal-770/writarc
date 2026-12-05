'use client';

import {
  Activity, ArrowLeft, Code2, Download, Ellipsis, FlaskConical, Hammer, PanelLeft, PanelRight, Play,
  Power, Redo2, Rocket, Save, Shield, Undo2, Upload,
} from 'lucide-react';
import Link from 'next/link';
import { useRef } from 'react';
import { Brand } from '@/components/brand';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

export function StudioToolbar({
  name, revision, dirty, busy, canUndo, canRedo, libraryOpen, inspectorOpen, canRun, active,
  deploymentId, runId, onUndo, onRedo, onSave, onCompile, onPublish, onActivate, onRun, onLibrary,
  onInspector, onPolicy, onArtifacts, onExecution, onExport, onImport,
}: {
  name: string; revision: number; dirty: boolean; busy: boolean; canUndo: boolean; canRedo: boolean;
  libraryOpen: boolean; inspectorOpen: boolean; canRun: boolean; active: boolean; deploymentId?: string; runId?: string;
  onUndo: () => void; onRedo: () => void; onSave: () => void; onCompile: () => void;
  onPublish: () => void; onActivate: () => void; onRun: (mode: 'TEST' | 'LIVE') => void;
  onLibrary: () => void; onInspector: () => void; onPolicy: () => void; onArtifacts: () => void;
  onExecution: () => void; onExport: () => void; onImport: (file: File) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  return (
    <header className="z-20 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-b bg-card px-3 py-2">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Button aria-label="Back to workflows" size="icon-sm" variant="ghost" render={<Link href="/workflows" />} nativeButton={false}><ArrowLeft /></Button>
        <Brand href="/dashboard" markOnly />
        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold" title={name}>{name}</h1>
          <p className="truncate text-xs text-muted-foreground">{dirty ? <span className="text-warning">Unsaved changes</span> : `Draft revision ${revision}`}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Button size="icon-sm" variant="ghost" aria-label="Toggle node library" title="Node library" aria-pressed={libraryOpen} onClick={onLibrary}><PanelLeft /></Button>
        <Button size="icon-sm" variant="ghost" aria-label="Toggle node inspector" title="Node inspector" aria-pressed={inspectorOpen} onClick={onInspector}><PanelRight /></Button>
        <div className="hidden items-center gap-1 md:flex">
          <Button size="icon-sm" variant="ghost" aria-label="Undo" title="Undo" disabled={!canUndo} onClick={onUndo}><Undo2 /></Button>
          <Button size="icon-sm" variant="ghost" aria-label="Redo" title="Redo" disabled={!canRedo} onClick={onRedo}><Redo2 /></Button>
          <Button size="sm" variant="outline" disabled={busy || !dirty} onClick={onSave}><Save />Save draft</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={onCompile}><Hammer />Compile</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={onPublish}><Rocket />Publish</Button>
        </div>
        <Button size="sm" disabled={busy || !canRun} onClick={() => onRun('LIVE')}><Play />Run</Button>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label="Workflow actions" />}><Ellipsis /></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem className="md:hidden" disabled={!canUndo} onClick={onUndo}><Undo2 />Undo</DropdownMenuItem>
            <DropdownMenuItem className="md:hidden" disabled={!canRedo} onClick={onRedo}><Redo2 />Redo</DropdownMenuItem>
            <DropdownMenuItem className="md:hidden" disabled={busy || !dirty} onClick={onSave}><Save />Save draft</DropdownMenuItem>
            <DropdownMenuItem className="md:hidden" disabled={busy} onClick={onCompile}><Hammer />Compile</DropdownMenuItem>
            <DropdownMenuItem className="md:hidden" disabled={busy} onClick={onPublish}><Rocket />Publish</DropdownMenuItem>
            <DropdownMenuItem disabled={busy || !canRun || active} onClick={onActivate}><Power />{active ? 'Version active' : 'Activate version'}</DropdownMenuItem>
            <DropdownMenuItem disabled={busy || !canRun} onClick={() => onRun('TEST')}><FlaskConical />Test workflow</DropdownMenuItem>
            {deploymentId && <DropdownMenuItem render={<Link href={`/deployments/${deploymentId}`} />}><Shield />Open deployment</DropdownMenuItem>}
            <DropdownMenuItem onClick={onPolicy}><Shield />Financial policy</DropdownMenuItem>
            <DropdownMenuItem onClick={onArtifacts}><Code2 />Compiler inspector</DropdownMenuItem>
            <DropdownMenuItem onClick={onExecution}><Activity />Execution history</DropdownMenuItem>
            {runId && <DropdownMenuItem render={<Link href={`/runs/${runId}`} />}><Activity />Open run details</DropdownMenuItem>}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => file.current?.click()}><Upload />Import JSON</DropdownMenuItem>
            <DropdownMenuItem onClick={onExport}><Download />Export JSON</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ThemeToggle />
        <input ref={file} type="file" hidden accept="application/json,.json" onChange={(event) => {
          const selected = event.target.files?.[0];
          if (selected) onImport(selected);
          event.target.value = '';
        }} />
      </div>
    </header>
  );
}
