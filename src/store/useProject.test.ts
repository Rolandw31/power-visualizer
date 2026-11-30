import { beforeEach, describe, expect, it } from 'vitest';
import { createLhreProject } from '../data/lhre2027';
import { STANDARD_FUSES } from '../model/library';
import { selectionOf, solveCached, useProject } from './useProject';

const st = () => useProject.getState();
const wireBetween = (from: string, to: string) => st().project.wires.find((w) => w.from === from && w.to === to)!;

describe('store', () => {
  beforeEach(() => st().loadProject(createLhreProject(), null, 'endu'));

  it('keeps untouched components and wires identical across an edit (structural sharing)', () => {
    const before = st().project;
    st().updateComponent('vcu', (c) => void (c.name = 'VCU v2'));
    const after = st().project;
    expect(after).not.toBe(before);
    expect(after.components.find((c) => c.id === 'vcu')).not.toBe(before.components.find((c) => c.id === 'vcu'));
    expect(after.components.find((c) => c.id === 'pdu')).toBe(before.components.find((c) => c.id === 'pdu'));
    expect(after.wires).toBe(before.wires);
  });

  it('switching mode or battery state is view state: no dirty flag, no undo step', () => {
    st().setMode('accel');
    st().setUi({ socOverride: 0 });
    expect(st().modeId).toBe('accel');
    expect(st().dirty).toBe(false);
    expect(st().past).toHaveLength(0);
  });

  it('undo restores the previous document and keeps the viewed mode valid', () => {
    st().updateComponent('vcu', (c) => void (c.name = 'X'));
    st().undo();
    expect(st().project.components.find((c) => c.id === 'vcu')!.name).toBe('VCU');
    expect(st().project.modes.some((m) => m.id === st().modeId)).toBe(true);
  });

  it('ignores invalid mode ids', () => {
    st().setMode('nope');
    expect(st().modeId).toBe('endu');
  });
});

describe('selection', () => {
  it('collapses to a single item or nothing', () => {
    expect(selectionOf([], [])).toBeNull();
    expect(selectionOf(['a'], [])).toEqual({ type: 'component', id: 'a' });
    expect(selectionOf([], ['w'])).toEqual({ type: 'wire', id: 'w' });
    expect(selectionOf(['a'], ['w'])).toEqual({ type: 'multi', components: ['a'], wires: ['w'] });
  });

  it('removing a selected item clears a multi-selection', () => {
    st().loadProject(createLhreProject(), null, 'endu');
    st().select({ type: 'multi', components: ['vcu', 'dash'], wires: [] });
    st().remove({ components: ['dash'] });
    expect(st().selection).toBeNull();
  });
});

describe('harness editing', () => {
  beforeEach(() => st().loadProject(createLhreProject(), null, 'endu'));

  it('inserts a fuse into a wire as one undo step, sized for the worst steady current', () => {
    const w = wireBetween('pdu', 'pump');
    const p0 = st().project;
    const fuseId = st().insertOnWire(w.id, 'fuse')!;
    const p = st().project;
    expect(p.wires).toHaveLength(p0.wires.length + 1);
    const into = p.wires.find((x) => x.id === w.id)!;
    const out = p.wires.find((x) => x.from === fuseId)!;
    expect(into).toMatchObject({ from: 'pdu', to: fuseId, protectionA: w.protectionA, harnessRef: w.harnessRef });
    expect(out).toMatchObject({ to: 'pump', gauge: w.gauge });
    expect(out.harnessRef).toBeUndefined();
    const fuse = p.components.find((c) => c.id === fuseId)!;
    expect(fuse.kind).toBe('protection');
    const worst = Math.max(...p0.modes.filter((m) => !m.transient).map((m) => Math.abs(solveCached(p0, m.id).wires[w.id].current)));
    if (fuse.kind === 'protection') {
      expect(STANDARD_FUSES).toContain(fuse.params.ratingA);
      expect(fuse.params.ratingA * fuse.params.derate).toBeGreaterThanOrEqual(worst);
    }
    // the pump is still powered, now through the fuse
    expect(solveCached(p, 'endu').nodes.pump.powered).toBe(true);
    expect(st().selection).toEqual({ type: 'component', id: fuseId });
    st().undo();
    expect(st().project).toBe(p0);
  });

  it('splits a fixed wire length between the two halves', () => {
    const w = wireBetween('glvbat', 'glvfuse'); // 120 mm
    const id = st().insertOnWire(w.id, 'splice')!;
    const halves = st().project.wires.filter((x) => x.id === w.id || x.from === id);
    expect(halves.map((x) => x.lengthMm).reduce((a, b) => a! + b!, 0)).toBe(120);
  });

  it('routes wires through a connector on the next free pins, and deleting it frees the wires', () => {
    const a = wireBetween('pdu', 'vcu');
    const b = wireBetween('pdu', 'dash');
    const j = st().routeThrough(a.id, null)!;
    st().routeThrough(b.id, j);
    const p = st().project;
    expect(p.connectors).toHaveLength(1);
    expect(p.wires.find((x) => x.id === a.id)!.via).toEqual([{ connector: j, pins: ['1'] }]);
    expect(p.wires.find((x) => x.id === b.id)!.via).toEqual([{ connector: j, pins: ['2'] }]);
    const r = solveCached(p, 'endu');
    expect(r.connectors[j].circuits).toHaveLength(2);
    expect(r.wires[a.id].contactResistance).toBeGreaterThan(0);
    st().removeConnector(j);
    expect(st().project.connectors).toHaveLength(0);
    expect(st().project.wires.some((w) => w.via)).toBe(false);
  });
});
