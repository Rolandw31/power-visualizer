import { useEffect } from 'react';
import { FlowCanvas } from './canvas/FlowCanvas';
import { openProject } from './io/file';
import { Inspector } from './panels/Inspector';
import { Palette } from './panels/Palette';
import { StatusBar, Toasts } from './panels/StatusBar';
import { doSave, ModeStrip, TopBar } from './panels/TopBar';
import { useProject, type View } from './store/useProject';
import { HarnessView } from './views/HarnessView';
import { ModesView } from './views/ModesView';
import { ReportsView } from './views/ReportsView';
import { SankeyView } from './views/SankeyView';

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
        void openProject().then((r) => r && s.loadProject(r.project, r.path));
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
      } else if (e.key === 'Escape') {
        s.select(null);
      } else if (e.key === 'Delete' && !['schematic', 'top', 'side'].includes(s.view) && s.selection) {
        s.remove(s.selection.type === 'component' ? { components: [s.selection.id] } : { wires: [s.selection.id] });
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
          {view === 'sankey' && <SankeyView />}
          {view === 'modes' && <ModesView />}
          {view === 'reports' && <ReportsView />}
          {view === 'harness' && <HarnessView />}
        </main>
        {rightOpen && <Inspector />}
      </div>
      <StatusBar />
      <Toasts />
    </div>
  );
}
