import { describe, expect, it } from 'vitest';
import { looksLikePower, parseHarnessJson } from './harness';

describe('harness importer', () => {
  it('reads a flat array of signals', () => {
    const json = JSON.stringify({
      signals: [
        { name: 'GLV_24V', from: 'PDU', to: 'VCU', gauge: '20 AWG', color: 'RED' },
        { name: 'CAN_H', from: 'VCU', to: 'Dash', gauge: '24 AWG', color: 'YEL' },
      ],
    });
    const { signals, mapping } = parseHarnessJson(json, 'a.json');
    expect(signals).toHaveLength(2);
    expect(mapping.name).toBe('name');
    expect(signals[0]).toMatchObject({ name: 'GLV_24V', from: 'PDU', to: 'VCU', gauge: '20 AWG', color: 'RED' });
    expect(looksLikePower(signals[0])).toBe(true);
    expect(looksLikePower(signals[1])).toBe(false);
  });

  it('flattens connectors → pins and carries the connector name', () => {
    const json = JSON.stringify({
      connectors: [
        { connector: 'J1', pins: [{ pin: 1, signal: 'VBAT' }, { pin: 2, signal: 'GND' }] },
        { connector: 'J2', pins: [{ pin: 1, signal: 'CAN_L' }] },
      ],
    });
    const { signals } = parseHarnessJson(json, 'b.json');
    expect(signals).toHaveLength(3);
    expect(signals[0].pin).toBe('1');
    expect(signals[0].name).toBe('VBAT');
    expect(signals[2].connector).toBe('J2');
  });

  it('reads a map keyed by signal name', () => {
    const json = JSON.stringify({ SDC_OUT: { from: 'BSPD', to: 'AIR' }, TSAL_PWR: { from: 'PDU', to: 'TSAL' }, BRAKE_LT: { from: 'PDU', to: 'Brake light' } });
    const { signals } = parseHarnessJson(json, 'c.json');
    expect(signals.map((s) => s.name)).toEqual(['SDC_OUT', 'TSAL_PWR', 'BRAKE_LT']);
    expect(signals[1].to).toBe('TSAL');
  });
});
