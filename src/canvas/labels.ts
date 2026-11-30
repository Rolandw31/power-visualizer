import { createContext } from 'react';
import type { Component } from '../model/types';
import type { SolveResult } from '../solver/solve';

/** Car-view markers never get smaller on screen than they are at this zoom. */
export const PIN_MIN_ZOOM = 0.9;

/** Screen scale of a car-view marker and its label at a given canvas zoom. */
export function pinScale(zoom: number): number {
  return Math.max(1, PIN_MIN_ZOOM / zoom);
}

export function pinSize(c: Component): number {
  return c.kind === 'source' ? 22 : c.kind === 'distribution' || c.kind === 'inverter' || c.kind === 'motor' ? 18 : 14;
}

const RANK: Record<Component['kind'], number> = { source: 0, inverter: 1, motor: 1, distribution: 2, converter: 3, protection: 4, load: 5 };

export interface LabelInput {
  id: string;
  /** Marker centre in flow coordinates. */
  x: number;
  y: number;
  size: number;
  /** Rough label size in CSS px at scale 1. */
  w: number;
  h: number;
  priority: number;
}

/**
 * Greedy label placement: labels are taken in priority order and any label whose
 * box would overlap one already placed is hidden (it still shows on hover).
 * Works in screen pixels, so zooming in reveals more labels.
 */
export function hiddenLabels(items: LabelInput[], zoom: number): Set<string> {
  const k = pinScale(zoom) * zoom; // screen px per CSS px of the marker
  const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const hidden = new Set<string>();
  for (const it of [...items].sort((a, b) => a.priority - b.priority)) {
    const cx = it.x * zoom;
    const cy = it.y * zoom;
    const box = { x0: cx + (it.size / 2 + 6) * k, y0: cy - (it.h / 2) * k, x1: cx + (it.size / 2 + 8 + it.w) * k, y1: cy + (it.h / 2) * k };
    if (placed.some((p) => box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0)) hidden.add(it.id);
    else placed.push(box);
  }
  return hidden;
}

/** Lower number = label kept first: selected, then errors, sources, drives, distribution … then loads by power. */
export function labelPriority(c: Component, r: SolveResult, selected: boolean): number {
  if (selected) return -1e9;
  const err = r.issues.some((i) => i.severity === 'error' && i.targetId === c.id) ? -1e6 : 0;
  const p = Math.abs(r.nodes[c.id]?.pin ?? 0);
  return err + RANK[c.kind] * 1e5 - Math.min(p, 9e4);
}

/** Estimated label box (two lines: name, then "power · current"). */
export function labelSize(name: string): { w: number; h: number } {
  return { w: Math.max(name.length * 6.6, 92) + 14, h: 34 };
}

/** Ids of car-view markers whose labels are hidden to avoid overlap. */
export const HiddenLabels = createContext<Set<string>>(new Set());
