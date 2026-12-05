import Link from 'next/link';
import { cn } from '@/lib/utils';

export function Brand({
  href = '/',
  compact = false,
  markOnly = false,
  className,
}: {
  href?: string;
  compact?: boolean;
  markOnly?: boolean;
  className?: string;
}) {
  return (
    <Link href={href} aria-label="Writarc" className={cn('inline-flex w-fit shrink-0 items-center gap-2.5 font-semibold tracking-tight', className)}>
      <span className={cn('grid shrink-0 place-items-center', markOnly ? 'size-6' : 'size-8')}>
        <span aria-hidden="true" className="size-full bg-primary mask-[url(/brand/writarc-mark.png)] mask-contain mask-center mask-no-repeat" />
      </span>
      {!markOnly && <span className={cn(compact && 'group-data-[collapsible=icon]:sr-only')}>Writarc</span>}
    </Link>
  );
}
