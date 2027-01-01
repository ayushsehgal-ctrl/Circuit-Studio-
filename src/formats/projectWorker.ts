import type { ProjectJob } from './projectJobs';
import { performProjectJob } from './projectOperation';

self.onmessage = async ({ data }: MessageEvent<ProjectJob>) => {
  try {
    const result = await performProjectJob(data);
    self.postMessage({ result }, { transfer: result instanceof Uint8Array ? [result.buffer] : [] });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
};
