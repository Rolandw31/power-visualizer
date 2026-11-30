import { Handle, Position, useViewportStore, type Node, type NodeProps } from '@xyflow/react';
import { AlertTriangle, OctagonAlert } from 'lucide-react';
import { memo, useContext } from 'react';
import { packOcv } from '../model/battery';
import { domainColor } from '../model/domains';
import { iconFor } from '../model/library';
import type { Component, LoadLevel } from '../model/types';
import { isClosed, levelOf, sourceSoc } from '../solver/solve';
import { useComponent, useNodeResult, useProject, useSeverity } from '../store/useProject';
import { cx } from '../ui/cx';
import { fmtA, fmtV, fmtW } from '../ui/format';
import { Icon } from '../ui/Icon';
import { HiddenLabels, pinScale, pinSize } from './labels';

export type PvNode = Node<{ cid: string }, 'power' | 'pin'>;

const KIND_LABEL: Record<Component['kind'], string> = {
  source: 'Source',
  converter: 'Converter',
  inverter: 'Inverter',
  distribution: 'Distribution',
  protection: 'Protection',
  load: 'Load',
  motor: 'Motor',
};

function subtitle(c: Component): string {
  switch (c.kind) {
    case 'source':
      return `${c.params.series}s${c.params.parallel}p · ${c.params.cell.capacityAh * c.params.parallel} Ah`;
    case 'converter':
      return `${c.params.topology === 'linear' ? 'Linear' : 'DC-DC'} → ${c.params.vout} V · η ${Math.round(c.params.efficiency * 100)}%`;
    case 'inverter':
      return `η ${Math.round(c.params.efficiency * 100)}% · ${c.params.maxPowerKW} kW`;
    case 'motor':
      return `η ${Math.round(c.params.efficiency * 100)}% · ${c.params.peakKW} kW peak`;
    case 'distribution':
      return c.params.style.toUpperCase() === 'PDU' ? 'Power distribution unit' : c.params.style[0].toUpperCase() + c.params.style.slice(1);
    case 'protection':
      return `${c.params.style[0].toUpperCase() + c.params.style.slice(1)} · ${c.params.ratingA} A`;
    case 'load':
      return `${c.params.category[0].toUpperCase() + c.params.category.slice(1)} · ${c.params.model === 'power' ? `${c.params.nominal} W` : c.params.model === 'current' ? `${c.params.nominal} A` : `${c.params.nominal} Ω`}`;
  }
}

/** Everything a node card needs, each piece subscribed separately so a card only re-renders when its own data changes. */
function useNodeModel(cid: string) {
  const c = useComponent(cid);
  const n = useNodeResult(cid);
  const sev = useSeverity(cid);
  const mode = useProject((s) => s.modeId);
  const hv = useProject((s) => s.project.settings.hvThresholdV);
  return { c, n, sev, mode, hv };
}

const LEVELS: LoadLevel[] = ['off', 'nominal', 'peak'];
function levelLabel(l: LoadLevel, c: Component) {
  if (typeof l === 'object') return c.kind === 'motor' ? `${l.custom} kW` : 'custom';
  return l === 'nominal' ? 'nom' : l;
}

export const PowerNode = memo(function PowerNode({ data, selected }: NodeProps<PvNode>) {
  const { c, n, sev, mode, hv } = useNodeModel(data.cid);
  const updateComponent = useProject((s) => s.updateComponent);
  const far = useViewportStore((s) => s.transform[2] < 0.6);
  if (!c || !n) return null;
  const color = domainColor(n.nominalV, n.ac, hv);
  const live = n.powered;
  const hasIn = c.kind !== 'source';
  const hasOut = c.kind !== 'load' && c.kind !== 'motor';
  const closed = isClosed(c, mode);
  const level = c.kind === 'load' || c.kind === 'motor' ? levelOf(c, mode) : null;

  let v = n.vin;
  let i = n.iin;
  let p = n.pin;
  if (c.kind === 'source') {
    v = n.vout;
    p = n.vout * n.iin;
  }
  if (c.kind === 'load') p = n.loss;

  const chipCls = 'nodrag shrink-0 rounded-md px-1.5 py-[1px] text-[10px] font-semibold tracking-wide uppercase';
  const chip =
    c.kind === 'protection' ? (
      <button
        className={cx(chipCls, closed ? 'bg-ok/15 text-ok' : 'bg-err/15 text-err')}
        title="Toggle for this mode"
        onClick={(e) => {
          e.stopPropagation();
          updateComponent(c.id, (d) => void (d.modes[mode] = { ...d.modes[mode], closed: !closed }));
        }}
      >
        {closed ? 'Closed' : 'Open'}
      </button>
    ) : level != null ? (
      <button
        className={cx(chipCls, level === 'off' ? 'bg-faint/15 text-faint' : level === 'peak' ? 'bg-err/15 text-err' : 'bg-accent/15 text-accent')}
        title="Click to cycle off → nominal → peak for this mode"
        onClick={(e) => {
          e.stopPropagation();
          const idx = typeof level === 'object' ? -1 : LEVELS.indexOf(level);
          updateComponent(c.id, (d) => void (d.modes[mode] = { ...d.modes[mode], level: LEVELS[(idx + 1) % LEVELS.length] }));
        }}
      >
        {levelLabel(level, c)}
      </button>
    ) : c.kind === 'source' ? (
      <SocBar c={c} />
    ) : null;

  return (
    <div
      className={cx(
        'group relative h-[76px] w-[236px] rounded-xl border bg-[var(--node-bg)] transition-[border-color,opacity,box-shadow]',
        selected ? 'border-accent ring-2 ring-accent/30' : 'border-line hover:border-line-strong',
        !live && c.kind !== 'source' && 'opacity-55',
        sev === 'error' && 'pulse-err',
      )}
      style={{ boxShadow: 'var(--node-shadow)' }}
      title={`${c.name} · ${c.subsystem ?? KIND_LABEL[c.kind]}`}
    >
      <div className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r" style={{ background: live ? color : 'var(--faint)' }} />
      {hasIn && <Handle type="target" position={Position.Left} id="in" style={{ borderColor: live ? color : undefined }} />}
      {hasOut && <Handle type="source" position={Position.Right} id="out" style={{ borderColor: n.outputLive ? color : undefined }} />}

      {far ? (
        <div className="flex h-full flex-col justify-center px-4">
          <div className="truncate text-[21px] leading-tight font-bold">{c.name}</div>
          <div className="tabular truncate font-mono text-[19px] leading-tight font-semibold" style={{ color: live ? color : 'var(--faint)' }}>
            {live ? fmtW(p) : 'off'}
          </div>
        </div>
      ) : (
        <>
          <div className="flex h-[44px] items-center gap-2.5 px-3">
            <div
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
              style={{ background: `color-mix(in srgb, ${live ? color : 'var(--faint)'} 16%, transparent)`, color: live ? color : 'var(--faint)' }}
            >
              <Icon name={iconFor(c)} size={15} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] leading-tight font-semibold">{c.name}</div>
              <div className="truncate text-[11px] leading-tight text-faint">{subtitle(c)}</div>
            </div>
            {sev === 'error' && <OctagonAlert size={15} className="shrink-0 text-err" />}
            {sev === 'warning' && <AlertTriangle size={15} className="shrink-0 text-warn" />}
            {chip}
          </div>
          <div className="tabular grid h-[30px] grid-cols-3 items-center gap-1 border-t border-line px-3 font-mono text-[11.5px]">
            <span title="Voltage">{live || c.kind === 'source' ? fmtV(v) : '—'}</span>
            <span className="text-center" title={n.ac && c.kind === 'motor' ? 'RMS phase current' : 'Current'}>
              {live ? fmtA(i) : '—'}
            </span>
            <span
              className="text-right font-semibold"
              title={c.kind === 'motor' ? `Electrical in · ${fmtW(n.mechW ?? 0)} shaft` : 'Power'}
              style={{ color: live && Math.abs(p) > 0 ? color : undefined }}
            >
              {live ? fmtW(p) : '—'}
            </span>
          </div>
        </>
      )}
    </div>
  );
});

function SocBar({ c }: { c: Extract<Component, { kind: 'source' }> }) {
  const socOverride = useProject((s) => s.socOverride);
  const soc = sourceSoc(c, { socOverride });
  return (
    <div className="flex items-center gap-1.5" title={`SoC ${Math.round(soc * 100)}% · OCV ${fmtV(packOcv(c.params, soc))}`}>
      <div className="h-1.5 w-12 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-ok" style={{ width: `${soc * 100}%` }} />
      </div>
      <span className="tabular font-mono text-[10.5px] text-muted">{Math.round(soc * 100)}%</span>
    </div>
  );
}

/** Compact marker used on the vehicle underlay. Node box = the dot, so it is centred on the physical location. */
export const PinNode = memo(function PinNode({ data, selected }: NodeProps<PvNode>) {
  const { c, n, sev, hv } = useNodeModel(data.cid);
  const showLabels = useProject((s) => s.showLabels);
  const crowded = useContext(HiddenLabels).has(data.cid);
  // Counter-scale when zoomed out so markers and labels stay readable (see labels.ts).
  const k = useViewportStore((s) => Math.round(pinScale(s.transform[2]) * 20) / 20);
  if (!c || !n) return null;
  const color = domainColor(n.nominalV, n.ac, hv);
  const live = n.powered || c.kind === 'source';
  const size = pinSize(c);
  const p = c.kind === 'source' ? n.vout * n.iin : c.kind === 'load' ? n.loss : n.pin;
  return (
    <div className="group relative hover:z-10" style={{ width: size, height: size, transform: k !== 1 ? `scale(${k})` : undefined }}>
      <Handle type="target" position={Position.Left} id="in" className="!top-0 !left-0 !h-full !w-full !translate-none !rounded-full !border-0 !opacity-0" />
      <div
        className={cx('flex h-full w-full items-center justify-center rounded-full border-2 transition-transform group-hover:scale-110', sev === 'error' && 'pulse-err')}
        style={{
          background: live ? `color-mix(in srgb, ${color} 30%, var(--node-bg))` : 'var(--node-bg)',
          borderColor: selected ? 'var(--accent)' : live ? color : 'var(--faint)',
          boxShadow: selected ? '0 0 0 4px rgb(91 157 255 / 0.3)' : undefined,
        }}
      >
        {size >= 18 && <Icon name={iconFor(c)} size={size - 8} className="text-fg" strokeWidth={2.2} />}
      </div>
      {c.kind !== 'load' && c.kind !== 'motor' && (
        <Handle
          type="source"
          position={Position.Right}
          id="out"
          className="!-right-3 !h-2.5 !w-2.5 opacity-0 transition-opacity group-hover:opacity-100"
          style={{ borderColor: color }}
        />
      )}
      <div
        className={cx(
          'pointer-events-none absolute top-1/2 left-full ml-2 -translate-y-1/2 rounded-md border px-1.5 py-0.5 whitespace-nowrap backdrop-blur-sm transition-opacity',
          selected ? 'border-accent bg-panel/95' : 'border-line bg-panel/80',
          (!showLabels || crowded) && !selected && 'opacity-0 group-hover:opacity-100',
        )}
      >
        <div className="flex items-center gap-1 text-[11px] leading-tight font-semibold">
          {c.name}
          {sev === 'warning' && <AlertTriangle size={11} className="text-warn" />}
          {sev === 'error' && <OctagonAlert size={11} className="text-err" />}
        </div>
        <div className="tabular font-mono text-[10px] leading-tight text-muted">
          {live ? `${fmtW(p)} · ${fmtA(n.iin)}` : 'unpowered'}
          {selected && ` · ${c.physical.x}, ${c.physical.y}, ${c.physical.z} mm`}
        </div>
      </div>
    </div>
  );
});

