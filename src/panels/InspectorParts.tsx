import { AlertTriangle, Info, LocateFixed, OctagonAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { GAUGES } from '../model/wire';
import type { Issue } from '../solver/solve';
import { issueSelection, useProject, type Selection } from '../store/useProject';
import { Button } from '../ui/controls';
import { cx } from '../ui/cx';

export function Header({ icon, color, title, sub, actions }: { icon: ReactNode; color: string; title: ReactNode; sub: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex items-start gap-3 border-b border-line px-4 py-3.5">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl" style={{ background: `color-mix(in srgb, ${color} 18%, transparent)`, color }}>
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        {title}
        <div className="mt-0.5 truncate text-[11.5px] text-muted">{sub}</div>
      </div>
      <div className="flex gap-0.5">{actions}</div>
    </div>
  );
}

/** Clickable list of checks; clicking one selects its target and pans the canvas to it. */
export function IssueList({ issues, empty }: { issues: Issue[]; empty?: string }) {
  const focus = useProject((s) => s.focus);
  if (!issues.length) return empty ? <div className="text-[12px] text-ok">{empty}</div> : null;
  return (
    <div className="flex flex-col gap-1.5">
      {issues.map((i, k) => (
        <button
          key={k}
          onClick={() => {
            const sel = issueSelection(i);
            if (sel) focus(sel);
          }}
          className={cx(
            'flex gap-2 rounded-lg border px-2.5 py-2 text-left text-[12px] leading-snug transition-colors',
            i.severity === 'error' ? 'border-err/30 bg-err/8 hover:bg-err/15' : i.severity === 'warning' ? 'border-warn/30 bg-warn/8 hover:bg-warn/15' : 'border-line bg-panel-2 hover:bg-raised',
          )}
        >
          {i.severity === 'error' ? (
            <OctagonAlert size={14} className="mt-px shrink-0 text-err" />
          ) : i.severity === 'warning' ? (
            <AlertTriangle size={14} className="mt-px shrink-0 text-warn" />
          ) : (
            <Info size={14} className="mt-px shrink-0 text-muted" />
          )}
          <span>{i.message}</span>
        </button>
      ))}
    </div>
  );
}

/** Header button: pan the canvas to this selection (switching to the schematic from other views). */
export function ShowOnCanvas({ sel }: { sel: Selection }) {
  const focus = useProject((s) => s.focus);
  return (
    <Button title="Show on canvas" onClick={() => focus(sel, { showCanvas: true })}>
      <LocateFixed size={14} />
    </Button>
  );
}

/** Gauge picker (AWG and metric). `value` null = several different gauges selected. */
export function GaugeSelect({ value, onChange }: { value: string | null; onChange: (gauge: string) => void }) {
  return (
    <select className="field" value={value ?? ''} onChange={(e) => e.target.value && onChange(e.target.value)}>
      {value == null && <option value="">Mixed: choose to set all</option>}
      <optgroup label="AWG">
        {GAUGES.filter((x) => x.system === 'awg').map((x) => (
          <option key={x.key} value={x.key}>
            {x.label} · {x.areaMm2.toFixed(2)} mm² · {x.ampacityA} A
          </option>
        ))}
      </optgroup>
      <optgroup label="Metric">
        {GAUGES.filter((x) => x.system === 'metric').map((x) => (
          <option key={x.key} value={x.key}>
            {x.label} · {x.ampacityA} A
          </option>
        ))}
      </optgroup>
    </select>
  );
}
