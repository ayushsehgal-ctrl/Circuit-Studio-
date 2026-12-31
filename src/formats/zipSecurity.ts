import JSZip from 'jszip';
import {
  MAX_UNCOMPRESSED_ZIP_BYTES,
  MAX_ZIP_ENTRIES,
  formatBytes,
  validateZipPath,
} from '../schemas/validation';

export interface SafeZipResult {
  zip: JSZip;
  entries: Map<string, Uint8Array>;
  totalUncompressedBytes: number;
}

/**
 * Scans raw ZIP Local File Headers (PK\x03\x04) and Central Directory Headers (PK\x01\x02)
 * to validate original un-normalized filenames before JSZip processes them.
 */
function validateRawZipHeaders(bytes: Uint8Array, label: string): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8', { fatal: false });

  for (let i = 0; i <= bytes.byteLength - 30; i++) {
    // Local file header: 0x04034b50
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x03 &&
      bytes[i + 3] === 0x04
    ) {
      const nameLen = view.getUint16(i + 26, true);
      if (nameLen > 0 && i + 30 + nameLen <= bytes.byteLength) {
        const rawName = decoder.decode(bytes.subarray(i + 30, i + 30 + nameLen));
        const check = validateZipPath(rawName);
        if (!check.valid) {
          throw new Error(`Rejected ${label}: ${check.reason}`);
        }
      }
    }
    // Central directory header: 0x02014b50
    if (
      i <= bytes.byteLength - 46 &&
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x01 &&
      bytes[i + 3] === 0x02
    ) {
      const nameLen = view.getUint16(i + 28, true);
      if (nameLen > 0 && i + 46 + nameLen <= bytes.byteLength) {
        const rawName = decoder.decode(bytes.subarray(i + 46, i + 46 + nameLen));
        const check = validateZipPath(rawName);
        if (!check.valid) {
          throw new Error(`Rejected ${label}: ${check.reason}`);
        }
      }
    }
  }
}

/**
 * Safely opens and extracts a ZIP buffer with strict checks for:
 * - compressed size limit
 * - entry count limit
 * - unsafe paths (path traversal, absolute paths, drive letters, null bytes, scripts)
 * - total uncompressed byte limit (ZIP bomb defense)
 */
export async function readSafeZip(
  data: Uint8Array | ArrayBuffer,
  maxCompressedBytes: number,
  label = 'ZIP archive'
): Promise<SafeZipResult> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);

  if (bytes.byteLength === 0) {
    throw new Error(`${label} is empty.`);
  }
  if (bytes.byteLength > maxCompressedBytes) {
    throw new Error(
      `${label} is too large (${formatBytes(bytes.byteLength)}). Maximum allowed size is ${formatBytes(maxCompressedBytes)}.`
    );
  }

  validateRawZipHeaders(bytes, label);

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch (err) {
    throw new Error(
      `${label} is not a valid ZIP archive: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const allPaths = Object.keys(zip.files);
  if (allPaths.length > MAX_ZIP_ENTRIES) {
    throw new Error(
      `${label} contains too many entries (${allPaths.length}). Maximum allowed is ${MAX_ZIP_ENTRIES}.`
    );
  }

  const entries = new Map<string, Uint8Array>();
  let totalUncompressedBytes = 0;

  for (const entryPath of allPaths) {
    const check = validateZipPath(entryPath);
    if (!check.valid) {
      throw new Error(`Rejected ${label}: ${check.reason}`);
    }

    const file = zip.files[entryPath];
    if (!file || file.dir) continue;

    const content = await file.async('uint8array');
    totalUncompressedBytes += content.byteLength;
    if (totalUncompressedBytes > MAX_UNCOMPRESSED_ZIP_BYTES) {
      throw new Error(
        `Rejected ${label}: uncompressed size exceeds ${formatBytes(MAX_UNCOMPRESSED_ZIP_BYTES)}.`
      );
    }

    // Normalize path separators to forward slashes
    const normalized = entryPath.replace(/\\/g, '/').replace(/^\.\//, '');
    entries.set(normalized, content);
  }

  return { zip, entries, totalUncompressedBytes };
}

export function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export function mimeTypeForModelFormat(format: string): string {
  switch (format.toLowerCase()) {
    case 'glb':
      return 'model/gltf-binary';
    case 'gltf':
      return 'model/gltf+json';
    case 'obj':
      return 'text/plain';
    case 'stl':
      return 'model/stl';
    default:
      return 'application/octet-stream';
  }
}
