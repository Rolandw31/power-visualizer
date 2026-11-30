import { describe, expect, it } from 'vitest';
import { createBlankProject, createLhreProject } from '../data/lhre2027';
import type { Component, Project } from '../model/types';
import { analyzeProfile } from './energy';
import { solve } from './solve';

const at = { x: 0, y: 0, z: 0 };
const S = { x: 0, y: 0 };

function simple(currentA: number, hours: number, irMilliohm = 0): Project {
  const p = createBlankProject();
  const bat: Component = {
    id: 'b',
    name: 'Bat',
    kind: 'source',
    schematic: S,
    physical: at,
    modes: {},
    params: {
      cell: { name: 'c', nominalV: 3.6, maxV: 4.2, cutoffV: 3.0, capacityAh: 10, irMilliohm, maxContinuousA: 50 },
      series: 4,
      parallel: 1,
      soc: 1,
      usableFraction: 1,
      extraResistanceMilliohm: 0,
    },
  };
  const load: Component = {
    id: 'l',
    name: 'L',
    kind: 'load',
    schematic: S,
    physical: at,
    modes: {},
    params: { model: 'current', nominal: currentA, peak: currentA, minV: 0, maxV: 100, category: 'other' },
  };
  p.components = [bat, load];
  p.wires = [{ id: 'w', from: 'b', to: 'l', kind: 'power', gauge: 'AWG 10', parallel: 1, insulation: 'xlpe105', lengthMm: 0 }];
  p.profile = [{ modeId: 'nominal', durationS: hours * 3600 }];
  return p;
}

describe('duty-profile simulation', () => {
  it('drains state of charge by coulomb counting', () => {
    const e = analyzeProfile(simple(2, 1)); // 2 A for 1 h from a 10 Ah pack
    const s = e.sources[0];
    expect(s.startSoc).toBe(1);
    expect(s.endSoc).toBeCloseTo(0.8, 6);
    expect(s.trace.length).toBeGreaterThan(10);
  });

  it('voltage sags as the pack drains', () => {
    const s = analyzeProfile(simple(4, 2)).sources[0];
    expect(s.trace[s.trace.length - 1].vterm).toBeLessThan(s.trace[0].vterm);
    expect(s.minVterm).toBeCloseTo(s.trace[s.trace.length - 1].vterm, 6);
  });

  it('reports when a problem first appears during the run', () => {
    const p = simple(9, 1.2, 20); // drains past cutoff before the end
    const e = analyzeProfile(p);
    const sag = e.issues.find((i) => i.issue.code === 'sag');
    expect(e.sources[0].endSoc).toBe(0);
    expect(sag).toBeTruthy();
    expect(sag!.t).toBeGreaterThan(0);
  });

  it('LHRE endurance ends at a lower accumulator voltage than it starts', () => {
    const e = analyzeProfile(createLhreProject());
    const acc = e.sources.find((s) => s.id === 'acc')!;
    expect(acc.endSoc).toBeLessThan(acc.startSoc);
    expect(acc.minVterm).toBeLessThan(acc.trace[0].vterm);
    expect(acc.usableWh).toBeCloseTo(132 * 3 * 5 * 3.6 * 0.9, 3);
  });
});

describe('inverter power factor', () => {
  it('sets the motor phase current', () => {
    const p = createLhreProject();
    const base = solve(p, 'endu').nodes.mot.iin;
    const inv = p.components.find((c) => c.id === 'inv')!;
    if (inv.kind === 'inverter') inv.params.powerFactor = 0.45;
    expect(solve(p, 'endu').nodes.mot.iin).toBeCloseTo(base * 2, 1);
  });
});
