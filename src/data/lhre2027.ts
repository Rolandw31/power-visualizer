/**
 * LHRE EV — seed model of the car's power system.
 *
 * Architecture (2026-27 season, from the team):
 *   HV:  Accumulator 132s3p Molicel RS50 (5 Ah) → inverter → single rear motor
 *   GLV: 24 V custom Li-ion, 7s3p Molicel P45B (~20–29 V) → PDU → rest of the car
 *   No DC-DC converter between HV and GLV.
 *
 * Every number marked "verify" is a placeholder chosen to be realistic. Replace
 * with datasheet / measured values in the app's inspector.
 *
 * Physical frame: origin = rear axle centreline on the ground, x forward (mm),
 * y to the driver's left, z up.
 */
import { autoLayout } from '../model/layout';
import type { CellSpec, Component, LoadCategory, LoadLevel, ModeState, Project, Vec3, Wire } from '../model/types';

const MODES = [
  { id: 'glv', name: 'GLV only', color: '#3b9eff', description: 'GLV master on, tractive system off (AIRs open).' },
  { id: 'pre', name: 'Precharge', color: '#ffc53d', description: 'AIR− and precharge relay closed, AIR+ open. Shows initial precharge current (worst case).', transient: true },
  { id: 'rtd', name: 'Ready to drive', color: '#2fd3c6', description: 'TS active, car stationary, RTDS sounding, cooling on.' },
  { id: 'endu', name: 'Endurance avg', color: '#4ade80', description: 'Average endurance lap power.' },
  { id: 'accel', name: 'Acceleration peak', color: '#ff5d5d', description: 'Full-throttle launch — accumulator near the 80 kW limit.', transient: true },
  { id: 'regen', name: 'Regen braking', color: '#c26bff', description: 'Motor generating back into the accumulator.', transient: true },
] as const;

type ModeId = (typeof MODES)[number]['id'];
type LevelMap = Partial<Record<ModeId, LoadLevel>>;
type ClosedMap = Partial<Record<ModeId, boolean>>;

const kw = (custom: number): LoadLevel => ({ custom });

function levels(map: LevelMap): Record<string, ModeState> {
  const out: Record<string, ModeState> = {};
  for (const [k, v] of Object.entries(map)) out[k] = { level: v };
  return out;
}
function closed(map: ClosedMap): Record<string, ModeState> {
  const out: Record<string, ModeState> = {};
  for (const [k, v] of Object.entries(map)) out[k] = { closed: v };
  return out;
}
const P = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const S0 = { x: 0, y: 0 };

// ---------- cells (verify against datasheets) ----------
const RS50: CellSpec = {
  name: 'Molicel RS50 (21700, 5.0 Ah)',
  nominalV: 3.6,
  maxV: 4.2,
  cutoffV: 2.8,
  capacityAh: 5.0,
  irMilliohm: 9,
  maxContinuousA: 45,
  maxPulseA: 60,
};
const P45B: CellSpec = {
  name: 'Molicel P45B (21700, 4.5 Ah)',
  nominalV: 3.6,
  maxV: 4.2,
  cutoffV: 2.86,
  capacityAh: 4.5,
  irMilliohm: 9,
  maxContinuousA: 45,
  maxPulseA: 50,
};

function load(
  id: string,
  name: string,
  category: LoadCategory,
  nominal: number,
  peak: number,
  at: Vec3,
  modes: LevelMap = {},
  extra: Partial<{ minV: number; maxV: number; subsystem: string; notes: string }> = {},
): Component {
  return {
    id,
    name,
    kind: 'load',
    subsystem: extra.subsystem,
    notes: extra.notes,
    schematic: S0,
    physical: at,
    modes: levels(modes),
    params: { model: 'power', nominal, peak, minV: extra.minV ?? 9, maxV: extra.maxV ?? 32, category },
  };
}

const TS_OFF: LevelMap = { glv: 'off', pre: 'off' };

const components: Component[] = [
  // ====================== Tractive system (HV) ======================
  {
    id: 'acc',
    name: 'Accumulator',
    kind: 'source',
    subsystem: 'Accumulator',
    notes: '132s3p Molicel RS50. 7.1 kWh nominal. IR / current ratings are placeholders — verify.',
    schematic: S0,
    physical: P(220, 0, 260),
    modes: {},
    params: { cell: RS50, series: 132, parallel: 3, soc: 0.9, usableFraction: 0.9, extraResistanceMilliohm: 25, powerLimitKW: 80 },
  },
  {
    id: 'tsfuse',
    name: 'TS main fuse',
    kind: 'protection',
    subsystem: 'Accumulator',
    schematic: S0,
    physical: P(320, 120, 320),
    modes: {},
    params: { style: 'fuse', ratingA: 200, resistanceMilliohm: 0.3, derate: 0.75, defaultClosed: true },
  },
  {
    id: 'airn',
    name: 'AIR −',
    kind: 'protection',
    subsystem: 'Accumulator',
    notes: 'Drawn in series for a single-line view; physically on the negative rail.',
    schematic: S0,
    physical: P(320, -120, 320),
    modes: closed({ glv: false }),
    params: { style: 'contactor', ratingA: 350, resistanceMilliohm: 0.2, derate: 1, defaultClosed: true },
  },
  {
    id: 'pcr',
    name: 'Precharge relay',
    kind: 'protection',
    subsystem: 'Accumulator',
    schematic: S0,
    physical: P(340, -150, 330),
    modes: closed({ pre: true }),
    params: { style: 'relay', ratingA: 5, resistanceMilliohm: 50, derate: 1, defaultClosed: false },
  },
  {
    id: 'pcres',
    name: 'Precharge resistor',
    kind: 'load',
    subsystem: 'Accumulator',
    notes: 'Resistance model: shows the initial (worst-case) precharge current and heat.',
    schematic: S0,
    physical: P(340, -170, 290),
    modes: {},
    params: { model: 'resistance', nominal: 1500, peak: 1500, minV: 0, maxV: 1000, category: 'safety' },
  },
  {
    id: 'airp',
    name: 'AIR +',
    kind: 'protection',
    subsystem: 'Accumulator',
    schematic: S0,
    physical: P(340, 150, 320),
    modes: closed({ glv: false, pre: false }),
    params: { style: 'contactor', ratingA: 350, resistanceMilliohm: 0.2, derate: 1, defaultClosed: true },
  },
  {
    id: 'hvj',
    name: 'HV junction / TSMP',
    kind: 'distribution',
    subsystem: 'Tractive system',
    schematic: S0,
    physical: P(400, 260, 620),
    modes: {},
    params: { style: 'busbar', contactResistanceMilliohm: 0.15, quiescentW: 0 },
  },
  {
    id: 'inv',
    name: 'Inverter',
    kind: 'inverter',
    subsystem: 'Tractive system',
    notes: 'Model/efficiency placeholder — verify.',
    schematic: S0,
    physical: P(150, -160, 540),
    modes: {},
    params: { efficiency: 0.97, quiescentW: 0, maxPowerKW: 100, minVin: 200, maxVin: 600, modulation: 0.9, powerFactor: 0.9 },
  },
  {
    id: 'mot',
    name: 'Rear motor',
    kind: 'motor',
    subsystem: 'Tractive system',
    schematic: S0,
    physical: P(-60, 0, 260),
    modes: levels({ glv: 'off', pre: 'off', rtd: kw(0.3), endu: kw(12), accel: kw(72), regen: kw(-20) }),
    params: { efficiency: 0.94, ratedKW: 40, peakKW: 80, nominalKW: 12 },
  },

  // ====================== Grounded low voltage (GLV) ======================
  {
    id: 'glvbat',
    name: 'GLV battery',
    kind: 'source',
    subsystem: 'GLV',
    notes: '7s3p Molicel P45B custom Li-ion, ~20–29 V.',
    schematic: S0,
    physical: P(700, -320, 220),
    modes: {},
    params: { cell: P45B, series: 7, parallel: 3, soc: 0.9, usableFraction: 0.85, extraResistanceMilliohm: 8 },
  },
  {
    id: 'glvfuse',
    name: 'GLV main fuse',
    kind: 'protection',
    subsystem: 'GLV',
    schematic: S0,
    physical: P(690, -320, 320),
    modes: {},
    params: { style: 'fuse', ratingA: 30, resistanceMilliohm: 3, derate: 0.75, defaultClosed: true },
  },
  {
    id: 'glvms',
    name: 'GLV master switch',
    kind: 'protection',
    subsystem: 'GLV',
    schematic: S0,
    physical: P(480, -400, 650),
    modes: {},
    params: { style: 'switch', ratingA: 40, resistanceMilliohm: 2, derate: 1, defaultClosed: true },
  },
  {
    id: 'pdu',
    name: 'PDU',
    kind: 'distribution',
    subsystem: 'GLV',
    notes: 'Channel limits are set per output wire (inline protection).',
    schematic: S0,
    physical: P(650, 300, 260),
    modes: {},
    params: { style: 'pdu', contactResistanceMilliohm: 2, quiescentW: 1.5, ratingA: 60 },
  },
  load('vcu', 'VCU', 'control', 3, 5, P(820, 280, 320)),
  load('dash', 'Dash / steering wheel', 'control', 4, 6, P(1300, 0, 620)),
  load('ams', 'AMS / BMS master', 'safety', 3, 5, P(260, 180, 380), {}, { subsystem: 'Accumulator' }),
  load('imd', 'IMD', 'safety', 1.5, 2.5, P(300, -180, 380), {}, { subsystem: 'Accumulator' }),
  load('bspd', 'BSPD', 'safety', 1, 1.5, P(1850, 120, 320)),
  {
    id: 'sdc',
    name: 'Shutdown circuit',
    kind: 'protection',
    subsystem: 'Shutdown circuit',
    notes: 'Series loop: e-stops, BOTS, inertia switch, IMD/AMS/BSPD latches, HVD & interlocks. Resistance is the total loop.',
    schematic: S0,
    physical: P(600, 0, 500),
    modes: {},
    params: { style: 'switch', ratingA: 10, resistanceMilliohm: 80, derate: 1, defaultClosed: true },
  },
  load('airncoil', 'AIR − coil', 'actuator', 4.5, 13, P(300, -100, 300), { glv: 'off' }, { subsystem: 'Shutdown circuit' }),
  load('airpcoil', 'AIR + coil', 'actuator', 4.5, 13, P(320, 100, 300), { glv: 'off', pre: 'off' }, { subsystem: 'Shutdown circuit' }),
  load(
    'pcrcoil',
    'Precharge relay coil',
    'actuator',
    1.5,
    1.5,
    P(340, 140, 300),
    { glv: 'off', rtd: 'off', endu: 'off', accel: 'off', regen: 'off' },
    { subsystem: 'Shutdown circuit' },
  ),
  load('invlv', 'Inverter LV logic', 'control', 18, 24, P(150, -160, 560), {}, { subsystem: 'Tractive system' }),
  load('pump', 'Coolant pump', 'cooling', 45, 75, P(-60, 300, 260), { ...TS_OFF, accel: 'peak' }, { subsystem: 'Cooling' }),
  load('radfans', 'Radiator fans ×2', 'cooling', 60, 100, P(650, 560, 330), { ...TS_OFF, endu: 'peak', accel: 'peak', regen: 'peak' }, { subsystem: 'Cooling' }),
  load('accfans', 'Accumulator fans ×4', 'cooling', 16, 28, P(250, 0, 480), { glv: 'off', endu: 'peak', accel: 'peak', regen: 'peak' }, { subsystem: 'Cooling' }),
  load('brake', 'Brake light', 'lighting', 4, 4, P(-320, 0, 760), { glv: 'off', pre: 'off', rtd: 'off', endu: 'off', accel: 'off', regen: 'nominal' }),
  load('tsal', 'TSAL', 'lighting', 3, 3, P(450, 0, 1080)),
  load('rtds', 'RTDS buzzer', 'actuator', 2, 3, P(950, 300, 400), { glv: 'off', pre: 'off', rtd: 'peak', endu: 'off', accel: 'off', regen: 'off' }),
  load('tele', 'Telemetry / DAQ', 'telemetry', 5, 8, P(700, 300, 520)),
  {
    id: 'reg5',
    name: 'Sensor 5 V supply',
    kind: 'converter',
    subsystem: 'Sensors',
    notes: 'Example local regulator for ratiometric sensors — edit or delete to match the real design.',
    schematic: S0,
    physical: P(850, 250, 300),
    modes: {},
    params: { topology: 'switching', vout: 5, efficiency: 0.85, quiescentW: 0.1, maxOutW: 10, minVin: 7, maxVin: 36 },
  },
  load('apps', 'APPS ×2', 'sensor', 0.06, 0.06, P(2000, 80, 250), {}, { minV: 4.5, maxV: 5.5, subsystem: 'Sensors' }),
  load('bps', 'Brake pressure ×2', 'sensor', 0.1, 0.1, P(2050, -80, 250), {}, { minV: 4.5, maxV: 5.5, subsystem: 'Sensors' }),
  load('steer', 'Steering angle', 'sensor', 0.05, 0.05, P(1500, 0, 450), {}, { minV: 4.5, maxV: 5.5, subsystem: 'Sensors' }),
  load('susp', 'Suspension pots ×4', 'sensor', 0.2, 0.2, P(900, 0, 200), {}, { minV: 4.5, maxV: 5.5, subsystem: 'Sensors' }),
  load('wss', 'Wheel speed ×4', 'sensor', 0.24, 0.24, P(800, 0, 150), {}, { minV: 4.5, maxV: 5.5, subsystem: 'Sensors' }),
];

let wn = 0;
function wire(from: string, to: string, gauge: string, extra: Partial<Wire> = {}): Wire {
  wn++;
  const hv = ['acc', 'tsfuse', 'airn', 'airp', 'pcr', 'hvj', 'inv'].includes(from);
  const bundled = hv ? { bundled: false } : {};
  return {
    id: `w${wn}`,
    from,
    to,
    kind: 'power',
    gauge,
    parallel: 1,
    insulation: hv ? 'silicone150' : 'xlpe105',
    lengthMm: null,
    ...bundled,
    ...extra,
  };
}

const wires: Wire[] = [
  // HV
  wire('acc', 'tsfuse', '35 mm²', { lengthMm: 150 }),
  wire('tsfuse', 'airn', '35 mm²', { lengthMm: 200 }),
  wire('airn', 'airp', '35 mm²', { lengthMm: 200 }),
  wire('airn', 'pcr', 'AWG 16', { lengthMm: 120 }),
  wire('pcr', 'pcres', 'AWG 16', { lengthMm: 80 }),
  wire('airp', 'hvj', '35 mm²'),
  wire('hvj', 'inv', '35 mm²'),
  wire('inv', 'mot', '25 mm²', { label: 'Motor phases' }),
  // GLV trunk
  wire('glvbat', 'glvfuse', 'AWG 12', { lengthMm: 120 }),
  wire('glvfuse', 'glvms', 'AWG 12'),
  wire('glvms', 'pdu', 'AWG 12'),
  // PDU channels
  wire('pdu', 'vcu', 'AWG 20', { protectionA: 5, harnessRef: 'PDU CH1' }),
  wire('pdu', 'dash', 'AWG 20', { protectionA: 5, harnessRef: 'PDU CH2' }),
  wire('pdu', 'ams', 'AWG 20', { protectionA: 5, harnessRef: 'PDU CH3' }),
  wire('pdu', 'imd', 'AWG 22', { protectionA: 3, harnessRef: 'PDU CH4' }),
  wire('pdu', 'bspd', 'AWG 22', { protectionA: 3, harnessRef: 'PDU CH5' }),
  wire('pdu', 'sdc', 'AWG 18', { protectionA: 10, harnessRef: 'PDU CH6' }),
  wire('pdu', 'invlv', 'AWG 20', { protectionA: 5, harnessRef: 'PDU CH7' }),
  wire('pdu', 'pump', 'AWG 16', { protectionA: 10, harnessRef: 'PDU CH8' }),
  wire('pdu', 'radfans', 'AWG 16', { protectionA: 10, harnessRef: 'PDU CH9' }),
  wire('pdu', 'accfans', 'AWG 18', { protectionA: 5, harnessRef: 'PDU CH10' }),
  wire('pdu', 'brake', 'AWG 20', { protectionA: 3, harnessRef: 'PDU CH11' }),
  wire('pdu', 'tsal', 'AWG 22', { protectionA: 3, harnessRef: 'PDU CH12' }),
  wire('pdu', 'rtds', 'AWG 22', { protectionA: 3, harnessRef: 'PDU CH13' }),
  wire('pdu', 'tele', 'AWG 20', { protectionA: 5, harnessRef: 'PDU CH14' }),
  wire('pdu', 'reg5', 'AWG 22', { protectionA: 3, harnessRef: 'PDU CH15' }),
  // Shutdown circuit → coils
  wire('sdc', 'airncoil', 'AWG 20'),
  wire('sdc', 'airpcoil', 'AWG 20'),
  wire('sdc', 'pcrcoil', 'AWG 22'),
  // 5 V sensor rail
  wire('reg5', 'apps', 'AWG 24'),
  wire('reg5', 'bps', 'AWG 24'),
  wire('reg5', 'steer', 'AWG 24'),
  wire('reg5', 'susp', 'AWG 24'),
  wire('reg5', 'wss', 'AWG 24'),
];

/** Mode shown when the LHRE template is first opened. */
export const LHRE_DEFAULT_MODE = 'endu';

export function createLhreProject(): Project {
  const p: Project = {
    version: 1,
    name: 'LHRE EV — 2027',
    description: 'Longhorn Racing Electric: accumulator, tractive system and GLV distribution.',
    components: structuredClone(components),
    wires: structuredClone(wires),
    connectors: [],
    modes: MODES.map((m) => ({ ...m })),
    profile: [
      { modeId: 'glv', durationS: 300 },
      { modeId: 'pre', durationS: 5 },
      { modeId: 'rtd', durationS: 120 },
      { modeId: 'endu', durationS: 1650 },
    ],
    settings: {
      maxDropPct: 5,
      bundleDerate: 0.8,
      ambientC: 30,
      conductorTempC: 60,
      routingFactor: 1.3,
      slackMm: 150,
      hvThresholdV: 60,
      lvReturnPath: 'wire',
    },
    underlay: { kind: 'fsae-car', options: { aero: true } },
  };
  const pos = autoLayout(p);
  for (const c of p.components) c.schematic = pos[c.id] ?? c.schematic;
  return p;
}

export function createBlankProject(): Project {
  return {
    version: 1,
    name: 'Untitled system',
    components: [],
    wires: [],
    connectors: [],
    modes: [
      { id: 'idle', name: 'Idle', color: '#3b9eff' },
      { id: 'nominal', name: 'Nominal', color: '#4ade80' },
      { id: 'peak', name: 'Peak', color: '#ff5d5d' },
    ],
    profile: [{ modeId: 'nominal', durationS: 3600 }],
    settings: {
      maxDropPct: 5,
      bundleDerate: 0.8,
      ambientC: 25,
      conductorTempC: 50,
      routingFactor: 1.3,
      slackMm: 150,
      hvThresholdV: 60,
      lvReturnPath: 'wire',
    },
    underlay: { kind: 'none', options: {} },
  };
}
