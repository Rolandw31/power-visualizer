import { Plus, Trash2 } from 'lucide-react';
import { useMemo } from 'react';
import { uid } from '../model/library';
import type { Component, LoadLevel } from '../model/types';
import { analyzeProfile } from '../solver/energy';
import { isClosed, levelOf } from '../solver/solve';
import { solveCached, useProject } from '../store/useProject';
import { Bar, Button, cx, NumberField } from '../ui/controls';
import { fmtDuration, fmtW, fmtWh } from '../ui/format';
import { Icon } from '../ui/Icon';
import { iconFor } from '../model/library';

export function ModesView() {
  const project = useProject((s) => s.project);
  const mutate = useProject((s) => s.mutate);
  const select = useProject((s) => s.select);
  const energy = useMemo(() => analyzeProfile(project, Object.fromEntries(project.modes.map((m) => [m.id, solveCached(project, m.id)]))), [project]);

  const rows = project.components.filter((c) => c.kind === 'load' || c.kind === 'motor' || c.kind === 'protection');
  const groups = new Map<string, Component[]>();
  for (const c of rows) groups.set(c.subsystem ?? 'Other', [...(groups.get(c.subsystem ?? 'Other') ?? []), c]);

  const setLevel = (id: string, modeId: string, level: LoadLevel) =>
    mutate((d) => {
      const c = d.components.find((x) => x.id === id)!;
      c.modes[modeId] = { ...c.modes[modeId], level };
    });
  const setClosed = (id: string, modeId: string, closed: boolean) =>
    mutate((d) => {
      const c = d.components.find((x) => x.id === id)!;
      c.modes[modeId] = { ...c.modes[modeId], closed };
    });

  const addMode = () =>
    mutate((d) => {
      const base = d.modes.find((m) => m.id === d.activeModeId)!;
      const id = uid('mode');
      d.modes.push({ id, name: `${base.name} copy`, color: '#94a3b8', description: '' });
      for (const c of d.components) if (c.modes[base.id]) c.modes[id] = { ...c.modes[base.id] };
      d.activeModeId = id;
    });
  const deleteMode = (id: string) =>
    mutate((d) => {
      if (d.modes.length <= 1) return;
      d.modes = d.modes.filter((m) => m.id !== id);
      for (const c of d.components) delete c.modes[id];
      d.profile = d.profile.filter((p) => p.modeId !== id);
      if (d.activeModeId === id) d.activeModeId = d.modes[0].id;
    });

  return (
    <div className="h-full overflow-auto bg-canvas">
      <div className="mx-auto flex max-w-[1500px] flex-col gap-5 p-5">
        {/* -------- energy -------- */}
        <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
          <Card title="Energy over duty profile" sub={`Total ${fmtDuration(energy.durationS)}`}>
            <div className="grid gap-3 md:grid-cols-2">
              {energy.sources.map((s) => (
                <div key={s.id} className="rounded-xl border border-line bg-panel-2 p-4">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{s.name}</span>
                    <span className={cx('tabular font-mono text-[13px] font-semibold', s.pctUsed > 100 ? 'text-err' : s.pctUsed > 85 ? 'text-warn' : 'text-ok')}>{s.pctUsed.toFixed(0)}% used</span>
                  </div>
                  <div className="my-3">
                    <Bar value={s.energyWh} max={s.usableWh} warnAt={0.85} />
                  </div>
                  <div className="tabular grid grid-cols-2 gap-y-2 font-mono text-[12px]">
                    <Kv k="Energy used" v={fmtWh(s.energyWh)} />
                    <Kv k="Usable" v={fmtWh(s.usableWh)} />
                    <Kv k="Average power" v={fmtW(s.avgPowerW)} />
                    <Kv k="Peak power" v={fmtW(s.peakPowerW)} />
                    <Kv k="Lasts (at avg)" v={fmtDuration(s.enduranceS)} />
                    <Kv k="Margin" v={fmtWh(s.usableWh - s.energyWh)} />
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card
            title="Duty profile"
            sub="Sequence of modes used for energy integration"
            right={
              <Button variant="outline" onClick={() => mutate((d) => void d.profile.push({ modeId: d.activeModeId, durationS: 60 }))}>
                <Plus size={14} /> Step
              </Button>
            }
          >
            <div className="flex flex-col gap-1.5">
              {project.profile.map((st, i) => {
                const m = project.modes.find((x) => x.id === st.modeId);
                return (
                  <div key={i} className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: m?.color }} />
                    <select className="field flex-1" value={st.modeId} onChange={(e) => mutate((d) => void (d.profile[i].modeId = e.target.value))}>
                      {project.modes.map((mm) => (
                        <option key={mm.id} value={mm.id}>
                          {mm.name}
                        </option>
                      ))}
                    </select>
                    <div className="w-28">
                      <NumberField value={st.durationS} unit="s" min={0} step={10} onChange={(v) => v != null && mutate((d) => void (d.profile[i].durationS = v))} />
                    </div>
                    <Button onClick={() => mutate((d) => void d.profile.splice(i, 1))}>
                      <Trash2 size={13} />
                    </Button>
                  </div>
                );
              })}
              <div className="mt-2 flex h-2.5 overflow-hidden rounded-full">
                {project.profile.map((st, i) => (
                  <div key={i} style={{ flex: Math.max(0.0001, st.durationS), background: project.modes.find((m) => m.id === st.modeId)?.color }} title={`${st.durationS} s`} />
                ))}
              </div>
            </div>
          </Card>
        </div>

        {/* -------- matrix -------- */}
        <Card
          title="Operating modes"
          sub="What every load, motor and switch does in each mode. Click a column header to make it active."
          right={
            <Button variant="outline" onClick={addMode}>
              <Plus size={14} /> Mode
            </Button>
          }
        >
          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-0 text-[12px]">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 min-w-[220px] bg-panel px-2 pb-2 text-left font-semibold text-muted">Component</th>
                  {project.modes.map((m) => (
                    <th key={m.id} className="min-w-[132px] px-1 pb-2 align-bottom">
                      <div
                        className={cx('group rounded-lg border p-2 text-left transition-colors', m.id === project.activeModeId ? 'border-line-strong bg-raised' : 'border-transparent hover:bg-raised')}
                        style={m.id === project.activeModeId ? { borderColor: m.color } : undefined}
                      >
                        <div className="flex items-center gap-1.5">
                          <input type="color" value={m.color} className="h-3.5 w-3.5 cursor-pointer rounded-full border-0 bg-transparent p-0" onChange={(e) => mutate((d) => void (d.modes.find((x) => x.id === m.id)!.color = e.target.value))} />
                          <input
                            defaultValue={m.name}
                            key={m.name}
                            onFocus={() => mutate((d) => void (d.activeModeId = m.id), { record: false })}
                            onBlur={(e) => e.target.value.trim() && e.target.value !== m.name && mutate((d) => void (d.modes.find((x) => x.id === m.id)!.name = e.target.value.trim()))}
                            className="w-full min-w-0 bg-transparent font-semibold outline-none"
                          />
                          <button className="opacity-0 group-hover:opacity-100" title="Delete mode" onClick={() => deleteMode(m.id)}>
                            <Trash2 size={12} className="text-faint hover:text-err" />
                          </button>
                        </div>
                        <label className="mt-1 flex items-center gap-1 text-[10.5px] font-normal text-faint">
                          <input type="checkbox" checked={!!m.transient} onChange={(e) => mutate((d) => void (d.modes.find((x) => x.id === m.id)!.transient = e.target.checked))} />
                          short peak
                        </label>
                        <div className="tabular mt-1 font-mono text-[10.5px] font-normal text-muted">
                          {project.components
                            .filter((c) => c.kind === 'source')
                            .map((c) => (
                              <div key={c.id}>{fmtW(solveCached(project, m.id).sources[c.id].power)}</div>
                            ))}
                        </div>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...groups.entries()].map(([g, comps]) => (
                  <GroupRows key={g} title={g} span={project.modes.length + 1}>
                    {comps.map((c) => (
                      <tr key={c.id} className="hover:bg-raised/50">
                        <td className="sticky left-0 z-10 border-t border-line bg-panel px-2 py-1">
                          <button className="flex items-center gap-2 text-left hover:text-accent" onClick={() => select({ type: 'component', id: c.id })}>
                            <Icon name={iconFor(c)} size={13} className="text-muted" />
                            {c.name}
                          </button>
                        </td>
                        {project.modes.map((m) => (
                          <td key={m.id} className="border-t border-line px-1 py-1">
                            {c.kind === 'protection' ? (
                              <button
                                onClick={() => setClosed(c.id, m.id, !isClosed(c, m.id))}
                                className={cx('h-6 w-full rounded-md text-[11px] font-semibold uppercase', isClosed(c, m.id) ? 'bg-ok/12 text-ok' : 'bg-err/12 text-err')}
                              >
                                {isClosed(c, m.id) ? 'closed' : 'open'}
                              </button>
                            ) : c.kind === 'motor' ? (
                              <MotorCell c={c} modeId={m.id} onSet={(l) => setLevel(c.id, m.id, l)} />
                            ) : (
                              <LevelCell level={levelOf(c, m.id)} onSet={(l) => setLevel(c.id, m.id, l)} />
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </GroupRows>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}

function GroupRows({ title, span, children }: { title: string; span: number; children: React.ReactNode }) {
  return (
    <>
      <tr>
        <td colSpan={span} className="px-2 pt-4 pb-1 text-[10.5px] font-semibold tracking-wider text-faint uppercase">
          {title}
        </td>
      </tr>
      {children}
    </>
  );
}

function LevelCell({ level, onSet }: { level: LoadLevel; onSet: (l: LoadLevel) => void }) {
  const v = typeof level === 'object' ? 'custom' : level;
  return (
    <select
      value={v}
      onChange={(e) => onSet(e.target.value === 'custom' ? { custom: 0 } : (e.target.value as LoadLevel))}
      className={cx(
        'h-6 w-full rounded-md border border-line bg-panel-2 px-1 text-[11.5px] outline-none',
        v === 'off' && 'text-faint',
        v === 'peak' && 'text-err',
        v === 'nominal' && 'text-accent',
      )}
    >
      <option value="off">off</option>
      <option value="nominal">nominal</option>
      <option value="peak">peak</option>
      {v === 'custom' && <option value="custom">custom {typeof level === 'object' ? level.custom : ''}</option>}
    </select>
  );
}

function MotorCell({ c, modeId, onSet }: { c: Extract<Component, { kind: 'motor' }>; modeId: string; onSet: (l: LoadLevel) => void }) {
  const l = levelOf(c, modeId);
  const kw = l === 'off' ? 0 : l === 'nominal' ? c.params.nominalKW : l === 'peak' ? c.params.peakKW : l.custom;
  return <NumberField value={kw} unit="kW" onChange={(v) => onSet(v == null || v === 0 ? 'off' : { custom: v })} />;
}

function Card({ title, sub, right, children }: { title: string; sub?: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-panel">
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <div>
          <div className="text-[13.5px] font-semibold">{title}</div>
          {sub && <div className="text-[11.5px] text-muted">{sub}</div>}
        </div>
        <div className="ml-auto">{right}</div>
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

function Kv({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <div className="font-sans text-[10px] tracking-wider text-faint uppercase">{k}</div>
      <div>{v}</div>
    </div>
  );
}
