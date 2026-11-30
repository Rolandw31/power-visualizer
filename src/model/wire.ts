import type { Insulation, Project, ProjectSettings, ReturnPath, Vec3, Wire } from './types';

/** Copper resistivity at 20 °C, Ω·mm²/m. */
const RHO_CU_20 = 0.017241;
/** Copper temperature coefficient, 1/°C. */
const ALPHA_CU = 0.00393;

// ---------------------------------------------------------------------------
// Ampacity: one thermal model for every gauge.
//
// Steady state for a single insulated conductor in free air:
//     I² · R'(T_max) = h(D) · π · D · (T_max − T_ambient)
// R' is copper resistance per metre at the insulation's temperature rating,
// D the outer diameter, h a combined convection + radiation coefficient that
// falls slowly with diameter (laminar natural convection, h ∝ D^-¼).
//
// H0 is calibrated so AWG 18 / 105 °C / 30 °C ambient = 16 A, the common
// "chassis wiring" figure; the same model then gives AWG 10 ≈ 53 A (table 55 A)
// and treats AWG and metric sizes consistently. It is a design estimate, not a
// substitute for the cable maker's derating curves.
// ---------------------------------------------------------------------------
const H0 = 17; // W/m²K at D = 1.8 mm
const D0 = 1.8; // mm
const REF_AMBIENT = 30;

export interface GaugeSpec {
  key: string;
  label: string;
  areaMm2: number;
  /** Reference ampacity: single conductor, free air, 105 °C insulation, 30 °C ambient. */
  ampacityA: number;
  system: 'awg' | 'metric';
}

/** AWG cross-section in mm², from the standard diameter formula. */
export function awgArea(n: number): number {
  const d = 0.127 * Math.pow(92, (36 - n) / 39);
  return (Math.PI / 4) * d * d;
}

/** Approximate outer diameter of a thin-wall automotive wire, mm. */
export function outerDiameterMm(areaMm2: number): number {
  const d = Math.sqrt((4 * areaMm2) / Math.PI);
  return 1.25 * d + 0.5;
}

/** Continuous current that holds the conductor at `ratingC` in `ambientC` free air, A. */
export function thermalAmpacity(areaMm2: number, ratingC: number, ambientC: number): number {
  const dT = ratingC - ambientC;
  if (dT <= 0 || areaMm2 <= 0) return 0;
  const D = outerDiameterMm(areaMm2);
  const h = H0 * Math.pow(D / D0, -0.25);
  const rPerM = (RHO_CU_20 / areaMm2) * (1 + ALPHA_CU * (ratingC - 20));
  return Math.sqrt((h * Math.PI * (D / 1000) * dT) / rPerM);
}

const AWG: [string, number][] = [
  ['4/0', -3],
  ['3/0', -2],
  ['2/0', -1],
  ['1/0', 0],
  ['1', 1],
  ['2', 2],
  ['4', 4],
  ['6', 6],
  ['8', 8],
  ['10', 10],
  ['12', 12],
  ['14', 14],
  ['16', 16],
  ['18', 18],
  ['20', 20],
  ['22', 22],
  ['24', 24],
  ['26', 26],
  ['28', 28],
];
const METRIC = [0.35, 0.5, 0.75, 1.0, 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95];

export const GAUGES: GaugeSpec[] = [
  ...AWG.map(([label, n]) => {
    const areaMm2 = awgArea(n);
    return { key: `AWG ${label}`, label: `${label} AWG`, areaMm2, ampacityA: Math.round(thermalAmpacity(areaMm2, 105, REF_AMBIENT)), system: 'awg' as const };
  }),
  ...METRIC.map((mm2) => ({
    key: `${mm2} mm²`,
    label: `${mm2} mm²`,
    areaMm2: mm2,
    ampacityA: Math.round(thermalAmpacity(mm2, 105, REF_AMBIENT)),
    system: 'metric' as const,
  })),
];

const GAUGE_MAP = new Map(GAUGES.map((g) => [g.key, g]));

export function gaugeSpec(key: string): GaugeSpec {
  return GAUGE_MAP.get(key) ?? GAUGE_MAP.get('AWG 18')!;
}

export const INSULATION: Record<Insulation, { label: string; ratingC: number }> = {
  pvc80: { label: 'PVC 80 °C', ratingC: 80 },
  xlpe105: { label: 'XLPE / TXL 105 °C', ratingC: 105 },
  silicone150: { label: 'Silicone / Radox 150 °C', ratingC: 150 },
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
  const single = thermalAmpacity(g.areaMm2, INSULATION[w.insulation].ratingC, s.ambientC);
  return single * (w.bundled === false ? 1 : s.bundleDerate) * Math.max(1, w.parallel);
}

/**
 * Return path actually used by a wire. An explicit per-wire choice wins; otherwise
 * high-voltage runs always have a dedicated return (they must be isolated from
 * chassis) and low-voltage runs follow the project default.
 */
export function effectiveReturnPath(w: Wire, nominalV: number, s: ProjectSettings): ReturnPath {
  return w.returnPath ?? (nominalV > s.hvThresholdV ? 'wire' : s.lvReturnPath);
}

/**
 * Resistance of the current loop for this wire run, Ω.
 * DC with a dedicated return conductor counts both legs; chassis return counts one.
 */
export function wireLoopResistance(w: Wire, lengthMm: number, s: ProjectSettings, nominalV: number): number {
  const oneLeg = (ohmsPerMetre(w.gauge, s.conductorTempC) * (lengthMm / 1000)) / Math.max(1, w.parallel);
  return effectiveReturnPath(w, nominalV, s) === 'wire' ? 2 * oneLeg : oneLeg;
}

/** Display name of a wire: its label, else "From → To". */
export function wireName(p: Pick<Project, 'components'>, w: Wire): string {
  if (w.label) return w.label;
  const a = p.components.find((c) => c.id === w.from)?.name ?? '?';
  const b = p.components.find((c) => c.id === w.to)?.name ?? '?';
  return `${a} → ${b}`;
}

/** Single-conductor resistance (used for 3-phase runs), Ω. */
export function wireConductorResistance(w: Wire, lengthMm: number, s: ProjectSettings): number {
  return (ohmsPerMetre(w.gauge, s.conductorTempC) * (lengthMm / 1000)) / Math.max(1, w.parallel);
}
