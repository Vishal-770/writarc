'use client';

import { ContextMenu } from '@base-ui/react/context-menu';
import { Copy, PanelRight, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';

const itemClass = 'flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-50 [&_svg]:size-4';

export function NodeContextMenu({ children, trigger, onInspect, onDuplicate, onDelete }: {
  children: ReactNode; trigger: boolean; onInspect: () => void; onDuplicate: () => void; onDelete: () => void;
}) {
  return <ContextMenu.Root>
    <ContextMenu.Trigger>{children}</ContextMenu.Trigger>
    <ContextMenu.Portal>
      <ContextMenu.Positioner className="z-50">
        <ContextMenu.Popup className="min-w-44 rounded-md border bg-popover p-1 text-popover-foreground shadow-sm">
          <ContextMenu.Item className={itemClass} onClick={onInspect}><PanelRight />Configure</ContextMenu.Item>
          <ContextMenu.Item className={itemClass} disabled={trigger} onClick={onDuplicate}><Copy />Duplicate</ContextMenu.Item>
          <ContextMenu.Item className={`${itemClass} text-destructive`} onClick={onDelete}><Trash2 />Delete node</ContextMenu.Item>
        </ContextMenu.Popup>
      </ContextMenu.Positioner>
    </ContextMenu.Portal>
  </ContextMenu.Root>;
}
