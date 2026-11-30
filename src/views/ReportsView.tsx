import { Download, Printer } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { saveTextFile, toCsv } from '../io/file';
import type { Component } from '../model/types';
import { effectiveReturnPath, gaugeSpec } from '../model/wire';
import type { SolveResult } from '../solver/solve';
import { solveCached, useProject } from '../store/useProject';
import { Button, Segmented } from '../ui/controls';
import { cx } from '../ui/cx';
import { fmtA, fmtLen, fmtW } from '../ui/format';

type Tab = 'budget' | 'wires' | 'protection' | 'connectors' | 'bom' | 'checks';
type Cell = string | number;
interface Table {
  head: string[];
  rows: Cell[][];
  /** Optional per-cell display override + status colouring. */
  render?: (row: Cell[], col: number) => ReactNode;
  status?: (row: Cell[]) => 'err' | 'warn' | null;
  foot?: Cell[];
}

export function ReportsView() {
  const project = useProject((s) => s.project);
  const select = useProject((s) => s.select);
  const toast = useProject((s) => s.toast);
  const [tab, setTab] = useState<Tab>('budget');
  const socOverride = useProject((s) => s.socOverride);
  const all = useMemo(() => project.modes.map((m) => [m, solveCached(project, m.id, socOverride)] as const), [project, socOverride]);
  const name = (id: string) => project.components.find((c) => c.id === id)?.name ?? '?';

  const table: Table = useMemo(() => {
    switch (tab) {
      case 'budget': {
        const consumers = project.components.filter((c) => c.kind === 'load' || c.kind === 'motor' || c.kind === 'converter' || c.kind === 'inverter' || c.kind === 'distribution');
        const val = (c: Component, r: SolveResult) => (c.kind === 'load' ? r.nodes[c.id].loss : c.kind === 'motor' ? r.nodes[c.id].pin : r.nodes[c.id].loss);
        const rows = consumers.map((c) => [c.name, c.subsystem ?? '', c.kind === 'load' ? c.params.category : c.kind, ...all.map(([, r]) => round(val(c, r)))]);
        const sources = project.components.filter((c) => c.kind === 'source');
        const foot = ['Source output', '', '', ...all.map(([, r]) => sources.map((s) => `${s.name}: ${fmtW(r.sources[s.id].power)}`).join(' · '))];
        return {
          head: ['Component', 'Subsystem', 'Type', ...all.map(([m]) => `${m.name} (W)`)],
          rows,
          foot,
          render: (row, col) => (col >= 3 ? <span className={row[col] === 0 ? 'text-faint' : ''}>{fmtW(Number(row[col]))}</span> : row[col]),
        };
      }
      case 'wires': {
        const rows = project.wires.map((w) => {
          const cur = all.map(([, r]) => r.wires[w.id]);
          const worstI = Math.max(...cur.map((x) => Math.abs(x.current)));
          const worstDrop = Math.max(...cur.map((x) => (x.ac ? 0 : x.dropPct)));
          const worstLoss = Math.max(...cur.map((x) => x.loss));
          const r0 = cur[0];
          return [
            w.label ?? `${name(w.from)} → ${name(w.to)}`,
            w.harnessRef ?? '',
            w.kind,
            gaugeSpec(w.gauge).label + (w.parallel > 1 ? ` ×${w.parallel}` : ''),
            Math.round(r0.lengthMm),
            round(worstI, 3),
            round(r0.ampacity, 1),
            round(worstI / Math.max(1e-9, r0.ampacity), 3),
            round(worstDrop, 2),
            round(worstLoss, 3),
            w.protectionA ?? '',
            w.id,
          ];
        });
        return {
          head: ['Wire', 'Harness ref', 'Kind', 'Gauge', 'Length (mm)', 'Max I (A)', 'Ampacity (A)', 'Utilisation', 'Max drop (%)', 'Max loss (W)', 'Fuse/CH (A)'],
          rows,
          render: (row, col) => {
            if (col === 5) return fmtA(Number(row[5]));
            if (col === 4) return fmtLen(Number(row[4]));
            if (col === 7) return `${(Number(row[7]) * 100).toFixed(0)}%`;
            if (col === 9) return fmtW(Number(row[9]));
            return row[col];
          },
          status: (row) => (Number(row[7]) > 1 || (row[10] !== '' && Number(row[5]) > Number(row[10])) ? 'err' : Number(row[7]) > 0.8 || Number(row[8]) > project.settings.maxDropPct ? 'warn' : null),
        };
      }
      case 'protection': {
        const rows: Cell[][] = [];
        for (const c of project.components) {
          if (c.kind !== 'protection') continue;
          const per = all.map(([m, r]) => [m.name, Math.abs(r.nodes[c.id].iin)] as const);
          const worst = per.reduce((a, b) => (b[1] > a[1] ? b : a), per[0]);
          rows.push([c.name, c.params.style, c.params.ratingA, round(worst[1], 3), worst[0], round(worst[1] / c.params.ratingA, 3), round(c.params.ratingA * c.params.derate, 1), c.id]);
        }
        for (const w of project.wires) {
          if (w.protectionA == null) continue;
          const per = all.map(([m, r]) => [m.name, Math.abs(r.wires[w.id].current)] as const);
          const worst = per.reduce((a, b) => (b[1] > a[1] ? b : a), per[0]);
          rows.push([`${w.harnessRef ?? 'Channel'} → ${name(w.to)}`, 'channel', w.protectionA, round(worst[1], 3), worst[0], round(worst[1] / w.protectionA, 3), round(w.protectionA * 0.8, 1), w.id]);
        }
        return {
          head: ['Device', 'Type', 'Rating (A)', 'Worst I (A)', 'Worst mode', 'Load', 'Continuous limit (A)'],
          rows,
          render: (row, col) => (col === 3 ? fmtA(Number(row[3])) : col === 5 ? `${(Number(row[5]) * 100).toFixed(0)}%` : row[col]),
          status: (row) => (Number(row[3]) > Number(row[2]) ? 'err' : Number(row[3]) > Number(row[6]) ? 'warn' : null),
        };
      }
      case 'connectors': {
        const rows: Cell[][] = project.connectors.map((c) => {
          const per = all.map(([m, r]) => [m.name, r.connectors[c.id]] as const);
          const worst = per.reduce((a, b) => (b[1].utilization > a[1].utilization ? b : a), per[0]);
          const lossW = Math.max(...per.map(([, x]) => x.lossW));
          return [c.name, c.partNumber ?? '', `${worst[1].pinsUsed} / ${c.pinCount}`, worst[1].circuits.length, c.pinRatingA, round(worst[1].maxPinA, 3), worst[0], round(worst[1].utilization, 3), round(lossW, 3), c.id];
        });
        return {
          head: ['Connector', 'Part / family', 'Pins used', 'Circuits', 'Contact rating (A)', 'Worst A / pin', 'Worst mode', 'Load', 'Max contact heat (W)'],
          rows,
          render: (row, col) => (col === 5 ? fmtA(Number(row[5])) : col === 7 ? `${(Number(row[7]) * 100).toFixed(0)}%` : col === 8 ? fmtW(Number(row[8])) : row[col]),
          status: (row) => (Number(row[7]) > 1 ? 'err' : Number(row[7]) > 0.8 ? 'warn' : null),
        };
      }
      case 'bom': {
        const comp = new Map<string, number>();
        for (const c of project.components) {
          const key = `${c.kind}|${c.kind === 'distribution' || c.kind === 'protection' ? c.params.style : c.kind === 'load' ? c.params.category : ''}|${c.partNumber ?? ''}|${c.name}`;
          comp.set(key, (comp.get(key) ?? 0) + 1);
        }
        const rows: Cell[][] = [...comp.entries()].map(([k, n]) => {
          const [kind, style, pn, nm] = k.split('|');
          return ['Component', nm, kind + (style ? ` / ${style}` : ''), pn, n, 'ea'];
        });
        const wireLen = new Map<string, number>();
        const r0 = all[0][1];
        for (const w of project.wires) {
          const legs = effectiveReturnPath(w, r0.wires[w.id].nominalV, project.settings) === 'wire' ? 2 : 1;
          const conductors = r0.wires[w.id].ac ? 3 : legs;
          const key = `${gaugeSpec(w.gauge).label}`;
          wireLen.set(key, (wireLen.get(key) ?? 0) + r0.wires[w.id].lengthMm * w.parallel * conductors);
        }
        for (const [g, mm] of wireLen) rows.push(['Wire', g, 'copper conductor (incl. returns)', '', round(mm / 1000, 2), 'm']);
        for (const c of project.connectors) rows.push(['Connector', c.name, `inline · ${c.pinCount} positions`, c.partNumber ?? '', 1, 'pair']);
        return { head: ['Item', 'Name / size', 'Type', 'Part number', 'Qty', 'Unit'], rows };
      }
      case 'checks': {
        const rows: Cell[][] = [];
        for (const [m, r] of all) for (const i of r.issues) rows.push([m.name, i.severity, i.code, i.message, i.targetId ?? '']);
        return {
          head: ['Mode', 'Severity', 'Check', 'Message'],
          rows,
          status: (row) => (row[1] === 'error' ? 'err' : row[1] === 'warning' ? 'warn' : null),
        };
      }
    }
  }, [tab, project, all]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportCsv = async () => {
    const ok = await saveTextFile(`${project.name.replace(/\W+/g, '_')}_${tab}.csv`, toCsv([table.head, ...table.rows.map((r) => r.slice(0, table.head.length))]), 'csv', 'text/csv');
    if (ok) toast('CSV exported', 'success');
  };

  const clickRow = (row: Cell[]) => {
    const id = String(row[row.length - 1]);
    if (project.components.some((c) => c.id === id)) select({ type: 'component', id });
    else if (project.wires.some((w) => w.id === id)) select({ type: 'wire', id });
    else if (project.connectors.some((c) => c.id === id)) select({ type: 'connector', id });
  };

  return (
    <div className="flex h-full flex-col bg-canvas">
      <div className="no-print flex items-center gap-3 border-b border-line px-4 py-2.5">
        <Segmented
          value={tab}
          size="sm"
          onChange={setTab}
          options={[
            { value: 'budget', label: 'Power budget' },
            { value: 'wires', label: 'Wire table' },
            { value: 'protection', label: 'Fuses & channels' },
            { value: 'connectors', label: 'Connectors' },
            { value: 'bom', label: 'BOM' },
            { value: 'checks', label: 'All checks' },
          ]}
        />
        <span className="text-[11.5px] text-muted">{tab === 'budget' ? 'Electrical input per component, every mode' : tab === 'checks' ? 'Every mode' : 'Worst case across all modes'}</span>
        <div className="ml-auto flex gap-1">
          <Button variant="outline" onClick={exportCsv}>
            <Download size={14} /> CSV
          </Button>
          <Button variant="outline" onClick={() => window.print()}>
            <Printer size={14} /> Print / PDF
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        <div className="hidden pb-3 text-[16px] font-semibold print:block">
          {project.name} — {tab}
        </div>
        <table className="w-full border-separate border-spacing-0 overflow-hidden rounded-xl border border-line bg-panel text-[12px]">
          <thead>
            <tr>
              {table.head.map((h, i) => (
                <th key={i} className="sticky top-0 border-b border-line bg-panel-2 px-3 py-2 text-left font-semibold whitespace-nowrap text-muted">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, i) => {
              const st = table.status?.(row);
              return (
                <tr key={i} className={cx('cursor-pointer hover:bg-raised', st === 'err' && 'bg-err/6', st === 'warn' && 'bg-warn/6')} onClick={() => clickRow(row)}>
                  {table.head.map((_, j) => (
                    <td key={j} className={cx('border-b border-line px-3 py-1.5', typeof row[j] === 'number' && 'tabular font-mono', j === 0 && st === 'err' && 'text-err', j === 0 && st === 'warn' && 'text-warn')}>
                      {table.render ? table.render(row, j) : row[j]}
                    </td>
                  ))}
                </tr>
              );
            })}
            {table.rows.length === 0 && (
              <tr>
                <td colSpan={table.head.length} className="px-3 py-6 text-center text-muted">
                  Nothing to report.
                </td>
              </tr>
            )}
          </tbody>
          {table.foot && (
            <tfoot>
              <tr>
                {table.foot.map((f, i) => (
                  <td key={i} className="bg-panel-2 px-3 py-2 font-semibold">
                    {f}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

function round(v: number, d = 2) {
  const k = Math.pow(10, d);
  return Math.round(v * k) / k;
}
