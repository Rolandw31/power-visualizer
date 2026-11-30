import { describe, expect, it } from 'vitest';
import { createLhreProject } from '../data/lhre2027';
import { packOcv, packResistance } from '../model/battery';
import type { Component, Project, Wire } from '../model/types';
import { ohmsPerMetre } from '../model/wire';
import { analyzeProfile } from './energy';
import { solve } from './solve';

const settings: Project['settings'] = {
  maxDropPct: 5,
  bundleDerate: 1,
  ambientC: 20,
  conductorTempC: 20,
  routingFactor: 1,
  slackMm: 0,
  hvThresholdV: 60,
  lvReturnPath: 'wire',
};

const at = { x: 0, y: 0, z: 0 };
const S = { x: 0, y: 0 };

function battery(id = 'b'): Component {
  return {
    id,
    name: 'Bat',
    kind: 'source',
    schematic: S,
    physical: at,
    modes: {},
    params: {
      cell: { name: 'c', nominalV: 3.6, maxV: 4.2, cutoffV: 3.0, capacityAh: 5, irMilliohm: 10, maxContinuousA: 30 },
      series: 7,
      parallel: 1,
      soc: 1,
      usableFraction: 1,
      extraResistanceMilliohm: 0,
    },
  };
}

function wire(id: string, from: string, to: string, lengthMm: number, gauge = 'AWG 18'): Wire {
  return { id, from, to, kind: 'power', gauge, parallel: 1, insulation: 'xlpe105', lengthMm, returnPath: 'wire' };
}

function project(components: Component[], wires: Wire[]): Project {
  return {
    version: 1,
    name: 't',
    components,
    wires,
    connectors: [],
    modes: [{ id: 'm', name: 'm', color: '#fff' }],
    profile: [{ modeId: 'm', durationS: 3600 }],
    settings,
    underlay: { kind: 'none', options: {} },
  };
}

describe('solver: battery → wire → resistive load', () => {
  it('matches the hand calculation', () => {
    const bat = battery();
    const R = 10;
    const load: Component = {
      id: 'l',
      name: 'R',
      kind: 'load',
      schematic: S,
      physical: at,
      modes: {},
      params: { model: 'resistance', nominal: R, peak: R, minV: 0, maxV: 100, category: 'other' },
    };
    const p = project([bat, load], [wire('w', 'b', 'l', 2000)]);
    const r = solve(p, 'm');
    const voc = packOcv(bat.kind === 'source' ? bat.params : (null as never), 1);
    const rWire = 2 * ohmsPerMetre('AWG 18', 20) * 2; // 2 m out + back
    const rInt = packResistance((bat as Extract<Component, { kind: 'source' }>).params);
    const I = voc / (R + rWire + rInt);
    expect(r.converged).toBe(true);
    expect(r.nodes.l.iin).toBeCloseTo(I, 6);
    expect(r.wires.w.drop).toBeCloseTo(I * rWire, 6);
    expect(r.sources.b.vterm).toBeCloseTo(voc - I * rInt, 6);
  });
});

describe('solver: converter efficiency', () => {
  it('reflects output power through efficiency', () => {
    const conv: Component = {
      id: 'c',
      name: 'DCDC',
      kind: 'converter',
      schematic: S,
      physical: at,
      modes: {},
      params: { topology: 'switching', vout: 5, efficiency: 0.8, quiescentW: 0, maxOutW: 100, minVin: 6, maxVin: 40 },
    };
    const load: Component = {
      id: 'l',
      name: 'L',
      kind: 'load',
      schematic: S,
      physical: at,
      modes: {},
      params: { model: 'power', nominal: 10, peak: 10, minV: 4, maxV: 6, category: 'other' },
    };
    const p = project([battery(), conv, load], [wire('w1', 'b', 'c', 0), wire('w2', 'c', 'l', 0)]);
    const r = solve(p, 'm');
    expect(r.nodes.c.pin).toBeCloseTo(12.5, 6);
    expect(r.nodes.l.iin).toBeCloseTo(2, 6);
    expect(r.totals.conversionLossW).toBeCloseTo(2.5, 6);
  });
});

describe('solver: open contactor de-energises downstream', () => {
  it('reports zero current and unpowered loads', () => {
    const sw: Component = {
      id: 's',
      name: 'AIR',
      kind: 'protection',
      schematic: S,
      physical: at,
      modes: { m: { closed: false } },
      params: { style: 'contactor', ratingA: 100, resistanceMilliohm: 1, derate: 1, defaultClosed: true },
    };
    const load: Component = {
      id: 'l',
      name: 'L',
      kind: 'load',
      schematic: S,
      physical: at,
      modes: {},
      params: { model: 'power', nominal: 50, peak: 50, minV: 10, maxV: 40, category: 'other' },
    };
    const r = solve(project([battery(), sw, load], [wire('w1', 'b', 's', 100), wire('w2', 's', 'l', 100)]), 'm');
    expect(r.nodes.l.powered).toBe(false);
    expect(r.sources.b.current).toBe(0);
  });
});

describe('LHRE car model', () => {
  const p = createLhreProject();
  it('converges in every mode', () => {
    for (const m of p.modes) {
      const r = solve(p, m.id);
      expect(r.converged, m.id).toBe(true);
    }
  });
  it('GLV-only mode leaves the tractive system dead', () => {
    const r = solve(p, 'glv');
    expect(r.nodes.inv.powered).toBe(false);
    expect(r.sources.acc.current).toBeCloseTo(0, 9);
    expect(r.sources.glvbat.power).toBeGreaterThan(20);
  });
  it('acceleration pulls close to the 80 kW accumulator limit', () => {
    const r = solve(p, 'accel');
    expect(r.sources.acc.power).toBeGreaterThan(70_000);
    expect(r.sources.acc.power).toBeLessThan(90_000);
  });
  it('regen pushes current back into the accumulator', () => {
    const r = solve(p, 'regen');
    expect(r.sources.acc.current).toBeLessThan(0);
  });
  it('energy profile is integrated', () => {
    const e = analyzeProfile(p);
    const acc = e.sources.find((s) => s.id === 'acc')!;
    expect(acc.energyWh).toBeGreaterThan(3000);
    expect(acc.usableWh).toBeGreaterThan(6000);
  });
});

describe('solver: inline connectors', () => {
  const resistor = (id: string, R: number): Component => ({
    id,
    name: id,
    kind: 'load',
    schematic: S,
    physical: at,
    modes: {},
    params: { model: 'resistance', nominal: R, peak: R, minV: 0, maxV: 100, category: 'other' },
  });
  const conn = { id: 'j', name: 'J1', pinCount: 4, pinRatingA: 5, contactMilliohm: 10 };

  it('adds contact resistance on both legs of a dedicated return', () => {
    const w = { ...wire('w', 'b', 'l', 2000), via: [{ connector: 'j', pins: ['1'] }] };
    const plain = solve(project([battery(), resistor('l', 10)], [wire('w', 'b', 'l', 2000)]), 'm');
    const p = { ...project([battery(), resistor('l', 10)], [w]), connectors: [conn] };
    const r = solve(p, 'm');
    expect(r.wires.w.contactResistance).toBeCloseTo(0.02, 9);
    expect(r.wires.w.resistance).toBeCloseTo(plain.wires.w.resistance + 0.02, 9);
    expect(r.wires.w.contactLoss).toBeCloseTo(r.nodes.l.iin ** 2 * 0.02, 9);
    expect(r.connectors.j.lossW).toBeCloseTo(r.wires.w.contactLoss, 9);
    expect(r.totals.contactLossW).toBeCloseTo(r.wires.w.contactLoss, 9);
  });

  it('checks current per contact, shared across the pins a circuit uses', () => {
    // ~25 V across 2 Ω → ~12 A: over a 5 A contact on one pin, under it on three
    const one = { ...project([battery(), resistor('l', 2)], [{ ...wire('w', 'b', 'l', 100, 'AWG 10'), via: [{ connector: 'j', pins: ['1'] }] }]), connectors: [conn] };
    expect(solve(one, 'm').issues.some((i) => i.code === 'pin-current' && i.severity === 'error')).toBe(true);
    const three = { ...one, wires: [{ ...one.wires[0], via: [{ connector: 'j', pins: ['1', '2', '3'] }] }] };
    const r = solve(three, 'm');
    expect(r.connectors.j.maxPinA).toBeCloseTo(r.nodes.l.iin / 3, 9);
    expect(r.issues.some((i) => i.code === 'pin-current' && i.severity === 'error')).toBe(false);
  });

  it('flags pins used twice, outside the connector, or too many', () => {
    const p = {
      ...project(
        [battery(), resistor('a', 100), resistor('c', 100)],
        [
          { ...wire('w1', 'b', 'a', 100), via: [{ connector: 'j', pins: ['1', '7'] }] },
          { ...wire('w2', 'b', 'c', 100), via: [{ connector: 'j', pins: ['1', '2', '3', '4'] }] },
        ],
      ),
      connectors: [conn],
    };
    const codes = solve(p, 'm').issues.filter((i) => i.targetType === 'connector').map((i) => i.code);
    expect(codes).toEqual(expect.arrayContaining(['pin-conflict', 'pin-range', 'pin-count']));
  });
});
