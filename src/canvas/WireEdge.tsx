import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, useInternalNode, type Edge, type EdgeProps } from '@xyflow/react';
import { memo, useState } from 'react';
import { domainColor } from '../model/domains';
import { solveCached, useProject } from '../store/useProject';
import { cx } from '../ui/controls';
import { fmtA, fmtW } from '../ui/format';

export type WireEdgeT = Edge<{ view: 'schematic' | 'top' | 'side' }, 'wire'>;

/** Stroke width grows with log(current) so 50 mA and 170 A wires are both readable. */
export function widthFor(i: number) {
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
  const project = useProject((s) => s.project);
  const showLabels = useProject((s) => s.showLabels);
  const animate = useProject((s) => s.animate);
  const r = solveCached(project).wires[id];
  const w = project.wires.find((x) => x.id === id);
  const sN = useInternalNode(source);
  const tN = useInternalNode(target);
  const [hover, setHover] = useState(false);
  if (!r || !w) return null;

  const view = data?.view ?? 'schematic';
  let path: string;
  let lx: number;
  let ly: number;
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
  } else if (view === 'schematic') {
    [path, lx, ly] = getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, borderRadius: 12, offset: 22 });
  } else {
    const a = centre(sN);
    const b = centre(tN);
    path = `M${a.x},${a.y} L${b.x},${b.y}`;
    lx = (a.x + b.x) / 2;
    ly = (a.y + b.y) / 2;
  }

  const signal = w.kind === 'signal';
  const color = signal ? 'var(--faint)' : domainColor(r.nominalV, r.ac, project.settings.hvThresholdV);
  const I = r.current;
  const live = r.live && !r.ignored;
  const width = signal ? 1.2 : widthFor(live ? I : 0);
  const flowing = live && Math.abs(I) > 1e-4;
  const dur = Math.max(0.25, 2.4 / Math.log10(3 + Math.abs(I) * 20));
  const sev = r.utilization > 1 || (w.protectionA != null && Math.abs(I) > w.protectionA) ? 'err' : r.utilization > 0.8 || (!r.ac && r.dropPct > project.settings.maxDropPct) ? 'warn' : null;

  const showLabel = selected || hover || showLabels;

  return (
    <>
      <g onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} style={{ color }}>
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

export const edgeTypes = { wire: WireEdge };
