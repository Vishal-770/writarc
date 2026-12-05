import Image from 'next/image';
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
      <span className={cn('grid shrink-0 place-items-center rounded-md border bg-primary-foreground', markOnly ? 'size-6' : 'size-8')}>
        <Image src="/brand/writarc-mark.png" alt="" width={32} height={32} unoptimized className="size-full" />
      </span>
      {!markOnly && <span className={cn(compact && 'group-data-[collapsible=icon]:sr-only')}>Writarc</span>}
    </Link>
  );
}
