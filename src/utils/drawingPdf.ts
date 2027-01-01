export const pageSizes = { A4: [210, 297], Letter: [215.9, 279.4] };
export type Paper = keyof typeof pageSizes;

/** Fit complete artwork inside a 10 mm border. PDF coordinates are in points. */
export function printSize(width: number, height: number, paper: Paper) {
  const [short, long] = pageSizes[paper];
  const [w, h] = width >= height ? [long, short] : [short, long];
  const scale = Math.min((w - 20) / width, (h - 20) / height) * 300 / 25.4;
  return {
    width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)),
    paperWidth: w * 72 / 25.4, paperHeight: h * 72 / 25.4,
  };
}

/** One opaque, losslessly compressed RGB image on a single page. No fonts or
 * user text in the PDF syntax: symbols and Unicode match the SVG preview. */
export async function drawingPdf(pixels: Pick<ImageData, 'width' | 'height' | 'data'>, paper: Paper) {
  const { width, height, data } = pixels;
  const { paperWidth: w, paperHeight: h } = printSize(width, height, paper);
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < data.length; i += 4) {
    rgb[j++] = data[i]; rgb[j++] = data[i + 1]; rgb[j++] = data[i + 2];
  }
  const image = await new Response(new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer();
  const chunks: BlobPart[] = [];
  const offsets: number[] = [];
  let length = 0;
  function write(chunk: string | ArrayBuffer) {
    chunks.push(chunk);
    length += typeof chunk === 'string' ? chunk.length : chunk.byteLength; // strings here are ASCII
  }
  function object(body: string, stream?: string | ArrayBuffer) {
    offsets.push(length);
    write(`${offsets.length} 0 obj\n<< ${body}`);
    if (stream !== undefined) {
      write(` /Length ${typeof stream === 'string' ? stream.length : stream.byteLength} >>\nstream\n`);
      write(stream);
      write('\nendstream');
    } else write(' >>');
    write('\nendobj\n');
  }
  const n = (v: number) => v.toFixed(3);
  const x = width * 72 / 300, y = height * 72 / 300;
  write('%PDF-1.4\n');
  write(new Uint8Array([37, 226, 227, 207, 211, 10]).buffer);
  object('/Type /Catalog /Pages 2 0 R');
  object('/Type /Pages /Kids [3 0 R] /Count 1');
  object(`/Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(w)} ${n(h)}] /Resources << /XObject << /Drawing 4 0 R >> >> /Contents 5 0 R`);
  object(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`, image);
  object('', `q\n${n(x)} 0 0 ${n(y)} ${n((w - x) / 2)} ${n((h - y) / 2)} cm\n/Drawing Do\nQ`);
  const xref = length, count = offsets.length + 1;
  write(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (const offset of offsets) write(`${String(offset).padStart(10, '0')} 00000 n \n`);
  write(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}
