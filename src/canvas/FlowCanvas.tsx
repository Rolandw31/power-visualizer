import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  useViewportStore,
  type Connection,
  type OnEdgesChange,
  type OnNodesChange,
  type XYPosition,
} from '@xyflow/react';
import { Copy, GitBranch, GitFork, MousePointerClick, Plug, Plus, Trash2, Wand2, ZapOff } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { classifyDomain, DOMAIN_INFO, domainColor, type DomainClass } from '../model/domains';
import { autoLayout, NODE_H, NODE_W } from '../model/layout';
import type { Component } from '../model/types';
import { componentById, downstream, selectionOf, selectionSets, useProject, useSolution, type CanvasView } from '../store/useProject';
import { Toggle } from '../ui/controls';
import { CarUnderlay } from './CarUnderlay';
import { ContextMenu, type MenuEntry } from './ContextMenu';
import { DND_MIME, fromFlow, MM_TO_PX, toFlow } from './geometry';
import { HiddenLabels, hiddenLabels, labelPriority, labelSize, pinSize } from './labels';
import type { PvNode } from './nodes';
import { edgeTypes, nodeTypes } from './registry';
import type { WireEdgeT } from './WireEdge';

/** Flow-space bounds (mm, screen orientation) that frame the whole car outline. */
const CAR_BOUNDS = { top: [-720, -820, 2700, 820], side: [-720, -1250, 2700, 40] } as const;
/** How often a drag in a physical view pushes positions to the store (wire lengths update live). */
const PHYSICAL_COMMIT_MS = 60;

/**
 * Stable React Flow node objects, keyed by the (immutable) component object: a node is
 * rebuilt only when its component, its RF-owned state, its selection or the view changes.
 */
const nodeCache = new WeakMap<Component, { l: Local | undefined; sel: boolean; view: CanvasView; node: PvNode }>();
const NO_HIDDEN = new Set<string>();
/** Last `focusNonce` a canvas acted on (module-level so a freshly mounted canvas still honours a pending request). */
let lastFocus = 0;

/** Apply React Flow's select/deselect changes (click, Ctrl/⌘-click, Shift-drag box) to the store selection. */
function applySelectChanges(kind: 'components' | 'wires', changes: { id: string; selected: boolean }[]) {
  if (!changes.length) return;
  const st = useProject.getState();
  const sets = selectionSets(st.selection);
  for (const ch of changes) {
    if (ch.selected) sets[kind].add(ch.id);
    else sets[kind].delete(ch.id);
  }
  st.select(selectionOf(sets.components, sets.wires));
}

/** Fields React Flow owns while the user interacts; everything else is derived from the project. */
interface Local {
  measured?: { width?: number; height?: number };
  dragging?: boolean;
  /** Position while dragging, before it is committed to the project. */
  position?: XYPosition;
}

function Canvas({ view }: { view: CanvasView }) {
  const components = useProject((s) => s.project.components);
  const wires = useProject((s) => s.project.wires);
  const underlay = useProject((s) => s.project.underlay);
  const hv = useProject((s) => s.project.settings.hvThresholdV);
  const selection = useProject((s) => s.selection);
  const select = useProject((s) => s.select);
  const mutate = useProject((s) => s.mutate);
  const checkpoint = useProject((s) => s.checkpoint);
  const connect = useProject((s) => s.connect);
  const remove = useProject((s) => s.remove);
  const addFromPalette = useProject((s) => s.addFromPalette);
  const animate = useProject((s) => s.animate);
  const setViewport = useProject((s) => s.setViewport);
  const [savedViewport] = useState(() => useProject.getState().viewports[view]);
  const r = useSolution();
  const rf = useReactFlow();
  const schematic = view === 'schematic';

  const [local, setLocal] = useState<Record<string, Local>>({});
  const [menu, setMenu] = useState<{ x: number; y: number; entries: MenuEntry[] } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const dragging = useRef(false);
  const lastCommit = useRef(0);

  const selected = useMemo(() => selectionSets(selection), [selection]);
  const nodes: PvNode[] = useMemo(() => {
    return components.map((c) => {
      const l = local[c.id];
      const sel = selected.components.has(c.id);
      const hit = nodeCache.get(c);
      if (hit && hit.l === l && hit.sel === sel && hit.view === view) return hit.node;
      const node: PvNode = {
        id: c.id,
        type: schematic ? 'power' : 'pin',
        position: l?.position ?? (schematic ? c.schematic : toFlow(view as 'top' | 'side', c.physical)),
        data: { cid: c.id },
        selected: sel,
        dragging: l?.dragging,
        measured: l?.measured,
        origin: schematic ? [0, 0] : [0.5, 0.5],
        zIndex: c.kind === 'source' ? 2 : 1,
      };
      nodeCache.set(c, { l, sel, view, node });
      return node;
    });
  }, [components, local, selected, schematic, view]);
  const nodesRef = useRef(nodes);
  useLayoutEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  const edges: WireEdgeT[] = useMemo(
    () =>
      wires.map((w) => ({
        id: w.id,
        source: w.from,
        target: w.to,
        sourceHandle: 'out',
        targetHandle: 'in',
        type: 'wire',
        selected: selected.wires.has(w.id),
        data: { view },
        zIndex: 0,
      })),
    [wires, selected, view],
  );

  // ----- car view: markers keep a readable screen size; overlapping labels give way -----
  const zoom = useViewportStore((s) => Math.round(s.transform[2] * 40) / 40);
  const hidden = useMemo(() => {
    if (schematic) return NO_HIDDEN;
    return hiddenLabels(
      components.map((c) => {
        const pos = toFlow(view as 'top' | 'side', c.physical);
        return { id: c.id, x: pos.x, y: pos.y, size: pinSize(c), ...labelSize(c.name), priority: labelPriority(c, r, selected.components.has(c.id)) };
      }),
      zoom,
    );
  }, [schematic, components, view, r, selected, zoom]);

  // ----- pan to the selection when something asks for it (issue lists, parts list, "Show on canvas") -----
  const focusNonce = useProject((s) => s.focusNonce);
  const initialized = useNodesInitialized();
  useEffect(() => {
    if (!initialized || focusNonce === lastFocus) return;
    lastFocus = focusNonce;
    const { project: p, selection: sel } = useProject.getState();
    const ids = new Set<string>();
    const sets = selectionSets(sel);
    sets.components.forEach((id) => ids.add(id));
    const ws = sel?.type === 'connector' ? p.wires.filter((w) => w.via?.some((v) => v.connector === sel.id)) : p.wires.filter((w) => sets.wires.has(w.id));
    for (const w of ws) {
      ids.add(w.from);
      ids.add(w.to);
    }
    if (!ids.size) return;
    const current = rf.getViewport().zoom;
    void rf.fitView({ nodes: [...ids].map((id) => ({ id })), duration: 450, padding: 0.3, minZoom: 0.15, maxZoom: Math.max(current, schematic ? 1 : 0.6) });
  }, [focusNonce, initialized, rf, schematic]);

  /** Write positions into the project (no undo step: the gesture's checkpoint covers it). */
  const commitPositions = useCallback(
    (moved: { id: string; position: XYPosition }[], clearLocal: boolean) => {
      const byId = new Map(moved.map((n) => [n.id, n.position]));
      mutate(
        (d) => {
          for (const c of d.components) {
            const p = byId.get(c.id);
            if (!p) continue;
            if (schematic) c.schematic = { x: Math.round(p.x), y: Math.round(p.y) };
            else c.physical = fromFlow(view as 'top' | 'side', p, c.physical);
          }
        },
        { record: false },
      );
      if (clearLocal)
        setLocal((prev) => {
          const out = { ...prev };
          for (const id of byId.keys()) if (out[id]) out[id] = { measured: out[id].measured };
          return out;
        });
    },
    [mutate, schematic, view],
  );

  const onNodesChange: OnNodesChange<PvNode> = useCallback(
    (changes) => {
      applySelectChanges('components', changes.getByType('select'));
      const before = nodesRef.current;
      const after = changes.applyTo(before);
      const changed = after.filter((n, i) => n !== before[i]);
      if (!changed.length) return;
      setLocal((prev) => {
        const out = { ...prev };
        for (const n of changed) out[n.id] = { measured: n.measured, dragging: n.dragging, position: dragging.current || n.dragging ? n.position : prev[n.id]?.position };
        return out;
      });
      // Keyboard nudges move nodes without a drag gesture: commit them straight away.
      if (!dragging.current) {
        const nudged = changed.filter((n, i) => {
          const old = before.find((b) => b.id === n.id) ?? before[i];
          return old && (old.position.x !== n.position.x || old.position.y !== n.position.y);
        });
        if (nudged.length) {
          checkpoint();
          commitPositions(nudged, true);
        }
      }
    },
    [checkpoint, commitPositions],
  );

  const onEdgesChange: OnEdgesChange<WireEdgeT> = useCallback((changes) => applySelectChanges('wires', changes.getByType('select')), []);

  // ----- right-click menus -----
  const insertOnWire = useProject((s) => s.insertOnWire);
  const routeThrough = useProject((s) => s.routeThrough);
  const duplicate = useProject((s) => s.duplicate);

  const multiMenu = (x: number, y: number) => {
    const sel = selectionSets(useProject.getState().selection);
    const n = sel.components.size + sel.wires.size;
    setMenu({
      x,
      y,
      entries: [
        { heading: `${sel.components.size} parts · ${sel.wires.size} wires` },
        { label: `Delete ${n} items`, icon: <Trash2 size={14} />, danger: true, onSelect: () => remove({ components: [...sel.components], wires: [...sel.wires] }) },
      ],
    });
  };

  const onNodeContextMenu = (e: MouseEvent, id: string) => {
    e.preventDefault();
    const st = useProject.getState();
    if (st.selection?.type === 'multi' && st.selection.components.includes(id)) return multiMenu(e.clientX, e.clientY);
    select({ type: 'component', id });
    const c = componentById(st.project, id);
    const branch = downstream(st.project, id);
    setMenu({
      x: e.clientX,
      y: e.clientY,
      entries: [
        { heading: c?.name ?? '' },
        { label: 'Duplicate', icon: <Copy size={14} />, onSelect: () => duplicate(id) },
        {
          label: 'Select branch',
          hint: 'Select this part and everything it feeds, e.g. to change every wire gauge at once',
          icon: <GitBranch size={14} />,
          disabled: branch.size < 2,
          onSelect: () => {
            const p = useProject.getState().project;
            select(selectionOf(branch, p.wires.filter((w) => branch.has(w.from) && branch.has(w.to)).map((w) => w.id)));
          },
        },
        'separator',
        { label: 'Delete', icon: <Trash2 size={14} />, danger: true, onSelect: () => remove({ components: [id] }) },
      ],
    });
  };

  const onEdgeContextMenu = (e: MouseEvent, id: string) => {
    e.preventDefault();
    const st = useProject.getState();
    if (st.selection?.type === 'multi' && st.selection.wires.includes(id)) return multiMenu(e.clientX, e.clientY);
    select({ type: 'wire', id });
    const w = st.project.wires.find((x) => x.id === id);
    const through = new Set(w?.via?.map((v) => v.connector));
    const after = (cid: string | null) => cid && select({ type: 'wire', id });
    setMenu({
      x: e.clientX,
      y: e.clientY,
      entries: [
        { heading: 'Insert into this wire' },
        { label: 'Fuse', icon: <ZapOff size={14} />, hint: 'Split the wire with a fuse sized for its worst steady current', onSelect: () => insertOnWire(id, 'fuse') },
        { label: 'Splice', icon: <GitFork size={14} />, hint: 'Split the wire with a splice you can branch from', onSelect: () => insertOnWire(id, 'splice') },
        {
          label: 'Through connector',
          icon: <Plug size={14} />,
          items: [
            ...st.project.connectors
              .filter((c) => !through.has(c.id))
              .map((c) => ({ label: `${c.name}${c.partNumber ? ` · ${c.partNumber}` : ''}`, onSelect: () => after(routeThrough(id, c.id)) })),
            { label: 'New connector', icon: <Plus size={14} />, onSelect: () => after(routeThrough(id, null)) },
          ],
        },
        'separator',
        { label: 'Delete wire', icon: <Trash2 size={14} />, danger: true, onSelect: () => remove({ wires: [id] }) },
      ],
    });
  };

  const onDrop = useCallback(
    (e: DragEvent) => {
      const item = e.dataTransfer.getData(DND_MIME);
      if (!item) return;
      e.preventDefault();
      const pos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      if (schematic) addFromPalette(item, { schematic: { x: Math.round(pos.x - NODE_W / 2), y: Math.round(pos.y - NODE_H / 2) } });
      else addFromPalette(item, { physical: fromFlow(view as 'top' | 'side', pos, { x: 0, y: 0, z: 300 }) });
    },
    [rf, schematic, view, addFromPalette],
  );

  const isValidConnection = useCallback(
    (c: Connection | WireEdgeT) => {
      if (c.source === c.target) return false;
      const t = componentById(useProject.getState().project, c.target);
      return !!t && t.kind !== 'source';
    },
    [],
  );

  return (
    <HiddenLabels.Provider value={hidden}>
    <ReactFlow<PvNode, WireEdgeT>
      className={animate ? '' : 'no-anim'}
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      onNodeDragStart={() => {
        dragging.current = true;
        checkpoint();
      }}
      onNodeDrag={(_, __, moved) => {
        // Schematic positions don't affect the physics, so they commit on release only.
        if (schematic) return;
        const now = performance.now();
        if (now - lastCommit.current < PHYSICAL_COMMIT_MS) return;
        lastCommit.current = now;
        commitPositions(moved, false);
      }}
      onNodeDragStop={(_, __, moved) => {
        dragging.current = false;
        commitPositions(moved, true);
      }}
      onEdgesChange={onEdgesChange}
      onPaneClick={() => select(null)}
      onNodeContextMenu={(e, n) => onNodeContextMenu(e, n.id)}
      onEdgeContextMenu={(e, ed) => onEdgeContextMenu(e, ed.id)}
      onSelectionContextMenu={(e) => {
        e.preventDefault();
        multiMenu(e.clientX, e.clientY);
      }}
      onPaneContextMenu={(e) => e.preventDefault()}
      onMoveStart={closeMenu}
      onConnect={(c) => c.source && c.target && connect(c.source, c.target)}
      isValidConnection={isValidConnection}
      onDelete={({ nodes: ns, edges: es }) => remove({ components: ns.map((n) => n.id), wires: es.map((e) => e.id) })}
      deleteKeyCode={['Delete', 'Backspace']}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={onDrop}
      onMoveEnd={(_, vp) => setViewport(view, vp)}
      defaultViewport={savedViewport}
      snapToGrid={schematic}
      snapGrid={[8, 8]}
      minZoom={0.1}
      maxZoom={3}
      fitView={schematic && !savedViewport}
      fitViewOptions={{ padding: 0.08 }}
      onInit={(inst) => {
        if (schematic || savedViewport) return;
        const b = CAR_BOUNDS[view as 'top' | 'side'];
        inst.fitBounds({ x: b[0] * MM_TO_PX, y: b[1] * MM_TO_PX, width: (b[2] - b[0]) * MM_TO_PX, height: (b[3] - b[1]) * MM_TO_PX }, { padding: 0.04 });
      }}
      connectionRadius={28}
      elevateEdgesOnSelect
    >
      {schematic ? (
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.2} color="var(--grid)" />
      ) : (
        <CarUnderlay view={view as 'top' | 'side'} kind={underlay.kind} options={underlay.options} />
      )}
      <Controls position="bottom-left" showInteractive={false} />
      {schematic && (
        <MiniMap
          position="bottom-right"
          pannable
          zoomable
          maskColor="rgb(0 0 0 / 0.25)"
          nodeBorderRadius={8}
          nodeColor={(n) => {
            const nr = r.nodes[n.id];
            return nr ? domainColor(nr.nominalV, nr.ac, hv) : '#666';
          }}
          style={{ width: 170, height: 110 }}
        />
      )}
      <Panel position="bottom-center">
        <div className="flex items-center gap-2">
          <Legend />
          {schematic && (
            <button
              title="Re-flow the schematic as a power tree"
              onClick={() => {
                mutate((d) => {
                  const pos = autoLayout(d);
                  for (const c of d.components) c.schematic = pos[c.id] ?? c.schematic;
                });
                setTimeout(() => rf.fitView({ padding: 0.08, duration: 400 }), 50);
              }}
              className="flex h-[30px] items-center gap-1.5 rounded-lg border border-line bg-panel/85 px-3 text-[11.5px] font-medium whitespace-nowrap text-muted backdrop-blur hover:text-fg"
            >
              <Wand2 size={13} /> Auto-arrange
            </button>
          )}
        </div>
      </Panel>
      {!schematic && (
        <Panel position="top-right">
          <CarViewOptions hiddenCount={hidden.size} />
        </Panel>
      )}
      {components.length === 0 && (
        <Panel position="top-center">
          <div className="mt-24 flex items-center gap-2 rounded-xl border border-line bg-panel/90 px-4 py-3 text-muted shadow-xl">
            <MousePointerClick size={16} /> Drag components from the library, then drag from an output ● to an input ● to wire them.
          </div>
        </Panel>
      )}
      {menu && <ContextMenu {...menu} onClose={closeMenu} />}
    </ReactFlow>
    </HiddenLabels.Provider>
  );
}

function Legend() {
  const r = useSolution();
  const hv = useProject((s) => s.project.settings.hvThresholdV);
  const present = new Set<DomainClass>();
  for (const w of Object.values(r.wires)) {
    if (w.nominalV <= 0) continue;
    present.add(classifyDomain(w.nominalV, w.ac, hv));
  }
  if (!present.size) return null;
  return (
    <div className="flex items-center gap-3 rounded-lg border border-line bg-panel/85 px-2.5 py-1.5 text-[11px] whitespace-nowrap text-muted backdrop-blur">
      {[...present].map((d) => (
        <span key={d} className="flex items-center gap-1.5">
          <span className="h-[3px] w-4 rounded-full" style={{ background: DOMAIN_INFO[d].color }} />
          {DOMAIN_INFO[d].label}
        </span>
      ))}
      <span className="flex items-center gap-1.5">
        <span className="h-[3px] w-4 rounded-full border-t border-dashed border-faint" />
        Dead
      </span>
    </div>
  );
}

function CarViewOptions({ hiddenCount }: { hiddenCount: number }) {
  const underlay = useProject((s) => s.project.underlay);
  const routingFactor = useProject((s) => s.project.settings.routingFactor);
  const slackMm = useProject((s) => s.project.settings.slackMm);
  const mutate = useProject((s) => s.mutate);
  const showLabels = useProject((s) => s.showLabels);
  const setUi = useProject((s) => s.setUi);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-panel/90 p-3 backdrop-blur">
      {underlay.kind === 'fsae-car' && (
        <Toggle checked={underlay.options.aero ?? true} onChange={(v) => mutate((d) => void (d.underlay.options.aero = v))} label="Aero package" />
      )}
      <Toggle checked={showLabels} onChange={(v) => setUi({ showLabels: v })} label="Always show labels" />
      {showLabels && hiddenCount > 0 && (
        <div className="max-w-[190px] text-[11px] leading-snug text-muted">
          {hiddenCount} labels hidden where they would overlap. Zoom in or hover to see them.
        </div>
      )}
      <div className="max-w-[190px] text-[11px] leading-snug text-faint">
        Drag markers to their real location — wire lengths update from the routed distance (×{routingFactor} + {slackMm} mm).
      </div>
    </div>
  );
}

export function FlowCanvas({ view }: { view: CanvasView }) {
  return (
    <ReactFlowProvider key={view}>
      <Canvas view={view} />
    </ReactFlowProvider>
  );
}
