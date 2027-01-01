import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

// Generates a crisp 256x256 PNG-in-ICO Windows app icon (teal/sky gradient badge with lightning bolt)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function pointInPolygon(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function renderIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const r = size * 0.22;
  const bolt = [
    [0.54, 0.14],
    [0.24, 0.56],
    [0.48, 0.56],
    [0.42, 0.86],
    [0.76, 0.44],
    [0.52, 0.44],
  ].map(([x, y]) => [x * size, y * size]);

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      // Rounded rect SDF
      const dx = Math.max(Math.abs(x + 0.5 - size / 2) - (size / 2 - r), 0);
      const dy = Math.max(Math.abs(y + 0.5 - size / 2) - (size / 2 - r), 0);
      const dist = Math.hypot(dx, dy) - r;
      if (dist > 0.75) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }
      const alpha = dist > -0.75 ? Math.round((0.75 - dist) / 1.5 * 255) : 255;

      // Diagonal gradient from #0ea5e9 to #10b981 on dark navy frame
      const t = (x + y) / (size * 2);
      let cr = Math.round(14 + (16 - 14) * t);
      let cg = Math.round(165 + (185 - 165) * t);
      let cb = Math.round(233 + (129 - 233) * t);

      // Inner dark badge
      const inset = size * 0.08;
      const inDx = Math.max(Math.abs(x + 0.5 - size / 2) - (size / 2 - inset - r * 0.7), 0);
      const inDy = Math.max(Math.abs(y + 0.5 - size / 2) - (size / 2 - inset - r * 0.7), 0);
      if (Math.hypot(inDx, inDy) < r * 0.7) {
        cr = 13;
        cg = 19;
        cb = 33;
      }

      if (pointInPolygon(x + 0.5, y + 0.5, bolt)) {
        cr = Math.round(56 + (16 - 56) * t);
        cg = Math.round(189 + (235 - 189) * t);
        cb = Math.round(248 + (165 - 248) * t);
      }

      raw[idx] = cr;
      raw[idx + 1] = cg;
      raw[idx + 2] = cb;
      raw[idx + 3] = alpha;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildIco(sizes) {
  const images = sizes.map((s) => ({ size: s, data: renderIconPng(s) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(images.length, 4);

  let offset = 6 + images.length * 16;
  const entries = images.map(({ size, data }) => {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    return entry;
  });

  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

// macOS icon family, including the Retina variants. Render directly at each
// resolution rather than scaling the Windows icon up to 1024 pixels.
export function buildIcns() {
  function chunk(type, data) {
    const header = Buffer.alloc(8);
    header.write(type, 'ascii');
    header.writeUInt32BE(8 + data.length, 4);
    return Buffer.concat([header, data]);
  }
  const sizes = { icp4: 16, icp5: 32, icp6: 64, ic07: 128, ic08: 256, ic09: 512,
    ic10: 1024, ic11: 32, ic12: 64, ic13: 256, ic14: 512 };
  const images = Object.entries(sizes).map(([type, size]) => chunk(type, renderIconPng(size)));
  return chunk('icns', Buffer.concat(images));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outDir = path.resolve(process.cwd(), 'build');
  fs.mkdirSync(outDir, { recursive: true });
  const ico = buildIco([16, 32, 48, 256]);
  fs.writeFileSync(path.join(outDir, 'icon.ico'), ico);
  fs.writeFileSync(path.join(outDir, 'icon.png'), renderIconPng(256));
  console.log('Generated build/icon.ico and build/icon.png');
}
