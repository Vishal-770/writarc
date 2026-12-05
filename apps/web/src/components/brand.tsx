import Link from 'next/link';
import { cn } from '@/lib/utils';

export function Brand({ href = '/', compact = false }: { href?: string; compact?: boolean }) {
  return (
    <Link href={href} aria-label="Writarc" className="inline-flex w-fit items-center gap-2.5 font-semibold tracking-tight">
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-md bg-primary font-mono text-sm font-bold text-primary-foreground">W</span>
      <span className={cn(compact && 'group-data-[collapsible=icon]:sr-only')}>Writarc</span>
    </Link>
  );
}
