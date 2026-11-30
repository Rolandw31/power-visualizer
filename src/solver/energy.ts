import type { Project } from '../model/types';
import { solve, type SolveResult } from './solve';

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
}

export interface ProfileAnalysis {
  durationS: number;
  sources: SourceEnergy[];
  perMode: Record<string, SolveResult>;
  /** Energy dissipated as heat per component over the profile, Wh. */
  heatWh: Record<string, number>;
}

/** Solve every mode used by the duty profile and integrate energy per source. */
export function analyzeProfile(project: Project, cache?: Record<string, SolveResult>): ProfileAnalysis {
  const perMode: Record<string, SolveResult> = { ...(cache ?? {}) };
  const durationS = project.profile.reduce((t, st) => t + Math.max(0, st.durationS), 0);
  const energy: Record<string, number> = {};
  const peak: Record<string, number> = {};
  const heatWh: Record<string, number> = {};

  for (const step of project.profile) {
    if (!project.modes.some((m) => m.id === step.modeId)) continue;
    const r = (perMode[step.modeId] ??= solve(project, step.modeId));
    const h = Math.max(0, step.durationS) / 3600;
    for (const [id, sr] of Object.entries(r.sources)) {
      energy[id] = (energy[id] ?? 0) + sr.power * h;
      peak[id] = Math.max(peak[id] ?? 0, sr.power);
    }
    for (const [id, n] of Object.entries(r.nodes)) {
      const c = project.components.find((x) => x.id === id);
      if (!c || c.kind === 'load' || c.kind === 'motor') continue;
      heatWh[id] = (heatWh[id] ?? 0) + Math.max(0, n.loss) * h;
    }
    for (const [id, w] of Object.entries(r.wires)) heatWh[id] = (heatWh[id] ?? 0) + w.loss * h;
  }

  const sources: SourceEnergy[] = project.components
    .filter((c) => c.kind === 'source')
    .map((c) => {
      const usable = Object.values(perMode)[0]?.sources[c.id]?.usableWh ?? 0;
      const e = energy[c.id] ?? 0;
      const avg = durationS > 0 ? (e * 3600) / durationS : 0;
      return {
        id: c.id,
        name: c.name,
        energyWh: e,
        usableWh: usable,
        pctUsed: usable > 0 ? (100 * e) / usable : 0,
        avgPowerW: avg,
        peakPowerW: peak[c.id] ?? 0,
        enduranceS: avg > 0 ? (usable / avg) * 3600 : Infinity,
      };
    });

  return { durationS, sources, perMode, heatWh };
}
