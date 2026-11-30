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
import { autoLayout, NODE_H, NODE_W } from '../model/layout';
import { defaultWire, instantiate, newConnector, nextFreePins, PALETTE, pickFuseRating, STANDARD_FUSES, uid } from '../model/library';
import type { Component, Connector, Project, Vec2, Vec3, Wire } from '../model/types';
import { wireAmpacity } from '../model/wire';
import { solve, type NodeResult, type SolveResult, type WireResult } from '../solver/solve';

export type View = 'schematic' | 'top' | 'side' | 'sankey' | 'modes' | 'reports' | 'harness';
export type CanvasView = 'schematic' | 'top' | 'side';
export type Selection =
  | { type: 'component' | 'wire' | 'connector'; id: string }
  | { type: 'multi'; components: string[]; wires: string[] }
  | null;

/** Components and wires in a selection (a connector selects neither). */
export function selectionSets(sel: Selection): { components: Set<string>; wires: Set<string> } {
  if (sel?.type === 'multi') return { components: new Set(sel.components), wires: new Set(sel.wires) };
  if (sel?.type === 'component') return { components: new Set([sel.id]), wires: new Set() };
  if (sel?.type === 'wire') return { components: new Set(), wires: new Set([sel.id]) };
  return { components: new Set(), wires: new Set() };
}

/** Build a selection from ids, collapsing to a single item (or null) where possible. */
export function selectionOf(components: Iterable<string>, wires: Iterable<string>): Selection {
  const cs = [...components];
  const ws = [...wires];
  if (cs.length + ws.length === 0) return null;
  if (cs.length === 1 && ws.length === 0) return { type: 'component', id: cs[0] };
  if (ws.length === 1 && cs.length === 0) return { type: 'wire', id: ws[0] };
  return { type: 'multi', components: cs, wires: ws };
}

/** Selection an issue points at. */
export function issueSelection(i: { targetType: string; targetId?: string }): Selection {
  if (!i.targetId) return null;
  if (i.targetType === 'wire') return { type: 'wire', id: i.targetId };
  if (i.targetType === 'connector') return { type: 'connector', id: i.targetId };
  if (i.targetType === 'component') return { type: 'component', id: i.targetId };
  return null;
}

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
  /** Bumped by `focus`; the canvas pans to the current selection when it changes. */
  focusNonce: number;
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
  /** Select (optionally) and pan the canvas to the selection. `showCanvas` switches to the schematic from a non-canvas view. */
  focus: (s?: Selection, opts?: { showCanvas?: boolean }) => void;
  selectAll: () => void;
  setMode: (id: string) => void;
  setViewport: (view: CanvasView, vp: Viewport) => void;
  addFromPalette: (itemId: string, at: { schematic?: Vec2; physical?: Vec3 }) => string | null;
  updateComponent: (id: string, fn: (c: Component) => void, record?: boolean) => void;
  updateWire: (id: string, fn: (w: Wire) => void, record?: boolean) => void;
  connect: (from: string, to: string) => string | null;
  remove: (ids: { components?: string[]; wires?: string[] }) => void;
  duplicate: (id: string) => void;
  /** Split a wire with a fuse or splice in the middle. Returns the new component's id. */
  insertOnWire: (wireId: string, what: 'fuse' | 'splice') => string | null;
  addConnector: (presetId?: string) => string;
  updateConnector: (id: string, fn: (c: Connector) => void) => void;
  removeConnector: (id: string) => void;
  /** Route a wire through a connector (a new one when `connectorId` is null) on the next free pins. */
  routeThrough: (wireId: string, connectorId: string | null) => string | null;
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
  focusNonce: 0,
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
  focus: (sel, opts) =>
    set((s) => ({
      selection: sel === undefined ? s.selection : sel,
      focusNonce: s.focusNonce + 1,
      view: s.view === 'schematic' || s.view === 'top' || s.view === 'side' || !opts?.showCanvas ? s.view : 'schematic',
    })),
  selectAll: () => set((s) => ({ selection: selectionOf(s.project.components.map((c) => c.id), s.project.wires.map((w) => w.id)) })),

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
    const sel = selectionSets(get().selection);
    if ([...sel.components].some((id) => cs.has(id)) || [...sel.wires].some((id) => ws.has(id))) set({ selection: null });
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

  insertOnWire: (wireId, what) => {
    const { project: p, socOverride } = get();
    const w = wireById(p, wireId);
    const a = w && componentById(p, w.from);
    const b = w && componentById(p, w.to);
    const item = PALETTE.find((i) => i.id === what);
    if (!w || !a || !b || !item) return null;

    const mid = (u: number, v: number) => Math.round((u + v) / 2);
    const c = instantiate(item, { ...b.schematic }, { x: mid(a.physical.x, b.physical.x), y: mid(a.physical.y, b.physical.y), z: mid(a.physical.z, b.physical.z) });
    c.name = uniqueName(p, `${item.label} – ${b.name}`);
    if (c.kind === 'protection') {
      // Smallest standard fuse that carries the worst steady (non-transient) current on this wire;
      // with no current yet, the largest one the wire itself can carry.
      const steady = p.modes.filter((m) => !m.transient);
      const worst = Math.max(0, ...(steady.length ? steady : p.modes).map((m) => Math.abs(solveCached(p, m.id, socOverride).wires[w.id]?.current ?? 0)));
      c.params.ratingA = worst > 0 ? pickFuseRating(worst, c.params.derate) : largestFuseBelow(wireAmpacity(w, p.settings));
    }
    const second: Wire = { ...structuredClone(w), id: uid('w'), from: c.id, to: b.id };
    delete second.via;
    delete second.protectionA;
    delete second.label;
    delete second.harnessRef;
    if (w.lengthMm != null) second.lengthMm = Math.round(w.lengthMm / 2);

    // Make room: the new part takes the target's place and the target's branch moves one column right.
    const branch = downstream(p, b.id);
    const shifted = new Map<string, Vec2>();
    for (const id of branch) {
      const s0 = componentById(p, id)!.schematic;
      shifted.set(id, { x: s0.x + COLUMN, y: s0.y });
    }
    const collides = p.components.some(
      (o) => !branch.has(o.id) && [...shifted.values()].some((q) => Math.abs(o.schematic.x - q.x) < NODE_W && Math.abs(o.schematic.y - q.y) < NODE_H),
    );
    const relayout = collides && isAutoLaid(p);

    get().mutate((d) => {
      const dw = d.wires.find((x) => x.id === w.id)!;
      dw.to = c.id;
      if (w.lengthMm != null) dw.lengthMm = w.lengthMm - (second.lengthMm ?? 0);
      d.wires.push(second);
      d.components.push(c);
      for (const dc of d.components) {
        const q = shifted.get(dc.id);
        if (q) dc.schematic = q;
      }
      if (relayout) {
        const pos = autoLayout(d);
        for (const dc of d.components) dc.schematic = pos[dc.id] ?? dc.schematic;
      }
    });
    if (collides && !relayout) get().toast('Inserted. Some cards now overlap: use Auto-arrange to tidy the schematic.');
    set((s) => ({ selection: { type: 'component', id: c.id }, focusNonce: s.focusNonce + 1 }));
    return c.id;
  },

  addConnector: (presetId) => {
    const c = newConnector(get().project, presetId);
    get().mutate((d) => void d.connectors.push(c));
    set({ selection: { type: 'connector', id: c.id } });
    return c.id;
  },

  updateConnector: (id, fn) =>
    get().mutate((d) => {
      const c = d.connectors.find((x) => x.id === id);
      if (c) fn(c);
    }),

  removeConnector: (id) => {
    get().mutate((d) => {
      d.connectors = d.connectors.filter((c) => c.id !== id);
      for (const w of d.wires) {
        if (!w.via?.some((v) => v.connector === id)) continue;
        w.via = w.via.filter((v) => v.connector !== id);
        if (!w.via.length) delete w.via;
      }
    });
    const sel = get().selection;
    if (sel?.type === 'connector' && sel.id === id) set({ selection: null });
  },

  routeThrough: (wireId, connectorId) => {
    const { project: p, modeId, socOverride } = get();
    const w = wireById(p, wireId);
    if (!w) return null;
    if (connectorId && w.via?.some((v) => v.connector === connectorId)) {
      get().toast('This wire already passes through that connector.');
      return null;
    }
    const existing = connectorId ? p.connectors.find((c) => c.id === connectorId) : undefined;
    let conn: Connector;
    let pins: string[];
    if (existing) {
      conn = existing;
      pins = nextFreePins(p, conn.id, w.parallel);
      if (pins.length < w.parallel) get().toast(`${conn.name} has no free pins left: assign them by hand.`, 'error');
    } else {
      // Pick a preset that suits the circuit: HV, heavy LV (>~10 A per contact) or signal-size LV.
      const r = solveCached(p, modeId, socOverride).wires[w.id];
      const perPin = Math.abs(r?.current ?? 0) / Math.max(1, w.parallel);
      conn = newConnector(p, (r?.nominalV ?? 0) > p.settings.hvThresholdV ? 'hv' : perPin > 10 ? 'dtp' : 'dt');
      pins = Array.from({ length: Math.min(w.parallel, conn.pinCount) }, (_, i) => String(i + 1));
    }
    get().mutate((d) => {
      if (!existing) d.connectors.push(conn);
      const dw = d.wires.find((x) => x.id === wireId)!;
      dw.via = [...(dw.via ?? []), { connector: conn.id, pins }];
    });
    return conn.id;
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

/** Horizontal distance between layout columns (matches model/layout.ts). */
const COLUMN = 300;

/** A component and everything its power wires feed, directly or indirectly. */
export function downstream(p: Project, id: string): Set<string> {
  const out = new Set<string>([id]);
  const queue = [id];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const w of p.wires) {
      if (w.kind !== 'power' || w.from !== cur || out.has(w.to)) continue;
      out.add(w.to);
      queue.push(w.to);
    }
  }
  return out;
}

/** True when every card still sits where Auto-arrange put it, so re-running it loses nothing. */
function isAutoLaid(p: Project): boolean {
  const pos = autoLayout(p);
  return p.components.every((c) => pos[c.id] && Math.abs(pos[c.id].x - c.schematic.x) < 1 && Math.abs(pos[c.id].y - c.schematic.y) < 1);
}

function largestFuseBelow(ampacityA: number): number {
  return [...STANDARD_FUSES].reverse().find((r) => r <= ampacityA) ?? STANDARD_FUSES[0];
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
function saveProjectNow() {
  clearTimeout(saveTimer);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(useProject.getState().project));
  } catch {
    /* quota */
  }
}
function saveUiNow() {
  clearTimeout(uiTimer);
  const st = useProject.getState();
  try {
    localStorage.setItem(UI_KEY, JSON.stringify(Object.fromEntries(UI_KEYS.map((k) => [k, st[k]]))));
  } catch {
    /* ignore */
  }
}
const unsubscribe = useProject.subscribe((s, prev) => {
  if (s.project !== prev.project) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveProjectNow, 400);
  }
  if (UI_KEYS.some((k) => s[k] !== prev[k])) {
    clearTimeout(uiTimer);
    uiTimer = setTimeout(saveUiNow, 300);
  }
});

if (import.meta.hot) {
  // Dev only. Hot-swapping this module would create a second store while some modules
  // keep using the old one, whose autosave can then overwrite newer work. Instead:
  // flush the autosave, stop the old store saving, and reload the page.
  import.meta.hot.dispose(() => {
    if (saveTimer) saveProjectNow();
    if (uiTimer) saveUiNow();
    unsubscribe();
  });
  import.meta.hot.accept(() => location.reload());
}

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
