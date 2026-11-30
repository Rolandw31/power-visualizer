/**
 * Heuristic importer for harness / signal-list JSON.
 *
 * Harness exports come in many shapes (array of signals, map keyed by name,
 * connectors → pins → signals...). We find every array of objects in the file,
 * flatten each record (carrying parent context such as the connector name), and
 * guess which keys mean name/from/to/connector/pin/gauge/colour/type. The user
 * can override the mapping in the Harness view.
 */
import type { HarnessSignal } from '../model/types';
import { uid } from '../model/library';

export type HarnessField = 'name' | 'from' | 'to' | 'connector' | 'pin' | 'gauge' | 'color' | 'type';
export type FieldMap = Partial<Record<HarnessField, string>>;

export const FIELD_PATTERNS: Record<HarnessField, RegExp> = {
  name: /(^|\.)(name|signal|signal_?name|net|net_?name|label|function|description)$/i,
  from: /(^|\.)(from|source|src|origin|start|from_?\w+)$/i,
  to: /(^|\.)(to|dest|destination|target|sink|end|to_?\w+)$/i,
  connector: /(connector|conn|plug|housing|header)(_?(name|id|ref))?$/i,
  pin: /(^|\.)(pin|pin_?\w*|cavity|position|contact)$/i,
  gauge: /(gauge|awg|wire_?size|size|csa|cross_?section)$/i,
  color: /colou?r$/i,
  type: /(^|\.)(type|kind|class|category|voltage|rail|domain)$/i,
};

type Flat = Record<string, string | number | boolean | null>;

function flatten(obj: Record<string, unknown>, prefix = '', out: Flat = {}): Flat {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v == null || typeof v !== 'object') out[key] = v as Flat[string];
    else if (!Array.isArray(v)) flatten(v as Record<string, unknown>, key, out);
  }
  return out;
}

function scalars(obj: Record<string, unknown>): Flat {
  const out: Flat = {};
  for (const [k, v] of Object.entries(obj)) if (v == null || typeof v !== 'object') out[k] = v as Flat[string];
  return out;
}

/** Collect every record from every array of objects, carrying parent scalars as "parent.*". */
function collect(node: unknown, parent: Flat, out: Flat[], parentKey = '') {
  if (Array.isArray(node)) {
    for (const item of node) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const rec = item as Record<string, unknown>;
        const hasChildArrays = Object.values(rec).some((v) => Array.isArray(v) && v.some((x) => x && typeof x === 'object'));
        const ctx: Flat = { ...parent };
        for (const [k, v] of Object.entries(scalars(rec))) ctx[`${parentKey || 'parent'}.${k}`] = v;
        if (!hasChildArrays) out.push({ ...parent, ...flatten(rec) });
        for (const [k, v] of Object.entries(rec)) if (v && typeof v === 'object') collect(v, ctx, out, k);
      }
    }
    return;
  }
  if (node && typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    const values = Object.values(rec);
    // map keyed by signal name: { "GLV_24V": {from, to...}, ... }
    const objectValues = values.filter((v) => v && typeof v === 'object' && !Array.isArray(v));
    if (objectValues.length >= 3 && objectValues.length === values.length && objectValues.every((v) => Object.values(v as object).every((x) => x == null || typeof x !== 'object' || !Array.isArray(x)))) {
      for (const [k, v] of Object.entries(rec)) out.push({ ...parent, name: k, ...flatten(v as Record<string, unknown>) });
      return;
    }
    const ctx = { ...parent, ...Object.fromEntries(Object.entries(scalars(rec)).map(([k, v]) => [`${parentKey || 'root'}.${k}`, v])) };
    for (const [k, v] of Object.entries(rec)) if (v && typeof v === 'object') collect(v, ctx, out, k);
  }
}

export function guessMapping(keys: string[]): FieldMap {
  const map: FieldMap = {};
  const used = new Set<string>();
  const order: HarnessField[] = ['pin', 'connector', 'gauge', 'color', 'from', 'to', 'type', 'name'];
  for (const f of order) {
    // prefer own keys over parent context, shorter keys first
    const cands = keys.filter((k) => !used.has(k) && FIELD_PATTERNS[f].test(k)).sort((a, b) => a.split('.').length - b.split('.').length || a.length - b.length);
    if (cands[0]) {
      map[f] = cands[0];
      used.add(cands[0]);
    }
  }
  return map;
}

export function applyMapping(records: Flat[], map: FieldMap, source: string): HarnessSignal[] {
  const str = (r: Flat, k?: string) => (k && r[k] != null ? String(r[k]) : undefined);
  return records.map((r, i) => ({
    id: uid('sig'),
    name: str(r, map.name) ?? `${source} #${i + 1}`,
    from: str(r, map.from),
    to: str(r, map.to),
    connector: str(r, map.connector),
    pin: str(r, map.pin),
    gauge: str(r, map.gauge),
    color: str(r, map.color),
    type: str(r, map.type),
    raw: r,
    source,
  }));
}

export function parseHarnessJson(text: string, fileName: string): { signals: HarnessSignal[]; keys: string[]; mapping: FieldMap } {
  const data = JSON.parse(text) as unknown;
  const records: Flat[] = [];
  collect(data, {}, records);
  const keyCount = new Map<string, number>();
  for (const r of records) for (const k of Object.keys(r)) keyCount.set(k, (keyCount.get(k) ?? 0) + 1);
  const keys = [...keyCount.keys()].sort((a, b) => keyCount.get(b)! - keyCount.get(a)!);
  const mapping = guessMapping(keys);
  return { signals: applyMapping(records, mapping, fileName), keys, mapping };
}

/** Rough guess whether a signal carries power (vs. data). */
export function looksLikePower(s: HarnessSignal): boolean {
  const t = `${s.name} ${s.type ?? ''}`.toLowerCase();
  return /(\b|_)(glv|vbat|batt|pwr|power|supply|\d+v\d*|\d+\s?v\b|vcc|vin|lv\+|hv\+|hv-|gnd|ground|rtn|return|fuse|sdc|shutdown)(\b|_)/.test(t);
}
