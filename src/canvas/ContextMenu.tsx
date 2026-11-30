import { ChevronRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '../ui/cx';

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
  /** Nested items, shown to the side on hover. */
  items?: MenuItem[];
}

export type MenuEntry = MenuItem | 'separator' | { heading: string };

/** Small right-click menu at screen coordinates. Closes on outside click, Escape, scroll or after a choice. */
export function ContextMenu({ x, y, entries, onClose }: { x: number; y: number; entries: MenuEntry[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);

  // keep the menu on screen
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(x, window.innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(y, window.innerHeight - r.height - 8))}px`;
  }, [x, y]);

  useEffect(() => {
    const el = ref.current;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e.type === 'pointerdown' && el?.contains(e.target as Node)) return;
      onClose();
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', close, true);
    window.addEventListener('wheel', close, true);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', close, true);
      window.removeEventListener('wheel', close, true);
      window.removeEventListener('blur', close);
    };
  }, [x, y, onClose]);

  return (
    <div ref={ref} className="fixed z-[2000]" style={{ left: x, top: y }} onContextMenu={(e) => e.preventDefault()}>
      <MenuList entries={entries} onClose={onClose} />
    </div>
  );
}

function MenuList({ entries, onClose }: { entries: MenuEntry[]; onClose: () => void }) {
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div role="menu" className="min-w-[200px] rounded-lg border border-line bg-panel p-1 text-[12.5px] shadow-2xl">
      {entries.map((e, i) => {
        if (e === 'separator') return <div key={i} className="my-1 border-t border-line" />;
        if ('heading' in e)
          return (
            <div key={i} className="px-2.5 pt-1.5 pb-1 text-[10.5px] font-semibold tracking-wider text-faint uppercase">
              {e.heading}
            </div>
          );
        return (
          <div key={i} className="relative" onMouseEnter={() => setOpen(e.items ? i : null)}>
            <button
              role="menuitem"
              disabled={e.disabled}
              title={e.hint}
              onClick={() => {
                if (e.items) return setOpen(i);
                e.onSelect?.();
                onClose();
              }}
              className={cx(
                'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left disabled:opacity-40',
                e.danger ? 'text-err hover:bg-err/12' : 'hover:bg-raised',
                open === i && 'bg-raised',
              )}
            >
              <span className="flex w-4 shrink-0 justify-center text-muted">{e.icon}</span>
              <span className="flex-1 truncate">{e.label}</span>
              {e.items && <ChevronRight size={13} className="text-faint" />}
            </button>
            {e.items && open === i && (
              <div className="absolute top-0 left-full pl-1">
                <MenuList entries={e.items} onClose={onClose} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
