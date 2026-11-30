import { lazy, Suspense, useEffect } from 'react';
import { FlowCanvas } from './canvas/FlowCanvas';
import { Inspector } from './panels/Inspector';
import { Palette } from './panels/Palette';
import { StatusBar, Toasts } from './panels/StatusBar';
import { doOpen, doSave } from './io/actions';
import { ModeStrip, TopBar } from './panels/TopBar';
import { selectionSets, useProject, type View } from './store/useProject';
// Secondary views are split into their own chunks and loaded on first use.
const SankeyView = lazy(() => import('./views/SankeyView').then((m) => ({ default: m.SankeyView })));
const ModesView = lazy(() => import('./views/ModesView').then((m) => ({ default: m.ModesView })));
const ReportsView = lazy(() => import('./views/ReportsView').then((m) => ({ default: m.ReportsView })));
const HarnessView = lazy(() => import('./views/HarnessView').then((m) => ({ default: m.HarnessView })));

const VIEW_KEYS: View[] = ['schematic', 'top', 'side', 'sankey', 'modes', 'reports', 'harness'];

export default function App() {
  const view = useProject((s) => s.view);
  const theme = useProject((s) => s.theme);
  const leftOpen = useProject((s) => s.leftOpen);
  const rightOpen = useProject((s) => s.rightOpen);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useProject.getState();
      const t = e.target as HTMLElement;
      const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 's') {
        e.preventDefault();
        void doSave(e.shiftKey);
        return;
      }
      if (mod && k === 'o') {
        e.preventDefault();
        void doOpen();
        return;
      }
      if (typing) return;
      if (mod && k === 'z' && !e.shiftKey) {
        e.preventDefault();
        s.undo();
      } else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) {
        e.preventDefault();
        s.redo();
      } else if (mod && k === 'd' && s.selection?.type === 'component') {
        e.preventDefault();
        s.duplicate(s.selection.id);
      } else if (e.altKey && /^[1-9]$/.test(e.key)) {
        const m = s.project.modes[Number(e.key) - 1];
        if (m) {
          e.preventDefault();
          s.setMode(m.id);
        }
      } else if (!mod && !e.altKey && /^[1-7]$/.test(e.key)) {
        s.setUi({ view: VIEW_KEYS[Number(e.key) - 1] });
      } else if (mod && k === 'a' && ['schematic', 'top', 'side'].includes(s.view)) {
        e.preventDefault();
        s.selectAll();
      } else if (e.key === 'Escape') {
        s.select(null);
      } else if (e.key === 'Delete' && s.selection?.type === 'connector') {
        s.removeConnector(s.selection.id);
      } else if (e.key === 'Delete' && !['schematic', 'top', 'side'].includes(s.view) && s.selection) {
        const sel = selectionSets(s.selection);
        s.remove({ components: [...sel.components], wires: [...sel.wires] });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const canvas = view === 'schematic' || view === 'top' || view === 'side';

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <ModeStrip />
      <div className="flex min-h-0 flex-1">
        {leftOpen && canvas && <Palette />}
        <main className="relative min-w-0 flex-1">
          {canvas && <FlowCanvas view={view} />}
          <Suspense fallback={<div className="flex h-full items-center justify-center bg-canvas text-[12px] text-faint">Loading…</div>}>
            {view === 'sankey' && <SankeyView />}
            {view === 'modes' && <ModesView />}
            {view === 'reports' && <ReportsView />}
            {view === 'harness' && <HarnessView />}
          </Suspense>
        </main>
        {rightOpen && <Inspector />}
      </div>
      <StatusBar />
      <Toasts />
    </div>
  );
}
