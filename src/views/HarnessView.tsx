import { FileJson, Link2, Search, Trash2, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { pickJsonFiles } from '../io/file';
import { applyMapping, guessMapping, looksLikePower, parseHarnessJson, type FieldMap, type HarnessField } from '../io/harness';
import type { Component, HarnessSignal } from '../model/types';
import { GAUGES } from '../model/wire';
import { useProject } from '../store/useProject';
import { Button, Toggle } from '../ui/controls';
import { cx } from '../ui/cx';

const FIELDS: HarnessField[] = ['name', 'from', 'to', 'connector', 'pin', 'gauge', 'color', 'type'];

function norm(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function matchComponent(text: string | undefined, comps: Component[]): Component | undefined {
  if (!text) return undefined;
  const t = norm(text);
  if (!t) return undefined;
  return comps.find((c) => norm(c.name) === t || norm(c.id) === t) ?? comps.find((c) => norm(c.name).length > 2 && (t.includes(norm(c.name)) || norm(c.name).includes(t)));
}

function parseGauge(g?: string): string | undefined {
  if (!g) return undefined;
  const awg = g.match(/(\d{1,2})\s*(awg|ga)/i) ?? g.match(/awg\s*(\d{1,2})/i);
  if (awg) return GAUGES.find((x) => x.key === `AWG ${awg[1]}`)?.key;
  const mm = g.match(/(\d+(?:\.\d+)?)\s*mm/i);
  if (mm) return GAUGES.find((x) => x.key === `${Number(mm[1])} mm²`)?.key;
  return undefined;
}

export function HarnessView() {
  const project = useProject((s) => s.project);
  const mutate = useProject((s) => s.mutate);
  const toast = useProject((s) => s.toast);
  const connect = useProject((s) => s.connect);
  const select = useProject((s) => s.select);
  const setUi = useProject((s) => s.setUi);
  const [q, setQ] = useState('');
  const [powerOnly, setPowerOnly] = useState(false);
  const harness = project.harness;
  const signals = useMemo(() => harness?.signals ?? [], [harness]);

  const keys = useMemo(() => {
    const k = new Set<string>();
    for (const s of signals) for (const key of Object.keys(s.raw)) k.add(key);
    return [...k];
  }, [signals]);
  const [mapping, setMapping] = useState<FieldMap | null>(null);
  const activeMap = mapping ?? guessMapping(keys);

  const importFiles = async () => {
    try {
      const files = await pickJsonFiles();
      if (!files.length) return;
      let total = 0;
      const all: HarnessSignal[] = [];
      for (const f of files) {
        const res = parseHarnessJson(f.text, f.name);
        all.push(...res.signals);
        total += res.signals.length;
      }
      mutate((d) => {
        const prev = d.harness ?? { files: [], signals: [] };
        d.harness = {
          files: [...prev.files.filter((x) => !files.some((f) => f.name === x.name)), ...files.map((f) => ({ name: f.name, importedAt: new Date().toISOString(), count: all.filter((s) => s.source === f.name).length }))],
          signals: [...prev.signals.filter((s) => !files.some((f) => f.name === s.source)), ...all],
        };
      });
      setMapping(null);
      toast(`Imported ${total} signal records from ${files.length} file${files.length > 1 ? 's' : ''}`, 'success');
    } catch (e) {
      toast(`Import failed: ${e instanceof Error ? e.message : e}`, 'error');
    }
  };

  const remap = (field: HarnessField, key: string) => {
    const m = { ...activeMap, [field]: key || undefined };
    setMapping(m);
    mutate((d) => {
      if (!d.harness) return;
      const bySource = new Map<string, HarnessSignal[]>();
      for (const s of d.harness.signals) bySource.set(s.source, [...(bySource.get(s.source) ?? []), s]);
      d.harness.signals = [...bySource.entries()].flatMap(([src, sigs]) => applyMapping(sigs.map((s) => s.raw as Record<string, string>), m, src));
    });
  };

  const rows = useMemo(() => {
    const t = q.toLowerCase();
    return signals
      .filter((s) => !powerOnly || looksLikePower(s))
      .filter((s) => !t || JSON.stringify([s.name, s.from, s.to, s.connector, s.pin, s.type]).toLowerCase().includes(t))
      .map((s) => ({ s, from: matchComponent(s.from ?? s.connector, project.components), to: matchComponent(s.to, project.components) }));
  }, [signals, q, powerOnly, project.components]);

  const createWire = (s: HarnessSignal, from: Component, to: Component) => {
    const id = connect(from.id, to.id);
    if (!id) return;
    mutate(
      (d) => {
        const w = d.wires.find((x) => x.id === id)!;
        w.harnessRef = [s.connector, s.pin].filter(Boolean).join('-') || s.name;
        w.label = s.name;
        w.kind = looksLikePower(s) ? 'power' : 'signal';
        const g = parseGauge(s.gauge);
        if (g) w.gauge = g;
      },
      { record: false },
    );
    toast(`Wire created for ${s.name}`, 'success');
  };

  if (!signals.length)
    return (
      <div className="flex h-full items-center justify-center bg-canvas">
        <div className="max-w-lg rounded-2xl border border-line bg-panel p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/15 text-accent">
            <FileJson size={24} />
          </div>
          <div className="text-[16px] font-semibold">Import harness signal lists</div>
          <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
            Load one or more JSON exports of your harness. The importer finds the signal records automatically (arrays, keyed maps, or connectors → pins), guesses which fields mean from / to / connector / pin / gauge, and lets you correct the mapping. Signals can then be matched to components and turned into wires.
          </p>
          <Button variant="solid" className="mt-5" onClick={importFiles}>
            <Upload size={14} /> Import JSON…
          </Button>
        </div>
      </div>
    );

  return (
    <div className="flex h-full flex-col bg-canvas">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-2.5">
        <div className="text-[13px] font-semibold">Harness signals</div>
        <span className="text-[11.5px] text-muted">
          {signals.length} records · {harness?.files.map((f) => f.name).join(', ')}
        </span>
        <div className="relative ml-auto w-64">
          <Search size={14} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-faint" />
          <input className="field pl-8" placeholder="Filter signals" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Toggle checked={powerOnly} onChange={setPowerOnly} label="Power-like only" />
        <Button variant="outline" onClick={importFiles}>
          <Upload size={14} /> Import
        </Button>
        <Button variant="danger" onClick={() => mutate((d) => void (d.harness = undefined))}>
          <Trash2 size={14} /> Clear
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-panel px-4 py-2 text-[11.5px]">
        <span className="font-semibold text-muted">Field mapping</span>
        {FIELDS.map((f) => (
          <label key={f} className="flex items-center gap-1">
            <span className="text-faint capitalize">{f}</span>
            <select className="h-6 max-w-[150px] rounded-md border border-line bg-panel-2 px-1 outline-none" value={activeMap[f] ?? ''} onChange={(e) => remap(f, e.target.value)}>
              <option value="">—</option>
              {keys.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        <table className="w-full border-separate border-spacing-0 overflow-hidden rounded-xl border border-line bg-panel text-[12px]">
          <thead>
            <tr>
              {['Signal', 'From', 'To', 'Connector', 'Pin', 'Gauge', 'Colour', 'Type', 'Matched', ''].map((h) => (
                <th key={h} className="sticky top-0 border-b border-line bg-panel-2 px-3 py-2 text-left font-semibold text-muted">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 1500).map(({ s, from, to }) => (
              <tr key={s.id} className="hover:bg-raised">
                <td className={cx('border-b border-line px-3 py-1.5 font-medium', looksLikePower(s) && 'text-warn')}>{s.name}</td>
                <td className="border-b border-line px-3 py-1.5">{s.from}</td>
                <td className="border-b border-line px-3 py-1.5">{s.to}</td>
                <td className="border-b border-line px-3 py-1.5 font-mono">{s.connector}</td>
                <td className="border-b border-line px-3 py-1.5 font-mono">{s.pin}</td>
                <td className="border-b border-line px-3 py-1.5">{s.gauge}</td>
                <td className="border-b border-line px-3 py-1.5">{s.color}</td>
                <td className="border-b border-line px-3 py-1.5">{s.type}</td>
                <td className="border-b border-line px-3 py-1.5">
                  <div className="flex gap-1">
                    {[from, to].map((c, i) =>
                      c ? (
                        <button
                          key={i}
                          className="rounded-md bg-accent/12 px-1.5 py-0.5 text-[11px] text-accent hover:bg-accent/25"
                          onClick={() => {
                            select({ type: 'component', id: c.id });
                            setUi({ view: 'schematic' });
                          }}
                        >
                          {c.name}
                        </button>
                      ) : (
                        <span key={i} className="text-faint">
                          —
                        </span>
                      ),
                    )}
                  </div>
                </td>
                <td className="border-b border-line px-3 py-1.5">
                  {from && to && from.id !== to.id && !project.wires.some((w) => w.from === from.id && w.to === to.id) && (
                    <Button title="Create a wire between the matched components" onClick={() => createWire(s, from, to)}>
                      <Link2 size={13} /> Wire
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > 1500 && <div className="mt-2 text-[11.5px] text-muted">Showing first 1500 of {rows.length} — refine the filter.</div>}
      </div>
    </div>
  );
}
