import type { ExportProjectInput, ImportedProject } from './csp';
import type { DrawingSource } from '../utils/drawingSheet';
import type { compareProjects } from '../utils/versionDiff';
import { workerTask } from '../utils/workerTask';

export type Comparison = ReturnType<typeof compareProjects> & { sources: DrawingSource[] };

interface Jobs {
  save: [ExportProjectInput, Uint8Array];
  open: [Uint8Array, ImportedProject];
  compare: [{ left: Uint8Array; right: Uint8Array | ExportProjectInput }, Comparison];
}
export type ProjectJob = { [K in keyof Jobs]: { type: K; input: Jobs[K][0] } }[keyof Jobs];

/** A store snapshot includes functions and unrelated models. Only clone the
 * project and the definitions and assets it uses across the worker boundary. */
export function projectInput({ projectId, projectName, createdAt, circuit, library, assets }: ExportProjectInput): ExportProjectInput {
  const ids = new Set(circuit.instances.map((p) => p.componentId));
  const used = Object.fromEntries([...ids].map((id) => [id, library[id]]));
  const models = new Set(Object.values(used).map((d) => d?.model3D.assetId).filter((id): id is string => !!id));
  return { projectId, projectName, createdAt, circuit, library: used, assets: Object.fromEntries([...models].map((id) => [id, assets[id]])) };
}

export function runProjectJob<K extends keyof Jobs>(type: K, input: Jobs[K][0], signal = new AbortController().signal): Promise<Jobs[K][1]> {
  signal.throwIfAborted();
  if (typeof Worker === 'undefined') return import('./projectOperation').then(({ performProjectJob }) =>
    performProjectJob({ type, input } as ProjectJob)) as Promise<Jobs[K][1]>;
  const worker = new Worker(new URL('./projectWorker.ts', import.meta.url), { type: 'module' });
  return workerTask(worker, { type, input }, signal);
}
