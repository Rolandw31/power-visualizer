import { Plug, Plus, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { DND_MIME } from '../canvas/geometry';
import { PALETTE, type PaletteItem } from '../model/library';
import { selectionSets, useProject } from '../store/useProject';
import { Icon } from '../ui/Icon';

const GROUP_COLOR: Record<PaletteItem['group'], string> = {
  Sources: '#ff7a1a',
  Conversion: '#c26bff',
  Distribution: '#3b9eff',
  Protection: '#fbbf24',
  Loads: '#4ade80',
};

export function Palette() {
  const [q, setQ] = useState('');
  const addFromPalette = useProject((s) => s.addFromPalette);
  const project = useProject((s) => s.project);
  const focus = useProject((s) => s.focus);
  const addConnector = useProject((s) => s.addConnector);
  const selection = useProject((s) => s.selection);
  const selected = useMemo(() => selectionSets(selection), [selection]);
  const row = (on: boolean) =>
    `flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[12px] ${on ? 'bg-accent/15 text-fg' : 'text-muted hover:bg-raised hover:text-fg'}`;

  const groups = useMemo(() => {
    const items = PALETTE.filter((i) => (i.label + i.hint + i.group).toLowerCase().includes(q.toLowerCase()));
    const g = new Map<string, PaletteItem[]>();
    for (const i of items) g.set(i.group, [...(g.get(i.group) ?? []), i]);
    return [...g.entries()];
  }, [q]);

  const tree = useMemo(() => {
    const by = new Map<string, typeof project.components>();
    for (const c of project.components) {
      const k = c.subsystem ?? 'Ungrouped';
      by.set(k, [...(by.get(k) ?? []), c]);
    }
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [project]);

  return (
    <aside aria-label="Library" className="no-print flex w-[248px] shrink-0 flex-col border-r border-line bg-panel">
      <div className="border-b border-line p-3">
        <div className="relative">
          <Search size={14} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
          <input className="field pl-8" placeholder="Search components" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        <div className="px-3 pt-3 pb-1 text-[10.5px] font-semibold tracking-wider text-faint uppercase">Library · drag onto canvas</div>
        {groups.map(([group, items]) => (
          <div key={group} className="px-2 pb-2">
            <div className="flex items-center gap-1.5 px-1.5 py-1 text-[11px] font-semibold text-muted">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: GROUP_COLOR[group as PaletteItem['group']] }} />
              {group}
            </div>
            <div className="grid grid-cols-2 gap-1">
              {items.map((it) => (
                <button
                  key={it.id}
                  draggable
                  title={`${it.hint}\nDrag onto the canvas, or click to add.`}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DND_MIME, it.id);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => addFromPalette(it.id, {})}
                  className="flex cursor-grab items-center gap-2 rounded-lg border border-line bg-panel-2 px-2 py-1.5 text-left text-[11.5px] leading-tight transition-colors hover:border-line-strong hover:bg-raised active:cursor-grabbing"
                >
                  <Icon name={it.icon} size={14} className="shrink-0 text-muted" />
                  <span className="truncate">{it.label}</span>
                </button>
              ))}
            </div>
          </div>
        ))}

        <div className="mt-2 border-t border-line px-3 pt-3 pb-1 text-[10.5px] font-semibold tracking-wider text-faint uppercase">
          In this system · {project.components.length}
        </div>
        <div className="px-2 pb-4">
          {tree.map(([sub, comps]) => (
            <div key={sub} className="mb-1">
              <div className="px-1.5 py-1 text-[11px] font-semibold text-muted">{sub}</div>
              {comps.map((c) => (
                <button key={c.id} title="Select and show on the canvas" onClick={() => focus({ type: 'component', id: c.id })} className={row(selected.components.has(c.id))}>
                  <span className="truncate">{c.name}</span>
                </button>
              ))}
            </div>
          ))}
          <div className="mb-1">
            <div className="flex items-center justify-between px-1.5 py-1 text-[11px] font-semibold text-muted">
              Connectors
              <button title="New inline connector" onClick={() => addConnector()} className="rounded p-0.5 text-faint hover:bg-raised hover:text-fg">
                <Plus size={13} />
              </button>
            </div>
            {project.connectors.length === 0 && (
              <div className="px-2 py-1 text-[11px] leading-snug text-faint">None yet. Right-click a wire → Through connector.</div>
            )}
            {project.connectors.map((c) => (
              <button
                key={c.id}
                title="Select and show its wires on the canvas"
                onClick={() => focus({ type: 'connector', id: c.id })}
                className={row(selection?.type === 'connector' && selection.id === c.id)}
              >
                <Plug size={12} className="shrink-0 text-faint" />
                <span className="truncate">{c.name}</span>
                {c.partNumber && <span className="truncate text-[11px] text-faint">{c.partNumber}</span>}
              </button>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}
