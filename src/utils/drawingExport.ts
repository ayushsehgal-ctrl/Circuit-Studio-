import { printSize, type Paper } from './drawingPdf';
import type { DrawingSheet, DrawingSource, SheetMode } from './drawingSheet';
import type { DrawingJob } from './drawingWorker';
import { workerTask } from './workerTask';

export const drawingTypes = { pdf: 'application/pdf', png: 'image/png', svg: 'image/svg+xml' };
export type DrawingFormat = keyof typeof drawingTypes;

function run<T>(job: DrawingJob, signal: AbortSignal) {
  const worker = new Worker(new URL('./drawingWorker.ts', import.meta.url), { type: 'module' });
  return workerTask<T>(worker, job, signal, job.type === 'layout' ? [] : [job.bitmap]);
}

export function prepareSheets(sources: DrawingSource[], mode: SheetMode, signal: AbortSignal) {
  return run<DrawingSheet[]>({ type: 'layout', mode, sources }, signal);
}

export function outputSize({ width, height }: Pick<DOMRect, 'width' | 'height'>, format: DrawingFormat, paper: Paper, pixels: number) {
  if (format === 'pdf') return printSize(width, height, paper);
  const scale = (format === 'svg' ? 1600 : pixels) / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Serialize just the static sheet. Resolve app theme variables before the SVG
 * leaves the document. Imported symbols stay isolated inside data images. */
function serialize(svg: SVGSVGElement, width: number, height: number) {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute('width', String(width));
  copy.setAttribute('height', String(height));
  copy.removeAttribute('style');
  copy.removeAttribute('data-theme');
  const style = getComputedStyle(svg);
  for (const attr of ['fill', 'stroke', 'color']) {
    for (const elem of Array.from(copy.querySelectorAll(`[${attr}^="var("]`))) {
      const name = elem.getAttribute(attr)!.slice(4, -1);
      elem.setAttribute(attr, style.getPropertyValue(name).trim());
    }
  }
  // Older document tools only understand SVG 1.1 xlink references.
  if (copy.querySelector('[href]')) {
    copy.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns:xlink', 'http://www.w3.org/1999/xlink');
    for (const elem of Array.from(copy.querySelectorAll('[href]'))) {
      elem.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', elem.getAttribute('href')!);
      elem.removeAttribute('href');
    }
  }
  const xml = new XMLSerializer().serializeToString(copy);
  return new Blob([xml], { type: drawingTypes.svg });
}

export async function exportDrawing(svg: SVGSVGElement, format: DrawingFormat, paper: Paper, pixels: number, signal: AbortSignal) {
  const { width, height } = outputSize(svg.viewBox.baseVal, format, paper, pixels);
  const blob = serialize(svg, width, height);
  if (format === 'svg') return new Uint8Array(await blob.arrayBuffer());
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    // SVG decoding needs the browser. Transfer the resulting pixels for compression.
    const bitmap = await createImageBitmap(image);
    return await run<Uint8Array>({ type: format, bitmap, paper }, signal);
  } finally { URL.revokeObjectURL(url); }
}
