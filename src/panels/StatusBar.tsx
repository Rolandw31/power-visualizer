import { AlertTriangle, CheckCircle2, OctagonAlert, X } from 'lucide-react';
import { domainColor } from '../model/domains';
import { solveCached, useProject } from '../store/useProject';
import { Kbd } from '../ui/controls';
import { cx } from '../ui/cx';
import { fmtA, fmtV, fmtW } from '../ui/format';

export function StatusBar() {
  const project = useProject((s) => s.project);
  const select = useProject((s) => s.select);
  const setUi = useProject((s) => s.setUi);
  const r = solveCached(project);
  const err = r.issues.filter((i) => i.severity === 'error').length;
  const warn = r.issues.filter((i) => i.severity === 'warning').length;
  return (
    <footer className="no-print flex h-7 shrink-0 items-center gap-4 border-t border-line bg-panel px-3 text-[11.5px] text-muted">
      <button
        className="flex items-center gap-3"
        onClick={() => {
          select(null);
          setUi({ rightOpen: true });
        }}
        title="Show all checks"
      >
        {err + warn === 0 ? (
          <span className="flex items-center gap-1 text-ok">
            <CheckCircle2 size={13} /> All checks pass
          </span>
        ) : (
          <>
            <span className={cx('flex items-center gap-1', err ? 'text-err' : 'text-faint')}>
              <OctagonAlert size={13} /> {err}
            </span>
            <span className={cx('flex items-center gap-1', warn ? 'text-warn' : 'text-faint')}>
              <AlertTriangle size={13} /> {warn}
            </span>
          </>
        )}
      </button>
      {project.components
        .filter((c) => c.kind === 'source')
        .map((c) => {
          const s = r.sources[c.id];
          const color = domainColor(r.nodes[c.id].nominalV, false, project.settings.hvThresholdV);
          return (
            <span key={c.id} className="tabular flex items-center gap-1.5 font-mono">
              <span className="h-2 w-2 rounded-full" style={{ background: color }} />
              <span className="font-sans text-faint">{c.name}</span>
              {fmtV(s.vterm)} · {fmtA(s.current)} · <b className="text-fg">{fmtW(s.power)}</b>
            </span>
          );
        })}
      <span className="ml-auto hidden items-center gap-1.5 text-faint lg:flex">
        <Kbd>Del</Kbd> delete <Kbd>Ctrl Z</Kbd> undo <Kbd>Ctrl D</Kbd> duplicate <Kbd>Alt 1-9</Kbd> mode <Kbd>1-7</Kbd> view
      </span>
      <span className="text-faint">{r.solveMs.toFixed(1)} ms</span>
    </footer>
  );
}

export function Toasts() {
  const toasts = useProject((s) => s.toasts);
  const dismiss = useProject((s) => s.dismissToast);
  return (
    <div className="no-print pointer-events-none fixed right-4 bottom-10 z-50 flex flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cx(
            'pointer-events-auto flex max-w-sm items-start gap-2 rounded-xl border bg-panel px-3.5 py-2.5 text-[12.5px] shadow-2xl',
            t.kind === 'error' ? 'border-err/40' : t.kind === 'success' ? 'border-ok/40' : 'border-line',
          )}
        >
          <span className="flex-1">{t.text}</span>
          <button onClick={() => dismiss(t.id)} className="text-faint hover:text-fg">
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
