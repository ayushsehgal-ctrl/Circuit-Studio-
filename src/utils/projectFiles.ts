import { exportComponentToCsc } from '../formats/csc';
import { projectInput, runProjectJob } from '../formats/projectJobs';
import { useCircuitStore, type CircuitStudioState } from '../store/useCircuitStore';
import type { AssetBinary, ComponentDefinition } from '../types/circuit';
import type { DesktopBinaryFile } from '../types/electron';
import { downloadUint8Array } from './download';
import { storeVersion } from './projectVersions';

export function getDesktopApi() {
  return typeof window !== 'undefined' ? window.electronAPI : undefined;
}

export async function saveComponentCsc(def: ComponentDefinition, asset?: AssetBinary) {
  const data = await exportComponentToCsc(def, asset);
  const suggestedName = `${def.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.csc`;
  const api = getDesktopApi();
  if (api) return (await api.saveCscDialog({ suggestedName, data }))?.name;
  downloadUint8Array(data, suggestedName);
  return suggestedName;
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
    const imported = await runProjectJob('open', bytes);
    // Old archives have no document ID. Identical files should reopen the same
    // local checkpoints, even before the first save writes an ID to the manifest.
    let projectId = imported.manifest.projectId;
    if (!projectId && globalThis.crypto?.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', bytes.slice());
      projectId = `legacy-${Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')}`;
    }
    if (useCircuitStore.getState().projectSession !== state.projectSession) return false;
    state.loadProject({
      projectId,
      projectName: imported.manifest.name,
      createdAt: imported.manifest.createdAt,
      circuit: imported.circuit,
      components: imported.components,
      assets: imported.assets,
      filePath,
    });
    return true;
  } catch (err) {
    if (useCircuitStore.getState().projectSession !== state.projectSession) return false;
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
    const bytes = await runProjectJob('save', projectInput(state));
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
    // An IndexedDB quota failure must not turn a successful file save into a failure.
    const archived = await storeVersion(state, bytes, 'save', name).then(() => true, () => false);
    if (!sameProject()) return false;
    state.markProjectSaved(filePath, state.editRevision);
    const clean = useCircuitStore.getState().editRevision === state.editRevision;
    state.setStatus({ type: !archived ? 'warning' : clean ? 'success' : 'info', text: `Saved "${name}".`
      + (clean ? '' : ' Newer edits are still unsaved.') + (archived ? '' : ' Local version history is unavailable.') });
    return clean;
  } catch (err) {
    if (!sameProject()) return false;
    state.setStatus({
      type: 'error',
      text: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
