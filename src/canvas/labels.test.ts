import { describe, expect, it } from 'vitest';
import { hiddenLabels, type LabelInput } from './labels';

const label = (id: string, x: number, priority: number): LabelInput => ({ id, x, y: 0, size: 14, w: 100, h: 34, priority });

describe('car-view label declutter', () => {
  it('hides the lower-priority of two overlapping labels', () => {
    const hidden = hiddenLabels([label('load', 0, 5), label('pack', 20, 0)], 0.3);
    expect([...hidden]).toEqual(['load']);
  });

  it('shows both once zoomed in far enough to separate them', () => {
    expect(hiddenLabels([label('a', 0, 1), label('b', 400, 2)], 0.2).size).toBe(1);
    expect(hiddenLabels([label('a', 0, 1), label('b', 400, 2)], 1.5).size).toBe(0);
  });
});
