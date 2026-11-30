import type { Insulation, ProjectSettings, Vec3, Wire } from './types';

/** Copper resistivity at 20 °C, Ω·mm²/m. */
const RHO_CU_20 = 0.017241;
/** Copper temperature coefficient, 1/°C. */
const ALPHA_CU = 0.00393;

export interface GaugeSpec {
  key: string;
  label: string;
  areaMm2: number;
  /** Single conductor, free air, ~90-105 °C insulation, continuous amps. */
  ampacityA: number;
  system: 'awg' | 'metric';
}

/** AWG cross-section in mm², from the standard diameter formula. */
export function awgArea(n: number): number {
  const d = 0.127 * Math.pow(92, (36 - n) / 39);
  return (Math.PI / 4) * d * d;
}

// Chassis-wiring (free air) ampacities, the figures commonly used for vehicle harness
// sizing. Bundled wiring is derated by ProjectSettings.bundleDerate.
const AWG_AMPACITY: [string, number, number][] = [
  // [label, awg number (0 = 1/0, -1 = 2/0 ...), amps]
  ['4/0', -3, 380],
  ['3/0', -2, 328],
  ['2/0', -1, 283],
  ['1/0', 0, 245],
  ['1', 1, 211],
  ['2', 2, 181],
  ['4', 4, 135],
  ['6', 6, 101],
  ['8', 8, 73],
  ['10', 10, 55],
  ['12', 12, 41],
  ['14', 14, 32],
  ['16', 16, 22],
  ['18', 18, 16],
  ['20', 20, 11],
  ['22', 22, 7],
  ['24', 24, 3.5],
  ['26', 26, 2.2],
  ['28', 28, 1.4],
];

const METRIC: [number, number][] = [
  [0.35, 6],
  [0.5, 9],
  [0.75, 12],
  [1.0, 15],
  [1.5, 20],
  [2.5, 28],
  [4, 38],
  [6, 50],
  [10, 70],
  [16, 95],
  [25, 125],
  [35, 155],
  [50, 195],
  [70, 245],
  [95, 300],
];

export const GAUGES: GaugeSpec[] = [
  ...AWG_AMPACITY.map(([label, n, a]) => ({
    key: `AWG ${label}`,
    label: `${label} AWG`,
    areaMm2: awgArea(n),
    ampacityA: a,
    system: 'awg' as const,
  })),
  ...METRIC.map(([mm2, a]) => ({
    key: `${mm2} mm²`,
    label: `${mm2} mm²`,
    areaMm2: mm2,
    ampacityA: a,
    system: 'metric' as const,
  })),
];

const GAUGE_MAP = new Map(GAUGES.map((g) => [g.key, g]));

export function gaugeSpec(key: string): GaugeSpec {
  return GAUGE_MAP.get(key) ?? GAUGE_MAP.get('AWG 18')!;
}

export const INSULATION: Record<Insulation, { label: string; factor: number }> = {
  pvc80: { label: 'PVC 80 °C', factor: 0.8 },
  xlpe105: { label: 'XLPE / TXL 105 °C', factor: 1.0 },
  silicone150: { label: 'Silicone / Radox 150 °C', factor: 1.35 },
};

/** Resistance of one conductor, Ω per metre, at temperature. */
export function ohmsPerMetre(gaugeKey: string, tempC: number): number {
  const g = gaugeSpec(gaugeKey);
  return (RHO_CU_20 / g.areaMm2) * (1 + ALPHA_CU * (tempC - 20));
}

/** Routed length estimate from two physical points (Manhattan × routing factor + slack). */
export function autoLength(a: Vec3, b: Vec3, s: Pick<ProjectSettings, 'routingFactor' | 'slackMm'>): number {
  const manhattan = Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z);
  return Math.round(manhattan * s.routingFactor + s.slackMm);
}

export function wireLengthMm(w: Wire, a: Vec3, b: Vec3, s: ProjectSettings): number {
  return w.lengthMm ?? autoLength(a, b, s);
}

/** Effective continuous ampacity of a wire run (all parallel conductors), A. */
export function wireAmpacity(w: Wire, s: ProjectSettings): number {
  const g = gaugeSpec(w.gauge);
  return g.ampacityA * INSULATION[w.insulation].factor * (w.bundled === false ? 1 : s.bundleDerate) * Math.max(1, w.parallel);
}

/**
 * Resistance of the current loop for this wire run, Ω.
 * DC with a dedicated return conductor counts both legs; chassis return counts one.
 */
export function wireLoopResistance(w: Wire, lengthMm: number, s: ProjectSettings): number {
  const oneLeg = (ohmsPerMetre(w.gauge, s.conductorTempC) * (lengthMm / 1000)) / Math.max(1, w.parallel);
  return w.returnPath === 'wire' ? 2 * oneLeg : oneLeg;
}

/** Single-conductor resistance (used for 3-phase runs), Ω. */
export function wireConductorResistance(w: Wire, lengthMm: number, s: ProjectSettings): number {
  return (ohmsPerMetre(w.gauge, s.conductorTempC) * (lengthMm / 1000)) / Math.max(1, w.parallel);
}
