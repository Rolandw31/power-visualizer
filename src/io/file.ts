import { createBlankProject } from '../data/lhre2027';
import type { Project } from '../model/types';

export const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const PROJECT_FILTER = { name: 'Power Visualizer project', extensions: ['json'] };

function slug(s: string) {
  return s.replace(/[^\w\-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'project';
}

/** Fill any settings/fields missing from older or hand-edited files. */
export function normalizeProject(raw: unknown): Project {
  const p = raw as Project;
  if (!p || typeof p !== 'object' || !Array.isArray(p.components) || !Array.isArray(p.wires)) {
    throw new Error('Not a Power Visualizer project file.');
  }
  const blank = createBlankProject();
  const out: Project = {
    ...blank,
    ...p,
    version: 1,
    settings: { ...blank.settings, ...(p.settings ?? {}) },
    modes: p.modes?.length ? p.modes : blank.modes,
    profile: p.profile ?? [],
  };
  if (!out.modes.some((m) => m.id === out.activeModeId)) out.activeModeId = out.modes[0].id;
  for (const c of out.components) {
    c.modes ??= {};
    c.schematic ??= { x: 0, y: 0 };
    c.physical ??= { x: 0, y: 0, z: 0 };
  }
  for (const w of out.wires) {
    w.kind ??= 'power';
    w.parallel ??= 1;
    w.insulation ??= 'xlpe105';
    w.returnPath ??= 'wire';
    if (w.lengthMm === undefined) w.lengthMm = null;
  }
  return out;
}

// ---------- File System Access API (Edge/Chrome, incl. the installed app) ----------
interface FsHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string | Blob): Promise<void>; close(): Promise<void> }>;
}
type FsWindow = Window & {
  showSaveFilePicker?: (o: unknown) => Promise<FsHandle>;
  showOpenFilePicker?: (o: unknown) => Promise<FsHandle[]>;
};
const fsw = () => window as FsWindow;
const JSON_TYPES = [{ description: 'Power Visualizer project', accept: { 'application/json': ['.json'] } }];
/** Handle of the file currently open, so Save writes back in place. */
let currentHandle: FsHandle | null = null;

async function writeHandle(h: FsHandle, data: string | Blob) {
  const w = await h.createWritable();
  await w.write(data);
  await w.close();
}

export function isAbort(e: unknown) {
  return e instanceof DOMException && e.name === 'AbortError';
}

export async function saveProject(p: Project, path: string | null, saveAs = false): Promise<string | null> {
  const json = JSON.stringify(p, null, 2);
  if (!isTauri() && fsw().showSaveFilePicker) {
    try {
      if (!currentHandle || saveAs || path !== currentHandle.name)
        currentHandle = await fsw().showSaveFilePicker!({ suggestedName: `${slug(p.name)}.pvproj.json`, types: JSON_TYPES });
      await writeHandle(currentHandle, json);
      return currentHandle.name;
    } catch (e) {
      throw e;
    }
  }
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeTextFile } = await import('@tauri-apps/plugin-fs');
    let target = path;
    if (!target || saveAs) {
      target = await save({ defaultPath: `${slug(p.name)}.pvproj.json`, filters: [PROJECT_FILTER] });
      if (!target) throw new DOMException('Save cancelled', 'AbortError');
    }
    await writeTextFile(target, json);
    return target;
  }
  download(`${slug(p.name)}.pvproj.json`, new Blob([json], { type: 'application/json' }));
  return null;
}

export async function openProject(): Promise<{ project: Project; path: string | null } | null> {
  if (isTauri()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const { readTextFile } = await import('@tauri-apps/plugin-fs');
    const path = await open({ multiple: false, filters: [PROJECT_FILTER] });
    if (!path || Array.isArray(path)) return null;
    return { project: normalizeProject(JSON.parse(await readTextFile(path))), path };
  }
  if (fsw().showOpenFilePicker) {
    try {
      const [h] = await fsw().showOpenFilePicker!({ types: JSON_TYPES, multiple: false });
      const project = normalizeProject(JSON.parse(await (await h.getFile()).text()));
      currentHandle = h;
      return { project, path: h.name };
    } catch (e) {
      if (isAbort(e)) return null;
      throw e;
    }
  }
  const files = await pickBrowserFiles('.json', false);
  if (!files.length) return null;
  return { project: normalizeProject(JSON.parse(files[0].text)), path: null };
}

export async function pickJsonFiles(): Promise<{ name: string; text: string }[]> {
  if (isTauri()) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const { readTextFile } = await import('@tauri-apps/plugin-fs');
    const sel = await open({ multiple: true, filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (!sel) return [];
    const paths = Array.isArray(sel) ? sel : [sel];
    return Promise.all(paths.map(async (p) => ({ name: p.split(/[\\/]/).pop() ?? p, text: await readTextFile(p) })));
  }
  return pickBrowserFiles('.json', true);
}

export async function saveTextFile(name: string, text: string, ext: string, mime: string) {
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeTextFile } = await import('@tauri-apps/plugin-fs');
    const target = await save({ defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (target) await writeTextFile(target, text);
    return !!target;
  }
  download(name, new Blob([text], { type: mime }));
  return true;
}

export async function saveDataUrl(name: string, dataUrl: string, ext: string) {
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const { writeFile } = await import('@tauri-apps/plugin-fs');
    const target = await save({ defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!target) return false;
    const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), (c) => c.charCodeAt(0));
    await writeFile(target, bytes);
    return true;
  }
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = name;
  a.click();
  return true;
}

function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function pickBrowserFiles(accept: string, multiple: boolean): Promise<{ name: string; text: string }[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = async () => {
      const files = Array.from(input.files ?? []);
      resolve(await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() }))));
    };
    input.click();
  });
}

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  return rows
    .map((r) =>
      r
        .map((v) => {
          const s = v == null ? '' : String(v);
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(','),
    )
    .join('\r\n');
}

export async function exportCanvasPng(name: string, theme: 'dark' | 'light') {
  const el = document.querySelector('.react-flow') as HTMLElement | null;
  if (!el) return false;
  const { toPng } = await import('html-to-image');
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim() || (theme === 'dark' ? '#0e1116' : '#fff');
  const url = await toPng(el, {
    backgroundColor: bg,
    pixelRatio: 2,
    filter: (node) => !(node instanceof HTMLElement && (node.classList.contains('react-flow__controls') || node.classList.contains('react-flow__minimap'))),
  });
  return saveDataUrl(`${slug(name)}.png`, url, 'png');
}
