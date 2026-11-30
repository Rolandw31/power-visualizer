import type { SourceParams } from './types';

/**
 * Generic Li-ion open-circuit-voltage shape, normalised between cutoff (0) and max (1).
 * Good enough for budget work; replace with a measured curve per cell if you have one.
 */
const OCV_SHAPE: [number, number][] = [
  [0.0, 0.0],
  [0.05, 0.14],
  [0.1, 0.26],
  [0.2, 0.39],
  [0.3, 0.47],
  [0.5, 0.6],
  [0.7, 0.74],
  [0.8, 0.82],
  [0.9, 0.9],
  [1.0, 1.0],
];

export function cellOcv(p: SourceParams, soc: number): number {
  const s = Math.min(1, Math.max(0, soc));
  let f = 1;
  for (let i = 1; i < OCV_SHAPE.length; i++) {
    const [s0, f0] = OCV_SHAPE[i - 1];
    const [s1, f1] = OCV_SHAPE[i];
    if (s <= s1) {
      f = f0 + ((s - s0) / (s1 - s0)) * (f1 - f0);
      break;
    }
  }
  return p.cell.cutoffV + f * (p.cell.maxV - p.cell.cutoffV);
}

export function packOcv(p: SourceParams, soc: number): number {
  return cellOcv(p, soc) * p.series;
}

/** Pack internal resistance, Ω. */
export function packResistance(p: SourceParams): number {
  return ((p.cell.irMilliohm / 1000) * p.series) / Math.max(1, p.parallel) + p.extraResistanceMilliohm / 1000;
}

export function packNominalV(p: SourceParams): number {
  return p.cell.nominalV * p.series;
}

export function packCapacityAh(p: SourceParams): number {
  return p.cell.capacityAh * p.parallel;
}

export function packEnergyWh(p: SourceParams): number {
  return packNominalV(p) * packCapacityAh(p);
}

export function packUsableWh(p: SourceParams): number {
  return packEnergyWh(p) * p.usableFraction;
}

export function packMaxCurrent(p: SourceParams): number {
  return p.cell.maxContinuousA * p.parallel;
}

export function packVoltageRange(p: SourceParams) {
  return { min: p.cell.cutoffV * p.series, nominal: packNominalV(p), max: p.cell.maxV * p.series };
}
