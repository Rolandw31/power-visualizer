/**
 * Power-flow solver: "budget + wire drop".
 *
 * The network is treated as a forest of radial trees rooted at sources (the way a
 * vehicle harness is actually built). Each node has exactly one feeding wire.
 * We iterate two passes until currents converge:
 *
 *   1. Downward  — propagate voltages from each source through wires, contacts and
 *                  converters, using the previous iteration's currents for I·R drops.
 *   2. Upward    — every node computes its input current/power from its terminal
 *                  voltage (constant-power loads draw more as voltage sags) and the
 *                  currents of its children; converters reflect output power back
 *                  through their efficiency.
 *
 * See docs/SOLVER.md for the full derivation and limitations.
 */
import { packCapacityAh, packNominalV, packOcv, packResistance, packUsableWh } from '../model/battery';
import type { Component, LoadLevel, Project, Wire } from '../model/types';
import { effectiveReturnPath, wireAmpacity, wireConductorResistance, wireLengthMm, wireLoopResistance } from '../model/wire';

export type Severity = 'error' | 'warning' | 'info';

export interface Issue {
  severity: Severity;
  targetType: 'component' | 'wire' | 'connector' | 'project';
  targetId?: string;
  code: string;
  message: string;
}

export interface NodeResult {
  id: string;
  /** Has a live path back to a source in this mode. */
  powered: boolean;
  /** Feeds its outputs (false for open contacts, browned-out converters). */
  outputLive: boolean;
  vin: number;
  vout: number;
  /** Input current. For AC-fed nodes this is RMS line current. */
  iin: number;
  pin: number;
  pout: number;
  /** Heat dissipated in this component, W. */
  loss: number;
  /** Nominal voltage of the domain this node's output belongs to. */
  nominalV: number;
  ac: boolean;
  depth: number;
  /** Mechanical output for motors, W. */
  mechW?: number;
}

export interface WireResult {
  id: string;
  current: number;
  /** Power entering the wire at the sending end, W. */
  power: number;
  drop: number;
  dropPct: number;
  loss: number;
  lengthMm: number;
  /** Total resistance of the run including connector contacts, Ω. */
  resistance: number;
  /** Part of `resistance` that is connector contacts, Ω. */
  contactResistance: number;
  /** Part of `loss` dissipated in connector contacts, W. */
  contactLoss: number;
  ampacity: number;
  utilization: number;
  ac: boolean;
  nominalV: number;
  /** Wire is not part of the solved tree (signal wire, duplicate feed, dangling). */
  ignored: boolean;
  live: boolean;
}

export interface SourceResult {
  id: string;
  voc: number;
  vterm: number;
  current: number;
  power: number;
  internalLoss: number;
  cRate: number;
  cellCurrent: number;
  usableWh: number;
  /** Hours at this mode's draw (Infinity when idle or charging). */
  runtimeH: number;
}

export interface ConnectorPinUse {
  wire: string;
  pins: string[];
  /** Current through each contact of this circuit, A. */
  perPinA: number;
  utilization: number;
}

export interface ConnectorResult {
  id: string;
  circuits: ConnectorPinUse[];
  /** Distinct pins assigned. */
  pinsUsed: number;
  maxPinA: number;
  /** Worst per-contact current / rating. */
  utilization: number;
  /** Heat in this connector's contacts, W. */
  lossW: number;
}

export interface Totals {
  sourcePowerW: number;
  loadPowerW: number;
  mechanicalW: number;
  wireLossW: number;
  conversionLossW: number;
  contactLossW: number;
  sourceLossW: number;
  efficiency: number;
  byCategory: Record<string, number>;
}

export interface SolveResult {
  modeId: string;
  nodes: Record<string, NodeResult>;
  wires: Record<string, WireResult>;
  sources: Record<string, SourceResult>;
  connectors: Record<string, ConnectorResult>;
  issues: Issue[];
  totals: Totals;
  iterations: number;
  converged: boolean;
  /** Topological order of the solved tree(s). */
  order: string[];
  solveMs: number;
}

const SQRT3 = Math.sqrt(3);

export function levelOf(c: Component, modeId: string): LoadLevel {
  return c.modes[modeId]?.level ?? 'nominal';
}

export function isClosed(c: Component, modeId: string): boolean {
  if (c.kind !== 'protection') return true;
  return c.modes[modeId]?.closed ?? c.params.defaultClosed;
}

function levelValue(level: LoadLevel, nominal: number, peak: number): number {
  if (level === 'off') return 0;
  if (level === 'nominal') return nominal;
  if (level === 'peak') return peak;
  return level.custom;
}

/** Mechanical power (W) a motor is asked for in this mode. */
export function motorDemandW(c: Extract<Component, { kind: 'motor' }>, modeId: string): number {
  return levelValue(levelOf(c, modeId), c.params.nominalKW, c.params.peakKW) * 1000;
}

export interface SolveOptions {
  /** Per-source state of charge (0..1), overriding everything else. Used by the duty-profile simulation. */
  soc?: Record<string, number>;
  /** One SoC (0..1) applied to every source, e.g. the toolbar's Full / 50% / Empty. */
  socOverride?: number | null;
}

export function sourceSoc(c: Extract<Component, { kind: 'source' }>, opts?: SolveOptions): number {
  return opts?.soc?.[c.id] ?? opts?.socOverride ?? c.params.soc;
}

export function solve(project: Project, modeId: string, opts?: SolveOptions): SolveResult {
  const t0 = performance.now();
  const s = project.settings;
  const issues: Issue[] = [];
  const comps = new Map(project.components.map((c) => [c.id, c]));
  const conns = new Map((project.connectors ?? []).map((c) => [c.id, c]));

  // ---------- topology ----------
  const powerWires = project.wires.filter(
    (w) => w.kind === 'power' && comps.has(w.from) && comps.has(w.to) && w.from !== w.to,
  );
  const feed = new Map<string, Wire>();
  const ignoredWires = new Set<string>();
  for (const w of powerWires) {
    const target = comps.get(w.to)!;
    if (target.kind === 'source') {
      ignoredWires.add(w.id);
      issues.push({
        severity: 'info',
        targetType: 'wire',
        targetId: w.id,
        code: 'into-source',
        message: `Wire into source "${target.name}" is not solved (charging is not modelled).`,
      });
      continue;
    }
    if (feed.has(w.to)) {
      ignoredWires.add(w.id);
      issues.push({
        severity: 'warning',
        targetType: 'wire',
        targetId: w.id,
        code: 'parallel-feed',
        message: `"${target.name}" has more than one feed. Only the first is solved; parallel feeds are not supported by the budget solver.`,
      });
      continue;
    }
    feed.set(w.to, w);
  }
  const children = new Map<string, Wire[]>();
  for (const w of feed.values()) {
    const list = children.get(w.from) ?? [];
    list.push(w);
    children.set(w.from, list);
  }

  // BFS from sources over the tree
  const order: string[] = [];
  const depth = new Map<string, number>();
  const sources = project.components.filter((c): c is Extract<Component, { kind: 'source' }> => c.kind === 'source');
  for (const src of sources) {
    const queue = [src.id];
    depth.set(src.id, 0);
    while (queue.length) {
      const id = queue.shift()!;
      order.push(id);
      for (const w of children.get(id) ?? []) {
        if (depth.has(w.to)) continue; // cycle guard
        depth.set(w.to, depth.get(id)! + 1);
        queue.push(w.to);
      }
    }
  }
  const reachable = new Set(order);

  // ---------- nominal domains (mode-independent) ----------
  const nominalV = new Map<string, number>();
  const isAc = new Map<string, boolean>();
  for (const id of order) {
    const c = comps.get(id)!;
    const parent = feed.get(id)?.from;
    const pv = parent ? (nominalV.get(parent) ?? 0) : 0;
    const pac = parent ? (isAc.get(parent) ?? false) : false;
    if (c.kind === 'source') {
      nominalV.set(id, packNominalV(c.params));
      isAc.set(id, false);
    } else if (c.kind === 'converter') {
      nominalV.set(id, c.params.vout);
      isAc.set(id, false);
    } else if (c.kind === 'inverter') {
      nominalV.set(id, pv * c.params.modulation * Math.SQRT1_2);
      isAc.set(id, true);
    } else {
      nominalV.set(id, pv);
      isAc.set(id, pac);
    }
  }

  // ---------- iteration state ----------
  const vin = new Map<string, number>();
  const vout = new Map<string, number>();
  const iin = new Map<string, number>();
  const pin = new Map<string, number>();
  const pout = new Map<string, number>();
  const live = new Map<string, boolean>();
  const powered = new Map<string, boolean>();
  const mech = new Map<string, number>();
  const wI = new Map<string, number>();
  const wP = new Map<string, number>();
  const wDrop = new Map<string, number>();
  const wLoss = new Map<string, number>();
  const wR = new Map<string, number>();
  const wLen = new Map<string, number>();
  const wCR = new Map<string, number>();
  const brownout = new Set<string>();

  for (const w of feed.values()) {
    const a = comps.get(w.from)!;
    const b = comps.get(w.to)!;
    const len = wireLengthMm(w, a.physical, b.physical, s);
    wLen.set(w.id, len);
    const ac = isAc.get(w.from) ?? false;
    const nomV = nominalV.get(w.from) ?? 0;
    const rc = contactResistance(w, ac, nomV);
    wCR.set(w.id, rc);
    wR.set(w.id, (ac ? wireConductorResistance(w, len, s) : wireLoopResistance(w, len, s, nomV)) + rc);
  }

  /** Series resistance of the connector contacts on a run (both legs with a dedicated return). */
  function contactResistance(w: Wire, ac: boolean, nomV: number): number {
    if (!w.via?.length) return 0;
    let r = 0;
    for (const v of w.via) {
      const c = conns.get(v.connector);
      if (c) r += c.contactMilliohm / 1000 / Math.max(1, v.pins.length || w.parallel);
    }
    return !ac && effectiveReturnPath(w, nomV, s) === 'wire' ? 2 * r : r;
  }

  let iterations = 0;
  let converged = false;
  const MAX_IT = 200;

  for (iterations = 1; iterations <= MAX_IT; iterations++) {
    brownout.clear();
    // ----- downward pass -----
    for (const id of order) {
      const c = comps.get(id)!;
      if (c.kind === 'source') {
        const voc = packOcv(c.params, sourceSoc(c, opts));
        const iout = sumChildCurrent(id);
        vin.set(id, voc);
        vout.set(id, voc - iout * packResistance(c.params));
        powered.set(id, true);
        live.set(id, true);
        continue;
      }
      const fw = feed.get(id)!;
      const parentLive = live.get(fw.from) ?? false;
      const ac = isAc.get(fw.from) ?? false;
      const v = parentLive ? (vout.get(fw.from) ?? 0) - (ac ? 0 : (wDrop.get(fw.id) ?? 0)) : 0;
      vin.set(id, Math.max(0, v));
      powered.set(id, parentLive);
      const I = iin.get(id) ?? 0;
      let o = 0;
      let isLive = parentLive;
      switch (c.kind) {
        case 'converter': {
          const ok = parentLive && v >= c.params.minVin;
          if (parentLive && !ok) brownout.add(id);
          isLive = ok;
          o = ok ? c.params.vout : 0;
          break;
        }
        case 'inverter': {
          const ok = parentLive && v >= c.params.minVin;
          if (parentLive && !ok) brownout.add(id);
          isLive = ok;
          o = ok ? v * c.params.modulation * Math.SQRT1_2 : 0;
          break;
        }
        case 'distribution':
          o = v - I * (c.params.contactResistanceMilliohm / 1000);
          break;
        case 'protection': {
          const closed = isClosed(c, modeId);
          isLive = parentLive && closed;
          o = isLive ? v - I * (c.params.resistanceMilliohm / 1000) : 0;
          break;
        }
        default:
          o = v;
      }
      vout.set(id, Math.max(0, o));
      live.set(id, isLive);
    }

    // ----- upward pass -----
    let maxDelta = 0;
    for (let k = order.length - 1; k >= 0; k--) {
      const id = order[k];
      const c = comps.get(id)!;
      const v = vin.get(id) ?? 0;
      const fw = feed.get(id);
      const fedAc = fw ? (isAc.get(fw.from) ?? false) : false;
      const childI = sumChildCurrent(id);
      const childP = sumChildPower(id);
      let I = 0;
      let Pin = 0;
      let Pout = childP;

      if (c.kind === 'source') {
        I = childI;
        Pout = childP;
        Pin = childP + I * I * packResistance(c.params);
      } else if (!(powered.get(id) ?? false) || v <= 0) {
        I = 0;
        Pin = 0;
        Pout = 0;
      } else {
        switch (c.kind) {
          case 'load': {
            const lvl = levelOf(c, modeId);
            const val = levelValue(lvl, c.params.nominal, c.params.peak);
            if (lvl !== 'off' && v < 0.5 * c.params.minV) {
              brownout.add(id); // undervoltage lock-out: load drops off
              I = 0;
            } else if (c.params.model === 'power') I = val / v;
            else if (c.params.model === 'current') I = val;
            else I = val > 0 ? v / val : 0;
            Pin = v * I;
            Pout = 0;
            // pass-through children (daisy-chained loads)
            I += childI;
            Pin += childP;
            break;
          }
          case 'motor': {
            const pm = motorDemandW(c, modeId);
            const pe = pm >= 0 ? pm / c.params.efficiency : pm * c.params.efficiency;
            mech.set(id, pm);
            Pin = pe;
            const drive = fw ? comps.get(fw.from) : undefined;
            const pf = drive?.kind === 'inverter' ? drive.params.powerFactor : 0.9;
            I = fedAc ? pe / (SQRT3 * v * pf) : pe / v;
            Pout = pm;
            break;
          }
          case 'converter': {
            if (!(live.get(id) ?? false)) {
              I = c.params.quiescentW / v;
              Pin = c.params.quiescentW;
              Pout = 0;
              break;
            }
            if (c.params.topology === 'linear') {
              const iout = childP / Math.max(1e-9, c.params.vout);
              I = iout + c.params.quiescentW / v;
              Pin = v * I;
            } else {
              Pin = childP / c.params.efficiency + c.params.quiescentW;
              I = Pin / v;
            }
            break;
          }
          case 'inverter': {
            if (!(live.get(id) ?? false)) {
              Pin = c.params.quiescentW;
              I = Pin / v;
              Pout = 0;
              break;
            }
            Pin = (childP >= 0 ? childP / c.params.efficiency : childP * c.params.efficiency) + c.params.quiescentW;
            I = Pin / v;
            break;
          }
          case 'distribution': {
            const q = c.params.quiescentW;
            I = childI + (fedAc ? 0 : q / v);
            const rc = c.params.contactResistanceMilliohm / 1000;
            Pin = childP + q + (fedAc ? 3 : 1) * I * I * rc;
            break;
          }
          case 'protection': {
            I = childI;
            const r = c.params.resistanceMilliohm / 1000;
            Pin = childP + (fedAc ? 3 : 1) * I * I * r;
            break;
          }
        }
      }

      const prev = iin.get(id) ?? 0;
      maxDelta = Math.max(maxDelta, Math.abs(I - prev) / Math.max(1e-3, Math.abs(I)));
      iin.set(id, I);
      pin.set(id, Pin);
      pout.set(id, Pout);

      if (fw) {
        const R = wR.get(fw.id) ?? 0;
        const loss = (fedAc ? 3 : 1) * I * I * R;
        wI.set(fw.id, I);
        wDrop.set(fw.id, fedAc ? SQRT3 * I * R : I * R);
        wLoss.set(fw.id, loss);
        wP.set(fw.id, Pin + loss);
      }
    }

    if (iterations > 1 && maxDelta < 1e-7) {
      converged = true;
      break;
    }
  }

  if (!converged) {
    issues.push({
      severity: 'error',
      targetType: 'project',
      code: 'no-convergence',
      message: 'Solver did not converge — a constant-power load may be collapsing its supply voltage.',
    });
  }

  function sumChildCurrent(id: string) {
    let t = 0;
    for (const w of children.get(id) ?? []) t += wI.get(w.id) ?? 0;
    return t;
  }
  function sumChildPower(id: string) {
    let t = 0;
    for (const w of children.get(id) ?? []) t += wP.get(w.id) ?? 0;
    return t;
  }

  // ---------- results ----------
  const nodes: Record<string, NodeResult> = {};
  for (const c of project.components) {
    const r = reachable.has(c.id);
    const Pin = pin.get(c.id) ?? 0;
    const Pout = pout.get(c.id) ?? 0;
    nodes[c.id] = {
      id: c.id,
      powered: r && (powered.get(c.id) ?? false),
      outputLive: r && (live.get(c.id) ?? false),
      vin: vin.get(c.id) ?? 0,
      vout: vout.get(c.id) ?? 0,
      iin: iin.get(c.id) ?? 0,
      pin: Pin,
      pout: Pout,
      loss: c.kind === 'load' ? Pin - sumChildPower(c.id) : Pin - Pout,
      nominalV: nominalV.get(c.id) ?? 0,
      ac: isAc.get(c.id) ?? false,
      depth: depth.get(c.id) ?? -1,
      mechW: mech.get(c.id),
    };
    if (!r && c.kind !== 'source') {
      issues.push({
        severity: c.kind === 'load' || c.kind === 'motor' ? 'warning' : 'info',
        targetType: 'component',
        targetId: c.id,
        code: 'unconnected',
        message: `"${c.name}" is not connected to any source.`,
      });
    }
  }

  const wires: Record<string, WireResult> = {};
  for (const w of project.wires) {
    const solved = feed.get(w.to)?.id === w.id;
    const a = comps.get(w.from);
    const b = comps.get(w.to);
    const len = wLen.get(w.id) ?? (a && b ? wireLengthMm(w, a.physical, b.physical, s) : 0);
    const I = solved ? (wI.get(w.id) ?? 0) : 0;
    const amp = wireAmpacity(w, s);
    const supplyV = solved ? (vout.get(w.from) ?? 0) : 0;
    const drop = solved ? (wDrop.get(w.id) ?? 0) : 0;
    const R = wR.get(w.id) ?? 0;
    const loss = solved ? (wLoss.get(w.id) ?? 0) : 0;
    const rc = wCR.get(w.id) ?? 0;
    wires[w.id] = {
      id: w.id,
      current: I,
      power: solved ? (wP.get(w.id) ?? 0) : 0,
      drop,
      dropPct: supplyV > 0 ? (100 * drop) / supplyV : 0,
      loss,
      lengthMm: len,
      resistance: R,
      contactResistance: rc,
      contactLoss: R > 0 ? (loss * rc) / R : 0,
      ampacity: amp,
      utilization: amp > 0 ? Math.abs(I) / amp : 0,
      ac: a ? (isAc.get(a.id) ?? false) : false,
      nominalV: a ? (nominalV.get(a.id) ?? 0) : 0,
      ignored: !solved || ignoredWires.has(w.id),
      live: solved && (live.get(w.from) ?? false),
    };
  }

  // ---------- checks ----------
  const transient = project.modes.find((m) => m.id === modeId)?.transient ?? false;
  const overSev: Severity = transient ? 'warning' : 'error';
  const peakNote = transient ? ' (short-duration peak)' : '';
  for (const w of project.wires) {
    const r = wires[w.id];
    if (r.ignored || !r.live) continue;
    const I = Math.abs(r.current);
    const name = wireName(w);
    if (r.utilization > 1)
      issues.push(issue(overSev, 'wire', w.id, 'ampacity', `${name}: ${fmtA(I)} exceeds ${w.gauge} continuous capacity (${fmtA(r.ampacity)})${peakNote}.`));
    else if (r.utilization > 0.8)
      issues.push(issue('warning', 'wire', w.id, 'ampacity', `${name}: ${Math.round(r.utilization * 100)}% of ${w.gauge} capacity.`));
    if (!r.ac && r.dropPct > s.maxDropPct)
      issues.push(issue('warning', 'wire', w.id, 'drop', `${name}: ${r.dropPct.toFixed(1)}% voltage drop (limit ${s.maxDropPct}%).`));
    if (w.protectionA != null) {
      if (I > w.protectionA)
        issues.push(issue('error', 'wire', w.id, 'channel-trip', `${name}: ${fmtA(I)} trips the ${w.protectionA} A channel/fuse.`));
      else if (I > 0.8 * w.protectionA)
        issues.push(issue('warning', 'wire', w.id, 'channel-margin', `${name}: ${Math.round((100 * I) / w.protectionA)}% of ${w.protectionA} A channel limit.`));
      if (w.protectionA > r.ampacity)
        issues.push(issue('warning', 'wire', w.id, 'unprotected', `${name}: ${w.protectionA} A protection is larger than the wire can carry (${fmtA(r.ampacity)}).`));
    }
  }

  // ---------- connectors ----------
  const connectors: Record<string, ConnectorResult> = {};
  for (const c of conns.values()) connectors[c.id] = { id: c.id, circuits: [], pinsUsed: 0, maxPinA: 0, utilization: 0, lossW: 0 };
  const pinOwners = new Map<string, Map<string, string[]>>();
  for (const w of project.wires) {
    const r = wires[w.id];
    for (const v of w.via ?? []) {
      const c = conns.get(v.connector);
      if (!c) continue;
      const res = connectors[c.id];
      const on = !r.ignored && r.live;
      const perPinA = on ? Math.abs(r.current) / Math.max(1, v.pins.length || w.parallel) : 0;
      const utilization = c.pinRatingA > 0 ? perPinA / c.pinRatingA : 0;
      res.circuits.push({ wire: w.id, pins: v.pins, perPinA, utilization });
      res.maxPinA = Math.max(res.maxPinA, perPinA);
      res.utilization = Math.max(res.utilization, utilization);
      // contact loss of this pass, as a share of the run's total contact resistance
      const ownR = c.contactMilliohm / 1000 / Math.max(1, v.pins.length || w.parallel);
      const allR = r.contactResistance / (!r.ac && effectiveReturnPath(w, r.nominalV, s) === 'wire' ? 2 : 1);
      if (allR > 0) res.lossW += (r.contactLoss * ownR) / allR;
      const owners = pinOwners.get(c.id) ?? new Map<string, string[]>();
      for (const pin of v.pins) owners.set(pin, [...(owners.get(pin) ?? []), w.id]);
      pinOwners.set(c.id, owners);
      if (on && w.kind === 'power') {
        const name = wireName(w);
        if (utilization > 1)
          issues.push(issue(overSev, 'wire', w.id, 'pin-current', `${name}: ${fmtA(perPinA)} per contact through ${c.name} exceeds its ${c.pinRatingA} A rating${peakNote}.`));
        else if (utilization > 0.8)
          issues.push(issue('warning', 'wire', w.id, 'pin-current', `${name}: ${Math.round(utilization * 100)}% of the ${c.pinRatingA} A contact rating in ${c.name}.`));
      }
    }
  }
  for (const c of conns.values()) {
    const owners = pinOwners.get(c.id);
    if (!owners) continue;
    connectors[c.id].pinsUsed = owners.size;
    for (const [pin, ws] of owners) {
      if (new Set(ws).size > 1) issues.push(issue('warning', 'connector', c.id, 'pin-conflict', `${c.name}: pin ${pin} is assigned to ${new Set(ws).size} wires.`));
      const n = Number(pin);
      if (Number.isInteger(n) && (n < 1 || n > c.pinCount)) issues.push(issue('warning', 'connector', c.id, 'pin-range', `${c.name}: pin ${pin} is outside its ${c.pinCount} positions.`));
    }
    if (owners.size > c.pinCount) issues.push(issue('error', 'connector', c.id, 'pin-count', `${c.name}: ${owners.size} pins assigned, but it only has ${c.pinCount}.`));
  }

  const srcResults: Record<string, SourceResult> = {};
  for (const c of project.components) {
    const n = nodes[c.id];
    if (c.kind === 'source') {
      const p = c.params;
      const I = n.iin;
      const P = n.vout * I;
      const usable = packUsableWh(p);
      const cellI = I / Math.max(1, p.parallel);
      srcResults[c.id] = {
        id: c.id,
        voc: n.vin,
        vterm: n.vout,
        current: I,
        power: P,
        internalLoss: I * I * packResistance(p),
        cRate: I / packCapacityAh(p),
        cellCurrent: cellI,
        usableWh: usable,
        runtimeH: P > 1e-6 ? usable / P : Infinity,
      };
      const cellLimit = transient ? (p.cell.maxPulseA ?? p.cell.maxContinuousA) : p.cell.maxContinuousA;
      const limitName = transient && p.cell.maxPulseA ? 'pulse' : 'continuous';
      if (Math.abs(cellI) > cellLimit)
        issues.push(issue('error', 'component', c.id, 'cell-current', `${c.name}: ${Math.abs(cellI).toFixed(1)} A per cell exceeds the ${cellLimit} A ${limitName} rating.`));
      else if (Math.abs(cellI) > 0.8 * cellLimit)
        issues.push(issue('warning', 'component', c.id, 'cell-current', `${c.name}: ${Math.abs(cellI).toFixed(1)} A per cell (${Math.round((100 * Math.abs(cellI)) / cellLimit)}% of ${limitName} rating).`));
      if (n.vout < p.cell.cutoffV * p.series)
        issues.push(issue('error', 'component', c.id, 'sag', `${c.name}: terminal voltage sags to ${n.vout.toFixed(1)} V, below the ${(p.cell.cutoffV * p.series).toFixed(1)} V cutoff.`));
      if (p.powerLimitKW && P > p.powerLimitKW * 1000)
        issues.push(issue('error', 'component', c.id, 'power-limit', `${c.name}: ${(P / 1000).toFixed(1)} kW exceeds the ${p.powerLimitKW} kW limit.`));
      continue;
    }
    if (!n.powered) continue;
    switch (c.kind) {
      case 'load': {
        const lvl = levelOf(c, modeId);
        if (lvl === 'off') break;
        if (brownout.has(c.id))
          issues.push(issue('error', 'component', c.id, 'brownout', `${c.name}: supply ${n.vin.toFixed(1)} V is far below its ${c.params.minV} V minimum — load drops out.`));
        else if (n.vin < c.params.minV)
          issues.push(issue('error', 'component', c.id, 'undervoltage', `${c.name}: ${n.vin.toFixed(2)} V is below its ${c.params.minV} V minimum.`));
        if (n.vin > c.params.maxV)
          issues.push(issue('error', 'component', c.id, 'overvoltage', `${c.name}: ${n.vin.toFixed(1)} V exceeds its ${c.params.maxV} V maximum.`));
        break;
      }
      case 'converter':
        if (brownout.has(c.id))
          issues.push(issue('error', 'component', c.id, 'uvlo', `${c.name}: input ${n.vin.toFixed(1)} V below ${c.params.minVin} V — output off.`));
        if (n.vin > c.params.maxVin)
          issues.push(issue('error', 'component', c.id, 'ovin', `${c.name}: input ${n.vin.toFixed(1)} V above ${c.params.maxVin} V max.`));
        if (n.pout > c.params.maxOutW)
          issues.push(issue('error', 'component', c.id, 'overload', `${c.name}: ${n.pout.toFixed(0)} W output exceeds ${c.params.maxOutW} W rating.`));
        else if (n.pout > 0.8 * c.params.maxOutW)
          issues.push(issue('warning', 'component', c.id, 'overload', `${c.name}: ${Math.round((100 * n.pout) / c.params.maxOutW)}% of rated output.`));
        break;
      case 'inverter':
        if (brownout.has(c.id))
          issues.push(issue('error', 'component', c.id, 'uvlo', `${c.name}: DC bus ${n.vin.toFixed(0)} V below ${c.params.minVin} V — drive disabled.`));
        if (n.pin > c.params.maxPowerKW * 1000)
          issues.push(issue('error', 'component', c.id, 'overload', `${c.name}: ${(n.pin / 1000).toFixed(1)} kW exceeds ${c.params.maxPowerKW} kW rating.`));
        break;
      case 'motor':
        if (Math.abs(n.mechW ?? 0) > c.params.peakKW * 1000)
          issues.push(issue('error', 'component', c.id, 'overload', `${c.name}: demand exceeds ${c.params.peakKW} kW peak.`));
        break;
      case 'protection': {
        const I = Math.abs(n.iin);
        if (I > c.params.ratingA)
          issues.push(issue('error', 'component', c.id, 'trip', `${c.name}: ${fmtA(I)} exceeds ${c.params.ratingA} A rating.`));
        else if (I > c.params.derate * c.params.ratingA)
          issues.push(issue('warning', 'component', c.id, 'derate', `${c.name}: ${fmtA(I)} is above ${Math.round(c.params.derate * 100)}% of rating (${c.params.ratingA} A).`));
        // does this device protect the wires it feeds?
        for (const w of children.get(c.id) ?? []) {
          if (w.protectionA != null) continue;
          const amp = wires[w.id].ampacity;
          if (c.params.style !== 'switch' && c.params.style !== 'contactor' && c.params.style !== 'relay' && c.params.ratingA > amp)
            issues.push(issue('warning', 'wire', w.id, 'unprotected', `${wireName(w)}: fed through a ${c.params.ratingA} A ${c.params.style}, but only rated ${fmtA(amp)}.`));
        }
        break;
      }
      case 'distribution':
        if (c.params.ratingA && Math.abs(n.iin) > c.params.ratingA)
          issues.push(issue('error', 'component', c.id, 'overload', `${c.name}: ${fmtA(n.iin)} through a ${c.params.ratingA} A rated part.`));
        break;
    }
  }

  // ---------- totals ----------
  const totals: Totals = {
    sourcePowerW: 0,
    loadPowerW: 0,
    mechanicalW: 0,
    wireLossW: 0,
    conversionLossW: 0,
    contactLossW: 0,
    sourceLossW: 0,
    efficiency: 0,
    byCategory: {},
  };
  for (const c of project.components) {
    const n = nodes[c.id];
    if (c.kind === 'source') {
      totals.sourcePowerW += srcResults[c.id].power;
      totals.sourceLossW += srcResults[c.id].internalLoss;
    } else if (c.kind === 'load' || c.kind === 'motor') {
      const own = c.kind === 'load' ? n.loss : n.pin;
      totals.loadPowerW += own;
      if (c.kind === 'motor') totals.mechanicalW += n.mechW ?? 0;
      const cat = c.kind === 'motor' ? 'propulsion' : c.params.category;
      totals.byCategory[cat] = (totals.byCategory[cat] ?? 0) + own;
    } else if (c.kind === 'converter' || c.kind === 'inverter') {
      totals.conversionLossW += n.loss;
    } else {
      totals.contactLossW += n.loss;
    }
  }
  for (const r of Object.values(wires)) {
    totals.wireLossW += r.loss - r.contactLoss;
    totals.contactLossW += r.contactLoss;
  }
  totals.efficiency = totals.sourcePowerW > 1e-9 ? totals.loadPowerW / totals.sourcePowerW : 0;

  issues.sort((a, b) => sevRank(a.severity) - sevRank(b.severity));

  return {
    modeId,
    nodes,
    wires,
    sources: srcResults,
    connectors,
    issues,
    totals,
    iterations,
    converged,
    order,
    solveMs: performance.now() - t0,
  };

  function wireName(w: Wire) {
    return w.label || `${comps.get(w.from)?.name ?? '?'} → ${comps.get(w.to)?.name ?? '?'}`;
  }
}

function issue(severity: Severity, targetType: Issue['targetType'], targetId: string, code: string, message: string): Issue {
  return { severity, targetType, targetId, code, message };
}

function sevRank(s: Severity) {
  return s === 'error' ? 0 : s === 'warning' ? 1 : 2;
}

function fmtA(a: number) {
  const x = Math.abs(a);
  return x >= 10 ? `${x.toFixed(0)} A` : x >= 1 ? `${x.toFixed(1)} A` : `${(x * 1000).toFixed(0)} mA`;
}
