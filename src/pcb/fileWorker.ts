import { exportDrill } from './drill';
import { fabricationZip } from './fabrication';
import type { FileJob } from './fileJobs';
import { importKicad } from './kicad';
import { exportDsn, importSes } from './specctra';

async function handle(job: FileJob) {
  switch (job.type) {
    case 'dsn': return exportDsn(job.input.board, job.input.width);
    case 'ses': return importSes(job.input.board, job.input.text);
    case 'kicad': return importKicad(job.input);
    case 'fabrication': return fabricationZip(job.input);
    case 'drill': return new TextEncoder().encode(exportDrill(job.input.board, job.input.type));
    case 'glb': return (await import('./boardAssembly')).exportBoardGlb(job.input);
    case 'stl': return (await import('./boardSolid')).exportBoardStl(job.input);
  }
}

self.onmessage = async ({ data }: MessageEvent<FileJob>) => {
  try {
    const result = await handle(data);
    self.postMessage({ result }, { transfer: result instanceof Uint8Array ? [result.buffer] : [] });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
};
