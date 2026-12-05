'use client';

import { Code2, Lock, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { GraphNode } from './studio-types';

export function LogicIfConfigForm({
  node,
  upstreamNodes,
  onChange,
}: {
  node: GraphNode;
  upstreamNodes: GraphNode[];
  onChange: (cfg: Record<string, any>) => void;
}) {
  const left = node.config.left ?? { kind: 'literal', value: '0' };
  const right = node.config.right ?? { kind: 'literal', value: '0' };
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="text-xs">Value Type</Label>
          <Select value={node.config.valueType ?? 'uint'} onValueChange={(v) => v && onChange({ ...node.config, valueType: v })}>
            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="uint">uint256</SelectItem>
              <SelectItem value="string">string</SelectItem>
              <SelectItem value="boolean">boolean</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Operator</Label>
          <Select value={node.config.op ?? 'gt'} onValueChange={(v) => v && onChange({ ...node.config, op: v })}>
            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="eq">equals (eq)</SelectItem>
              <SelectItem value="ne">not equals (ne)</SelectItem>
              <SelectItem value="gt">greater than (gt)</SelectItem>
              <SelectItem value="gte">greater/equal (gte)</SelectItem>
              <SelectItem value="lt">less than (lt)</SelectItem>
              <SelectItem value="lte">less/equal (lte)</SelectItem>
              <SelectItem value="exists">exists</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="rounded-md border p-2.5 space-y-2 bg-muted/20">
        <Label className="text-xs">Left Operand</Label>
        <Select
          value={left.kind}
          onValueChange={(v) =>
            onChange({
              ...node.config,
              left: v === 'literal' ? { kind: 'literal', value: '' } : { kind: 'ref', nodeId: upstreamNodes[0]?.id ?? '', port: 'out', path: ['input'] },
            })
          }
        >
          <SelectTrigger className="h-7 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="literal">Literal</SelectItem>
            <SelectItem value="ref">Upstream Field</SelectItem>
          </SelectContent>
        </Select>
        {left.kind === 'literal' ? (
          <Input value={String(left.value ?? '')} onChange={(e) => onChange({ ...node.config, left: { kind: 'literal', value: e.target.value } })} className="h-7 text-xs font-mono" />
        ) : (
          <div className="space-y-1.5">
            <Select value={left.nodeId || ''} onValueChange={(v) => v && onChange({ ...node.config, left: { ...left, nodeId: v } })}>
              <SelectTrigger className="h-7 text-xs font-mono"><SelectValue placeholder="Upstream node" /></SelectTrigger>
              <SelectContent>
                {upstreamNodes.map((u) => <SelectItem key={u.id} value={u.id}>{u.label} ({u.id})</SelectItem>)}
              </SelectContent>
            </Select>
            <Input value={(left.path ?? []).join('.')} onChange={(e) => onChange({ ...node.config, left: { ...left, path: e.target.value.split('.').filter(Boolean) } })} placeholder="input.amount" className="h-7 text-xs font-mono" />
          </div>
        )}
      </div>

      {node.config.op !== 'exists' && (
        <div className="rounded-md border p-2.5 space-y-2 bg-muted/20">
          <Label className="text-xs">Right Operand</Label>
          <Input
            value={String(right.value ?? '')}
            onChange={(e) => onChange({ ...node.config, right: { kind: 'literal', value: e.target.value } })}
            className="h-7 text-xs font-mono"
            placeholder="Compare value"
          />
        </div>
      )}
    </div>
  );
}

export function FlowWaitConfigForm({ node, onChange }: { node: GraphNode; onChange: (cfg: Record<string, any>) => void }) {
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label className="text-xs">Wait Mode</Label>
        <Select value={node.config.mode ?? 'duration'} onValueChange={(v) => v && onChange({ ...node.config, mode: v })}>
          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="duration">Duration (seconds)</SelectItem>
            <SelectItem value="timestamp">Until UTC Timestamp</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {node.config.mode === 'timestamp' ? (
        <div className="space-y-1.5">
          <Label className="text-xs">Until ISO Timestamp</Label>
          <Input value={node.config.untilIso ?? ''} onChange={(e) => onChange({ ...node.config, untilIso: e.target.value })} placeholder="2026-12-05T00:00:00Z" className="h-8 text-xs font-mono" />
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label className="text-xs">Duration (seconds, max 86400)</Label>
          <Input type="number" min={1} max={86400} value={node.config.durationSeconds ?? 5} onChange={(e) => onChange({ ...node.config, durationSeconds: Number(e.target.value) || 5 })} className="h-8 text-xs font-mono" />
        </div>
      )}
    </div>
  );
}

export function FlowStopConfigForm({ node, onChange }: { node: GraphNode; onChange: (cfg: Record<string, any>) => void }) {
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label className="text-xs">Scope</Label>
        <Select value={node.config.scope ?? 'branch'} onValueChange={(v) => v && onChange({ ...node.config, scope: v })}>
          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="branch">Current Branch Only</SelectItem>
            <SelectItem value="run">Whole Run</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Result</Label>
        <Select value={node.config.result ?? 'stopped'} onValueChange={(v) => v && onChange({ ...node.config, result: v })}>
          <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="stopped">Stopped (Intentional)</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Reason</Label>
        <Input value={node.config.reason ?? ''} onChange={(e) => onChange({ ...node.config, reason: e.target.value })} className="h-8 text-xs" />
      </div>
    </div>
  );
}

export function ManualTriggerConfigForm({
  node,
  onChange,
}: {
  node: GraphNode;
  onChange: (cfg: Record<string, any>) => void;
}) {
  const [schemaText, setSchemaText] = useState(() =>
    JSON.stringify(node.config.inputSchema ?? {}, null, 2)
  );
  const [defaultText, setDefaultText] = useState(() =>
    JSON.stringify(node.config.defaultInput ?? {}, null, 2)
  );
  const [jsonErr, setJsonErr] = useState('');

  useEffect(() => {
    setSchemaText(JSON.stringify(node.config.inputSchema ?? {}, null, 2));
    setDefaultText(JSON.stringify(node.config.defaultInput ?? {}, null, 2));
  }, [node.id]);

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label className="text-xs">Help Text</Label>
        <Input
          value={node.config.helpText ?? ''}
          onChange={(e) => onChange({ ...node.config, helpText: e.target.value })}
          className="h-8 text-xs"
        />
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Input JSON Schema</Label>
        <Textarea
          rows={6}
          value={schemaText}
          onChange={(e) => {
            setSchemaText(e.target.value);
            try {
              const parsed = JSON.parse(e.target.value);
              setJsonErr('');
              onChange({ ...node.config, inputSchema: parsed });
            } catch {
              setJsonErr('Invalid JSON in inputSchema');
            }
          }}
          className="font-mono text-[11px]"
        />
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Default Run Input</Label>
        <Textarea
          rows={4}
          value={defaultText}
          onChange={(e) => {
            setDefaultText(e.target.value);
            try {
              const parsed = JSON.parse(e.target.value);
              setJsonErr('');
              onChange({ ...node.config, defaultInput: parsed });
            } catch {
              setJsonErr('Invalid JSON in defaultInput');
            }
          }}
          className="font-mono text-[11px]"
        />
      </div>
      {jsonErr && <div className="text-xs text-destructive">{jsonErr}</div>}
    </div>
  );
}

export function AgentTaskConfigForm({
  node,
  agents,
  onChange,
}: {
  node: GraphNode;
  agents: any[];
  onChange: (cfg: Record<string, any>) => void;
}) {
  const isPropose = node.kind === 'agent.propose';
  const [schemaText, setSchemaText] = useState(() =>
    JSON.stringify(node.config.outputSchema ?? {}, null, 2)
  );
  const [jsonErr, setJsonErr] = useState('');

  useEffect(() => {
    setSchemaText(JSON.stringify(node.config.outputSchema ?? {}, null, 2));
  }, [node.id]);

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label className="text-xs">Assigned Agent</Label>
        <Select
          value={node.config.agentId || ''}
          onValueChange={(v) => v && onChange({ ...node.config, agentId: v })}
        >
          <SelectTrigger className="h-8 text-xs">
            <SelectValue placeholder="Select registered agent" />
          </SelectTrigger>
          <SelectContent>
            {agents.map((ag) => (
              <SelectItem key={ag.id} value={ag.id}>
                {ag.name} ({ag.provider} · {ag.role})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Node Instructions (frozen at publish)</Label>
        <Textarea
          rows={4}
          value={node.config.instructions ?? ''}
          onChange={(e) => onChange({ ...node.config, instructions: e.target.value })}
          className="text-xs"
        />
      </div>
      {isPropose ? (
        <div className="space-y-1.5">
          <Label className="text-xs">Max Proposal Cap (base units)</Label>
          <Input
            value={node.config.maxAmountBaseUnits ?? '50000000'}
            onChange={(e) => onChange({ ...node.config, maxAmountBaseUnits: e.target.value })}
            className="h-8 text-xs font-mono"
          />
        </div>
      ) : (
        <div className="space-y-1.5">
          <Label className="text-xs">Output JSON Schema</Label>
          <Textarea
            rows={6}
            value={schemaText}
            onChange={(e) => {
              setSchemaText(e.target.value);
              try {
                const parsed = JSON.parse(e.target.value);
                setJsonErr('');
                onChange({ ...node.config, outputSchema: parsed });
              } catch {
                setJsonErr('Invalid JSON in outputSchema');
              }
            }}
            className="font-mono text-[11px]"
          />
          {jsonErr && <div className="text-xs text-destructive">{jsonErr}</div>}
        </div>
      )}
    </div>
  );
}

export function RegistryNodeConfigForm({
  node,
  contracts,
  connections,
  onChange,
}: {
  node: GraphNode;
  contracts: any[];
  connections: any[];
  onChange: (cfg: Record<string, any>) => void;
}) {
  const [showRawJson, setShowRawJson] = useState(false);
  const [cfgText, setCfgText] = useState(() => JSON.stringify(node.config ?? {}, null, 2));
  const [jsonErr, setJsonErr] = useState('');

  useEffect(() => {
    setCfgText(JSON.stringify(node.config ?? {}, null, 2));
  }, [node.id, node.config]);

  const updateField = (patch: Record<string, any>) => {
    const next = { ...(node.config ?? {}), ...patch };
    setCfgText(JSON.stringify(next, null, 2));
    onChange(next);
  };

  const selectedRev = contracts
    .flatMap((c) => c.revisions ?? [])
    .find((r: any) => r.id === node.config?.contractRevisionId);

  return (
    <div className="space-y-3">
      {node.kind === 'data.filter' && (
        <div className="space-y-2">
          <div className="space-y-1">
            <Label className="text-xs">Element Path (dot-separated)</Label>
            <Input
              value={(node.config.path ?? []).join('.')}
              onChange={(e) => updateField({ path: e.target.value.split('.').filter(Boolean) })}
              placeholder="amount"
              className="h-8 text-xs font-mono"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Operator</Label>
              <Select value={node.config.op ?? 'eq'} onValueChange={(v) => v && updateField({ op: v })}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'exists', 'contains'].map((op) => (
                    <SelectItem key={op} value={op}>{op}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Value Type</Label>
              <Select value={node.config.valueType ?? 'string'} onValueChange={(v) => v && updateField({ valueType: v })}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="string">string</SelectItem>
                  <SelectItem value="uint">uint</SelectItem>
                  <SelectItem value="boolean">boolean</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Compare Value</Label>
            <Input value={node.config.compareValue ?? ''} onChange={(e) => updateField({ compareValue: e.target.value })} className="h-8 text-xs font-mono" />
          </div>
        </div>
      )}

      {node.kind === 'logic.switch' && (
        <div className="space-y-2">
          <Label className="text-xs">Cases ({(node.config.cases ?? []).length}/8)</Label>
          {(node.config.cases ?? []).map((c: any, idx: number) => (
            <div key={c.id ?? idx} className="grid grid-cols-3 gap-1.5 items-center">
              <Input
                value={c.label}
                onChange={(e) => {
                  const cases = [...(node.config.cases ?? [])];
                  cases[idx] = { ...c, label: e.target.value };
                  updateField({ cases });
                }}
                placeholder="Label"
                className="h-7 text-xs"
              />
              <Input
                value={c.value}
                onChange={(e) => {
                  const cases = [...(node.config.cases ?? [])];
                  cases[idx] = { ...c, value: e.target.value };
                  updateField({ cases });
                }}
                placeholder="Literal value"
                className="h-7 text-xs font-mono"
              />
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  const cases = (node.config.cases ?? []).filter((_: any, i: number) => i !== idx);
                  updateField({ cases });
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
          {(node.config.cases ?? []).length < 8 && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                const cases = [...(node.config.cases ?? [])];
                const n = cases.length + 1;
                cases.push({ id: `case_${n}`, label: `Case ${n}`, value: `value_${n}` });
                updateField({ cases });
              }}
            >
              <Plus className="h-3.5 w-3.5 mr-1" /> Add Case
            </Button>
          )}
        </div>
      )}

      {node.kind === 'data.merge' && (
        <div className="space-y-1.5">
          <Label className="text-xs">Merge Mode</Label>
          <Select value={node.config.mode ?? 'wait-all'} onValueChange={(v) => v && updateField({ mode: v })}>
            <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="wait-all">wait-all (parallel fan-out join)</SelectItem>
              <SelectItem value="selected-branch">selected-branch (exclusive IF/Switch join)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {node.kind === 'chain.balance' && (
        <div className="space-y-2">
          <div className="space-y-1">
            <Label className="text-xs">Asset Kind</Label>
            <Select value={node.config.assetKind ?? 'native'} onValueChange={(v) => v && updateField({ assetKind: v })}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="native">Native ETH</SelectItem>
                <SelectItem value="erc20">ERC-20 Token</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Target Address (Literal)</Label>
            <Input
              value={node.config.addressBinding?.value ?? ''}
              onChange={(e) => updateField({ addressBinding: { kind: 'literal', value: e.target.value } })}
              placeholder="0x..."
              className="h-8 text-xs font-mono"
            />
          </div>
          {node.config.assetKind === 'erc20' && (
            <div className="space-y-1">
              <Label className="text-xs">Token Address</Label>
              <Input
                value={node.config.tokenAddress ?? ''}
                onChange={(e) => updateField({ tokenAddress: e.target.value })}
                placeholder="0x..."
                className="h-8 text-xs font-mono"
              />
            </div>
          )}
        </div>
      )}

      {node.kind === 'chain.protectedPayment' && (
        <div className="space-y-2.5">
          <Alert>
            <Lock className="h-3.5 w-3.5" />
            <AlertTitle className="text-xs">Required payment stages</AlertTitle>
            <AlertDescription>
              <ol className="mt-1 list-decimal space-y-1 pl-4">
                {['Prepare and sign the payment intent', 'Independent agent risk review', 'Human approval in Writarc', 'Submit the Bloxchain request', 'Human approval in Bloxchain', 'Settle the payment'].map((stage) => <li key={stage}>{stage}</li>)}
              </ol>
            </AlertDescription>
          </Alert>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Action ID</Label>
              <Input value={node.config.actionId ?? 'A'} onChange={(e) => updateField({ actionId: e.target.value })} className="h-8 text-xs font-mono" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Max Cap (base units)</Label>
              <Input value={node.config.maxAmountBaseUnits ?? ''} onChange={(e) => updateField({ maxAmountBaseUnits: e.target.value })} className="h-8 text-xs font-mono" />
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Fixed Recipient (immutable)</Label>
            <Input value={node.config.recipient ?? ''} onChange={(e) => updateField({ recipient: e.target.value })} placeholder="0x..." className="h-8 text-xs font-mono" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Risk Review Prompt</Label>
            <Textarea rows={2} value={node.config.riskPrompt ?? ''} onChange={(e) => updateField({ riskPrompt: e.target.value })} className="text-xs" />
          </div>
        </div>
      )}

      {node.kind === 'notify.email' && (
        <div className="space-y-2">
          <div className="space-y-1">
            <Label className="text-xs">Email Subject</Label>
            <Input value={node.config.subject ?? ''} onChange={(e) => updateField({ subject: e.target.value })} className="h-8 text-xs" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Plain-Text Message (Literal)</Label>
            <Textarea
              rows={3}
              value={node.config.messageBinding?.value ?? ''}
              onChange={(e) => updateField({ messageBinding: { kind: 'literal', value: e.target.value } })}
              className="text-xs"
            />
          </div>
        </div>
      )}

      {(node.kind === 'chain.read' || node.kind === 'chain.simulate' || node.kind === 'trigger.blockchainEvent') &&
        contracts.length > 0 && (
          <div className="space-y-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Contract Revision (Contract Hub)</Label>
              <Select
                value={node.config.contractRevisionId || ''}
                onValueChange={(v) => v && updateField({ contractRevisionId: v })}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="Select contract revision" />
                </SelectTrigger>
                <SelectContent>
                  {contracts.map((c) => {
                    const rev = c.revisions?.[0];
                    return rev ? (
                      <SelectItem key={rev.id} value={rev.id}>
                        {c.name} (rev {rev.revision})
                      </SelectItem>
                    ) : null;
                  })}
                </SelectContent>
              </Select>
            </div>
            {selectedRev && (node.kind === 'chain.read' || node.kind === 'chain.simulate') && (
              <div className="space-y-1.5">
                <Label className="text-xs">Function Signature</Label>
                <Select
                  value={node.config.signature || ''}
                  onValueChange={(v) => v && updateField({ signature: v })}
                >
                  <SelectTrigger className="h-8 text-xs font-mono">
                    <SelectValue placeholder="Select ABI function" />
                  </SelectTrigger>
                  <SelectContent>
                    {(selectedRev.functions ?? [])
                      .filter((f: any) => node.kind !== 'chain.read' || ['view', 'pure'].includes(f.stateMutability))
                      .map((f: any) => (
                        <SelectItem key={f.signature} value={f.signature}>{f.signature}</SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {selectedRev && node.kind === 'trigger.blockchainEvent' && (
              <div className="space-y-1.5">
                <Label className="text-xs">Event Signature</Label>
                <Select
                  value={node.config.eventSignature || ''}
                  onValueChange={(v) => v && updateField({ eventSignature: v })}
                >
                  <SelectTrigger className="h-8 text-xs font-mono">
                    <SelectValue placeholder="Select ABI event" />
                  </SelectTrigger>
                  <SelectContent>
                    {(selectedRev.events ?? []).map((ev: any) => (
                      <SelectItem key={ev.signature} value={ev.signature}>{ev.signature}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        )}

      {node.kind === 'http.read' && (
        <div className="space-y-2">
          {connections.length > 0 && (
            <div className="space-y-1.5">
              <Label className="text-xs">Approved HTTP Connection</Label>
              <Select
                value={node.config.connectionId || ''}
                onValueChange={(v) => v && updateField({ connectionId: v })}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="Select HTTP connection" />
                </SelectTrigger>
                <SelectContent>
                  {connections.map((cn) => (
                    <SelectItem key={cn.id} value={cn.id}>
                      {cn.name} ({cn.origin})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1">
            <Label className="text-xs">Path</Label>
            <Input value={node.config.path ?? '/'} onChange={(e) => updateField({ path: e.target.value })} className="h-8 text-xs font-mono" />
          </div>
        </div>
      )}

      <div className="pt-1">
        <Button type="button" size="xs" variant="ghost" onClick={() => setShowRawJson((s) => !s)}>
          <Code2 className="h-3.5 w-3.5 mr-1" />
          {showRawJson ? 'Hide Advanced JSON' : 'Show Advanced JSON'}
        </Button>
      </div>
      {showRawJson && (
        <div className="space-y-1.5">
          <Label className="text-xs">Node Configuration (JSON)</Label>
          <Textarea
            rows={8}
            value={cfgText}
            onChange={(e) => {
              setCfgText(e.target.value);
              try {
                const parsed = JSON.parse(e.target.value);
                setJsonErr('');
                onChange(parsed);
              } catch {
                setJsonErr('Invalid JSON');
              }
            }}
            className="font-mono text-[11px]"
          />
          {jsonErr && <div className="text-xs text-destructive">{jsonErr}</div>}
        </div>
      )}
    </div>
  );
}

export function FieldMappingForm({
  node,
  upstreamNodes,
  includeType,
  onChange,
}: {
  node: GraphNode;
  upstreamNodes: GraphNode[];
  includeType: boolean;
  onChange: (cfg: Record<string, any>) => void;
}) {
  const fields: any[] = node.config.fields ?? [];

  function updateField(idx: number, patch: Record<string, any>) {
    const next = fields.map((f, i) => (i === idx ? { ...f, ...patch } : f));
    onChange({ ...node.config, fields: next });
  }

  function addField() {
    onChange({
      ...node.config,
      fields: [
        ...fields,
        {
          targetKey: `field_${fields.length + 1}`,
          ...(includeType ? { type: 'string' } : {}),
          valueBinding: { kind: 'literal', value: '' },
        },
      ],
    });
  }

  function removeField(idx: number) {
    onChange({ ...node.config, fields: fields.filter((_, i) => i !== idx) });
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <Label className="text-xs">Field Mappings ({fields.length})</Label>
        <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={addField}>
          <Plus className="mr-1 h-3 w-3" />
          Add Field
        </Button>
      </div>
      {fields.map((f, idx) => {
        const vb = f.valueBinding ?? { kind: 'literal', value: '' };
        return (
          <div key={idx} className="rounded-md border border-border p-2.5 space-y-2 bg-muted/20">
            <div className="flex items-center gap-1.5">
              <Input
                value={f.targetKey}
                onChange={(e) => updateField(idx, { targetKey: e.target.value })}
                placeholder="targetKey"
                className="h-7 text-xs font-mono"
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-destructive"
                onClick={() => removeField(idx)}
              >
                <Trash2 className="h-3 w-3" />
              </Button>
            </div>
            {includeType && (
              <div className="flex gap-1.5">
                <Select value={f.type} onValueChange={(v) => v && updateField(idx, { type: v })}>
                  <SelectTrigger className="h-7 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="string">string</SelectItem>
                    <SelectItem value="uint">uint</SelectItem>
                    <SelectItem value="decimal">decimal (base units)</SelectItem>
                    <SelectItem value="address">address</SelectItem>
                    <SelectItem value="boolean">boolean</SelectItem>
                    <SelectItem value="json">json</SelectItem>
                  </SelectContent>
                </Select>
                {f.type === 'decimal' && (
                  <Input
                    type="number"
                    min={0}
                    max={36}
                    value={f.decimals ?? 6}
                    onChange={(e) => updateField(idx, { decimals: Number(e.target.value) || 6 })}
                    className="h-7 w-20 text-xs font-mono"
                    placeholder="decimals"
                  />
                )}
              </div>
            )}
            <Select
              value={vb.kind}
              onValueChange={(v) => {
                if (v === 'literal') {
                  updateField(idx, { valueBinding: { kind: 'literal', value: '' } });
                } else {
                  updateField(idx, {
                    valueBinding: {
                      kind: 'ref',
                      nodeId: upstreamNodes[0]?.id ?? '',
                      port: 'out',
                      path: ['input'],
                    },
                  });
                }
              }}
            >
              <SelectTrigger className="h-7 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="literal">Literal Value</SelectItem>
                <SelectItem value="ref">Map Upstream Output</SelectItem>
              </SelectContent>
            </Select>
            {vb.kind === 'literal' ? (
              <Input
                value={String(vb.value ?? '')}
                onChange={(e) =>
                  updateField(idx, { valueBinding: { kind: 'literal', value: e.target.value } })
                }
                placeholder="Literal value"
                className="h-7 text-xs font-mono"
              />
            ) : (
              <div className="space-y-1.5">
                <Select
                  value={vb.nodeId || ''}
                  onValueChange={(v) =>
                    v &&
                    updateField(idx, {
                      valueBinding: { ...vb, kind: 'ref', nodeId: v, port: vb.port || 'out' },
                    })
                  }
                >
                  <SelectTrigger className="h-7 text-xs font-mono">
                    <SelectValue placeholder="Select upstream node" />
                  </SelectTrigger>
                  <SelectContent>
                    {upstreamNodes.map((un) => (
                      <SelectItem key={un.id} value={un.id}>
                        {un.label} ({un.id})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  value={(vb.path ?? []).join('.')}
                  onChange={(e) =>
                    updateField(idx, {
                      valueBinding: {
                        ...vb,
                        kind: 'ref',
                        path: e.target.value.split('.').filter(Boolean),
                      },
                    })
                  }
                  placeholder="path e.g. input.message"
                  className="h-7 text-xs font-mono"
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
