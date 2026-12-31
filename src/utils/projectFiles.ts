import { exportProjectToCsp, importProjectFromCsp } from '../formats/csp';
import { useCircuitStore, type CircuitStudioState } from '../store/useCircuitStore';
import type { DesktopBinaryFile } from '../types/electron';
import { downloadUint8Array } from './download';

export function getDesktopApi() {
  return typeof window !== 'undefined' ? window.electronAPI : undefined;
}

/**
 * Loads raw .csp bytes into the store and records the file path so subsequent Ctrl+S saves in place.
 */
export async function loadCspBytesIntoStore(
  bytes: Uint8Array,
  filePath: string | null = null
): Promise<boolean> {
  const state = useCircuitStore.getState();
  try {
    const imported = await importProjectFromCsp(bytes);
    state.loadProject({
      projectName: imported.manifest.name,
      createdAt: imported.manifest.createdAt,
      circuit: imported.circuit,
      components: imported.components,
      assets: imported.assets,
      filePath,
    });
    return true;
  } catch (err) {
    state.setStatus({
      type: 'error',
      text: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * Opens a .csp project using the native Electron dialog when available.
 * Returns true if handled natively, or false if caller should fall back to an HTML file input.
 */
export async function openProjectCspNative(): Promise<boolean> {
  const api = getDesktopApi();
  if (!api) return false;
  try {
    const file = await api.openCspDialog();
    if (!file) return true; // user canceled native dialog
    await loadCspBytesIntoStore(file.data, file.filePath);
    return true;
  } catch (err) {
    useCircuitStore.getState().setStatus({
      type: 'error',
      text: err instanceof Error ? err.message : String(err),
    });
    return true;
  }
}

/**
 * Opens a .csp file pushed from OS file association (double-click / second-instance).
 */
export async function openExternalCspPayload(payload: DesktopBinaryFile): Promise<boolean> {
  return loadCspBytesIntoStore(payload.data, payload.filePath);
}

// Serialize writes so that an older, larger archive cannot overwrite a later save.
let lastSave = Promise.resolve(false);

/** True only when the current project is fully saved and safe to close. */
export function saveProjectCsp(options?: { saveAs?: boolean }): Promise<boolean> {
  const state = useCircuitStore.getState();
  lastSave = lastSave.then(() => saveSnapshot(state, !!options?.saveAs));
  return lastSave;
}

async function saveSnapshot(state: CircuitStudioState, saveAs: boolean): Promise<boolean> {
  const sameProject = () => useCircuitStore.getState().projectSession === state.projectSession;
  const safeName = (state.projectName.trim() || 'circuit').replace(/[^a-zA-Z0-9_-]/g, '_');

  try {
    const bytes = await exportProjectToCsp(state);
    const api = getDesktopApi();
    let filePath: string | null = null;
    let name = `${safeName}.csp`;
    if (api) {
      // A preceding Save As may have assigned a path while this save was queued.
      const currentPath = sameProject() ? useCircuitStore.getState().currentFilePath : state.currentFilePath;
      const saved = await api.saveCspDialog({
        filePath: saveAs ? null : currentPath,
        suggestedName: name,
        data: bytes,
        forceDialog: saveAs,
      });
      if (!saved) return false;
      filePath = saved.filePath;
      name = saved.name;
    } else {
      downloadUint8Array(bytes, name);
    }

    if (!sameProject()) return false;
    state.markProjectSaved(filePath, state.editRevision);
    if (useCircuitStore.getState().editRevision !== state.editRevision) {
      state.setStatus({ type: 'info', text: `Saved "${name}". Newer edits are still unsaved.` });
      return false;
    }
    state.setStatus({ type: 'success', text: `Saved "${name}".` });
    return true;
  } catch (err) {
    if (!sameProject()) return false;
    state.setStatus({
      type: 'error',
      text: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
