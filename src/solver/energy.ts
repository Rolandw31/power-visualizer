/**
 * Duty-profile simulation.
 *
 * Steps through the profile in short intervals, solving each interval at the
 * packs' *current* state of charge and then draining them by the charge actually
 * drawn (coulomb counting: ΔSoC = I·Δt / capacity). Voltage therefore sags over
 * the run, so end-of-event brown-outs and cutoff violations show up when they
 * actually happen rather than being hidden by a constant starting SoC.
 */
import { packCapacityAh, packUsableWh } from '../model/battery';
import type { Component, Project } from '../model/types';
import { solve, sourceSoc, type Issue, type SolveResult } from './solve';

/** Longest single simulation interval, s. */
const MAX_DT = 10;
/** Upper bound on intervals for very long profiles (keeps the UI responsive). */
const MAX_STEPS = 600;

export interface TracePoint {
  t: number;
  modeId: string;
  soc: number;
  vterm: number;
  powerW: number;
  currentA: number;
}

export interface SourceEnergy {
  id: string;
  name: string;
  energyWh: number;
  usableWh: number;
  pctUsed: number;
  avgPowerW: number;
  peakPowerW: number;
  /** Seconds the source can sustain the profile's average draw. */
  enduranceS: number;
  startSoc: number;
  endSoc: number;
  minVterm: number;
  trace: TracePoint[];
}

export interface ProfileIssue {
  /** Seconds into the profile when this issue first appeared. */
  t: number;
  modeId: string;
  issue: Issue;
}

export interface ProfileAnalysis {
  durationS: number;
  sources: SourceEnergy[];
  /** Each mode solved at the starting SoC (for per-mode summaries). */
  perMode: Record<string, SolveResult>;
  /** Energy dissipated as heat per component and wire over the profile, Wh. */
  heatWh: Record<string, number>;
  /** First occurrence of every error/warning during the run, in time order. */
  issues: ProfileIssue[];
  steps: number;
}

type Source = Extract<Component, { kind: 'source' }>;

export interface ProfileOptions {
  /** Starting SoC applied to every source (null/undefined = each source's own). */
  socOverride?: number | null;
  /** Pre-solved modes at the starting SoC, keyed by mode id (reused for perMode). */
  cache?: Record<string, SolveResult>;
}

export function analyzeProfile(project: Project, opts: ProfileOptions = {}): ProfileAnalysis {
  const socOverride = opts.socOverride ?? null;
  const perMode: Record<string, SolveResult> = { ...(opts.cache ?? {}) };
  const steps = project.profile.filter((st) => project.modes.some((m) => m.id === st.modeId) && st.durationS > 0);
  const durationS = steps.reduce((t, st) => t + st.durationS, 0);
  const dtMax = Math.max(MAX_DT, durationS / MAX_STEPS);
  const sources = project.components.filter((c): c is Source => c.kind === 'source');
  const kinds = new Map(project.components.map((c) => [c.id, c.kind]));

  const soc: Record<string, number> = {};
  for (const s of sources) soc[s.id] = sourceSoc(s, { socOverride });
  const start = { ...soc };
  const energy: Record<string, number> = {};
  const peak: Record<string, number> = {};
  const minV: Record<string, number> = {};
  const trace: Record<string, TracePoint[]> = {};
  const heatWh: Record<string, number> = {};
  const seen = new Set<string>();
  const issues: ProfileIssue[] = [];
  let t = 0;
  let n = 0;
  let last: SolveResult | undefined;
  let lastMode = '';

  for (const step of steps) {
    perMode[step.modeId] ??= solve(project, step.modeId, { socOverride });
    let remaining = step.durationS;
    while (remaining > 1e-9) {
      const dt = Math.min(dtMax, remaining);
      const r = solve(project, step.modeId, { soc });
      const h = dt / 3600;
      for (const s of sources) {
        const sr = r.sources[s.id];
        (trace[s.id] ??= []).push({ t, modeId: step.modeId, soc: soc[s.id], vterm: sr.vterm, powerW: sr.power, currentA: sr.current });
        energy[s.id] = (energy[s.id] ?? 0) + sr.power * h;
        peak[s.id] = Math.max(peak[s.id] ?? 0, sr.power);
        minV[s.id] = Math.min(minV[s.id] ?? Infinity, sr.vterm);
        soc[s.id] = Math.min(1, Math.max(0, soc[s.id] - (sr.current * h) / packCapacityAh(s.params)));
      }
      for (const [id, nr] of Object.entries(r.nodes)) {
        const k = kinds.get(id);
        if (k === 'load' || k === 'motor') continue;
        heatWh[id] = (heatWh[id] ?? 0) + Math.max(0, nr.loss) * h;
      }
      for (const [id, w] of Object.entries(r.wires)) heatWh[id] = (heatWh[id] ?? 0) + w.loss * h;
      for (const i of r.issues) {
        if (i.severity === 'info') continue;
        const key = `${i.code}|${i.targetId ?? ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        issues.push({ t, modeId: step.modeId, issue: i });
      }
      t += dt;
      remaining -= dt;
      n++;
      last = r;
      lastMode = step.modeId;
    }
  }
  // closing trace point so charts end at the end of the profile (and end-of-run sag is checked)
  if (last) {
    const r = solve(project, lastMode, { soc });
    for (const i of r.issues) {
      const key = `${i.code}|${i.targetId ?? ''}`;
      if (i.severity === 'info' || seen.has(key)) continue;
      seen.add(key);
      issues.push({ t, modeId: lastMode, issue: i });
    }
    for (const s of sources) {
      const sr = r.sources[s.id];
      trace[s.id]?.push({ t, modeId: lastMode, soc: soc[s.id], vterm: sr.vterm, powerW: sr.power, currentA: sr.current });
      minV[s.id] = Math.min(minV[s.id] ?? Infinity, sr.vterm);
    }
  }

  const result: SourceEnergy[] = sources.map((s) => {
    const usable = packUsableWh(s.params);
    const e = energy[s.id] ?? 0;
    const avg = durationS > 0 ? (e * 3600) / durationS : 0;
    return {
      id: s.id,
      name: s.name,
      energyWh: e,
      usableWh: usable,
      pctUsed: usable > 0 ? (100 * e) / usable : 0,
      avgPowerW: avg,
      peakPowerW: peak[s.id] ?? 0,
      enduranceS: avg > 0 ? (usable / avg) * 3600 : Infinity,
      startSoc: start[s.id],
      endSoc: soc[s.id],
      minVterm: isFinite(minV[s.id]) ? minV[s.id] : 0,
      trace: trace[s.id] ?? [],
    };
  });

  return { durationS, sources: result, perMode, heatWh, issues, steps: n };
}
