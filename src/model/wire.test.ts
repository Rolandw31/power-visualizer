import { describe, expect, it } from 'vitest';
import { createBlankProject } from '../data/lhre2027';
import type { Wire } from './types';
import { GAUGES, effectiveReturnPath, gaugeSpec, thermalAmpacity, wireAmpacity, wireLoopResistance } from './wire';

const s = createBlankProject().settings;
const w = (patch: Partial<Wire> = {}): Wire => ({ id: 'w', from: 'a', to: 'b', kind: 'power', gauge: 'AWG 18', parallel: 1, insulation: 'xlpe105', lengthMm: 1000, ...patch });

describe('thermal ampacity model', () => {
  it('is calibrated to the common chassis-wiring figures', () => {
    expect(thermalAmpacity(gaugeSpec('AWG 18').areaMm2, 105, 30)).toBeCloseTo(16, 0);
    const awg10 = thermalAmpacity(gaugeSpec('AWG 10').areaMm2, 105, 30);
    expect(awg10).toBeGreaterThan(48);
    expect(awg10).toBeLessThan(60);
  });

  it('grows monotonically with area across AWG and metric sizes', () => {
    const sorted = [...GAUGES].sort((a, b) => a.areaMm2 - b.areaMm2);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i].ampacityA, sorted[i].key).toBeGreaterThanOrEqual(sorted[i - 1].ampacityA);
  });

  it('responds to insulation rating, ambient and bundling', () => {
    const a = gaugeSpec('AWG 12').areaMm2;
    expect(thermalAmpacity(a, 150, 30)).toBeGreaterThan(thermalAmpacity(a, 105, 30));
    expect(thermalAmpacity(a, 105, 60)).toBeLessThan(thermalAmpacity(a, 105, 30));
    expect(thermalAmpacity(a, 80, 90)).toBe(0);
    expect(wireAmpacity(w({ bundled: false }), s)).toBeGreaterThan(wireAmpacity(w(), s));
    expect(wireAmpacity(w({ parallel: 2 }), s)).toBeCloseTo(2 * wireAmpacity(w(), s), 6);
  });
});

describe('return path', () => {
  it('low-voltage wires follow the project default', () => {
    const chassis = { ...s, lvReturnPath: 'chassis' as const };
    expect(effectiveReturnPath(w(), 24, chassis)).toBe('chassis');
    expect(wireLoopResistance(w(), 1000, chassis, 24) * 2).toBeCloseTo(wireLoopResistance(w(), 1000, s, 24), 9);
  });
  it('high-voltage wires always get a dedicated return unless set explicitly', () => {
    const chassis = { ...s, lvReturnPath: 'chassis' as const };
    expect(effectiveReturnPath(w(), 400, chassis)).toBe('wire');
    expect(effectiveReturnPath(w({ returnPath: 'chassis' }), 400, chassis)).toBe('chassis');
  });
});
