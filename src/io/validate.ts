/**
 * Validation + migration for project files (opened files and the local autosave).
 *
 * Never trusts the JSON: unknown component kinds, dangling wires, duplicate ids
 * and missing parameters are dropped or repaired, and every repair is reported
 * so the user knows the file was changed. Older formats are migrated here — when
 * `model/types.ts` changes, add the migration to this file.
 */
import { createBlankProject } from '../data/lhre2027';
import { PALETTE } from '../model/library';
import type { Component, ComponentKind, Connector, Project, Wire, WireVia } from '../model/types';
import { GAUGES, INSULATION } from '../model/wire';

const KINDS: ComponentKind[] = ['source', 'converter', 'inverter', 'distribution', 'protection', 'load', 'motor'];
const GAUGE_KEYS = new Set(GAUGES.map((g) => g.key));

/**
 * Parameters every component of a kind must have. Optional ones (a distribution
 * `ratingA`, a source `powerLimitKW`, a cell `maxPulseA`) are deliberately absent:
 * filling them with template values would invent ratings that trigger false checks.
 */
const REQUIRED: Record<ComponentKind, string[]> = {
  source: ['cell', 'series', 'parallel', 'soc', 'usableFraction', 'extraResistanceMilliohm'],
  converter: ['topology', 'vout', 'efficiency', 'quiescentW', 'maxOutW', 'minVin', 'maxVin'],
  inverter: ['efficiency', 'quiescentW', 'maxPowerKW', 'minVin', 'maxVin', 'modulation', 'powerFactor'],
  motor: ['efficiency', 'ratedKW', 'peakKW', 'nominalKW'],
  distribution: ['style', 'contactResistanceMilliohm', 'quiescentW'],
  protection: ['style', 'ratingA', 'resistanceMilliohm', 'derate', 'defaultClosed'],
  load: ['model', 'nominal', 'peak', 'minV', 'maxV', 'category'],
};
const REQUIRED_CELL = ['name', 'nominalV', 'maxV', 'cutoffV', 'capacityAh', 'irMilliohm', 'maxContinuousA'];

/** Required parameters per kind, valued from the first palette template of that kind. */
function defaultsFor(kind: ComponentKind): Record<string, unknown> {
  const item = PALETTE.find((p) => p.kind === kind);
  const all = item ? (item.make().params as unknown as Record<string, unknown>) : {};
  const out = Object.fromEntries(REQUIRED[kind].map((k) => [k, all[k]]));
  if (kind === 'source' && isObj(all.cell)) out.cell = Object.fromEntries(REQUIRED_CELL.map((k) => [k, (all.cell as Record<string, unknown>)[k]]));
  return out;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);

export interface Normalized {
  project: Project;
  /** Human-readable list of repairs made while loading. Empty = file was clean. */
  warnings: string[];
  /** Mode the file was last viewed in (v0.1 files stored it as activeModeId). */
  modeHint?: string;
}

export function validateProject(raw: unknown): Normalized {
  const warnings: string[] = [];
  if (!isObj(raw) || !Array.isArray(raw.components) || !Array.isArray(raw.wires)) {
    throw new Error('Not a Power Visualizer project file (missing components/wires).');
  }
  const blank = createBlankProject();
  const rawSettings = isObj(raw.settings) ? raw.settings : {};

  // ---- migration: settings.vehicle/showAero (≤ v0.1.0) → project.underlay ----
  let underlay = isObj(raw.underlay) && typeof raw.underlay.kind === 'string' ? (raw.underlay as unknown as Project['underlay']) : undefined;
  if (!underlay) {
    const legacyVehicle = rawSettings.vehicle;
    underlay = legacyVehicle === 'fsae' ? { kind: 'fsae-car', options: { aero: rawSettings.showAero !== false } } : { kind: 'none', options: {} };
  }
  underlay = { kind: underlay.kind, options: isObj(underlay.options) ? (underlay.options as Record<string, boolean>) : {} };
  // view state that older files stored in the document
  const { vehicle: _v, showAero: _a, socOverride: _s, ...settingsRest } = rawSettings;
  void [_v, _a, _s];

  // ---- components ----
  const ids = new Set<string>();
  const components: Component[] = [];
  for (const [i, rc] of (raw.components as unknown[]).entries()) {
    if (!isObj(rc) || typeof rc.id !== 'string' || !KINDS.includes(rc.kind as ComponentKind)) {
      warnings.push(`Dropped component #${i + 1}: missing id or unknown kind "${isObj(rc) ? String(rc.kind) : '?'}".`);
      continue;
    }
    if (ids.has(rc.id)) {
      warnings.push(`Dropped duplicate component id "${rc.id}".`);
      continue;
    }
    ids.add(rc.id);
    const kind = rc.kind as ComponentKind;
    const defaults = defaultsFor(kind);
    const params: Record<string, unknown> = { ...defaults, ...(isObj(rc.params) ? rc.params : {}) };
    if (kind === 'source') params.cell = { ...(defaults.cell as object), ...(isObj(params.cell) ? params.cell : {}) };
    const missing = Object.keys(defaults).filter((k) => !isObj(rc.params) || rc.params[k] === undefined);
    if (missing.length) warnings.push(`"${String(rc.name ?? rc.id)}": filled missing ${missing.join(', ')} with defaults.`);
    const pos2 = (v: unknown) => (isObj(v) && isNum(v.x) && isNum(v.y) ? { x: v.x, y: v.y } : { x: 0, y: 0 });
    const pos3 = (v: unknown) => (isObj(v) && isNum(v.x) && isNum(v.y) && isNum(v.z) ? { x: v.x, y: v.y, z: v.z } : { x: 0, y: 0, z: 0 });
    components.push({
      ...(rc as object),
      id: rc.id,
      kind,
      name: typeof rc.name === 'string' && rc.name ? rc.name : rc.id,
      schematic: pos2(rc.schematic),
      physical: pos3(rc.physical),
      modes: isObj(rc.modes) ? (rc.modes as Component['modes']) : {},
      params,
    } as unknown as Component);
  }

  // ---- connectors (added after v0.1; older files have none) ----
  const connectors: Connector[] = [];
  const connIds = new Set<string>();
  for (const [i, rc] of (Array.isArray(raw.connectors) ? (raw.connectors as unknown[]) : []).entries()) {
    if (!isObj(rc) || typeof rc.id !== 'string' || connIds.has(rc.id)) {
      warnings.push(`Dropped connector #${i + 1}: missing or duplicate id.`);
      continue;
    }
    connIds.add(rc.id);
    connectors.push({
      ...(rc as object),
      id: rc.id,
      name: typeof rc.name === 'string' && rc.name ? rc.name : rc.id,
      pinCount: isNum(rc.pinCount) && rc.pinCount >= 1 ? Math.round(rc.pinCount) : 12,
      pinRatingA: isNum(rc.pinRatingA) && rc.pinRatingA > 0 ? rc.pinRatingA : 13,
      contactMilliohm: isNum(rc.contactMilliohm) && rc.contactMilliohm >= 0 ? rc.contactMilliohm : 5,
    } as Connector);
  }

  // ---- wires ----
  const wireIds = new Set<string>();
  const wires: Wire[] = [];
  for (const [i, rw] of (raw.wires as unknown[]).entries()) {
    if (!isObj(rw) || typeof rw.id !== 'string' || typeof rw.from !== 'string' || typeof rw.to !== 'string') {
      warnings.push(`Dropped wire #${i + 1}: missing id/from/to.`);
      continue;
    }
    if (!ids.has(rw.from) || !ids.has(rw.to)) {
      warnings.push(`Dropped wire "${rw.id}": it references a component that doesn't exist.`);
      continue;
    }
    if (wireIds.has(rw.id)) {
      warnings.push(`Dropped duplicate wire id "${rw.id}".`);
      continue;
    }
    wireIds.add(rw.id);
    let gauge = typeof rw.gauge === 'string' ? rw.gauge : 'AWG 18';
    if (!GAUGE_KEYS.has(gauge)) {
      warnings.push(`Wire "${rw.id}": unknown gauge "${gauge}", using AWG 18.`);
      gauge = 'AWG 18';
    }
    const w: Wire = {
      ...(rw as object),
      id: rw.id,
      from: rw.from,
      to: rw.to,
      kind: rw.kind === 'signal' ? 'signal' : 'power',
      gauge,
      parallel: isNum(rw.parallel) && rw.parallel >= 1 ? Math.round(rw.parallel) : 1,
      insulation: typeof rw.insulation === 'string' && rw.insulation in INSULATION ? (rw.insulation as Wire['insulation']) : 'xlpe105',
      lengthMm: isNum(rw.lengthMm) ? rw.lengthMm : null,
      returnPath: rw.returnPath === 'wire' || rw.returnPath === 'chassis' ? rw.returnPath : undefined,
      via: undefined,
    } as Wire;
    if (Array.isArray(rw.via)) {
      const via: WireVia[] = [];
      for (const v of rw.via as unknown[]) {
        if (isObj(v) && typeof v.connector === 'string' && connIds.has(v.connector))
          via.push({ connector: v.connector, pins: Array.isArray(v.pins) ? v.pins.filter((p) => typeof p === 'string' || isNum(p)).map(String) : [] });
        else warnings.push(`Wire "${rw.id}": dropped a pass-through of a connector that doesn't exist.`);
      }
      if (via.length) w.via = via;
    }
    if (!w.via) delete w.via;
    wires.push(w);
  }

  // ---- modes & profile ----
  const modes = Array.isArray(raw.modes)
    ? (raw.modes as unknown[]).filter((m): m is Project['modes'][number] => isObj(m) && typeof m.id === 'string' && typeof m.name === 'string')
    : [];
  if (!modes.length) warnings.push('No valid operating modes found — added defaults.');
  const finalModes = modes.length ? modes.map((m) => ({ ...m, color: typeof m.color === 'string' ? m.color : '#94a3b8' })) : blank.modes;
  const modeIds = new Set(finalModes.map((m) => m.id));
  const rawProfile = Array.isArray(raw.profile) ? (raw.profile as unknown[]) : [];
  const profile = rawProfile.filter((st): st is Project['profile'][number] => isObj(st) && typeof st.modeId === 'string' && modeIds.has(st.modeId) && isNum(st.durationS));
  if (profile.length < rawProfile.length) warnings.push(`Dropped ${rawProfile.length - profile.length} duty-profile step(s) with unknown modes.`);

  const modeHint = typeof raw.activeModeId === 'string' && modeIds.has(raw.activeModeId) ? raw.activeModeId : undefined;

  const project: Project = {
    ...blank,
    ...(raw as object),
    version: 1,
    name: typeof raw.name === 'string' && raw.name ? raw.name : 'Untitled system',
    components,
    wires,
    connectors,
    modes: finalModes,
    profile,
    settings: { ...blank.settings, ...(settingsRest as Partial<Project['settings']>) },
    underlay,
  } as Project;
  delete (project as Partial<Project> & { activeModeId?: unknown }).activeModeId;
  return { project, warnings, modeHint };
}

/** Backwards-compatible helper: validate and return just the project. */
export function normalizeProject(raw: unknown): Project {
  return validateProject(raw).project;
}
