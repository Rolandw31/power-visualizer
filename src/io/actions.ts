/** File actions shared by the File menu and keyboard shortcuts. */
import { useProject } from '../store/useProject';
import { isAbort, openProject, saveProject } from './file';

export async function doSave(saveAs: boolean) {
  const s = useProject.getState();
  try {
    const path = await saveProject(s.project, s.filePath, saveAs);
    s.markSaved(path ?? s.filePath);
    s.toast(path ? `Saved to ${path.split(/[\\/]/).pop()}` : 'Project downloaded', 'success');
  } catch (e) {
    if (!isAbort(e)) s.toast(e instanceof Error ? e.message : String(e), 'error');
  }
}

/** Open a project file, load it, and report any repairs the validator made. */
export async function doOpen() {
  const s = useProject.getState();
  try {
    const r = await openProject();
    if (!r) return;
    s.loadProject(r.project, r.path);
    if (r.warnings.length) {
      s.toast(`Opened ${r.project.name}: repaired ${r.warnings.length} problem${r.warnings.length > 1 ? 's' : ''} in the file (details in the console).`, 'error');
      console.warn(`Project file repairs:\n${r.warnings.join('\n')}`);
    } else s.toast(`Opened ${r.project.name}`, 'success');
  } catch (e) {
    if (!isAbort(e)) s.toast(e instanceof Error ? e.message : String(e), 'error');
  }
}
