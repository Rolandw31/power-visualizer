/** Physical-view coordinate mapping. 1 mm = MM_TO_PX flow units. */
export const MM_TO_PX = 0.5;

/** Physical (mm) → flow coordinates. Top: (x, −y). Side: (x, −z). */
export function toFlow(view: 'top' | 'side', p: { x: number; y: number; z: number }) {
  return view === 'top' ? { x: p.x * MM_TO_PX, y: -p.y * MM_TO_PX } : { x: p.x * MM_TO_PX, y: -p.z * MM_TO_PX };
}

/** Flow coordinates → physical (mm), keeping the axis that this view cannot see. */
export function fromFlow(view: 'top' | 'side', f: { x: number; y: number }, prev: { x: number; y: number; z: number }) {
  return view === 'top'
    ? { x: Math.round(f.x / MM_TO_PX), y: Math.round(-f.y / MM_TO_PX), z: prev.z }
    : { x: Math.round(f.x / MM_TO_PX), y: prev.y, z: Math.round(-f.y / MM_TO_PX) };
}

/** Drag-and-drop MIME type for palette items. */
export const DND_MIME = 'application/x-power-visualizer-item';
