'use client';

import { Menu } from 'lucide-react';
import { useRef } from 'react';

export function MobileSiteNav({ links }: { links: { label: string; href: string }[] }) {
  const menu = useRef<HTMLDetailsElement>(null);

  return (
    <details ref={menu} className="relative md:hidden" onKeyDown={(event) => {
      if (event.key !== 'Escape' || !menu.current?.open) return;
      menu.current.open = false;
      menu.current.querySelector('summary')?.focus();
    }}>
      <summary className="grid size-11 cursor-pointer list-none place-items-center rounded-md hover:bg-muted hover:text-foreground [&::-webkit-details-marker]:hidden">
        <Menu className="size-5" /><span className="sr-only">Navigation menu</span>
      </summary>
      <nav aria-label="Mobile navigation" className="absolute right-0 top-12 grid w-52 gap-1 rounded-xl border bg-popover p-2 text-sm text-popover-foreground shadow-lg">
        {links.map(({ label, href }) => (
          <a key={href} href={href} className="flex min-h-11 items-center rounded-lg px-3 py-2.5 hover:bg-accent" onClick={() => {
            if (menu.current) menu.current.open = false;
          }}>{label}</a>
        ))}
      </nav>
    </details>
  );
}
