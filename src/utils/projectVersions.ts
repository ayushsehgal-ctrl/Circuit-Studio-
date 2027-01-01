import { projectInput, runProjectJob } from '../formats/projectJobs';
import type { VersionInfo } from '../storage/versions';
import { getPersistenceBackend, useCircuitStore, type CircuitStudioState } from '../store/useCircuitStore';
import { generateId } from './fragments';

function checkSession(original: CircuitStudioState, signal: AbortSignal) {
  signal.throwIfAborted();
  const current = useCircuitStore.getState();
  if (current.projectSession !== original.projectSession || current.editRevision !== original.editRevision) {
    throw new Error('The project changed. Reopen version history and try again.');
  }
  return current;
}

/** Reuse the exact bytes written by Save. No nested version archives in .csp. */
export async function storeVersion(state: CircuitStudioState, bytes: Uint8Array, kind: VersionInfo['kind'], title: string) {
  const info: VersionInfo = {
    id: generateId('version'), projectId: state.projectId, projectName: state.projectName.trim() || 'Untitled Circuit',
    kind, title, savedAt: new Date().toISOString(), bytes: bytes.byteLength,
    parts: state.circuit.instances.length, wires: state.circuit.wires.length,
  };
  await getPersistenceBackend().saveVersion(info, bytes);
  return info;
}

export async function createCheckpoint(input: string, signal: AbortSignal) {
  const title = input.trim();
  if (!title || title.length > 100) throw new Error('Use a checkpoint name of 1–100 characters.');
  const state = useCircuitStore.getState();
  const bytes = await runProjectJob('save', projectInput(state), signal);
  checkSession(state, signal);
  return storeVersion(state, bytes, 'checkpoint', title);
}

async function readVersion(info: VersionInfo) {
  const bytes = await getPersistenceBackend().getVersion(info);
  if (!bytes) throw new Error('This version is no longer available. Reopen version history.');
  return bytes;
}

export async function compareVersions(from: VersionInfo, to: VersionInfo | undefined, signal: AbortSignal) {
  const [left, right] = await Promise.all([readVersion(from), to ? readVersion(to) : projectInput(useCircuitStore.getState())]);
  return runProjectJob('compare', { left, right }, signal);
}

/** Validate first. Keep the working copy recoverable even if it was never saved
 * to disk. A restore begins a fresh session so stale simulations, routes, IDE
 * jobs and saves cannot write through to the restored version. */
export async function restoreVersion(info: VersionInfo, signal: AbortSignal) {
  const original = useCircuitStore.getState();
  const { manifest, circuit, components, assets } = await runProjectJob('open', await readVersion(info), signal);
  if (manifest.projectId !== info.projectId) throw new Error('The archived project does not match this version.');
  checkSession(original, signal);
  const backup = await runProjectJob('save', projectInput(original), signal);
  checkSession(original, signal);
  await storeVersion(original, backup, 'backup', 'Before restore');
  const current = checkSession(original, signal);
  current.loadProject({ projectId: manifest.projectId, projectName: manifest.name, createdAt: manifest.createdAt,
    circuit, components, assets, filePath: original.projectId === info.projectId ? current.currentFilePath : null, imported: true });
  if (useCircuitStore.getState().status?.type !== 'warning') {
    current.setStatus({ type: 'success', text: `Restored “${info.title}”. The previous project is in version history. Save to write the restored version.` });
  }
}
