import type { Board } from './board';
import type { AssemblyJob } from './boardAssembly';
import type { DrillType } from './drill';
import type { FabricationJob } from './fabrication';
import type { KicadProject } from './kicad';
import type { PcbLayout } from './model';
import { workerTask } from '../utils/workerTask';

interface Jobs {
  dsn: [{ board: Board; width: number }, string];
  ses: [{ board: Board; text: string }, PcbLayout];
  kicad: [string, KicadProject];
  fabrication: [FabricationJob, Uint8Array];
  drill: [{ board: Board; type: DrillType }, Uint8Array];
  glb: [AssemblyJob, Uint8Array];
  stl: [Board, Uint8Array];
}
export type FileJob = { [K in keyof Jobs]: { type: K; input: Jobs[K][0] } }[keyof Jobs];

/** One disposable worker per file operation. Termination also cancels a CPU-
 * bound parse or triangulation that hasn't returned to its event loop yet. */
export function runFileJob<K extends keyof Jobs>(type: K, input: Jobs[K][0], signal: AbortSignal): Promise<Jobs[K][1]> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./fileWorker.ts', import.meta.url), { type: 'module' });
  return workerTask(worker, { type, input }, signal);
}
