import { drawingPdf, type Paper } from './drawingPdf';
import { prepareSheet, type DrawingSource, type SheetMode } from './drawingSheet';

export type DrawingJob = { type: 'layout'; mode: SheetMode; sources: DrawingSource[] }
  | { type: 'png' | 'pdf'; bitmap: ImageBitmap; paper: Paper };

async function run(job: DrawingJob) {
  if (job.type === 'layout') return job.sources.map((s) => prepareSheet(s, job.mode));
  const { bitmap, paper } = job;
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('The drawing canvas is unavailable.');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  if (job.type === 'pdf') return drawingPdf(ctx.getImageData(0, 0, canvas.width, canvas.height), paper);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}

self.onmessage = async ({ data }: MessageEvent<DrawingJob>) => {
  try {
    const result = await run(data);
    self.postMessage({ result }, { transfer: result instanceof Uint8Array ? [result.buffer] : [] });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
};
