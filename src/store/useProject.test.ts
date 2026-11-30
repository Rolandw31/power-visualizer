import { beforeEach, describe, expect, it } from 'vitest';
import { createLhreProject } from '../data/lhre2027';
import { useProject } from './useProject';

describe('store', () => {
  beforeEach(() => useProject.getState().loadProject(createLhreProject(), null, 'endu'));

  it('keeps untouched components and wires identical across an edit (structural sharing)', () => {
    const before = useProject.getState().project;
    useProject.getState().updateComponent('vcu', (c) => void (c.name = 'VCU v2'));
    const after = useProject.getState().project;
    expect(after).not.toBe(before);
    expect(after.components.find((c) => c.id === 'vcu')).not.toBe(before.components.find((c) => c.id === 'vcu'));
    expect(after.components.find((c) => c.id === 'pdu')).toBe(before.components.find((c) => c.id === 'pdu'));
    expect(after.wires).toBe(before.wires);
  });

  it('switching mode or battery state is view state: no dirty flag, no undo step', () => {
    const s = useProject.getState();
    s.setMode('accel');
    s.setUi({ socOverride: 0 });
    const after = useProject.getState();
    expect(after.modeId).toBe('accel');
    expect(after.dirty).toBe(false);
    expect(after.past).toHaveLength(0);
  });

  it('undo restores the previous document and keeps the viewed mode valid', () => {
    const s = useProject.getState();
    s.updateComponent('vcu', (c) => void (c.name = 'X'));
    useProject.getState().undo();
    expect(useProject.getState().project.components.find((c) => c.id === 'vcu')!.name).toBe('VCU');
    expect(useProject.getState().project.modes.some((m) => m.id === useProject.getState().modeId)).toBe(true);
  });

  it('ignores invalid mode ids', () => {
    useProject.getState().setMode('nope');
    expect(useProject.getState().modeId).toBe('endu');
  });
});
