/**
 * App state.
 *
 * - `project` is the *document* (what gets saved). Every edit goes through
 *   `mutate`, which uses Immer: untouched components/wires keep their object
 *   identity, so per-item selectors (see bottom of file) only re-render what
 *   actually changed, and undo snapshots share structure instead of copying.
 * - Mode, battery-state override, selection, viewports and UI prefs are *view
 *   state*: switching them never dirties the document or the undo history.
 */
import type { Viewport } from '@xyflow/react';
import { produce } from 'immer';
import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { createLhreProject, LHRE_DEFAULT_MODE } from '../data/lhre2027';
import { validateProject } from '../io/validate';
import { defaultWire, instantiate, PALETTE, uid } from '../model/library';
import type { Component, Project, Vec2, Vec3, Wire } from '../model/types';
import { solve, type NodeResult, type SolveResult, type WireResult } from '../solver/solve';

export type View = 'schematic' | 'top' | 'side' | 'sankey' | 'modes' | 'reports' | 'harness';
export type CanvasView = 'schematic' | 'top' | 'side';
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
  /** Operating mode being viewed. */
  modeId: string;
  /** Battery state applied to every pack for the analysis (null = each pack's own SoC). */
  socOverride: number | null;
  /** Last camera position per canvas view. */
  viewports: Partial<Record<CanvasView, Viewport>>;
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

  setUi: (patch: Partial<Omit<UiPrefs, 'modeId' | 'viewports'>>) => void;
  mutate: (fn: (draft: Project) => void, opts?: { record?: boolean }) => void;
  /** Snapshot before a continuous gesture (drag); subsequent mutate calls pass record:false. */
  checkpoint: () => void;
  undo: () => void;
  redo: () => void;
  loadProject: (p: Project, filePath?: string | null, modeHint?: string) => void;
  markSaved: (filePath: string | null) => void;
  select: (s: Selection) => void;
  setMode: (id: string) => void;
  setViewport: (view: CanvasView, vp: Viewport) => void;
  addFromPalette: (itemId: string, at: { schematic?: Vec2; physical?: Vec3 }) => string | null;
  updateComponent: (id: string, fn: (c: Component) => void, record?: boolean) => void;
  updateWire: (id: string, fn: (w: Wire) => void, record?: boolean) => void;
  connect: (from: string, to: string) => string | null;
  remove: (ids: { components?: string[]; wires?: string[] }) => void;
  duplicate: (id: string) => void;
  toast: (text: string, kind?: Toast['kind']) => void;
  dismissToast: (id: string) => void;
}

function loadInitial(): { project: Project; modeHint?: string } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const { project, warnings, modeHint } = validateProject(JSON.parse(raw));
      if (warnings.length) console.warn(`Autosaved project repaired on load:\n${warnings.join('\n')}`);
      return { project, modeHint };
    }
  } catch {
    /* ignore */
  }
  return { project: createLhreProject(), modeHint: LHRE_DEFAULT_MODE };
}

function loadUi(): Partial<UiPrefs> {
  try {
    return JSON.parse(localStorage.getItem(UI_KEY) ?? '{}') as Partial<UiPrefs>;
  } catch {
    return {};
  }
}

/** First of the candidates that is a mode of `p`, else its first mode. */
function pickMode(p: Project, ...candidates: (string | undefined)[]): string {
  return candidates.find((c) => c && p.modes.some((m) => m.id === c)) ?? p.modes[0]?.id ?? '';
}

const initial = loadInitial();
const savedUi = loadUi();

export const useProject = create<State>((set, get) => ({
  theme: 'dark',
  view: 'schematic',
  showLabels: false,
  animate: true,
  leftOpen: true,
  rightOpen: true,
  socOverride: null,
  viewports: {},
  ...savedUi,
  modeId: pickMode(initial.project, savedUi.modeId, initial.modeHint),
  project: initial.project,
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
    const next = produce(prev, fn);
    if (next === prev) return;
    set((s) => ({
      project: next,
      dirty: true,
      past: record ? [...s.past, prev].slice(-HISTORY_LIMIT) : s.past,
      future: record ? [] : s.future,
      // keep the viewed mode valid if modes were edited
      modeId: pickMode(next, s.modeId),
    }));
  },

  checkpoint: () => set((s) => ({ past: [...s.past, s.project].slice(-HISTORY_LIMIT), future: [] })),

  undo: () => {
    const { past, project, future, modeId } = get();
    if (!past.length) return;
    const p = past[past.length - 1];
    set({ project: p, past: past.slice(0, -1), future: [project, ...future], dirty: true, modeId: pickMode(p, modeId) });
  },
  redo: () => {
    const { past, project, future, modeId } = get();
    if (!future.length) return;
    const p = future[0];
    set({ project: p, future: future.slice(1), past: [...past, project], dirty: true, modeId: pickMode(p, modeId) });
  },

  loadProject: (p, filePath = null, modeHint) =>
    set((s) => ({ project: p, filePath, past: [], future: [], selection: null, dirty: false, modeId: pickMode(p, modeHint, s.modeId), viewports: {} })),
  markSaved: (filePath) => set({ filePath, dirty: false }),

  select: (selection) => set({ selection }),

  setMode: (id) => set((s) => ({ modeId: pickMode(s.project, id, s.modeId) })),

  setViewport: (view, vp) => set((s) => ({ viewports: { ...s.viewports, [view]: vp } })),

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
    const { project: p, modeId, socOverride } = get();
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
    const r = solveCached(p, modeId, socOverride);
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
const UI_KEYS = ['theme', 'view', 'showLabels', 'animate', 'leftOpen', 'rightOpen', 'modeId', 'socOverride', 'viewports'] as const;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let uiTimer: ReturnType<typeof setTimeout> | undefined;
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
  if (UI_KEYS.some((k) => s[k] !== prev[k])) {
    clearTimeout(uiTimer);
    uiTimer = setTimeout(() => {
      const st = useProject.getState();
      try {
        localStorage.setItem(UI_KEY, JSON.stringify(Object.fromEntries(UI_KEYS.map((k) => [k, st[k]]))));
      } catch {
        /* ignore */
      }
    }, 300);
  }
});

// ---------- derived solve, memoised per (project object, mode, battery state) ----------
const cache = new WeakMap<Project, Map<string, SolveResult>>();
export function solveCached(p: Project, modeId: string, socOverride: number | null = null): SolveResult {
  let m = cache.get(p);
  if (!m) {
    m = new Map();
    cache.set(p, m);
  }
  const key = `${modeId}|${socOverride ?? ''}`;
  let r = m.get(key);
  if (!r) {
    r = solve(p, modeId, { socOverride });
    m.set(key, r);
  }
  return r;
}

const solveFor = (s: State) => solveCached(s.project, s.modeId, s.socOverride);

/** Solution for the viewed mode and battery state. Re-renders on every project change. */
export function useSolution(): SolveResult {
  return useProject(solveFor);
}

// ---------- per-item selectors (re-render only when *that* item changes) ----------
const compIndex = new WeakMap<Component[], Map<string, Component>>();
const wireIndex = new WeakMap<Wire[], Map<string, Wire>>();
const sevIndex = new WeakMap<SolveResult, Map<string, 'error' | 'warning'>>();

export function componentById(p: Project, id: string): Component | undefined {
  let m = compIndex.get(p.components);
  if (!m) {
    m = new Map(p.components.map((c) => [c.id, c]));
    compIndex.set(p.components, m);
  }
  return m.get(id);
}

export function wireById(p: Project, id: string): Wire | undefined {
  let m = wireIndex.get(p.wires);
  if (!m) {
    m = new Map(p.wires.map((w) => [w.id, w]));
    wireIndex.set(p.wires, m);
  }
  return m.get(id);
}

/** Worst error/warning per component or wire id in a solution. */
export function severityOf(r: SolveResult, id: string): 'error' | 'warning' | null {
  let m = sevIndex.get(r);
  if (!m) {
    m = new Map();
    for (const i of r.issues) {
      if (!i.targetId || i.severity === 'info') continue;
      if (i.severity === 'error' || !m.has(i.targetId)) m.set(i.targetId, i.severity);
    }
    sevIndex.set(r, m);
  }
  return m.get(id) ?? null;
}

const NO_NODE: NodeResult | null = null;
const NO_WIRE: WireResult | null = null;

export const useComponent = (id: string) => useProject((s) => componentById(s.project, id));
export const useWire = (id: string) => useProject((s) => wireById(s.project, id));
/** Node result, compared field-by-field so unchanged numbers don't re-render. */
export const useNodeResult = (id: string) => useProject(useShallow((s) => solveFor(s).nodes[id] ?? NO_NODE));
export const useWireResult = (id: string) => useProject(useShallow((s) => solveFor(s).wires[id] ?? NO_WIRE));
export const useSeverity = (id: string) => useProject((s) => severityOf(solveFor(s), id));
