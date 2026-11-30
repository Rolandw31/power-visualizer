import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type OnNodesChange,
} from '@xyflow/react';
import { MousePointerClick, Wand2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { classifyDomain, DOMAIN_INFO, domainColor, type DomainClass } from '../model/domains';
import { autoLayout, NODE_H, NODE_W } from '../model/layout';
import { solveCached, useProject } from '../store/useProject';
import { Toggle } from '../ui/controls';
import { CarUnderlay } from './CarUnderlay';
import { fromFlow, MM_TO_PX, toFlow } from './geometry';
import type { PvNode } from './nodes';
import { edgeTypes, nodeTypes } from './registry';
import type { WireEdgeT } from './WireEdge';

/** Flow-space bounds (mm, screen orientation) that frame the whole car outline. */
const CAR_BOUNDS = { top: [-720, -820, 2700, 820], side: [-720, -1250, 2700, 40] } as const;

export type CanvasView = 'schematic' | 'top' | 'side';
export const DND_MIME = 'application/x-power-visualizer-item';

function Canvas({ view }: { view: CanvasView }) {
  const project = useProject((s) => s.project);
  const selection = useProject((s) => s.selection);
  const select = useProject((s) => s.select);
  const mutate = useProject((s) => s.mutate);
  const checkpoint = useProject((s) => s.checkpoint);
  const connect = useProject((s) => s.connect);
  const remove = useProject((s) => s.remove);
  const addFromPalette = useProject((s) => s.addFromPalette);
  const animate = useProject((s) => s.animate);
  const rf = useReactFlow();
  const schematic = view === 'schematic';

  const [nodes, setNodes] = useState<PvNode[]>([]);
  const prevRef = useRef(new Map<string, PvNode>());

  // Rebuild React Flow nodes from the project, keeping RF-owned fields (measured, dragging).
  useEffect(() => {
    const prev = prevRef.current;
    const next: PvNode[] = project.components.map((c) => {
      const old = prev.get(c.id);
      const position = schematic ? c.schematic : toFlow(view, c.physical);
      return {
        ...(old ?? {}),
        id: c.id,
        type: schematic ? 'power' : 'pin',
        position,
        data: old?.data.cid === c.id ? old.data : { cid: c.id },
        selected: old?.selected ?? (selection?.type === 'component' && selection.id === c.id),
        origin: schematic ? [0, 0] : [0.5, 0.5],
        zIndex: c.kind === 'source' ? 2 : 1,
      } as PvNode;
    });
    setNodes(next);
  }, [project.components, schematic, view]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    prevRef.current = new Map(nodes.map((n) => [n.id, n]));
  }, [nodes]);

  // Reflect external selection (inspector, issue list) on the canvas.
  useEffect(() => {
    setNodes((ns) =>
      ns.map((n) => {
        const sel = selection?.type === 'component' && selection.id === n.id;
        return n.selected === sel ? n : { ...n, selected: sel };
      }),
    );
  }, [selection]);

  const edges: WireEdgeT[] = useMemo(
    () =>
      project.wires.map((w) => ({
        id: w.id,
        source: w.from,
        target: w.to,
        sourceHandle: 'out',
        targetHandle: 'in',
        type: 'wire',
        selected: selection?.type === 'wire' && selection.id === w.id,
        data: { view },
        zIndex: 0,
      })),
    [project.wires, selection, view],
  );

  const onNodesChange: OnNodesChange<PvNode> = useCallback((changes) => setNodes((ns) => changes.applyTo(ns)), []);

  const commitPositions = useCallback(
    (moved: PvNode[]) => {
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
    },
    [mutate, schematic, view],
  );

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
      const t = project.components.find((x) => x.id === c.target);
      return !!t && t.kind !== 'source';
    },
    [project.components],
  );

  const r = solveCached(project);

  return (
    <ReactFlow<PvNode, WireEdgeT>
      className={animate ? '' : 'no-anim'}
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      onNodeDragStart={() => checkpoint()}
      onNodeDrag={(_, __, moved) => commitPositions(moved)}
      onNodeDragStop={(_, __, moved) => commitPositions(moved)}
      onNodeClick={(_, n) => select({ type: 'component', id: n.id })}
      onEdgeClick={(_, e) => select({ type: 'wire', id: e.id })}
      onPaneClick={() => select(null)}
      onConnect={(c) => c.source && c.target && connect(c.source, c.target)}
      isValidConnection={isValidConnection}
      onDelete={({ nodes: ns, edges: es }) => remove({ components: ns.map((n) => n.id), wires: es.map((e) => e.id) })}
      deleteKeyCode={['Delete', 'Backspace']}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={onDrop}
      snapToGrid={schematic}
      snapGrid={[8, 8]}
      minZoom={0.1}
      maxZoom={3}
      fitView={schematic}
      fitViewOptions={{ padding: 0.08 }}
      onInit={(inst) => {
        if (schematic) return;
        const b = CAR_BOUNDS[view as 'top' | 'side'];
        inst.fitBounds({ x: b[0] * MM_TO_PX, y: b[1] * MM_TO_PX, width: (b[2] - b[0]) * MM_TO_PX, height: (b[3] - b[1]) * MM_TO_PX }, { padding: 0.04 });
      }}
      connectionRadius={28}
      elevateEdgesOnSelect
    >
      {schematic ? (
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.2} color="var(--grid)" />
      ) : (
        <CarUnderlay view={view as 'top' | 'side'} kind={project.underlay.kind} options={project.underlay.options} />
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
            return nr ? domainColor(nr.nominalV, nr.ac, project.settings.hvThresholdV) : '#666';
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
          <CarViewOptions />
        </Panel>
      )}
      {project.components.length === 0 && (
        <Panel position="top-center">
          <div className="mt-24 flex items-center gap-2 rounded-xl border border-line bg-panel/90 px-4 py-3 text-muted shadow-xl">
            <MousePointerClick size={16} /> Drag components from the library, then drag from an output ● to an input ● to wire them.
          </div>
        </Panel>
      )}
    </ReactFlow>
  );
}

function Legend() {
  const project = useProject((s) => s.project);
  const r = solveCached(project);
  const present = new Set<DomainClass>();
  for (const w of Object.values(r.wires)) {
    if (w.nominalV <= 0) continue;
    present.add(classifyDomain(w.nominalV, w.ac, project.settings.hvThresholdV));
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

function CarViewOptions() {
  const project = useProject((s) => s.project);
  const mutate = useProject((s) => s.mutate);
  const showLabels = useProject((s) => s.showLabels);
  const setUi = useProject((s) => s.setUi);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-panel/90 p-3 backdrop-blur">
      {project.underlay.kind === 'fsae-car' && (
        <Toggle checked={project.underlay.options.aero ?? true} onChange={(v) => mutate((d) => void (d.underlay.options.aero = v))} label="Aero package" />
      )}
      <Toggle checked={showLabels} onChange={(v) => setUi({ showLabels: v })} label="Always show labels" />
      <div className="max-w-[190px] text-[11px] leading-snug text-faint">
        Drag markers to their real location — wire lengths update from the routed distance (×{project.settings.routingFactor} + {project.settings.slackMm} mm).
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
