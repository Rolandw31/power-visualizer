import type { Project, Vec2 } from './types';

export const NODE_W = 236;
export const NODE_H = 76;
const COL_GAP = 300;
const ROW = 100;
const TREE_GAP = 120;
/** Fan-outs with more leaves than this are laid out in two staggered columns. */
const STAGGER_AT = 6;

/**
 * Layered left-to-right tree layout for the schematic view.
 *
 * Each source starts a tree; parents are centred on their children. Large fan-outs
 * (a PDU feeding a dozen loads) put their leaf children in two staggered columns —
 * the second column sits half a row lower so its wires thread between the cards of
 * the first, along the parent's vertical "bus" (see WireEdge).
 */
export function autoLayout(p: Project): Record<string, Vec2> {
  const ids = new Set(p.components.map((c) => c.id));
  const power = p.wires.filter((w) => w.kind === 'power' && ids.has(w.from) && ids.has(w.to));
  const parentOf = new Map<string, string>();
  for (const w of power) if (!parentOf.has(w.to)) parentOf.set(w.to, w.from);
  const kids = new Map<string, string[]>();
  for (const [child, parent] of parentOf) kids.set(parent, [...(kids.get(parent) ?? []), child]);

  const out: Record<string, Vec2> = {};
  const seen = new Set<string>();
  let cursorY = 0;
  const colX = (depth: number) => depth * COL_GAP;

  const place = (id: string, depth: number): number => {
    seen.add(id);
    const ch = (kids.get(id) ?? []).filter((c) => !seen.has(c));
    if (ch.length === 0) {
      const y = cursorY;
      cursorY += ROW;
      out[id] = { x: colX(depth), y };
      return y;
    }
    const isLeaf = (c: string) => !(kids.get(c) ?? []).some((k) => !seen.has(k) && k !== c);
    const leaves = ch.filter(isLeaf);
    const branches = ch.filter((c) => !isLeaf(c));
    const ys: number[] = [];
    for (const b of branches) ys.push(place(b, depth + 1));
    if (leaves.length > STAGGER_AT) {
      const rows = Math.ceil(leaves.length / 2);
      const top = cursorY;
      leaves.forEach((l, i) => {
        seen.add(l);
        const colB = i >= rows;
        const r = colB ? i - rows : i;
        const y = top + r * ROW + (colB ? ROW / 2 : 0);
        out[l] = { x: colX(depth + 1) + (colB ? NODE_W + 44 : 0), y };
        ys.push(y);
      });
      cursorY = top + rows * ROW + ROW / 2;
    } else {
      for (const l of leaves) ys.push(place(l, depth + 1));
    }
    const y = (Math.min(...ys) + Math.max(...ys)) / 2;
    out[id] = { x: colX(depth), y };
    return y;
  };

  for (const c of p.components) {
    if (c.kind !== 'source') continue;
    place(c.id, 0);
    cursorY += TREE_GAP;
  }
  // anything not reachable from a source
  for (const c of p.components) {
    if (seen.has(c.id)) continue;
    let root = c.id;
    const guard = new Set<string>();
    while (parentOf.has(root) && !guard.has(root)) {
      guard.add(root);
      root = parentOf.get(root)!;
    }
    if (!seen.has(root)) {
      place(root, 0);
      cursorY += TREE_GAP;
    }
    if (!seen.has(c.id)) place(c.id, 0);
  }
  return out;
}
