import { sankey, sankeyLinkHorizontal, type SankeyLink, type SankeyNode } from 'd3-sankey';
import { useEffect, useMemo, useRef, useState } from 'react';
import { domainColor } from '../model/domains';
import { useProject, useSolution } from '../store/useProject';
import { Segmented } from '../ui/controls';
import { fmtW } from '../ui/format';

interface N {
  id: string;
  name: string;
  color: string;
  kind: 'component' | 'loss' | 'useful';
}
interface L {
  source: string;
  target: string;
  value: number;
  color: string;
}

const LOSS_COLOR = '#f87171';

export function SankeyView() {
  const project = useProject((s) => s.project);
  const select = useProject((s) => s.select);
  const r = useSolution();
  const modeId = useProject((s) => s.modeId);
  const sources = project.components.filter((c) => c.kind === 'source');
  const [srcId, setSrcId] = useState(sources[0]?.id ?? '');
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 900, h: 600 });

  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  const graph = useMemo(() => {
    const hv = project.settings.hvThresholdV;
    const comps = new Map(project.components.map((c) => [c.id, c]));
    const nodes = new Map<string, N>();
    const links: L[] = [];
    const tree = project.wires.filter((w) => !r.wires[w.id]?.ignored && r.wires[w.id]?.live && w.kind === 'power');
    const kids = new Map<string, typeof tree>();
    for (const w of tree) kids.set(w.from, [...(kids.get(w.from) ?? []), w]);
    const colorOf = (id: string) => {
      const n = r.nodes[id];
      return n ? domainColor(n.nominalV, n.ac, hv) : '#888';
    };
    const add = (id: string, name: string, color: string, kind: N['kind'] = 'component') => {
      if (!nodes.has(id)) nodes.set(id, { id, name, color, kind });
    };
    const loss = (from: string, key: string, label: string, value: number) => {
      if (value <= 1e-3) return;
      add(key, label, LOSS_COLOR, 'loss');
      links.push({ source: from, target: key, value, color: LOSS_COLOR });
    };
    const src = comps.get(srcId);
    if (!src) return { nodes: [], links: [] };
    add(src.id, src.name, colorOf(src.id));
    loss(src.id, '__cell', 'Cell heating', r.sources[src.id]?.internalLoss ?? 0);
    const visit = (id: string) => {
      const c = comps.get(id)!;
      const n = r.nodes[id];
      if (c.kind === 'converter' || c.kind === 'inverter') loss(id, '__conv', 'Conversion loss', n.loss);
      if (c.kind === 'distribution' || c.kind === 'protection') loss(id, '__contact', 'Contacts & fuses', n.loss);
      if (c.kind === 'motor') {
        const mech = Math.abs(n.mechW ?? 0);
        if (mech > 0) {
          add('__shaft', 'Shaft power', '#e7eaf0', 'useful');
          links.push({ source: id, target: '__shaft', value: mech, color: colorOf(id) });
        }
        loss(id, '__motor', 'Motor loss', Math.abs(n.pin) - mech);
      }
      for (const w of kids.get(id) ?? []) {
        const wr = r.wires[w.id];
        const child = comps.get(w.to)!;
        const recv = Math.abs(wr.power) - wr.loss;
        if (recv > 1e-3) {
          add(child.id, child.name, colorOf(child.id));
          links.push({ source: id, target: child.id, value: recv, color: colorOf(id) });
          visit(child.id);
        }
        loss(id, '__wire', 'Wire loss', wr.loss);
      }
    };
    visit(src.id);
    return { nodes: [...nodes.values()], links };
  }, [project, r, srcId]);

  const layout = useMemo(() => {
    if (!graph.links.length) return null;
    const gen = sankey<N, L>()
      .nodeId((d) => d.id)
      .nodeWidth(12)
      .nodePadding(Math.max(6, Math.min(16, size.h / (graph.nodes.length + 4))))
      .extent([
        [16, 16],
        [Math.max(200, size.w - 190), Math.max(200, size.h - 16)],
      ]);
    try {
      return gen({ nodes: graph.nodes.map((n) => ({ ...n })), links: graph.links.map((l) => ({ ...l })) });
    } catch {
      return null;
    }
  }, [graph, size]);

  const total = r.sources[srcId]?.power ?? 0;
  const mode = project.modes.find((m) => m.id === modeId);

  return (
    <div className="flex h-full flex-col bg-canvas">
      <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
        <div className="text-[13px] font-semibold">Power flow</div>
        <Segmented value={srcId} options={sources.map((s) => ({ value: s.id, label: s.name }))} onChange={setSrcId} size="sm" />
        <div className="ml-auto text-[12px] text-muted">
          {mode?.name} · <span className="tabular font-mono text-fg">{fmtW(total)}</span> from source
          {total < 0 && ' (regenerating — magnitudes shown)'}
        </div>
      </div>
      <div ref={box} className="relative min-h-0 flex-1">
        {!layout ? (
          <div className="flex h-full items-center justify-center text-muted">No power is flowing from this source in the current mode.</div>
        ) : (
          <svg width={size.w} height={size.h} className="absolute inset-0">
            <g fill="none">
              {layout.links.map((l, i) => (
                <path
                  key={i}
                  d={sankeyLinkHorizontal()(l as SankeyLink<N, L>) ?? ''}
                  stroke={(l as L).color}
                  strokeOpacity={(l.target as SankeyNode<N, L>).kind === 'loss' ? 0.35 : 0.28}
                  strokeWidth={Math.max(1, l.width ?? 1)}
                >
                  <title>
                    {(l.source as SankeyNode<N, L>).name} → {(l.target as SankeyNode<N, L>).name}: {fmtW(l.value)}
                  </title>
                </path>
              ))}
            </g>
            {layout.nodes.map((n) => {
              const h = Math.max(2, (n.y1 ?? 0) - (n.y0 ?? 0));
              return (
                <g key={n.id} className={n.kind === 'component' ? 'cursor-pointer' : undefined} onClick={() => n.kind === 'component' && select({ type: 'component', id: n.id })}>
                  <rect x={n.x0} y={n.y0} width={(n.x1 ?? 0) - (n.x0 ?? 0)} height={h} rx={3} fill={n.color} />
                  <text x={(n.x1 ?? 0) + 6} y={(n.y0 ?? 0) + h / 2} dominantBaseline="middle" fontSize={11.5} fill="var(--fg)">
                    {n.name}
                    <tspan fill="var(--muted)" fontFamily="var(--font-mono)" fontSize={10.5}>
                      {'  '}
                      {fmtW(n.value ?? 0)}
                    </tspan>
                  </text>
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </div>
  );
}
