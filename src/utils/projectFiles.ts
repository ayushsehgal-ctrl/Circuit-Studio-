import { exportProjectToCsp, importProjectFromCsp } from '../formats/csp';
import { useCircuitStore } from '../store/useCircuitStore';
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

/**
 * Saves the current project as .csp.
 * - In Electron: uses native Save / Save As dialog and writes directly to disk.
 * - In browser: downloads the .csp file.
 * Returns true if saved, false if canceled or failed.
 */
export async function saveProjectCsp(options?: { saveAs?: boolean }): Promise<boolean> {
  const state = useCircuitStore.getState();
  const safeName = (state.projectName.trim() || 'circuit').replace(/[^a-zA-Z0-9_-]/g, '_');

  try {
    const bytes = await exportProjectToCsp({
      projectName: state.projectName,
      circuit: state.circuit,
      library: state.library,
      assets: state.assets,
      createdAt: state.createdAt,
    });

    const api = getDesktopApi();
    if (api) {
      const saved = await api.saveCspDialog({
        filePath: options?.saveAs ? null : state.currentFilePath,
        suggestedName: `${safeName}.csp`,
        data: bytes,
        forceDialog: Boolean(options?.saveAs),
      });
      if (!saved) return false;
      state.markProjectSaved(saved.filePath);
      state.setStatus({
        type: 'success',
        text: `Saved "${saved.name}".`,
      });
      return true;
    }

    downloadUint8Array(bytes, `${safeName}.csp`);
    state.markProjectSaved(null);
    state.setStatus({
      type: 'success',
      text: `Saved self-contained project "${safeName}.csp".`,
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
