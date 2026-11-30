import {
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  Box,
  Car,
  ChevronDown,
  FileDown,
  FilePlus2,
  FolderOpen,
  Image,
  LayoutDashboard,
  ListChecks,
  Moon,
  Network,
  PanelLeft,
  PanelRight,
  Redo2,
  Save,
  Sun,
  Table2,
  Undo2,
  Waypoints,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createBlankProject, createLhreProject } from '../data/lhre2027';
import { exportCanvasPng, isAbort, openProject, saveProject } from '../io/file';
import { useProject, type View } from '../store/useProject';
import { cx } from '../ui/controls';

const VIEWS: { id: View; label: string; icon: LucideIcon; title: string }[] = [
  { id: 'schematic', label: 'Schematic', icon: Network, title: 'Power-tree schematic (1)' },
  { id: 'top', label: 'Car top', icon: Car, title: 'Component locations, top view (2)' },
  { id: 'side', label: 'Car side', icon: Box, title: 'Component locations, side view (3)' },
  { id: 'sankey', label: 'Flow', icon: Waypoints, title: 'Sankey power-flow diagram (4)' },
  { id: 'modes', label: 'Modes & energy', icon: LayoutDashboard, title: 'Operating modes, duty profile and energy (5)' },
  { id: 'reports', label: 'Reports', icon: Table2, title: 'Wire table, fuses, BOM, power budget (6)' },
  { id: 'harness', label: 'Harness', icon: ListChecks, title: 'Imported harness signals (7)' },
];

export function TopBar() {
  const s = useProject();
  return (
    <header className="no-print flex h-12 shrink-0 items-center gap-2 border-b border-line bg-panel px-3">
      <div className="flex items-center gap-2 pr-2">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-[#ff7a1a] to-[#3b9eff] shadow-[0_0_18px_-4px_#ff7a1a]">
          <Zap size={15} className="text-white" fill="white" />
        </div>
        <div className="leading-tight">
          <div className="text-[13px] font-semibold">Power Visualizer</div>
          <ProjectName />
        </div>
      </div>
      <IconBtn icon={PanelLeft} title="Toggle library" active={s.leftOpen} onClick={() => s.setUi({ leftOpen: !s.leftOpen })} />
      <FileMenu />
      <IconBtn icon={Undo2} title="Undo (Ctrl+Z)" disabled={!s.past.length} onClick={s.undo} />
      <IconBtn icon={Redo2} title="Redo (Ctrl+Y)" disabled={!s.future.length} onClick={s.redo} />

      <nav className="mx-auto flex items-center gap-0.5 rounded-xl border border-line bg-panel-2 p-0.5">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            title={v.title}
            onClick={() => s.setUi({ view: v.id })}
            className={cx(
              'flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-medium transition-colors',
              s.view === v.id ? 'bg-raised text-fg shadow-sm ring-1 ring-line-strong' : 'text-muted hover:text-fg',
            )}
          >
            <v.icon size={14} />
            <span className="hidden xl:inline">{v.label}</span>
          </button>
        ))}
      </nav>

      <SocPicker />
      <IconBtn icon={s.theme === 'dark' ? Sun : Moon} title="Toggle theme" onClick={() => s.setUi({ theme: s.theme === 'dark' ? 'light' : 'dark' })} />
      <IconBtn icon={PanelRight} title="Toggle inspector" active={s.rightOpen} onClick={() => s.setUi({ rightOpen: !s.rightOpen })} />
    </header>
  );
}

export function ModeStrip() {
  const p = useProject((s) => s.project);
  const setMode = useProject((s) => s.setMode);
  return (
    <div className="no-print flex h-10 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line bg-panel px-3">
      <span className="mr-1 text-[10.5px] font-semibold tracking-wider text-faint uppercase">Mode</span>
      {p.modes.map((m, i) => {
        const active = m.id === p.activeModeId;
        return (
          <button
            key={m.id}
            title={`${m.description ?? m.name}${m.transient ? ' · short-duration peak' : ''} (Alt+${i + 1})`}
            onClick={() => setMode(m.id)}
            className={cx(
              'flex h-7 shrink-0 items-center gap-2 rounded-full border px-3 text-[12px] font-medium transition-all',
              active ? 'text-fg' : 'border-transparent text-muted hover:bg-raised hover:text-fg',
            )}
            style={active ? { borderColor: m.color, background: `color-mix(in srgb, ${m.color} 14%, transparent)` } : undefined}
          >
            <span className="h-2 w-2 rounded-full" style={{ background: m.color, boxShadow: active ? `0 0 8px ${m.color}` : undefined }} />
            {m.name}
            {m.transient && <span className="text-[9.5px] tracking-wide text-faint uppercase">peak</span>}
          </button>
        );
      })}
    </div>
  );
}

function ProjectName() {
  const name = useProject((s) => s.project.name);
  const dirty = useProject((s) => s.dirty);
  const filePath = useProject((s) => s.filePath);
  const mutate = useProject((s) => s.mutate);
  const [editing, setEditing] = useState(false);
  if (editing)
    return (
      <input
        autoFocus
        defaultValue={name}
        className="h-4 w-48 rounded border border-accent bg-panel-2 px-1 text-[11px] outline-none"
        onBlur={(e) => {
          const v = e.target.value.trim();
          if (v && v !== name) mutate((d) => void (d.name = v));
          setEditing(false);
        }}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
    );
  return (
    <button className="max-w-56 truncate text-left text-[11px] text-muted hover:text-fg" title={filePath ?? 'Not saved to a file yet (autosaved locally)'} onDoubleClick={() => setEditing(true)}>
      {name}
      {dirty && filePath && <span className="text-warn"> •</span>}
    </button>
  );
}

function IconBtn({ icon: I, title, onClick, disabled, active }: { icon: LucideIcon; title: string; onClick: () => void; disabled?: boolean; active?: boolean }) {
  return (
    <button
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={cx(
        'flex h-7 w-7 items-center justify-center rounded-lg transition-colors disabled:opacity-30',
        active ? 'text-fg' : 'text-muted',
        'hover:bg-raised hover:text-fg',
      )}
    >
      <I size={16} />
    </button>
  );
}

function SocPicker() {
  const soc = useProject((s) => s.project.settings.socOverride);
  const mutate = useProject((s) => s.mutate);
  const opts: { v: number | null; label: string; icon: LucideIcon; title: string }[] = [
    { v: null, label: 'Per-pack', icon: BatteryMedium, title: "Use each pack's own state of charge" },
    { v: 1, label: 'Full', icon: BatteryFull, title: 'All packs at 100% SoC (max voltage)' },
    { v: 0.5, label: '50%', icon: BatteryMedium, title: 'All packs at 50% SoC' },
    { v: 0, label: 'Empty', icon: BatteryLow, title: 'All packs at cutoff — worst case for brown-outs' },
  ];
  return (
    <div className="flex items-center gap-0.5 rounded-xl border border-line bg-panel-2 p-0.5" title="Battery state used for the whole analysis">
      {opts.map((o) => (
        <button
          key={String(o.v)}
          title={o.title}
          onClick={() => mutate((d) => void (d.settings.socOverride = o.v), { record: false })}
          className={cx(
            'flex h-7 items-center gap-1 rounded-lg px-2 text-[11.5px] font-medium',
            soc === o.v ? 'bg-raised text-fg ring-1 ring-line-strong' : 'text-muted hover:text-fg',
          )}
        >
          <o.icon size={14} className={o.v === 0 ? 'text-err' : o.v === 1 ? 'text-ok' : undefined} />
          <span className="hidden 2xl:inline">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

function FileMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const s = useProject();
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [open]);

  const run = async (fn: () => Promise<unknown> | unknown) => {
    setOpen(false);
    try {
      await fn();
    } catch (e) {
      s.toast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const items: { label: string; icon: LucideIcon; kbd?: string; fn: () => unknown; sep?: boolean }[] = [
    { label: 'New from LHRE EV template', icon: FilePlus2, fn: () => s.loadProject(createLhreProject()) },
    { label: 'New blank system', icon: FilePlus2, fn: () => s.loadProject(createBlankProject()) },
    {
      label: 'Open…',
      icon: FolderOpen,
      kbd: 'Ctrl+O',
      sep: true,
      fn: async () => {
        const r = await openProject();
        if (r) {
          s.loadProject(r.project, r.path);
          s.toast(`Opened ${r.project.name}`, 'success');
        }
      },
    },
    { label: 'Save', icon: Save, kbd: 'Ctrl+S', fn: () => doSave(false) },
    { label: 'Save as…', icon: Save, kbd: 'Ctrl+Shift+S', fn: () => doSave(true) },
    {
      label: 'Export canvas as PNG',
      icon: Image,
      sep: true,
      fn: async () => {
        if (!['schematic', 'top', 'side'].includes(s.view)) s.setUi({ view: 'schematic' });
        await new Promise((r) => setTimeout(r, 300));
        if (await exportCanvasPng(s.project.name, s.theme)) s.toast('Image exported', 'success');
      },
    },
    { label: 'Print / save as PDF', icon: FileDown, fn: () => window.print() },
  ];

  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen(!open)} className="flex h-7 items-center gap-1 rounded-lg px-2 text-[12.5px] font-medium text-muted hover:bg-raised hover:text-fg">
        File <ChevronDown size={13} />
      </button>
      {open && (
        <div className="absolute top-9 left-0 z-50 w-64 rounded-xl border border-line bg-panel p-1 shadow-2xl">
          {items.map((it) => (
            <div key={it.label}>
              {it.sep && <div className="my-1 border-t border-line" />}
              <button onClick={() => run(it.fn)} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] hover:bg-raised">
                <it.icon size={14} className="text-muted" />
                <span className="flex-1">{it.label}</span>
                {it.kbd && <span className="text-[10.5px] text-faint">{it.kbd}</span>}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export async function doSave(saveAs: boolean) {
  const s = useProject.getState();
  try {
    const path = await saveProject(s.project, s.filePath, saveAs);
    s.markSaved(path ?? s.filePath);
    s.toast(path ? `Saved to ${path.split(/[\\/]/).pop()}` : 'Project downloaded', 'success');
  } catch (e) {
    if (!isAbort(e)) s.toast(e instanceof Error ? e.message : String(e), 'error');
  }
}
