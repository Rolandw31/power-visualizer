import type { Component, ComponentKind, Connector, LoadCategory, Project, Vec2, Vec3, Wire } from './types';

let counter = 0;
export function uid(prefix = 'id'): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export interface PaletteItem {
  id: string;
  group: 'Sources' | 'Conversion' | 'Distribution' | 'Protection' | 'Loads';
  label: string;
  kind: ComponentKind;
  icon: string;
  hint: string;
  make: () => DistributiveOmit<Component, 'id' | 'schematic' | 'physical' | 'modes'>;
}

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;

const load = (name: string, category: LoadCategory, nominal: number, peak: number, minV = 9, maxV = 32) => ({
  kind: 'load' as const,
  name,
  params: { model: 'power' as const, nominal, peak, minV, maxV, category },
});

export const PALETTE: PaletteItem[] = [
  {
    id: 'battery',
    group: 'Sources',
    label: 'Battery pack',
    kind: 'source',
    icon: 'battery',
    hint: 'Cell-based pack (S × P) with SoC-dependent voltage and internal resistance',
    make: () => ({
      kind: 'source',
      name: 'Battery',
      params: {
        cell: { name: 'Generic 21700', nominalV: 3.6, maxV: 4.2, cutoffV: 2.8, capacityAh: 4.5, irMilliohm: 12, maxContinuousA: 30 },
        series: 7,
        parallel: 2,
        soc: 0.8,
        usableFraction: 0.9,
        extraResistanceMilliohm: 5,
      },
    }),
  },
  {
    id: 'dcdc',
    group: 'Conversion',
    label: 'DC-DC converter',
    kind: 'converter',
    icon: 'repeat',
    hint: 'Switching regulator: Pin = Pout / η + quiescent',
    make: () => ({
      kind: 'converter',
      name: 'DC-DC',
      params: { topology: 'switching', vout: 12, efficiency: 0.92, quiescentW: 0.5, maxOutW: 150, minVin: 9, maxVin: 36 },
    }),
  },
  {
    id: 'ldo',
    group: 'Conversion',
    label: 'Linear regulator',
    kind: 'converter',
    icon: 'arrow-down-to-line',
    hint: 'LDO: Iin = Iout + Iq (burns the headroom as heat)',
    make: () => ({
      kind: 'converter',
      name: 'LDO 3.3 V',
      params: { topology: 'linear', vout: 3.3, efficiency: 1, quiescentW: 0.01, maxOutW: 2, minVin: 3.6, maxVin: 16 },
    }),
  },
  {
    id: 'inverter',
    group: 'Conversion',
    label: 'Motor inverter',
    kind: 'inverter',
    icon: 'waves',
    hint: 'DC bus → 3-phase AC drive',
    make: () => ({
      kind: 'inverter',
      name: 'Inverter',
      params: { efficiency: 0.97, quiescentW: 10, maxPowerKW: 100, minVin: 150, maxVin: 600, modulation: 0.9, powerFactor: 0.9 },
    }),
  },
  {
    id: 'pdu',
    group: 'Distribution',
    label: 'PDU',
    kind: 'distribution',
    icon: 'layout-grid',
    hint: 'Power distribution unit — fan-out with per-channel limits set on each wire',
    make: () => ({ kind: 'distribution', name: 'PDU', params: { style: 'pdu', contactResistanceMilliohm: 2, quiescentW: 1.5, ratingA: 40 } }),
  },
  {
    id: 'busbar',
    group: 'Distribution',
    label: 'Bus bar',
    kind: 'distribution',
    icon: 'minus',
    hint: 'Low-resistance distribution bar',
    make: () => ({ kind: 'distribution', name: 'Bus bar', params: { style: 'busbar', contactResistanceMilliohm: 0.1, quiescentW: 0 } }),
  },
  {
    id: 'splice',
    group: 'Distribution',
    label: 'Splice',
    kind: 'distribution',
    icon: 'git-fork',
    hint: 'Crimp/solder splice joining wires',
    make: () => ({ kind: 'distribution', name: 'Splice', params: { style: 'splice', contactResistanceMilliohm: 0.5, quiescentW: 0 } }),
  },
  {
    id: 'connector',
    group: 'Distribution',
    label: 'Junction connector',
    kind: 'distribution',
    icon: 'plug',
    hint: 'A connector where one feed branches (one electrical net). For a connector that many separate circuits pass through, use the Connectors section of a wire.',
    make: () => ({ kind: 'distribution', name: 'Connector', params: { style: 'connector', contactResistanceMilliohm: 3, quiescentW: 0, ratingA: 13 } }),
  },
  {
    id: 'fuse',
    group: 'Protection',
    label: 'Fuse',
    kind: 'protection',
    icon: 'zap-off',
    hint: 'Checks continuous current against 75% of rating and protects downstream wire',
    make: () => ({ kind: 'protection', name: 'Fuse', params: { style: 'fuse', ratingA: 10, resistanceMilliohm: 8, derate: 0.75, defaultClosed: true } }),
  },
  {
    id: 'efuse',
    group: 'Protection',
    label: 'eFuse / smart switch',
    kind: 'protection',
    icon: 'shield-check',
    hint: 'Electronic fuse / high-side switch',
    make: () => ({ kind: 'protection', name: 'eFuse', params: { style: 'efuse', ratingA: 10, resistanceMilliohm: 10, derate: 0.9, defaultClosed: true } }),
  },
  {
    id: 'relay',
    group: 'Protection',
    label: 'Relay',
    kind: 'protection',
    icon: 'toggle-right',
    hint: 'Open/closed per operating mode',
    make: () => ({ kind: 'protection', name: 'Relay', params: { style: 'relay', ratingA: 30, resistanceMilliohm: 5, derate: 1, defaultClosed: true } }),
  },
  {
    id: 'contactor',
    group: 'Protection',
    label: 'Contactor',
    kind: 'protection',
    icon: 'power',
    hint: 'HV contactor (AIR) — open/closed per mode',
    make: () => ({ kind: 'protection', name: 'Contactor', params: { style: 'contactor', ratingA: 350, resistanceMilliohm: 0.2, derate: 1, defaultClosed: true } }),
  },
  {
    id: 'switch',
    group: 'Protection',
    label: 'Switch',
    kind: 'protection',
    icon: 'toggle-left',
    hint: 'Master switch, e-stop, interlock',
    make: () => ({ kind: 'protection', name: 'Switch', params: { style: 'switch', ratingA: 40, resistanceMilliohm: 2, derate: 1, defaultClosed: true } }),
  },
  { id: 'load', group: 'Loads', label: 'Generic load', kind: 'load', icon: 'circle-dot', hint: 'Constant-power load', make: () => load('Load', 'other', 10, 15) },
  { id: 'ecu', group: 'Loads', label: 'Controller / ECU', kind: 'load', icon: 'cpu', hint: 'Electronics module', make: () => load('Controller', 'control', 3, 5) },
  { id: 'sensor', group: 'Loads', label: 'Sensor', kind: 'load', icon: 'gauge', hint: 'Sensor supply', make: () => load('Sensor', 'sensor', 0.1, 0.15, 4.5, 5.5) },
  { id: 'fan', group: 'Loads', label: 'Fan', kind: 'load', icon: 'fan', hint: 'Cooling fan', make: () => load('Fan', 'cooling', 30, 50) },
  { id: 'pump', group: 'Loads', label: 'Pump', kind: 'load', icon: 'droplets', hint: 'Coolant pump', make: () => load('Pump', 'cooling', 40, 70) },
  { id: 'light', group: 'Loads', label: 'Light', kind: 'load', icon: 'lightbulb', hint: 'Lamp / LED', make: () => load('Light', 'lighting', 5, 5) },
  { id: 'radio', group: 'Loads', label: 'Telemetry', kind: 'load', icon: 'radio', hint: 'Radio / logger', make: () => load('Telemetry', 'telemetry', 4, 6) },
  {
    id: 'actuator',
    group: 'Loads',
    label: 'Actuator / coil',
    kind: 'load',
    icon: 'magnet',
    hint: 'Relay coil, solenoid, servo',
    make: () => load('Coil', 'actuator', 2, 10),
  },
  {
    id: 'heater',
    group: 'Loads',
    label: 'Resistive load',
    kind: 'load',
    icon: 'heater',
    hint: 'Constant resistance (heater, precharge resistor)',
    make: () => ({ kind: 'load', name: 'Resistor', params: { model: 'resistance', nominal: 100, peak: 100, minV: 0, maxV: 1000, category: 'other' } }),
  },
  {
    id: 'motor',
    group: 'Loads',
    label: 'Motor',
    kind: 'motor',
    icon: 'cog',
    hint: 'Electric machine (mechanical kW per mode, negative = regen)',
    make: () => ({ kind: 'motor', name: 'Motor', params: { efficiency: 0.94, ratedKW: 30, peakKW: 80, nominalKW: 15 } }),
  },
];

export function iconFor(c: Component): string {
  if (c.kind === 'source') return 'battery';
  if (c.kind === 'converter') return c.params.topology === 'linear' ? 'arrow-down-to-line' : 'repeat';
  if (c.kind === 'inverter') return 'waves';
  if (c.kind === 'motor') return 'cog';
  if (c.kind === 'distribution')
    return { pdu: 'layout-grid', busbar: 'minus', splice: 'git-fork', connector: 'plug', terminal: 'grip' }[c.params.style];
  if (c.kind === 'protection')
    return { fuse: 'zap-off', efuse: 'shield-check', relay: 'toggle-right', contactor: 'power', switch: 'toggle-left' }[c.params.style];
  return (
    {
      control: 'cpu',
      safety: 'shield-alert',
      cooling: 'fan',
      sensor: 'gauge',
      lighting: 'lightbulb',
      telemetry: 'radio',
      actuator: 'magnet',
      propulsion: 'cog',
      other: 'circle-dot',
    } as const
  )[c.params.category];
}

export function instantiate(item: PaletteItem, schematic: Vec2, physical: Vec3): Component {
  const base = item.make();
  return { ...base, id: uid(item.kind), schematic, physical, modes: {} } as Component;
}

export function defaultWire(from: string, to: string, fromNominalV: number, hvThresholdV: number): Wire {
  const hv = fromNominalV > hvThresholdV;
  return {
    id: uid('w'),
    from,
    to,
    kind: 'power',
    gauge: hv ? '16 mm²' : 'AWG 18',
    parallel: 1,
    insulation: hv ? 'silicone150' : 'xlpe105',
    lengthMm: null,
  };
}

// ---------- inline connectors ----------

export interface ConnectorPreset {
  id: string;
  label: string;
  pinCount: number;
  pinRatingA: number;
  contactMilliohm: number;
}

/** Starting points only: typical per-contact values. Check the datasheet for your contact size and wire gauge. */
export const CONNECTOR_PRESETS: ConnectorPreset[] = [
  { id: 'dt', label: 'Deutsch DT · size 16', pinCount: 12, pinRatingA: 13, contactMilliohm: 5 },
  { id: 'dtm', label: 'Deutsch DTM · size 20', pinCount: 12, pinRatingA: 7.5, contactMilliohm: 8 },
  { id: 'dtp', label: 'Deutsch DTP · size 12', pinCount: 4, pinRatingA: 25, contactMilliohm: 3 },
  { id: 'microfit', label: 'Molex Micro-Fit 3.0', pinCount: 12, pinRatingA: 5, contactMilliohm: 10 },
  { id: 'hv', label: 'High-voltage power, 2-pin', pinCount: 2, pinRatingA: 150, contactMilliohm: 0.3 },
];

export function newConnector(p: Project, presetId = 'dt'): Connector {
  const preset = CONNECTOR_PRESETS.find((x) => x.id === presetId) ?? CONNECTOR_PRESETS[0];
  const names = new Set(p.connectors.map((c) => c.name));
  let n = p.connectors.length + 1;
  while (names.has(`J${n}`)) n++;
  return { id: uid('j'), name: `J${n}`, partNumber: preset.label, pinCount: preset.pinCount, pinRatingA: preset.pinRatingA, contactMilliohm: preset.contactMilliohm };
}

/** Pins of a connector already used by wires (optionally ignoring one wire). */
export function usedPins(p: Project, connectorId: string, exceptWire?: string): Set<string> {
  const used = new Set<string>();
  for (const w of p.wires) {
    if (w.id === exceptWire) continue;
    for (const v of w.via ?? []) if (v.connector === connectorId) for (const pin of v.pins) used.add(pin);
  }
  return used;
}

/** The lowest-numbered free pins, up to `count` (fewer if the connector is full). */
export function nextFreePins(p: Project, connectorId: string, count: number): string[] {
  const conn = p.connectors.find((c) => c.id === connectorId);
  if (!conn) return [];
  const used = usedPins(p, connectorId);
  const out: string[] = [];
  for (let i = 1; i <= conn.pinCount && out.length < count; i++) if (!used.has(String(i))) out.push(String(i));
  return out;
}

/** Common blade / cartridge fuse ratings, A. */
export const STANDARD_FUSES = [1, 2, 3, 5, 7.5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 80, 100, 125, 150, 175, 200, 250, 300, 350, 400, 500];

/** Smallest standard fuse that carries `currentA` continuously at the given derating. */
export function pickFuseRating(currentA: number, derate = 0.75): number {
  const need = Math.abs(currentA) / derate;
  return STANDARD_FUSES.find((r) => r >= need) ?? STANDARD_FUSES[STANDARD_FUSES.length - 1];
}
