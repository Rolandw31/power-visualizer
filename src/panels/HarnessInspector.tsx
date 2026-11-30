/**
 * Inspector panels for harness editing: inline connectors, a wire's pass-throughs,
 * and editing many components/wires at once.
 */
import { GitFork, Layers, Plug, Trash2, X, ZapOff } from 'lucide-react';
import { useMemo } from 'react';
import { CONNECTOR_PRESETS } from '../model/library';
import type { Component, Connector, LoadLevel, Wire } from '../model/types';
import { INSULATION, effectiveReturnPath, wireName } from '../model/wire';
import { isClosed, levelOf, type SolveResult, type WireResult } from '../solver/solve';
import { useProject } from '../store/useProject';
import { Bar, Button, NumberField, Row, Section, Stat, TextField } from '../ui/controls';
import { cx } from '../ui/cx';
import { fmtA, fmtW, pct } from '../ui/format';
import { GaugeSelect, Header, IssueList, ShowOnCanvas } from './InspectorParts';

const parsePins = (text: string) =>
  text
    .split(/[,;\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);

/** The one value every item shares, or null when they differ. */
function common<T>(values: T[]): T | null {
  return values.length && values.every((v) => v === values[0]) ? values[0] : null;
}

// =====================================================================================
/** Insert actions and the connectors a wire passes through (inside the wire inspector). */
export function WireHarness({ w, wr }: { w: Wire; wr: WireResult }) {
  const project = useProject((s) => s.project);
  const insertOnWire = useProject((s) => s.insertOnWire);
  const routeThrough = useProject((s) => s.routeThrough);
  const updateWire = useProject((s) => s.updateWire);
  const select = useProject((s) => s.select);
  const through = new Set(w.via?.map((v) => v.connector));
  const free = project.connectors.filter((c) => !through.has(c.id));
  return (
    <Section title="Harness">
      <div className="mb-3 flex gap-1.5">
        <Button variant="outline" title="Split this wire with a fuse sized for its worst steady current" onClick={() => insertOnWire(w.id, 'fuse')}>
          <ZapOff size={13} /> Insert fuse
        </Button>
        <Button variant="outline" title="Split this wire with a splice you can branch from" onClick={() => insertOnWire(w.id, 'splice')}>
          <GitFork size={13} /> Insert splice
        </Button>
      </div>
      <div className="mb-1.5 text-[11.5px] font-medium text-muted">Passes through</div>
      {!w.via?.length && <div className="mb-2 text-[11.5px] text-faint">No inline connectors.</div>}
      {w.via?.map((v, i) => (
        <ViaRow key={v.connector} w={w} index={i} current={Math.abs(wr.current)} live={wr.live && !wr.ignored} onOpen={() => select({ type: 'connector', id: v.connector })} />
      ))}
      <select
        className="field mt-1"
        value=""
        onChange={(e) => {
          const v = e.target.value;
          if (!v) return;
          routeThrough(w.id, v === '__new' ? null : v);
        }}
      >
        <option value="">Route through a connector…</option>
        {free.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
            {c.partNumber ? ` · ${c.partNumber}` : ''}
          </option>
        ))}
        <option value="__new">+ New connector</option>
      </select>
      {w.via && w.via.length > 1 && (
        <button className="mt-1.5 text-[11px] text-faint hover:text-fg" onClick={() => updateWire(w.id, (d) => void d.via?.reverse())}>
          Reverse order
        </button>
      )}
    </Section>
  );
}

function ViaRow({ w, index, current, live, onOpen }: { w: Wire; index: number; current: number; live: boolean; onOpen: () => void }) {
  const v = w.via![index];
  const conn = useProject((s) => s.project.connectors.find((c) => c.id === v.connector));
  const updateWire = useProject((s) => s.updateWire);
  if (!conn) return null;
  const n = Math.max(1, v.pins.length || w.parallel);
  const perPin = current / n;
  return (
    <div className="mb-2 rounded-lg border border-line bg-panel-2 px-2.5 py-2">
      <div className="flex items-center gap-2">
        <button className="flex min-w-0 items-center gap-1.5 text-[12.5px] font-semibold hover:text-accent" onClick={onOpen} title="Open connector">
          <Plug size={13} className="shrink-0 text-muted" />
          <span className="truncate">{conn.name}</span>
        </button>
        <span className="truncate text-[11px] text-faint">{conn.partNumber}</span>
        <button
          className="ml-auto rounded p-0.5 text-faint hover:bg-raised hover:text-err"
          title="Remove from this wire"
          onClick={() =>
            updateWire(w.id, (d) => {
              d.via = d.via?.filter((x) => x.connector !== v.connector);
              if (!d.via?.length) delete d.via;
            })
          }
        >
          <X size={13} />
        </button>
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <span className="text-[11.5px] text-muted">Pins</span>
        <div className="flex-1">
          <TextField
            value={v.pins.join(', ')}
            placeholder={`unassigned (${w.parallel})`}
            onChange={(t) => updateWire(w.id, (d) => void (d.via![index].pins = parsePins(t)))}
          />
        </div>
      </div>
      {live && (
        <div className="mt-2">
          <div className="mb-1 flex justify-between text-[11px]">
            <span className="text-muted">
              {fmtA(perPin)} per contact{n > 1 ? ` × ${n}` : ''}
            </span>
            <span className="tabular font-mono">
              {pct(perPin / conn.pinRatingA)} of {conn.pinRatingA} A
            </span>
          </div>
          <Bar value={perPin} max={conn.pinRatingA} />
        </div>
      )}
    </div>
  );
}

// =====================================================================================
export function ConnectorInspector({ id, r }: { id: string; r: SolveResult }) {
  const project = useProject((s) => s.project);
  const conn = project.connectors.find((c) => c.id === id);
  const update = useProject((s) => s.updateConnector);
  const removeConnector = useProject((s) => s.removeConnector);
  const focus = useProject((s) => s.focus);
  const modeId = useProject((s) => s.modeId);
  const cr = r.connectors[id];
  const rows = useMemo(() => {
    if (!cr) return [];
    const out: { pin: string; wire: Wire; perPinA: number; utilization: number }[] = [];
    for (const c of cr.circuits) {
      const wire = project.wires.find((w) => w.id === c.wire);
      if (!wire) continue;
      const pins = c.pins.length ? c.pins : ['–'];
      for (const pin of pins) out.push({ pin, wire, perPinA: c.perPinA, utilization: c.utilization });
    }
    return out.sort((a, b) => (Number(a.pin) || Infinity) - (Number(b.pin) || Infinity) || a.pin.localeCompare(b.pin));
  }, [cr, project.wires]);
  if (!conn || !cr) return null;
  const wireIds = new Set(cr.circuits.map((c) => c.wire));
  const issues = r.issues.filter((i) => i.targetId === id || (i.code === 'pin-current' && i.targetId && wireIds.has(i.targetId) && i.message.includes(conn.name)));
  const mode = project.modes.find((m) => m.id === modeId);
  const P = (fn: (c: Connector) => void) => update(id, fn);

  return (
    <div>
      <Header
        icon={<Plug size={18} />}
        color="var(--color-accent)"
        title={
          <input
            key={conn.name}
            defaultValue={conn.name}
            className="w-full rounded bg-transparent text-[14px] font-semibold outline-none focus:bg-panel-2"
            onBlur={(e) => e.target.value.trim() && e.target.value !== conn.name && P((d) => void (d.name = e.target.value.trim()))}
            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
          />
        }
        sub={`Inline connector · ${cr.pinsUsed} of ${conn.pinCount} pins used · ${cr.circuits.length} circuits`}
        actions={
          <>
            <ShowOnCanvas sel={{ type: 'connector', id }} />
            <Button title="Delete connector (wires stay, they just stop passing through it)" onClick={() => removeConnector(id)}>
              <Trash2 size={14} />
            </Button>
          </>
        }
      />
      <Section title={`Live · ${mode?.name ?? ''}`}>
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Worst contact" value={fmtA(cr.maxPinA)} sub={`${pct(cr.utilization)} of ${conn.pinRatingA} A`} />
          <Stat label="Contact heat" value={fmtW(cr.lossW)} />
        </div>
        <div className="mt-3">
          <Bar value={cr.utilization} />
        </div>
        {issues.length > 0 && (
          <div className="mt-3">
            <IssueList issues={issues} />
          </div>
        )}
      </Section>
      <Section title="Pin map">
        {rows.length === 0 ? (
          <div className="text-[12px] text-faint">No wires pass through yet. Right-click a wire on the canvas → Through connector.</div>
        ) : (
          <table className="w-full text-[11.5px]">
            <thead>
              <tr className="text-left text-[10.5px] tracking-wider text-faint uppercase">
                <th className="pb-1 font-semibold">Pin</th>
                <th className="pb-1 font-semibold">Circuit</th>
                <th className="pb-1 text-right font-semibold">A / pin</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="py-1 pr-2 font-mono">{row.pin}</td>
                  <td className="max-w-0 py-1 pr-2">
                    <button className="w-full truncate text-left hover:text-accent" onClick={() => focus({ type: 'wire', id: row.wire.id })}>
                      {wireName(project, row.wire)}
                    </button>
                  </td>
                  <td className={cx('tabular py-1 text-right font-mono', row.utilization > 1 ? 'text-err' : row.utilization > 0.8 ? 'text-warn' : '')}>
                    {row.perPinA > 0 ? fmtA(row.perPinA) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {conn.pinCount > cr.pinsUsed && <div className="mt-1.5 text-[11px] text-faint">{conn.pinCount - cr.pinsUsed} positions free.</div>}
      </Section>
      <Section title="Connector">
        <Row label="Preset" hint="Typical values for the contact family. Check the datasheet for your contact size and wire gauge.">
          <select
            className="field"
            value=""
            onChange={(e) => {
              const p = CONNECTOR_PRESETS.find((x) => x.id === e.target.value);
              if (p) P((d) => Object.assign(d, { partNumber: p.label, pinCount: p.pinCount, pinRatingA: p.pinRatingA, contactMilliohm: p.contactMilliohm }));
            }}
          >
            <option value="">Apply a preset…</option>
            {CONNECTOR_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label} · {p.pinRatingA} A
              </option>
            ))}
          </select>
        </Row>
        <Row label="Part / family">
          <TextField value={conn.partNumber ?? ''} placeholder="e.g. DT06-12S" onChange={(v) => P((d) => void (d.partNumber = v || undefined))} />
        </Row>
        <Row label="Positions">
          <NumberField value={conn.pinCount} min={1} onChange={(v) => v && P((d) => void (d.pinCount = Math.round(v)))} />
        </Row>
        <Row label="Contact rating" hint="Continuous current per contact">
          <NumberField value={conn.pinRatingA} unit="A" min={0} onChange={(v) => v && P((d) => void (d.pinRatingA = v))} />
        </Row>
        <Row label="Contact resistance" hint="One mated contact pair. With a dedicated return wire it counts on both legs.">
          <NumberField value={conn.contactMilliohm} unit="mΩ" min={0} step={0.1} onChange={(v) => v != null && P((d) => void (d.contactMilliohm = v))} />
        </Row>
        <Row label="Notes">
          <TextField value={conn.notes ?? ''} multiline onChange={(v) => P((d) => void (d.notes = v || undefined))} />
        </Row>
      </Section>
    </div>
  );
}

// =====================================================================================
const LEVELS: { value: string; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'nominal', label: 'Nominal' },
  { value: 'peak', label: 'Peak' },
];

export function MultiInspector({ componentIds, wireIds, r }: { componentIds: string[]; wireIds: string[]; r: SolveResult }) {
  const project = useProject((s) => s.project);
  const mutate = useProject((s) => s.mutate);
  const remove = useProject((s) => s.remove);
  const select = useProject((s) => s.select);
  const modeId = useProject((s) => s.modeId);
  const cs = useMemo(() => new Set(componentIds), [componentIds]);
  const ws = useMemo(() => new Set(wireIds), [wireIds]);
  const comps = project.components.filter((c) => cs.has(c.id));
  const wires = project.wires.filter((w) => ws.has(w.id));
  const mode = project.modes.find((m) => m.id === modeId);

  const W = (fn: (w: Wire) => void) =>
    mutate((d) => {
      for (const w of d.wires) if (ws.has(w.id)) fn(w);
    });
  const C = (fn: (c: Component) => void) =>
    mutate((d) => {
      for (const c of d.components) if (cs.has(c.id)) fn(c);
    });

  const wrs = wires.map((w) => r.wires[w.id]).filter((x) => x && x.live && !x.ignored);
  const worst = wrs.reduce((m, x) => Math.max(m, x.utilization), 0);
  const loss = wrs.reduce((m, x) => m + x.loss, 0);
  const demand = comps.filter((c): c is Extract<Component, { kind: 'load' | 'motor' }> => c.kind === 'load' || c.kind === 'motor');
  const switches = comps.filter((c) => c.kind === 'protection');
  const lvl = common(demand.map((c) => JSON.stringify(levelOf(c, modeId))));
  const closed = common(switches.map((c) => isClosed(c, modeId)));
  const ret = common(wires.map((w) => w.returnPath ?? 'default'));
  const bundled = common(wires.map((w) => w.bundled !== false));

  return (
    <div>
      <Header
        icon={<Layers size={18} />}
        color="var(--color-accent)"
        title={<div className="text-[14px] font-semibold">{comps.length + wires.length} selected</div>}
        sub={`${comps.length} parts · ${wires.length} wires · edits apply to all, as one undo step`}
        actions={
          <>
            <ShowOnCanvas sel={{ type: 'multi', components: componentIds, wires: wireIds }} />
            <Button title="Delete all selected (Del)" onClick={() => remove({ components: componentIds, wires: wireIds })}>
              <Trash2 size={14} />
            </Button>
          </>
        }
      />
      {wires.length > 0 && (
        <Section title={`Wires · ${wires.length}`}>
          {wrs.length > 0 && (
            <div className="mb-3 grid grid-cols-2 gap-2">
              <Stat label="Worst ampacity use" value={pct(worst)} color={worst > 1 ? 'var(--color-err)' : worst > 0.8 ? 'var(--color-warn)' : undefined} />
              <Stat label="Copper loss" value={fmtW(loss)} sub={`${wrs.length} live`} />
            </div>
          )}
          <Row label="Gauge">
            <GaugeSelect value={common(wires.map((w) => w.gauge))} onChange={(g) => W((w) => void (w.gauge = g))} />
          </Row>
          <Row label="Parallel runs">
            <NumberField value={common(wires.map((w) => w.parallel))} placeholder="mixed" min={1} onChange={(v) => v && W((w) => void (w.parallel = Math.round(v)))} />
          </Row>
          <Row label="Insulation">
            <select className="field" value={common(wires.map((w) => w.insulation)) ?? ''} onChange={(e) => e.target.value && W((w) => void (w.insulation = e.target.value as Wire['insulation']))}>
              {common(wires.map((w) => w.insulation)) == null && <option value="">Mixed</option>}
              {Object.entries(INSULATION).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Bundled">
            <select className="field" value={bundled == null ? '' : bundled ? 'yes' : 'no'} onChange={(e) => e.target.value && W((w) => void (w.bundled = e.target.value === 'yes'))}>
              {bundled == null && <option value="">Mixed</option>}
              <option value="yes">In a bundle</option>
              <option value="no">Free air / single</option>
            </select>
          </Row>
          <Row label="Return path">
            <select
              className="field"
              value={ret ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                if (v) W((w) => void (w.returnPath = v === 'default' ? undefined : (v as Wire['returnPath'])));
              }}
            >
              {ret == null && <option value="">Mixed</option>}
              <option value="default">Project default</option>
              <option value="wire">Dedicated return wire</option>
              <option value="chassis">Chassis / negligible</option>
            </select>
          </Row>
          <Row label="Carries">
            <select className="field" value={common(wires.map((w) => w.kind)) ?? ''} onChange={(e) => e.target.value && W((w) => void (w.kind = e.target.value as Wire['kind']))}>
              {common(wires.map((w) => w.kind)) == null && <option value="">Mixed</option>}
              <option value="power">Power (solved)</option>
              <option value="signal">Signal (drawn only)</option>
            </select>
          </Row>
          <Row label="Length">
            <Button variant="outline" disabled={wires.every((w) => w.lengthMm == null)} onClick={() => W((w) => void (w.lengthMm = null))}>
              Set all to auto
            </Button>
          </Row>
        </Section>
      )}
      {comps.length > 0 && (
        <Section title={`Parts · ${comps.length}`}>
          <Row label="Subsystem">
            <TextField
              value={common(comps.map((c) => c.subsystem ?? '')) ?? ''}
              placeholder={common(comps.map((c) => c.subsystem ?? '')) == null ? 'mixed' : 'none'}
              onChange={(v) => C((c) => void (c.subsystem = v || undefined))}
            />
          </Row>
          {demand.length > 0 && (
            <Row label={`Demand · ${mode?.name ?? ''}`} hint={`${demand.length} loads and motors in this selection`}>
              <select
                className="field"
                value={lvl && ['"off"', '"nominal"', '"peak"'].includes(lvl) ? JSON.parse(lvl) : ''}
                onChange={(e) => {
                  const v = e.target.value as LoadLevel;
                  if (v) C((c) => (c.kind === 'load' || c.kind === 'motor') && void (c.modes[modeId] = { ...c.modes[modeId], level: v }));
                }}
              >
                {(lvl == null || !['"off"', '"nominal"', '"peak"'].includes(lvl)) && <option value="">Mixed / custom</option>}
                {LEVELS.map((l) => (
                  <option key={l.value} value={l.value}>
                    {l.label}
                  </option>
                ))}
              </select>
            </Row>
          )}
          {switches.length > 0 && (
            <Row label={`Contacts · ${mode?.name ?? ''}`} hint={`${switches.length} fuses, relays and switches in this selection`}>
              <select
                className="field"
                value={closed == null ? '' : closed ? 'closed' : 'open'}
                onChange={(e) => e.target.value && C((c) => c.kind === 'protection' && void (c.modes[modeId] = { ...c.modes[modeId], closed: e.target.value === 'closed' }))}
              >
                {closed == null && <option value="">Mixed</option>}
                <option value="closed">Closed</option>
                <option value="open">Open</option>
              </select>
            </Row>
          )}
        </Section>
      )}
      <Section title="In this selection" defaultOpen={comps.length + wires.length <= 12}>
        <div className="flex flex-col">
          {comps.map((c) => (
            <button key={c.id} className="truncate rounded px-1.5 py-0.5 text-left text-[12px] text-muted hover:bg-raised hover:text-fg" onClick={() => select({ type: 'component', id: c.id })}>
              {c.name}
            </button>
          ))}
          {wires.map((w) => (
            <button key={w.id} className="truncate rounded px-1.5 py-0.5 text-left text-[12px] text-faint hover:bg-raised hover:text-fg" onClick={() => select({ type: 'wire', id: w.id })}>
              ⟶ {wireName(project, w)} · {w.gauge}
              {r.wires[w.id] && effectiveReturnPath(w, r.wires[w.id].nominalV, project.settings) === 'chassis' ? ' · chassis' : ''}
            </button>
          ))}
        </div>
      </Section>
    </div>
  );
}
