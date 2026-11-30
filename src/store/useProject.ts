import { create } from 'zustand';
import { createLhreProject } from '../data/lhre2027';
import { validateProject } from '../io/validate';
import { defaultWire, instantiate, PALETTE, uid } from '../model/library';
import type { Component, Project, Vec2, Vec3, Wire } from '../model/types';
import { solve, type SolveResult } from '../solver/solve';

export type View = 'schematic' | 'top' | 'side' | 'sankey' | 'modes' | 'reports' | 'harness';
export type Selection = { type: 'component' | 'wire'; id: string } | null;

const STORAGE_KEY = 'power-visualizer:project';
const UI_KEY = 'power-visualizer:ui';
const HISTORY_LIMIT = 150;

interface UiPrefs {
  theme: 'dark' | 'light';
  view: View;
  showLabels: boolean;
  animate: boolean;
  leftOpen: boolean;
  rightOpen: boolean;
}

export interface Toast {
  id: string;
  kind: 'info' | 'success' | 'error';
  text: string;
}

interface State extends UiPrefs {
  project: Project;
  filePath: string | null;
  dirty: boolean;
  past: Project[];
  future: Project[];
  selection: Selection;
  toasts: Toast[];

  setUi: (patch: Partial<UiPrefs>) => void;
  mutate: (fn: (draft: Project) => void, opts?: { record?: boolean }) => void;
  /** Snapshot before a continuous gesture (drag); subsequent mutate calls pass record:false. */
  checkpoint: () => void;
  undo: () => void;
  redo: () => void;
  loadProject: (p: Project, filePath?: string | null) => void;
  markSaved: (filePath: string | null) => void;
  select: (s: Selection) => void;
  setMode: (id: string) => void;
  addFromPalette: (itemId: string, at: { schematic?: Vec2; physical?: Vec3 }) => string | null;
  updateComponent: (id: string, fn: (c: Component) => void, record?: boolean) => void;
  updateWire: (id: string, fn: (w: Wire) => void, record?: boolean) => void;
  connect: (from: string, to: string) => string | null;
  remove: (ids: { components?: string[]; wires?: string[] }) => void;
  duplicate: (id: string) => void;
  toast: (text: string, kind?: Toast['kind']) => void;
  dismissToast: (id: string) => void;
}

function loadInitial(): Project {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const { project, warnings } = validateProject(JSON.parse(raw));
      if (warnings.length) console.warn(`Autosaved project repaired on load:\n${warnings.join('\n')}`);
      return project;
    }
  } catch {
    /* ignore */
  }
  return createLhreProject();
}

function loadUi(): UiPrefs {
  const d: UiPrefs = { theme: 'dark', view: 'schematic', showLabels: false, animate: true, leftOpen: true, rightOpen: true };
  try {
    return { ...d, ...(JSON.parse(localStorage.getItem(UI_KEY) ?? '{}') as Partial<UiPrefs>) };
  } catch {
    return d;
  }
}

export const useProject = create<State>((set, get) => ({
  ...loadUi(),
  project: loadInitial(),
  filePath: null,
  dirty: false,
  past: [],
  future: [],
  selection: null,
  toasts: [],

  setUi: (patch) => set(patch),

  mutate: (fn, opts) => {
    const record = opts?.record ?? true;
    const prev = get().project;
    const next = structuredClone(prev);
    fn(next);
    set((s) => ({
      project: next,
      dirty: true,
      past: record ? [...s.past, prev].slice(-HISTORY_LIMIT) : s.past,
      future: record ? [] : s.future,
    }));
  },

  checkpoint: () => set((s) => ({ past: [...s.past, s.project].slice(-HISTORY_LIMIT), future: [] })),

  undo: () => {
    const { past, project, future } = get();
    if (!past.length) return;
    set({ project: past[past.length - 1], past: past.slice(0, -1), future: [project, ...future], dirty: true });
  },
  redo: () => {
    const { past, project, future } = get();
    if (!future.length) return;
    set({ project: future[0], future: future.slice(1), past: [...past, project], dirty: true });
  },

  loadProject: (p, filePath = null) => set({ project: p, filePath, past: [], future: [], selection: null, dirty: false }),
  markSaved: (filePath) => set({ filePath, dirty: false }),

  select: (selection) => set({ selection }),

  setMode: (id) => get().mutate((d) => void (d.activeModeId = id), { record: false }),

  addFromPalette: (itemId, at) => {
    const item = PALETTE.find((i) => i.id === itemId);
    if (!item) return null;
    const p = get().project;
    const schematic = at.schematic ?? nextFreeSchematicSlot(p);
    const physical = at.physical ?? { x: 700, y: 0, z: 300 };
    const c = instantiate(item, schematic, physical);
    c.name = uniqueName(p, c.name);
    get().mutate((d) => void d.components.push(c));
    set({ selection: { type: 'component', id: c.id } });
    return c.id;
  },

  updateComponent: (id, fn, record = true) =>
    get().mutate(
      (d) => {
        const c = d.components.find((x) => x.id === id);
        if (c) fn(c);
      },
      { record },
    ),

  updateWire: (id, fn, record = true) =>
    get().mutate(
      (d) => {
        const w = d.wires.find((x) => x.id === id);
        if (w) fn(w);
      },
      { record },
    ),

  connect: (from, to) => {
    const p = get().project;
    if (from === to) return null;
    if (p.wires.some((w) => w.from === from && w.to === to)) {
      get().toast('Those two are already connected.');
      return null;
    }
    const target = p.components.find((c) => c.id === to);
    if (target?.kind === 'source') {
      get().toast('A source cannot be fed by another component (charging is not modelled).', 'error');
      return null;
    }
    const r = solve(p);
    const w = defaultWire(from, to, r.nodes[from]?.nominalV ?? 24, p.settings.hvThresholdV);
    if (p.wires.some((x) => x.to === to && x.kind === 'power'))
      get().toast(`"${target?.name}" now has two feeds — only the first is solved.`, 'error');
    get().mutate((d) => void d.wires.push(w));
    set({ selection: { type: 'wire', id: w.id } });
    return w.id;
  },

  remove: ({ components = [], wires = [] }) => {
    if (!components.length && !wires.length) return;
    const cs = new Set(components);
    const ws = new Set(wires);
    get().mutate((d) => {
      d.components = d.components.filter((c) => !cs.has(c.id));
      d.wires = d.wires.filter((w) => !ws.has(w.id) && !cs.has(w.from) && !cs.has(w.to));
    });
    const sel = get().selection;
    if (sel && (cs.has(sel.id) || ws.has(sel.id))) set({ selection: null });
  },

  duplicate: (id) => {
    const p = get().project;
    const c = p.components.find((x) => x.id === id);
    if (!c) return;
    const copy = structuredClone(c);
    copy.id = uid(c.kind);
    copy.name = uniqueName(p, c.name);
    copy.schematic = { x: c.schematic.x + 40, y: c.schematic.y + 40 };
    copy.physical = { ...c.physical, x: c.physical.x + 60 };
    get().mutate((d) => void d.components.push(copy));
    set({ selection: { type: 'component', id: copy.id } });
  },

  toast: (text, kind = 'info') => {
    const id = uid('t');
    set((s) => ({ toasts: [...s.toasts, { id, kind, text }] }));
    setTimeout(() => get().dismissToast(id), 3800);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

function uniqueName(p: Project, base: string): string {
  const names = new Set(p.components.map((c) => c.name));
  if (!names.has(base)) return base;
  let i = 2;
  while (names.has(`${base} ${i}`)) i++;
  return `${base} ${i}`;
}

function nextFreeSchematicSlot(p: Project): Vec2 {
  if (!p.components.length) return { x: 0, y: 0 };
  const maxY = Math.max(...p.components.map((c) => c.schematic.y));
  return { x: 0, y: maxY + 140 };
}

// ---------- persistence ----------
let saveTimer: ReturnType<typeof setTimeout> | undefined;
useProject.subscribe((s, prev) => {
  if (s.project !== prev.project) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(s.project));
      } catch {
        /* quota */
      }
    }, 400);
  }
  if (
    s.theme !== prev.theme ||
    s.view !== prev.view ||
    s.showLabels !== prev.showLabels ||
    s.animate !== prev.animate ||
    s.leftOpen !== prev.leftOpen ||
    s.rightOpen !== prev.rightOpen
  ) {
    const { theme, view, showLabels, animate, leftOpen, rightOpen } = s;
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({ theme, view, showLabels, animate, leftOpen, rightOpen }));
    } catch {
      /* ignore */
    }
  }
});

// ---------- derived solve (memoised per project object + mode) ----------
const cache = new WeakMap<Project, Map<string, SolveResult>>();
export function solveCached(p: Project, modeId = p.activeModeId): SolveResult {
  let m = cache.get(p);
  if (!m) {
    m = new Map();
    cache.set(p, m);
  }
  let r = m.get(modeId);
  if (!r) {
    r = solve(p, modeId);
    m.set(modeId, r);
  }
  return r;
}

export function useSolution(): SolveResult {
  const p = useProject((s) => s.project);
  return solveCached(p);
}
