'use client';

import { Check, Copy, ExternalLink, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export function shortHex(value: string, head = 6, tail = 4): string {
  if (!value || value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

export function CopyButton({ value, label = 'Copied to clipboard' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-6 w-6 text-muted-foreground hover:text-foreground"
            onClick={async (e) => {
              e.stopPropagation();
              await navigator.clipboard.writeText(value);
              setCopied(true);
              toast.success(label);
              setTimeout(() => setCopied(false), 1500);
            }}
          />
        }
      >
        {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
      </TooltipTrigger>
      <TooltipContent>Copy</TooltipContent>
    </Tooltip>
  );
}

export function ExplorerLink({
  value,
  kind,
  truncate = true,
}: {
  value: string;
  kind: 'address' | 'tx';
  truncate?: boolean;
}) {
  const href = `https://sepolia.basescan.org/${kind}/${value}`;
  return (
    <span className="inline-flex items-center gap-1 font-mono text-xs">
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 text-foreground underline decoration-muted-foreground/50 underline-offset-2 hover:decoration-foreground"
      >
        {truncate ? shortHex(value, 8, 6) : value}
        <ExternalLink className="h-3 w-3 text-muted-foreground" />
      </a>
      <CopyButton value={value} label={`Copied ${kind}`} />
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const upper = String(status || 'UNKNOWN').toUpperCase();
  if (
    ['ACTIVE', 'VERIFIED', 'READY', 'SETTLED', 'COMPLETED', 'SIGNED', 'SENT', 'ONLINE', 'DONE'].includes(upper)
  ) {
    return (
      <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 font-mono text-[11px] text-emerald-500">
        {upper}
      </Badge>
    );
  }
  if (
    ['FAILED', 'REVOKED', 'DENIED', 'EXPIRED', 'ABORTED', 'OFFLINE', 'ERROR', 'DRIFTED'].includes(upper)
  ) {
    return (
      <Badge variant="destructive" className="font-mono text-[11px]">
        {upper}
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="font-mono text-[11px]">
      {upper}
    </Badge>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-b pb-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed py-12 px-4 text-center">
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-md border bg-muted/50">
        <Icon className="h-5 w-5 text-muted-foreground" />
      </div>
      <h3 className="text-sm font-medium">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-muted-foreground">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-4">
      <div className="space-y-2 border-b pb-4">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-80" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    </div>
  );
}
