/** Voltage-domain classification used for colour coding throughout the UI. */
export type DomainClass = 'hv' | 'ac' | 'lv48' | 'lv24' | 'lv12' | 'lv5' | 'lv3' | 'none';

export const DOMAIN_INFO: Record<DomainClass, { label: string; color: string }> = {
  hv: { label: 'High voltage', color: '#ff7a1a' },
  ac: { label: '3-phase AC', color: '#c26bff' },
  lv48: { label: '48 V', color: '#ffc53d' },
  lv24: { label: '24 V GLV', color: '#3b9eff' },
  lv12: { label: '12 V', color: '#2fd3c6' },
  lv5: { label: '5 V', color: '#4ade80' },
  lv3: { label: '3.3 V', color: '#a3e635' },
  none: { label: 'Unpowered', color: '#5b6474' },
};

export function classifyDomain(nominalV: number, ac: boolean, hvThreshold: number): DomainClass {
  if (ac) return 'ac';
  if (nominalV <= 0) return 'none';
  if (nominalV > hvThreshold) return 'hv';
  if (nominalV > 36) return 'lv48';
  if (nominalV > 15) return 'lv24';
  if (nominalV > 7) return 'lv12';
  if (nominalV > 4) return 'lv5';
  return 'lv3';
}

export function domainColor(nominalV: number, ac: boolean, hvThreshold: number): string {
  return DOMAIN_INFO[classifyDomain(nominalV, ac, hvThreshold)].color;
}
