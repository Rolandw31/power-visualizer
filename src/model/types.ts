/**
 * Core, domain-agnostic data model.
 *
 * A Project is a directed graph: power flows from a wire's `from` endpoint to its
 * `to` endpoint. Nothing in here is FSAE-specific — the same model describes an
 * EV, a boat, a robot, a rack of servers. Car-specific content lives in /data.
 */

export type Vec2 = { x: number; y: number };
/** Physical location in millimetres. Origin and axes are defined per project (see Project.frame). */
export type Vec3 = { x: number; y: number; z: number };

export type ComponentKind =
  | 'source' // battery / supply
  | 'converter' // DC-DC, regulator, LDO
  | 'inverter' // DC -> 3-phase AC motor drive
  | 'distribution' // PDU, bus bar, splice, connector, terminal block
  | 'protection' // fuse, eFuse, relay, contactor, switch
  | 'load' // anything that consumes power
  | 'motor'; // electrical machine driven by an inverter

export type DistributionStyle = 'pdu' | 'busbar' | 'splice' | 'connector' | 'terminal';
export type ProtectionStyle = 'fuse' | 'efuse' | 'relay' | 'contactor' | 'switch';
export type LoadModel = 'power' | 'current' | 'resistance';

/** How a load (or motor) behaves in a given operating mode. */
export type LoadLevel = 'off' | 'nominal' | 'peak' | { custom: number };

export interface ModeState {
  /** Loads and motors: demand level. Motors use `custom` as kW of mechanical power (negative = regen). */
  level?: LoadLevel;
  /** Protection devices: contacts closed? */
  closed?: boolean;
}

export interface CellSpec {
  name: string;
  nominalV: number;
  maxV: number;
  /** Discharge cutoff the BMS enforces (per cell), not necessarily the datasheet absolute minimum. */
  cutoffV: number;
  capacityAh: number;
  /** DC internal resistance per cell, milliohms. */
  irMilliohm: number;
  maxContinuousA: number;
  maxPulseA?: number;
}

export interface SourceParams {
  cell: CellSpec;
  series: number;
  parallel: number;
  /** State of charge 0..1 used for open-circuit voltage. */
  soc: number;
  /** Fraction of nameplate energy you plan to use (BMS margins etc.). */
  usableFraction: number;
  /** Extra series resistance: busbars, interconnects, fuse, contactors not modelled separately (mΩ). */
  extraResistanceMilliohm: number;
  /** Optional regulatory/design output power limit (e.g. FSAE 80 kW), kW. */
  powerLimitKW?: number;
}

export interface ConverterParams {
  topology: 'switching' | 'linear';
  vout: number;
  efficiency: number;
  quiescentW: number;
  maxOutW: number;
  minVin: number;
  maxVin: number;
}

export interface InverterParams {
  efficiency: number;
  quiescentW: number;
  maxPowerKW: number;
  minVin: number;
  maxVin: number;
  /** Modulation index used to estimate AC line voltage from DC bus. */
  modulation: number;
  powerFactor: number;
}

export interface MotorParams {
  efficiency: number;
  ratedKW: number;
  peakKW: number;
  /** Nominal / peak mechanical power used by the 'nominal'/'peak' levels, kW. */
  nominalKW: number;
}

export interface DistributionParams {
  style: DistributionStyle;
  contactResistanceMilliohm: number;
  quiescentW: number;
  /** Optional maximum continuous throughput (A). */
  ratingA?: number;
}

export interface ProtectionParams {
  style: ProtectionStyle;
  ratingA: number;
  resistanceMilliohm: number;
  /** Fraction of rating usable continuously (fuse derating, typically 0.75). */
  derate: number;
  defaultClosed: boolean;
}

export interface LoadParams {
  model: LoadModel;
  /** W, A or Ω depending on model. */
  nominal: number;
  peak: number;
  minV: number;
  maxV: number;
  category: LoadCategory;
}

export type LoadCategory =
  | 'control'
  | 'safety'
  | 'cooling'
  | 'sensor'
  | 'lighting'
  | 'telemetry'
  | 'actuator'
  | 'propulsion'
  | 'other';

interface ComponentBase {
  id: string;
  name: string;
  /** Free-form grouping, e.g. "Accumulator", "Shutdown circuit", "Cooling". */
  subsystem?: string;
  notes?: string;
  partNumber?: string;
  /** Position on the schematic canvas (px). */
  schematic: Vec2;
  /** Physical position on the vehicle (mm). */
  physical: Vec3;
  /** Per-mode behaviour, keyed by Mode.id. Missing = default (nominal / defaultClosed). */
  modes: Record<string, ModeState>;
}

export type Component =
  | (ComponentBase & { kind: 'source'; params: SourceParams })
  | (ComponentBase & { kind: 'converter'; params: ConverterParams })
  | (ComponentBase & { kind: 'inverter'; params: InverterParams })
  | (ComponentBase & { kind: 'motor'; params: MotorParams })
  | (ComponentBase & { kind: 'distribution'; params: DistributionParams })
  | (ComponentBase & { kind: 'protection'; params: ProtectionParams })
  | (ComponentBase & { kind: 'load'; params: LoadParams });

export type ComponentOf<K extends ComponentKind> = Extract<Component, { kind: K }>;

export type Insulation = 'pvc80' | 'xlpe105' | 'silicone150';
export type ReturnPath = 'wire' | 'chassis';

export interface Wire {
  id: string;
  from: string;
  to: string;
  /** 'power' wires are solved; 'signal' wires are drawn but carry no modelled current. */
  kind: 'power' | 'signal';
  /** Gauge key from GAUGES, e.g. "AWG 16" or "25 mm²". */
  gauge: string;
  /** Conductors in parallel (e.g. two AWG 12 to share load). */
  parallel: number;
  insulation: Insulation;
  /** Run inside a bundle (applies ProjectSettings.bundleDerate). Default true. */
  bundled?: boolean;
  /** null = derive from physical positions. */
  lengthMm: number | null;
  /**
   * 'wire' = dedicated return conductor (loop length = 2×); 'chassis' = negligible return resistance.
   * Omitted = project default (high-voltage runs always use a dedicated return).
   */
  returnPath?: ReturnPath;
  /** Inline fuse / PDU channel current limit (A). */
  protectionA?: number;
  label?: string;
  /** Connector/pin or harness reference, e.g. "J3-4". */
  harnessRef?: string;
  color?: string;
  /** Inline connectors this run passes through, in order from `from` to `to`. */
  via?: WireVia[];
}

/**
 * A wire run passing through a connector. `pins` are the contacts the supply
 * conductor(s) use; empty = not assigned yet (one contact per parallel conductor
 * is assumed). With a dedicated return wire, the return is assumed to pass
 * through the same connector, so contact resistance counts on both legs.
 */
export interface WireVia {
  connector: string;
  pins: string[];
}

/**
 * An inline connector (mating pair, bulkhead) that many separate circuits pass
 * through. Not a node of the power graph: each circuit keeps its own path and only
 * picks up the contact resistance and the per-pin current limit.
 */
export interface Connector {
  id: string;
  name: string;
  partNumber?: string;
  /** Number of contact positions. */
  pinCount: number;
  /** Continuous current rating of one contact, A. */
  pinRatingA: number;
  /** Resistance of one mated contact pair, mΩ. */
  contactMilliohm: number;
  notes?: string;
}

export interface Mode {
  id: string;
  name: string;
  description?: string;
  color: string;
  /** Short-duration peak: ampacity and cell checks use pulse limits and report warnings, not errors. */
  transient?: boolean;
}

export interface ProfileStep {
  modeId: string;
  durationS: number;
}

export interface Project {
  version: 1;
  name: string;
  description?: string;
  components: Component[];
  wires: Wire[];
  /** Inline connectors that wires pass through (see Wire.via). */
  connectors: Connector[];
  modes: Mode[];
  /** Drive/duty cycle for energy analysis (e.g. an endurance event). */
  profile: ProfileStep[];
  settings: ProjectSettings;
  /** Imported harness signal definitions (reference only). */
  harness?: HarnessData;
  /** Outline drawn behind the physical (top/side) views. */
  underlay: Underlay;
}

/**
 * Background outline for the physical views. `kind` selects a drawing registered in
 * the canvas layer; `options` are drawing-specific toggles (e.g. an aero package).
 */
export interface Underlay {
  kind: string;
  options: Record<string, boolean>;
}

export interface ProjectSettings {
  /** Voltage-drop warning threshold, percent of supply. */
  maxDropPct: number;
  /** Bundle derating factor applied to wire ampacity. */
  bundleDerate: number;
  ambientC: number;
  /** Conductor temperature used for resistance (°C). */
  conductorTempC: number;
  /** Multiplier from straight-line Manhattan distance to routed length. */
  routingFactor: number;
  /** Extra length added to every auto-length wire (service loops, terminations), mm. */
  slackMm: number;
  /** Voltage above which a domain is treated as high voltage (FSAE: 60 V DC). */
  hvThresholdV: number;
  /** Return path for low-voltage wires that don't set their own. */
  lvReturnPath: ReturnPath;
}

export interface HarnessSignal {
  id: string;
  name: string;
  from?: string;
  to?: string;
  connector?: string;
  pin?: string;
  gauge?: string;
  color?: string;
  type?: string;
  /** Everything that came in the source JSON, untouched. */
  raw: Record<string, unknown>;
  source: string;
}

export interface HarnessData {
  files: { name: string; importedAt: string; count: number }[];
  signals: HarnessSignal[];
}
