import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, useInternalNode, type Edge, type EdgeProps } from '@xyflow/react';
import { Plug } from 'lucide-react';
import { memo, useState } from 'react';
import { domainColor } from '../model/domains';
import { useProject, useWire, useWireResult, wireById } from '../store/useProject';
import { cx } from '../ui/cx';
import { fmtA, fmtW } from '../ui/format';

export type WireEdgeT = Edge<{ view: 'schematic' | 'top' | 'side' }, 'wire'>;

/** Stroke width grows with log(current) so 50 mA and 170 A wires are both readable. */
function widthFor(i: number) {
  return Math.min(9, 1.5 + 1.7 * Math.log10(1 + Math.abs(i) * 4));
}

function centre(n: ReturnType<typeof useInternalNode>) {
  if (!n) return { x: 0, y: 0 };
  return {
    x: n.internals.positionAbsolute.x + (n.measured.width ?? 0) / 2,
    y: n.internals.positionAbsolute.y + (n.measured.height ?? 0) / 2,
  };
}

export const WireEdge = memo(function WireEdge(props: EdgeProps<WireEdgeT>) {
  const { id, source, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, data } = props;
  const hv = useProject((s) => s.project.settings.hvThresholdV);
  const maxDropPct = useProject((s) => s.project.settings.maxDropPct);
  const showLabels = useProject((s) => s.showLabels);
  const animate = useProject((s) => s.animate);
  const r = useWireResult(id);
  const connectors = useProject((s) => s.project.connectors);
  /** This wire passes through the selected connector. */
  const viaSelected = useProject((s) => {
    const sel = s.selection;
    return sel?.type === 'connector' && !!wireById(s.project, id)?.via?.some((v) => v.connector === sel.id);
  });
  const w = useWire(id);
  const sN = useInternalNode(source);
  const tN = useInternalNode(target);
  const [hover, setHover] = useState(false);
  if (!r || !w) return null;

  const view = data?.view ?? 'schematic';
  let path: string;
  let lx: number;
  let ly: number;
  /** Where the connector chips sit, and whether they hang left of that point or centre on it. */
  let chip: { x: number; y: number; alignRight: boolean };
  if (view === 'schematic' && targetX > sourceX + 40) {
    // Harness-style routing: out of the source, down a vertical bus shared by all
    // siblings, then straight into the target.
    const bus = sourceX + 22;
    const dy = targetY - sourceY;
    const rad = Math.min(10, Math.abs(dy) / 2, (targetX - bus) / 2);
    const sgn = Math.sign(dy);
    path =
      Math.abs(dy) < 1
        ? `M${sourceX},${sourceY} L${targetX},${targetY}`
        : `M${sourceX},${sourceY} L${bus - rad},${sourceY} Q${bus},${sourceY} ${bus},${sourceY + sgn * rad} L${bus},${targetY - sgn * rad} Q${bus},${targetY} ${bus + rad},${targetY} L${targetX},${targetY}`;
    lx = (bus + targetX) / 2;
    ly = targetY;
    chip = { x: targetX - 6, y: targetY - 10, alignRight: true };
  } else if (view === 'schematic') {
    [path, lx, ly] = getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, borderRadius: 12, offset: 22 });
    chip = { x: lx, y: ly - 16, alignRight: false };
  } else {
    // Car views: run along the car's length first, then across/up — the same Manhattan
    // route the auto wire length is estimated from — so shared runs read as a trunk.
    const a = centre(sN);
    const b = centre(tN);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const rad = Math.min(14, Math.abs(dx) / 2, Math.abs(dy) / 2);
    path =
      Math.abs(dx) < 1 || Math.abs(dy) < 1
        ? `M${a.x},${a.y} L${b.x},${b.y}`
        : `M${a.x},${a.y} L${b.x - Math.sign(dx) * rad},${a.y} Q${b.x},${a.y} ${b.x},${a.y + Math.sign(dy) * rad} L${b.x},${b.y}`;
    lx = b.x;
    ly = (a.y + b.y) / 2;
    if (Math.abs(dy) < 1) lx = (a.x + b.x) / 2;
    chip = { x: (a.x + b.x) / 2, y: a.y - 12, alignRight: false };
  }

  const signal = w.kind === 'signal';
  const color = signal ? 'var(--faint)' : domainColor(r.nominalV, r.ac, hv);
  const I = r.current;
  const live = r.live && !r.ignored;
  const width = signal ? 1.2 : widthFor(live ? I : 0);
  const flowing = live && Math.abs(I) > 1e-4;
  const dur = Math.max(0.25, 2.4 / Math.log10(3 + Math.abs(I) * 20));
  const sev = r.utilization > 1 || (w.protectionA != null && Math.abs(I) > w.protectionA) ? 'err' : r.utilization > 0.8 || (!r.ac && r.dropPct > maxDropPct) ? 'warn' : null;

  // Car views are too dense for every wire label: there they show on hover/selection only.
  const showLabel = selected || hover || (showLabels && view === 'schematic');

  return (
    <>
      <g onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} style={{ color }}>
        {viaSelected && (
          <path d={path} fill="none" stroke="var(--color-accent)" strokeOpacity={0.45} strokeWidth={width + 9} strokeLinecap="round" />
        )}
        {sev && (
          <path
            d={path}
            fill="none"
            stroke={sev === 'err' ? 'var(--color-err)' : 'var(--color-warn)'}
            strokeOpacity={0.35}
            strokeWidth={width + 7}
            strokeLinecap="round"
          />
        )}
        <BaseEdge
          id={id}
          path={path}
          className="wire-base"
          interactionWidth={18}
          style={{
            stroke: live || signal ? color : 'var(--faint)',
            strokeWidth: selected ? width + 1.5 : width,
            strokeOpacity: live ? 1 : 0.45,
            strokeDasharray: signal || !live ? '5 5' : r.ignored ? '2 4' : undefined,
            strokeLinecap: 'round',
          }}
        />
        {flowing && animate && (
          <path
            d={path}
            fill="none"
            className="wire-flow"
            pointerEvents="none"
            stroke={`color-mix(in srgb, ${color} 35%, white)`}
            strokeWidth={Math.max(1.4, width * 0.5)}
            strokeOpacity={0.9}
            style={{ ['--flow-dur' as string]: `${dur}s`, ['--flow-dir' as string]: I < 0 ? 'reverse' : 'normal' }}
          />
        )}
      </g>
      {!!w.via?.length && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan absolute flex gap-0.5"
            style={{ transform: `translate(${chip.alignRight ? '-100%' : '-50%'}, -50%) translate(${chip.x}px, ${chip.y}px)`, zIndex: 999, pointerEvents: 'all' }}
          >
            {w.via.map((v) => {
              const c = connectors.find((x) => x.id === v.connector);
              return (
                <button
                  key={v.connector}
                  title={`${c?.name ?? '?'}${c?.partNumber ? ` · ${c.partNumber}` : ''}${v.pins.length ? ` · pin ${v.pins.join(', ')}` : ''}
Click to inspect the connector`}
                  onClick={(e) => {
                    e.stopPropagation();
                    useProject.getState().select({ type: 'connector', id: v.connector });
                  }}
                  className="flex items-center gap-0.5 rounded border border-line-strong bg-panel px-1 font-mono text-[9.5px] leading-[14px] text-muted hover:border-accent hover:text-fg"
                >
                  <Plug size={9} />
                  {c?.name ?? '?'}
                  {v.pins.length > 0 && <span className="text-faint">:{v.pins.join(',')}</span>}
                </button>
              );
            })}
          </div>
        </EdgeLabelRenderer>
      )}
      {showLabel && !signal && (
        <EdgeLabelRenderer>
          <div
            className={cx(
              'nodrag nopan pointer-events-none absolute rounded-md border px-1.5 py-0.5 font-mono text-[10.5px] whitespace-nowrap shadow-lg',
              selected ? 'border-accent bg-panel' : 'border-line bg-panel/95',
            )}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, zIndex: 1000 }}
          >
            {live ? (
              <span className="tabular">
                <b style={{ color }}>{fmtA(I)}</b>
                <span className="text-muted"> · {w.gauge.replace('AWG ', '')}{w.gauge.startsWith('AWG') ? ' AWG' : ''}</span>
                {!r.ac && <span className="text-muted"> · Δ{r.dropPct.toFixed(2)}%</span>}
                {r.loss > 0.05 && <span className="text-muted"> · {fmtW(r.loss)}</span>}
              </span>
            ) : (
              <span className="text-faint">{r.ignored ? 'not solved' : 'dead'} · {w.gauge}</span>
            )}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});

