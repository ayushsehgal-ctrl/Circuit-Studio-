import { exportProjectToCsp, importProjectFromCsp, type ExportProjectInput } from './csp';
import type { ProjectJob } from './projectJobs';
import { drawingSource } from '../utils/drawingSheet';
import { compareProjects } from '../utils/versionDiff';

async function unpack(bytes: Uint8Array): Promise<ExportProjectInput> {
  const p = await importProjectFromCsp(bytes);
  return { projectName: p.manifest.name, circuit: p.circuit,
    library: Object.fromEntries(p.components.map((def) => [def.id, def])), assets: Object.fromEntries(p.assets.map((a) => [a.id, a])) };
}

export async function performProjectJob(job: ProjectJob) {
  switch (job.type) {
    case 'save': return exportProjectToCsp(job.input);
    case 'open': return importProjectFromCsp(job.input);
    case 'compare': {
      const left = await unpack(job.input.left);
      const right = job.input.right instanceof Uint8Array ? await unpack(job.input.right) : job.input.right;
      return { ...compareProjects(left, right), sources: [left, right].map((p) => drawingSource(p.circuit, p.library)) };
    }
  }
}
