export function fmtV(v: number): string {
  const a = Math.abs(v);
  if (a >= 100) return `${v.toFixed(0)} V`;
  if (a >= 10) return `${v.toFixed(1)} V`;
  return `${v.toFixed(2)} V`;
}

export function fmtA(i: number): string {
  const a = Math.abs(i);
  if (a === 0) return '0 A';
  if (a >= 100) return `${i.toFixed(0)} A`;
  if (a >= 10) return `${i.toFixed(1)} A`;
  if (a >= 1) return `${i.toFixed(2)} A`;
  return `${(i * 1000).toFixed(a >= 0.01 ? 0 : 1)} mA`;
}

export function fmtW(p: number): string {
  const a = Math.abs(p);
  if (a >= 10_000) return `${(p / 1000).toFixed(1)} kW`;
  if (a >= 1000) return `${(p / 1000).toFixed(2)} kW`;
  if (a >= 100) return `${p.toFixed(0)} W`;
  if (a >= 10) return `${p.toFixed(1)} W`;
  if (a >= 1) return `${p.toFixed(2)} W`;
  if (a === 0) return '0 W';
  return `${(p * 1000).toFixed(0)} mW`;
}

export function fmtWh(e: number): string {
  return Math.abs(e) >= 1000 ? `${(e / 1000).toFixed(2)} kWh` : `${e.toFixed(1)} Wh`;
}

export function fmtLen(mm: number): string {
  return mm >= 1000 ? `${(mm / 1000).toFixed(2)} m` : `${Math.round(mm)} mm`;
}

export function fmtOhm(r: number): string {
  if (r >= 1) return `${r.toFixed(2)} Ω`;
  return `${(r * 1000).toFixed(r >= 0.01 ? 1 : 2)} mΩ`;
}

export function fmtDuration(s: number): string {
  if (!isFinite(s)) return '∞';
  if (s >= 3600) {
    const h = Math.floor(s / 3600);
    const m = Math.round((s % 3600) / 60);
    return `${h} h ${m} min`;
  }
  if (s >= 60) return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
  return `${s.toFixed(0)} s`;
}

export function pct(x: number, digits = 0): string {
  return `${(x * 100).toFixed(digits)}%`;
}
