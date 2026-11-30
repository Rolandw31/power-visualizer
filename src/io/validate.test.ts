import { describe, expect, it } from 'vitest';
import { createLhreProject } from '../data/lhre2027';
import { validateProject } from './validate';

describe('project file validation', () => {
  it('accepts the seeded project unchanged', () => {
    const p = createLhreProject();
    const { project, warnings } = validateProject(JSON.parse(JSON.stringify(p)));
    expect(warnings).toEqual([]);
    expect(project.components).toHaveLength(p.components.length);
    expect(project.wires).toHaveLength(p.wires.length);
  });

  it('migrates v0.1.0 settings.vehicle/showAero to an underlay', () => {
    const p = JSON.parse(JSON.stringify(createLhreProject()));
    delete p.underlay;
    p.settings.vehicle = 'fsae';
    p.settings.showAero = false;
    const { project } = validateProject(p);
    expect(project.underlay).toEqual({ kind: 'fsae-car', options: { aero: false } });
    expect('vehicle' in project.settings).toBe(false);
    expect(project.settings.lvReturnPath).toBe('wire');
  });

  it('moves view state out of older files (activeModeId → hint, socOverride dropped)', () => {
    const p = JSON.parse(JSON.stringify(createLhreProject()));
    p.activeModeId = 'accel';
    p.settings.socOverride = 0;
    const { project, modeHint, warnings } = validateProject(p);
    expect(modeHint).toBe('accel');
    expect('activeModeId' in project).toBe(false);
    expect('socOverride' in project.settings).toBe(false);
    expect(warnings).toEqual([]);
  });

  it('drops bad records and reports every repair', () => {
    const p = JSON.parse(JSON.stringify(createLhreProject()));
    p.components.push({ id: 'x', kind: 'teleporter', params: {} });
    p.components.push({ ...p.components[0] }); // duplicate id
    p.wires.push({ id: 'dangling', from: 'nope', to: 'pdu' });
    p.wires[0].gauge = '7 AWG';
    delete p.components.find((c: { id: string }) => c.id === 'vcu').params.minV;
    const { project, warnings } = validateProject(p);
    expect(project.components.some((c) => c.id === 'x')).toBe(false);
    expect(project.components.filter((c) => c.id === 'acc')).toHaveLength(1);
    expect(project.wires.some((w) => w.id === 'dangling')).toBe(false);
    expect(project.wires[0].gauge).toBe('AWG 18');
    const vcu = project.components.find((c) => c.id === 'vcu')!;
    expect(vcu.kind === 'load' && vcu.params.minV).toBeTypeOf('number');
    expect(warnings.length).toBe(5);
  });

  it('rejects files that are not projects', () => {
    expect(() => validateProject({ hello: 'world' })).toThrow();
  });
});

describe('connectors (added after v0.1)', () => {
  it('gives older files an empty connector list', () => {
    const p = JSON.parse(JSON.stringify(createLhreProject()));
    delete p.connectors;
    const { project, warnings } = validateProject(p);
    expect(project.connectors).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('keeps valid pass-throughs, stringifies pins and drops ones to missing connectors', () => {
    const p = JSON.parse(JSON.stringify(createLhreProject()));
    p.connectors = [{ id: 'j1', name: 'J1' }];
    p.wires[0].via = [
      { connector: 'j1', pins: [3, '4'] },
      { connector: 'ghost', pins: ['1'] },
    ];
    const { project, warnings } = validateProject(p);
    expect(project.connectors[0]).toMatchObject({ id: 'j1', pinCount: 12, pinRatingA: 13, contactMilliohm: 5 });
    expect(project.wires[0].via).toEqual([{ connector: 'j1', pins: ['3', '4'] }]);
    expect(warnings).toHaveLength(1);
    expect('via' in project.wires[1]).toBe(false);
  });
});
