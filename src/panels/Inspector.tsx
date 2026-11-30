import { AlertTriangle, ArrowRight, Copy, Info, OctagonAlert, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { packCapacityAh, packEnergyWh, packNominalV, packResistance, packVoltageRange } from '../model/battery';
import { DOMAIN_INFO, classifyDomain, domainColor } from '../model/domains';
import { iconFor } from '../model/library';
import type { Component, LoadLevel, Wire } from '../model/types';
import { GAUGES, INSULATION, autoLength, effectiveReturnPath, gaugeSpec } from '../model/wire';
import { isClosed, levelOf, type Issue, type SolveResult } from '../solver/solve';
import { useProject, useSolution } from '../store/useProject';
import { Bar, Button, NumberField, Row, Section, Select, Stat, TextField, Toggle } from '../ui/controls';
import { cx } from '../ui/cx';
import { fmtA, fmtDuration, fmtLen, fmtOhm, fmtV, fmtW, pct } from '../ui/format';
import { Icon } from '../ui/Icon';

export function Inspector() {
  const project = useProject((s) => s.project);
  const selection = useProject((s) => s.selection);
  const r = useSolution();
  const c = selection?.type === 'component' ? project.components.find((x) => x.id === selection.id) : undefined;
  const w = selection?.type === 'wire' ? project.wires.find((x) => x.id === selection.id) : undefined;
  return (
    <aside className="no-print flex w-[340px] shrink-0 flex-col border-l border-line bg-panel">
      <div className="flex-1 overflow-y-auto">
        {c ? <ComponentInspector key={c.id} c={c} r={r} /> : w ? <WireInspector key={w.id} w={w} r={r} /> : <SystemOverview r={r} />}
      </div>
    </aside>
  );
}

function IssueList({ issues, empty }: { issues: Issue[]; empty?: string }) {
  const select = useProject((s) => s.select);
  if (!issues.length) return empty ? <div className="text-[12px] text-ok">{empty}</div> : null;
  return (
    <div className="flex flex-col gap-1.5">
      {issues.map((i, k) => (
        <button
          key={k}
          onClick={() => i.targetId && select({ type: i.targetType === 'wire' ? 'wire' : 'component', id: i.targetId })}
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

// =====================================================================================
function SystemOverview({ r }: { r: SolveResult }) {
  const project = useProject((s) => s.project);
  const mutate = useProject((s) => s.mutate);
  const modeId = useProject((st) => st.modeId);
  const mode = project.modes.find((m) => m.id === modeId);
  const s = project.settings;
  const t = r.totals;
  const cats = Object.entries(t.byCategory)
    .filter(([, v]) => Math.abs(v) > 1e-6)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const catMax = Math.max(1e-9, ...cats.map(([, v]) => Math.abs(v)));
  const errors = r.issues.filter((i) => i.severity === 'error').length;
  const warnings = r.issues.filter((i) => i.severity === 'warning').length;
  const set = (fn: (st: typeof s) => void) => mutate((d) => fn(d.settings));

  return (
    <div>
      <div className="border-b border-line px-4 py-3.5">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: mode?.color, boxShadow: `0 0 10px ${mode?.color}` }} />
          <div className="text-[14px] font-semibold">{mode?.name}</div>
          <div className="ml-auto flex gap-1.5 text-[11px]">
            {errors > 0 && <span className="rounded-full bg-err/15 px-2 py-0.5 font-semibold text-err">{errors} error{errors > 1 && 's'}</span>}
            {warnings > 0 && <span className="rounded-full bg-warn/15 px-2 py-0.5 font-semibold text-warn">{warnings} warning{warnings > 1 && 's'}</span>}
            {!errors && !warnings && <span className="rounded-full bg-ok/15 px-2 py-0.5 font-semibold text-ok">All checks pass</span>}
          </div>
        </div>
        {mode?.description && <div className="mt-1 text-[12px] leading-snug text-muted">{mode.description}</div>}
      </div>

      <Section title="Sources">
        <div className="flex flex-col gap-2">
          {project.components
            .filter((c): c is Extract<Component, { kind: 'source' }> => c.kind === 'source')
            .map((c) => {
              const sr = r.sources[c.id];
              const n = r.nodes[c.id];
              const color = domainColor(n.nominalV, false, s.hvThresholdV);
              return (
                <div key={c.id} className="rounded-xl border border-line bg-panel-2 p-3">
                  <div className="mb-2 flex items-center gap-2">
                    <Icon name="battery" size={15} className="shrink-0" />
                    <span className="font-semibold">{c.name}</span>
                    <span className="ml-auto font-mono text-[11px] text-muted">{c.params.series}s{c.params.parallel}p</span>
                  </div>
                  <div className="tabular grid grid-cols-3 gap-y-1.5 font-mono text-[12px]">
                    <Metric label="Power" value={fmtW(sr.power)} color={color} />
                    <Metric label="Current" value={fmtA(sr.current)} />
                    <Metric label="Terminal" value={fmtV(sr.vterm)} />
                    <Metric label="C-rate" value={`${sr.cRate.toFixed(2)}C`} />
                    <Metric label="Per cell" value={fmtA(sr.cellCurrent)} />
                    <Metric label="Runtime" value={fmtDuration(sr.runtimeH * 3600)} />
                  </div>
                </div>
              );
            })}
        </div>
      </Section>

      <Section title="Power balance">
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Delivered to loads" value={fmtW(t.loadPowerW)} />
          <Stat label="Efficiency" value={pct(t.efficiency, 1)} />
          <Stat label="Wire loss" value={fmtW(t.wireLossW)} />
          <Stat label="Conversion loss" value={fmtW(t.conversionLossW)} />
          <Stat label="Contacts / fuses" value={fmtW(t.contactLossW)} />
          <Stat label="Cell heating" value={fmtW(t.sourceLossW)} sub="I²R inside packs" />
        </div>
      </Section>

      {cats.length > 0 && (
        <Section title="Load by category">
          <div className="flex flex-col gap-2">
            {cats.map(([k, v]) => (
              <div key={k}>
                <div className="mb-1 flex justify-between text-[12px]">
                  <span className="capitalize">{k}</span>
                  <span className="tabular font-mono text-muted">{fmtW(v)}</span>
                </div>
                <Bar value={Math.abs(v)} max={catMax} color="var(--color-accent)" />
              </div>
            ))}
          </div>
        </Section>
      )}

      <Section title={`Checks · ${r.issues.length}`}>
        <IssueList issues={r.issues} empty="No issues in this mode." />
      </Section>

      <Section title="Analysis settings" defaultOpen={false}>
        <Row label="Max drop" hint="Voltage-drop warning threshold">
          <NumberField value={s.maxDropPct} unit="%" step={0.5} min={0} onChange={(v) => v != null && set((x) => void (x.maxDropPct = v))} />
        </Row>
        <Row label="LV return path" hint="Default for low-voltage wires that don't set their own (HV always uses a return wire)">
          <Select
            value={s.lvReturnPath}
            options={[
              { value: 'wire', label: 'Dedicated return wire' },
              { value: 'chassis', label: 'Chassis ground' },
            ]}
            onChange={(v) => set((x) => void (x.lvReturnPath = v))}
          />
        </Row>
        <Row label="Ambient" hint="Air temperature around the harness — sets wire ampacity">
          <NumberField value={s.ambientC} unit="°C" onChange={(v) => v != null && set((x) => void (x.ambientC = v))} />
        </Row>
        <Row label="Bundle derate" hint="Ampacity multiplier for bundled wires">
          <NumberField value={s.bundleDerate} step={0.05} min={0.1} max={1} onChange={(v) => v != null && set((x) => void (x.bundleDerate = v))} />
        </Row>
        <Row label="Conductor temp" hint="Temperature used for copper resistance">
          <NumberField value={s.conductorTempC} unit="°C" onChange={(v) => v != null && set((x) => void (x.conductorTempC = v))} />
        </Row>
        <Row label="Routing factor" hint="Routed length = Manhattan distance × factor + slack">
          <NumberField value={s.routingFactor} step={0.05} min={1} onChange={(v) => v != null && set((x) => void (x.routingFactor = v))} />
        </Row>
        <Row label="Slack per wire">
          <NumberField value={s.slackMm} unit="mm" step={10} min={0} onChange={(v) => v != null && set((x) => void (x.slackMm = v))} />
        </Row>
        <Row label="HV threshold" hint="Domains above this are colour-coded as high voltage">
          <NumberField value={s.hvThresholdV} unit="V" onChange={(v) => v != null && set((x) => void (x.hvThresholdV = v))} />
        </Row>
      </Section>

      <div className="px-4 py-3 text-[11px] text-faint">
        Solved in {r.solveMs.toFixed(1)} ms · {r.iterations} iterations{r.converged ? '' : ' · not converged'}
      </div>
    </div>
  );
}

function Metric({ label, value, color }: { label: string; value: ReactNode; color?: string }) {
  return (
    <div>
      <div className="font-sans text-[10px] tracking-wider text-faint uppercase">{label}</div>
      <div className="font-semibold" style={{ color }}>
        {value}
      </div>
    </div>
  );
}

// =====================================================================================
function Header({ icon, color, title, sub, actions }: { icon: ReactNode; color: string; title: ReactNode; sub: ReactNode; actions?: ReactNode }) {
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

function LevelEditor({ c, modeId }: { c: Extract<Component, { kind: 'load' | 'motor' }>; modeId: string }) {
  const update = useProject((s) => s.updateComponent);
  const level = levelOf(c, modeId);
  const kind = typeof level === 'object' ? 'custom' : level;
  const unit = c.kind === 'motor' ? 'kW' : c.params.model === 'power' ? 'W' : c.params.model === 'current' ? 'A' : 'Ω';
  const setLevel = (l: LoadLevel) => update(c.id, (d) => void (d.modes[modeId] = { ...d.modes[modeId], level: l }));
  const nominal = c.kind === 'motor' ? c.params.nominalKW : c.params.nominal;
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-4 gap-1">
        {(['off', 'nominal', 'peak', 'custom'] as const).map((k) => (
          <button
            key={k}
            onClick={() => setLevel(k === 'custom' ? { custom: typeof level === 'object' ? level.custom : nominal } : k)}
            className={cx('h-7 rounded-lg border text-[12px] capitalize', kind === k ? 'border-accent bg-accent/15 text-fg' : 'border-line text-muted hover:bg-raised')}
          >
            {k}
          </button>
        ))}
      </div>
      {typeof level === 'object' && (
        <Row label={c.kind === 'motor' ? 'Shaft power' : 'Custom value'} hint={c.kind === 'motor' ? 'Negative = regenerative braking' : undefined}>
          <NumberField value={level.custom} unit={unit} onChange={(v) => v != null && setLevel({ custom: v })} />
        </Row>
      )}
    </div>
  );
}

function ComponentInspector({ c, r }: { c: Component; r: SolveResult }) {
  const project = useProject((s) => s.project);
  const update = useProject((s) => s.updateComponent);
  const remove = useProject((s) => s.remove);
  const duplicate = useProject((s) => s.duplicate);
  const n = r.nodes[c.id];
  const hv = project.settings.hvThresholdV;
  const color = domainColor(n.nominalV, n.ac, hv);
  const modeId = useProject((s) => s.modeId);
  const mode = project.modes.find((m) => m.id === modeId)!;
  const issues = r.issues.filter((i) => i.targetId === c.id || (i.targetType === 'wire' && project.wires.find((w) => w.id === i.targetId)?.to === c.id));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const P = (fn: (p: any) => void) => update(c.id, (d) => fn(d.params));
  const sr = r.sources[c.id];
  const domain = DOMAIN_INFO[classifyDomain(n.nominalV, n.ac, hv)];

  return (
    <div>
      <Header
        icon={<Icon name={iconFor(c)} size={18} />}
        color={color}
        title={
          <input
            key={c.name}
            defaultValue={c.name}
            className="w-full rounded bg-transparent text-[14px] font-semibold outline-none focus:bg-panel-2"
            onBlur={(e) => e.target.value.trim() && e.target.value !== c.name && update(c.id, (d) => void (d.name = e.target.value.trim()))}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        }
        sub={
          <span>
            <span className="capitalize">{c.kind}</span> · <span style={{ color }}>{domain.label}</span>
            {n.nominalV > 0 && ` · ${fmtV(n.nominalV)} nominal`}
          </span>
        }
        actions={
          <>
            <Button title="Duplicate (Ctrl+D)" onClick={() => duplicate(c.id)}>
              <Copy size={14} />
            </Button>
            <Button title="Delete (Del)" onClick={() => remove({ components: [c.id] })}>
              <Trash2 size={14} />
            </Button>
          </>
        }
      />

      <Section title={`Live · ${mode.name}`}>
        {!n.powered && c.kind !== 'source' ? (
          <div className="rounded-lg border border-line bg-panel-2 px-3 py-2 text-[12px] text-muted">Not energised in this mode.</div>
        ) : sr ? (
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Output power" value={fmtW(sr.power)} color={color} />
            <Stat label="Current" value={fmtA(sr.current)} sub={`${fmtA(sr.cellCurrent)} per cell · ${sr.cRate.toFixed(2)}C`} />
            <Stat label="Terminal" value={fmtV(sr.vterm)} sub={`OCV ${fmtV(sr.voc)}`} />
            <Stat label="Cell heating" value={fmtW(sr.internalLoss)} sub={`R ${fmtOhm(c.kind === 'source' ? packResistance(c.params) : 0)}`} />
            <Stat label="Usable energy" value={`${(sr.usableWh / 1000).toFixed(2)} kWh`} />
            <Stat label="Runtime here" value={fmtDuration(sr.runtimeH * 3600)} />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Input" value={fmtV(n.vin)} sub={c.kind === 'converter' || c.kind === 'inverter' || c.kind === 'distribution' || c.kind === 'protection' ? `Out ${fmtV(n.vout)}${n.ac ? ' (AC L-L)' : ''}` : undefined} />
            <Stat label="Current" value={fmtA(n.iin)} sub={n.ac && c.kind === 'motor' ? 'RMS per phase' : undefined} />
            <Stat label={c.kind === 'load' ? 'Consumes' : 'Input power'} value={fmtW(c.kind === 'load' ? n.loss : n.pin)} color={color} />
            <Stat
              label={c.kind === 'motor' ? 'Shaft power' : 'Heat'}
              value={fmtW(c.kind === 'motor' ? (n.mechW ?? 0) : c.kind === 'load' ? n.loss : n.loss)}
              sub={c.kind === 'converter' || c.kind === 'inverter' ? `η actual ${n.pin > 0 ? pct(n.pout / n.pin, 1) : '—'}` : undefined}
            />
          </div>
        )}
        {issues.length > 0 && (
          <div className="mt-3">
            <IssueList issues={issues} />
          </div>
        )}
      </Section>

      {(c.kind === 'load' || c.kind === 'motor') && (
        <Section title={`Demand in “${mode.name}”`}>
          <LevelEditor c={c} modeId={mode.id} />
        </Section>
      )}
      {c.kind === 'protection' && (
        <Section title={`State in “${mode.name}”`}>
          <div className="flex items-center justify-between">
            <Toggle
              checked={isClosed(c, mode.id)}
              onChange={(v) => update(c.id, (d) => void (d.modes[mode.id] = { ...d.modes[mode.id], closed: v }))}
              label={isClosed(c, mode.id) ? 'Closed (conducting)' : 'Open'}
            />
          </div>
        </Section>
      )}

      <Section title="Parameters">
        {c.kind === 'source' && (
          <>
            <Row label="Series (S)">
              <NumberField value={c.params.series} min={1} onChange={(v) => v && P((p) => (p.series = Math.round(v)))} />
            </Row>
            <Row label="Parallel (P)">
              <NumberField value={c.params.parallel} min={1} onChange={(v) => v && P((p) => (p.parallel = Math.round(v)))} />
            </Row>
            <Row label="State of charge">
              <NumberField value={Math.round(c.params.soc * 100)} unit="%" min={0} max={100} onChange={(v) => v != null && P((p) => (p.soc = v / 100))} />
            </Row>
            <Row label="Usable fraction">
              <NumberField value={Math.round(c.params.usableFraction * 100)} unit="%" min={1} max={100} onChange={(v) => v != null && P((p) => (p.usableFraction = v / 100))} />
            </Row>
            <Row label="Extra resistance" hint="Busbars, interconnects, fuses and contactors not modelled separately">
              <NumberField value={c.params.extraResistanceMilliohm} unit="mΩ" min={0} onChange={(v) => v != null && P((p) => (p.extraResistanceMilliohm = v))} />
            </Row>
            <Row label="Power limit">
              <NumberField value={c.params.powerLimitKW ?? null} unit="kW" placeholder="none" onChange={(v) => P((p) => (p.powerLimitKW = v ?? undefined))} />
            </Row>
            <div className="mt-3 mb-1 text-[11px] font-semibold tracking-wider text-faint uppercase">Cell</div>
            <Row label="Name">
              <TextField value={c.params.cell.name} onChange={(v) => P((p) => (p.cell.name = v))} />
            </Row>
            <Row label="Capacity">
              <NumberField value={c.params.cell.capacityAh} unit="Ah" step={0.1} onChange={(v) => v && P((p) => (p.cell.capacityAh = v))} />
            </Row>
            <Row label="Nominal / max">
              <div className="grid grid-cols-2 gap-1">
                <NumberField value={c.params.cell.nominalV} unit="V" step={0.05} onChange={(v) => v && P((p) => (p.cell.nominalV = v))} />
                <NumberField value={c.params.cell.maxV} unit="V" step={0.05} onChange={(v) => v && P((p) => (p.cell.maxV = v))} />
              </div>
            </Row>
            <Row label="Cutoff">
              <NumberField value={c.params.cell.cutoffV} unit="V" step={0.05} onChange={(v) => v && P((p) => (p.cell.cutoffV = v))} />
            </Row>
            <Row label="DC IR">
              <NumberField value={c.params.cell.irMilliohm} unit="mΩ" step={0.5} onChange={(v) => v != null && P((p) => (p.cell.irMilliohm = v))} />
            </Row>
            <Row label="Cont. / pulse">
              <div className="grid grid-cols-2 gap-1">
                <NumberField value={c.params.cell.maxContinuousA} unit="A" onChange={(v) => v && P((p) => (p.cell.maxContinuousA = v))} />
                <NumberField value={c.params.cell.maxPulseA ?? null} unit="A" placeholder="—" onChange={(v) => P((p) => (p.cell.maxPulseA = v ?? undefined))} />
              </div>
            </Row>
            <PackSummary c={c} />
          </>
        )}
        {c.kind === 'converter' && (
          <>
            <Row label="Topology">
              <Select
                value={c.params.topology}
                options={[
                  { value: 'switching', label: 'Switching (DC-DC)' },
                  { value: 'linear', label: 'Linear (LDO)' },
                ]}
                onChange={(v) => P((p) => (p.topology = v))}
              />
            </Row>
            <Row label="Output voltage">
              <NumberField value={c.params.vout} unit="V" step={0.1} onChange={(v) => v && P((p) => (p.vout = v))} />
            </Row>
            {c.params.topology === 'switching' && (
              <Row label="Efficiency">
                <NumberField value={Math.round(c.params.efficiency * 1000) / 10} unit="%" min={1} max={100} onChange={(v) => v && P((p) => (p.efficiency = v / 100))} />
              </Row>
            )}
            <Row label="Quiescent">
              <NumberField value={c.params.quiescentW} unit="W" step={0.05} min={0} onChange={(v) => v != null && P((p) => (p.quiescentW = v))} />
            </Row>
            <Row label="Max output">
              <NumberField value={c.params.maxOutW} unit="W" min={0} onChange={(v) => v != null && P((p) => (p.maxOutW = v))} />
            </Row>
            <Row label="Input range">
              <div className="grid grid-cols-2 gap-1">
                <NumberField value={c.params.minVin} unit="V" onChange={(v) => v != null && P((p) => (p.minVin = v))} />
                <NumberField value={c.params.maxVin} unit="V" onChange={(v) => v != null && P((p) => (p.maxVin = v))} />
              </div>
            </Row>
          </>
        )}
        {c.kind === 'inverter' && (
          <>
            <Row label="Efficiency">
              <NumberField value={Math.round(c.params.efficiency * 1000) / 10} unit="%" min={1} max={100} onChange={(v) => v && P((p) => (p.efficiency = v / 100))} />
            </Row>
            <Row label="Max power">
              <NumberField value={c.params.maxPowerKW} unit="kW" onChange={(v) => v != null && P((p) => (p.maxPowerKW = v))} />
            </Row>
            <Row label="DC bus range">
              <div className="grid grid-cols-2 gap-1">
                <NumberField value={c.params.minVin} unit="V" onChange={(v) => v != null && P((p) => (p.minVin = v))} />
                <NumberField value={c.params.maxVin} unit="V" onChange={(v) => v != null && P((p) => (p.maxVin = v))} />
              </div>
            </Row>
            <Row label="Quiescent (HV)">
              <NumberField value={c.params.quiescentW} unit="W" min={0} onChange={(v) => v != null && P((p) => (p.quiescentW = v))} />
            </Row>
            <Row label="Modulation" hint="Used to estimate AC line voltage: V_LL ≈ m · Vdc / √2">
              <NumberField value={c.params.modulation} step={0.05} min={0.1} max={1.15} onChange={(v) => v && P((p) => (p.modulation = v))} />
            </Row>
          </>
        )}
        {c.kind === 'motor' && (
          <>
            <Row label="Efficiency">
              <NumberField value={Math.round(c.params.efficiency * 1000) / 10} unit="%" min={1} max={100} onChange={(v) => v && P((p) => (p.efficiency = v / 100))} />
            </Row>
            <Row label="Nominal shaft">
              <NumberField value={c.params.nominalKW} unit="kW" onChange={(v) => v != null && P((p) => (p.nominalKW = v))} />
            </Row>
            <Row label="Rated / peak">
              <div className="grid grid-cols-2 gap-1">
                <NumberField value={c.params.ratedKW} unit="kW" onChange={(v) => v != null && P((p) => (p.ratedKW = v))} />
                <NumberField value={c.params.peakKW} unit="kW" onChange={(v) => v != null && P((p) => (p.peakKW = v))} />
              </div>
            </Row>
          </>
        )}
        {c.kind === 'distribution' && (
          <>
            <Row label="Style">
              <Select
                value={c.params.style}
                options={(['pdu', 'busbar', 'splice', 'connector', 'terminal'] as const).map((v) => ({ value: v, label: v === 'pdu' ? 'PDU' : v[0].toUpperCase() + v.slice(1) }))}
                onChange={(v) => P((p) => (p.style = v))}
              />
            </Row>
            <Row label="Contact R">
              <NumberField value={c.params.contactResistanceMilliohm} unit="mΩ" step={0.1} min={0} onChange={(v) => v != null && P((p) => (p.contactResistanceMilliohm = v))} />
            </Row>
            <Row label="Self consumption">
              <NumberField value={c.params.quiescentW} unit="W" step={0.1} min={0} onChange={(v) => v != null && P((p) => (p.quiescentW = v))} />
            </Row>
            <Row label="Rating">
              <NumberField value={c.params.ratingA ?? null} unit="A" placeholder="none" onChange={(v) => P((p) => (p.ratingA = v ?? undefined))} />
            </Row>
          </>
        )}
        {c.kind === 'protection' && (
          <>
            <Row label="Type">
              <Select
                value={c.params.style}
                options={(['fuse', 'efuse', 'relay', 'contactor', 'switch'] as const).map((v) => ({ value: v, label: v === 'efuse' ? 'eFuse' : v[0].toUpperCase() + v.slice(1) }))}
                onChange={(v) => P((p) => (p.style = v))}
              />
            </Row>
            <Row label="Rating">
              <NumberField value={c.params.ratingA} unit="A" min={0} onChange={(v) => v != null && P((p) => (p.ratingA = v))} />
            </Row>
            <Row label="Derate" hint="Fraction of rating allowed continuously (fuses ≈ 75%)">
              <NumberField value={Math.round(c.params.derate * 100)} unit="%" min={1} max={100} onChange={(v) => v && P((p) => (p.derate = v / 100))} />
            </Row>
            <Row label="Resistance">
              <NumberField value={c.params.resistanceMilliohm} unit="mΩ" step={0.1} min={0} onChange={(v) => v != null && P((p) => (p.resistanceMilliohm = v))} />
            </Row>
            <Row label="Default state">
              <Toggle checked={c.params.defaultClosed} onChange={(v) => P((p) => (p.defaultClosed = v))} label={c.params.defaultClosed ? 'Closed' : 'Open'} />
            </Row>
          </>
        )}
        {c.kind === 'load' && (
          <>
            <Row label="Model">
              <Select
                value={c.params.model}
                options={[
                  { value: 'power', label: 'Constant power (W)' },
                  { value: 'current', label: 'Constant current (A)' },
                  { value: 'resistance', label: 'Resistance (Ω)' },
                ]}
                onChange={(v) => P((p) => (p.model = v))}
              />
            </Row>
            <Row label="Nominal / peak">
              <div className="grid grid-cols-2 gap-1">
                <NumberField value={c.params.nominal} unit={c.params.model === 'power' ? 'W' : c.params.model === 'current' ? 'A' : 'Ω'} onChange={(v) => v != null && P((p) => (p.nominal = v))} />
                <NumberField value={c.params.peak} unit={c.params.model === 'power' ? 'W' : c.params.model === 'current' ? 'A' : 'Ω'} onChange={(v) => v != null && P((p) => (p.peak = v))} />
              </div>
            </Row>
            <Row label="Voltage range">
              <div className="grid grid-cols-2 gap-1">
                <NumberField value={c.params.minV} unit="V" onChange={(v) => v != null && P((p) => (p.minV = v))} />
                <NumberField value={c.params.maxV} unit="V" onChange={(v) => v != null && P((p) => (p.maxV = v))} />
              </div>
            </Row>
            <Row label="Category">
              <Select
                value={c.params.category}
                options={(['control', 'safety', 'cooling', 'sensor', 'lighting', 'telemetry', 'actuator', 'propulsion', 'other'] as const).map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))}
                onChange={(v) => P((p) => (p.category = v))}
              />
            </Row>
          </>
        )}
      </Section>

      <Section title="Location & notes" defaultOpen={false}>
        <Row label="Position (mm)" hint="x forward from rear axle, y to driver's left, z up">
          <div className="grid grid-cols-3 gap-1">
            {(['x', 'y', 'z'] as const).map((k) => (
              <NumberField key={k} value={c.physical[k]} onChange={(v) => v != null && update(c.id, (d) => void (d.physical = { ...d.physical, [k]: v }))} />
            ))}
          </div>
        </Row>
        <Row label="Subsystem">
          <TextField value={c.subsystem ?? ''} placeholder="e.g. Cooling" onChange={(v) => update(c.id, (d) => void (d.subsystem = v || undefined))} />
        </Row>
        <Row label="Part number">
          <TextField value={c.partNumber ?? ''} onChange={(v) => update(c.id, (d) => void (d.partNumber = v || undefined))} />
        </Row>
        <div className="mt-1">
          <TextField multiline value={c.notes ?? ''} placeholder="Notes" onChange={(v) => update(c.id, (d) => void (d.notes = v || undefined))} />
        </div>
      </Section>
    </div>
  );
}

function PackSummary({ c }: { c: Extract<Component, { kind: 'source' }> }) {
  const range = packVoltageRange(c.params);
  return (
    <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-line bg-panel-2 p-2.5 font-mono text-[11.5px]">
      <Metric label="Range" value={`${range.min.toFixed(0)}–${range.max.toFixed(0)} V`} />
      <Metric label="Nominal" value={fmtV(packNominalV(c.params))} />
      <Metric label="Capacity" value={`${packCapacityAh(c.params).toFixed(1)} Ah`} />
      <Metric label="Energy" value={`${(packEnergyWh(c.params) / 1000).toFixed(2)} kWh`} />
      <Metric label="Pack R" value={fmtOhm(packResistance(c.params))} />
      <Metric label="Cells" value={c.params.series * c.params.parallel} />
    </div>
  );
}

// =====================================================================================
function WireInspector({ w, r }: { w: Wire; r: SolveResult }) {
  const project = useProject((s) => s.project);
  const update = useProject((s) => s.updateWire);
  const remove = useProject((s) => s.remove);
  const select = useProject((s) => s.select);
  const wr = r.wires[w.id];
  const a = project.components.find((c) => c.id === w.from);
  const b = project.components.find((c) => c.id === w.to);
  const color = w.kind === 'signal' ? 'var(--faint)' : domainColor(wr.nominalV, wr.ac, project.settings.hvThresholdV);
  const issues = r.issues.filter((i) => i.targetId === w.id);
  const W = (fn: (d: Wire) => void) => update(w.id, fn);
  const auto = a && b ? autoLength(a.physical, b.physical, project.settings) : 0;
  const g = gaugeSpec(w.gauge);

  return (
    <div>
      <Header
        icon={<ArrowRight size={18} />}
        color={color}
        title={
          <div className="flex items-center gap-1.5 text-[13.5px] font-semibold">
            <button className="truncate hover:text-accent" onClick={() => a && select({ type: 'component', id: a.id })}>
              {a?.name}
            </button>
            <ArrowRight size={13} className="shrink-0 text-faint" />
            <button className="truncate hover:text-accent" onClick={() => b && select({ type: 'component', id: b.id })}>
              {b?.name}
            </button>
          </div>
        }
        sub={`${w.kind === 'signal' ? 'Signal' : wr.ac ? '3-phase AC' : 'DC power'} · ${g.label}${w.parallel > 1 ? ` × ${w.parallel}` : ''} · ${fmtLen(wr.lengthMm)}`}
        actions={
          <Button title="Delete (Del)" onClick={() => remove({ wires: [w.id] })}>
            <Trash2 size={14} />
          </Button>
        }
      />
      {w.kind === 'power' && (
        <Section title="Live">
          {wr.ignored ? (
            <div className="text-[12px] text-muted">This wire is not part of the solved tree (duplicate feed).</div>
          ) : !wr.live ? (
            <div className="text-[12px] text-muted">Dead in this mode.</div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Stat label="Current" value={fmtA(wr.current)} color={color} sub={wr.ac ? 'RMS per phase' : undefined} />
                <Stat label="Voltage drop" value={fmtV(wr.drop)} sub={wr.ac ? 'line-line estimate' : `${wr.dropPct.toFixed(2)}% of supply`} />
                <Stat label="Copper loss" value={fmtW(wr.loss)} />
                <Stat label="Loop resistance" value={fmtOhm(wr.resistance)} sub={effectiveReturnPath(w, wr.nominalV, project.settings) === 'wire' && !wr.ac ? 'out + return' : 'per conductor'} />
              </div>
              <div className="mt-3">
                <div className="mb-1 flex justify-between text-[12px]">
                  <span className="text-muted">Ampacity used</span>
                  <span className="tabular font-mono">
                    {pct(wr.utilization)} of {fmtA(wr.ampacity)}
                  </span>
                </div>
                <Bar value={wr.utilization} />
              </div>
              {w.protectionA != null && (
                <div className="mt-2">
                  <div className="mb-1 flex justify-between text-[12px]">
                    <span className="text-muted">Channel / fuse</span>
                    <span className="tabular font-mono">
                      {pct(Math.abs(wr.current) / w.protectionA)} of {w.protectionA} A
                    </span>
                  </div>
                  <Bar value={Math.abs(wr.current)} max={w.protectionA} />
                </div>
              )}
            </>
          )}
          {issues.length > 0 && (
            <div className="mt-3">
              <IssueList issues={issues} />
            </div>
          )}
        </Section>
      )}

      <Section title="Conductor">
        <Row label="Carries">
          <Select
            value={w.kind}
            options={[
              { value: 'power', label: 'Power (solved)' },
              { value: 'signal', label: 'Signal (drawn only)' },
            ]}
            onChange={(v) => W((d) => void (d.kind = v))}
          />
        </Row>
        <Row label="Gauge">
          <select className="field" value={w.gauge} onChange={(e) => W((d) => void (d.gauge = e.target.value))}>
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
        </Row>
        <Row label="Parallel runs">
          <NumberField value={w.parallel} min={1} onChange={(v) => v && W((d) => void (d.parallel = Math.round(v)))} />
        </Row>
        <Row label="Insulation">
          <Select value={w.insulation} options={Object.entries(INSULATION).map(([k, v]) => ({ value: k as Wire['insulation'], label: v.label }))} onChange={(v) => W((d) => void (d.insulation = v))} />
        </Row>
        <Row label="Bundled" hint={`Bundled wires are derated ×${project.settings.bundleDerate}`}>
          <Toggle checked={w.bundled !== false} onChange={(v) => W((d) => void (d.bundled = v))} label={w.bundled !== false ? 'In a bundle' : 'Free air / single'} />
        </Row>
        <Row label="Return path" hint="High-voltage runs default to a dedicated return; low-voltage runs follow the project setting">
          <Select
            value={w.returnPath ?? 'default'}
            options={[
              { value: 'default', label: `Project default (${effectiveReturnPath({ ...w, returnPath: undefined }, wr.nominalV, project.settings) === 'wire' ? 'return wire' : 'chassis'})` },
              { value: 'wire', label: 'Dedicated return wire' },
              { value: 'chassis', label: 'Chassis / negligible' },
            ]}
            onChange={(v) => W((d) => void (d.returnPath = v === 'default' ? undefined : v))}
          />
        </Row>
      </Section>

      <Section title="Length & protection">
        <Row label="Length">
          <div className="flex items-center gap-2">
            <Toggle checked={w.lengthMm == null} onChange={(v) => W((d) => void (d.lengthMm = v ? null : auto))} label="Auto" />
            <div className="flex-1">
              <NumberField value={w.lengthMm ?? auto} unit="mm" step={10} disabled={w.lengthMm == null} onChange={(v) => v != null && W((d) => void (d.lengthMm = v))} />
            </div>
          </div>
        </Row>
        <Row label="Inline fuse / CH" hint="PDU channel limit or inline fuse rating">
          <NumberField value={w.protectionA ?? null} unit="A" placeholder="none" onChange={(v) => W((d) => void (d.protectionA = v ?? undefined))} />
        </Row>
        <Row label="Label">
          <TextField value={w.label ?? ''} placeholder="auto" onChange={(v) => W((d) => void (d.label = v || undefined))} />
        </Row>
        <Row label="Harness ref">
          <TextField value={w.harnessRef ?? ''} placeholder="e.g. J3-4" onChange={(v) => W((d) => void (d.harnessRef = v || undefined))} />
        </Row>
      </Section>
    </div>
  );
}
