import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import type { ModelFormat, ServoRig, Vec3 } from '../types/circuit';
import type { ServoReading } from '../simulation/servo';
import {
  ALLOWED_COMPANION_EXTENSIONS,
  ALLOWED_MODEL_EXTENSIONS,
  MAX_COMPANION_FILE_BYTES,
  MAX_MODEL_BUNDLE_BYTES,
  MAX_MODEL_FILE_BYTES,
  formatBytes,
  getFileExtension,
  validateZipPath,
} from '../schemas/validation';

export interface ParsedModelResult {
  object: THREE.Group;
  size: Vec3;
  center: Vec3;
  format: ModelFormat;
}

export interface GltfDependencyInfo {
  requiredUris: string[];
}

export interface ResolvedCompanionsResult {
  matched: Record<string, Uint8Array>;
  missing: string[];
  totalBytes: number;
}

/**
 * Normalizes a relative URI from a .gltf file (decodes %20, strips leading ./, uses /).
 */
export function normalizeRelativeUri(rawUri: string): string {
  let decoded = rawUri.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    throw new Error(`Invalid URL encoding in glTF URI "${rawUri}".`);
  }
  return decoded.replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Returns MIME type for an allowed glTF companion file (.bin or texture).
 */
export function mimeTypeForCompanion(fileName: string): string {
  switch (getFileExtension(fileName)) {
    case 'bin':
      return 'application/octet-stream';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'ktx2':
      return 'image/ktx2';
    default:
      return 'application/octet-stream';
  }
}

/**
 * Validates a glTF companion file (.bin or texture) name, path safety, extension, and size.
 */
export function validateCompanionFile(fileName: string, byteLength: number): string {
  const normalized = normalizeRelativeUri(fileName);
  const pathCheck = validateZipPath(normalized);
  if (!pathCheck.valid) {
    throw new Error(`Unsafe companion file path: ${pathCheck.reason}`);
  }
  if (byteLength === 0) {
    throw new Error(`Companion file "${normalized}" is empty.`);
  }
  if (byteLength > MAX_COMPANION_FILE_BYTES) {
    throw new Error(
      `Companion file "${normalized}" is too large (${formatBytes(byteLength)}). Maximum allowed per companion file is ${formatBytes(MAX_COMPANION_FILE_BYTES)}.`
    );
  }
  const ext = getFileExtension(normalized);
  if (!(ALLOWED_COMPANION_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new Error(
      `Unsupported companion file ".${ext || 'unknown'}" ("${normalized}"). Allowed: ${ALLOWED_COMPANION_EXTENSIONS.map((e) => '.' + e).join(', ')}.`
    );
  }
  return normalized;
}

/**
 * Validates a single URI inside a .gltf buffer or image entry.
 * Returns the normalized relative URI if it refers to an external companion file,
 * or null if it is a safe inline data: URI.
 */
function validateGltfResourceUri(rawUri: string): string | null {
  const trimmed = rawUri.trim();
  if (!trimmed) {
    throw new Error('Invalid GLTF file: empty resource URI.');
  }

  // Inline data: URI
  if (/^data:/i.test(trimmed)) {
    if (
      !/^data:(application\/octet-stream|application\/gltf-buffer|image\/(png|jpeg|jpg|webp|ktx2))(;[a-z0-9=_-]+)*;base64,/i.test(
        trimmed
      )
    ) {
      throw new Error(
        `Unsafe GLTF data URI: only base64 binary buffers and standard image textures are permitted.`
      );
    }
    return null;
  }

  // Block remote, script, or local-filesystem schemes
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    const scheme = trimmed.slice(0, trimmed.indexOf(':')).toLowerCase();
    throw new Error(
      `Unsafe GLTF resource URI "${trimmed}": "${scheme}:" URLs are forbidden. Use relative companion files or embedded data.`
    );
  }

  const normalized = normalizeRelativeUri(trimmed);
  const pathCheck = validateZipPath(normalized);
  if (!pathCheck.valid) {
    throw new Error(`Unsafe GLTF resource URI "${trimmed}": ${pathCheck.reason}`);
  }

  const ext = getFileExtension(normalized);
  if (!(ALLOWED_COMPANION_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new Error(
      `Unsupported GLTF companion reference "${trimmed}". Allowed extensions: ${ALLOWED_COMPANION_EXTENSIONS.map((e) => '.' + e).join(', ')}.`
    );
  }

  return normalized;
}

/**
 * Inspects a .gltf JSON buffer, validates all buffer/image URIs, and returns
 * the list of external relative companion URIs (.bin / textures) it depends on.
 */
export function inspectGltfDependencies(bytes: Uint8Array): GltfDependencyInfo {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error('Invalid GLTF file: content is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || !('asset' in parsed)) {
    throw new Error('Invalid GLTF file: missing required "asset" object.');
  }
  if (/javascript\s*:/i.test(text)) {
    throw new Error('Unsafe GLTF file: javascript: URIs are forbidden.');
  }

  const requiredSet = new Set<string>();
  const collectFromArray = (items: unknown) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (item && typeof item === 'object' && typeof (item as { uri?: unknown }).uri === 'string') {
        const rel = validateGltfResourceUri((item as { uri: string }).uri);
        if (rel) {
          requiredSet.add(rel);
        }
      }
    }
  };

  collectFromArray(parsed.buffers);
  collectFromArray(parsed.images);

  return { requiredUris: Array.from(requiredSet) };
}

/**
 * Matches provided companion files against the required relative URIs of a .gltf file,
 * enforcing companion size, extension, path safety, and total bundle size limits.
 */
export function resolveGltfCompanions(
  gltfBytes: Uint8Array,
  providedFiles: Record<string, Uint8Array>
): ResolvedCompanionsResult {
  const { requiredUris } = inspectGltfDependencies(gltfBytes);

  // Validate all provided companion files up front and index by normalized path and basename
  const byNormalized = new Map<string, Uint8Array>();
  const byBasename = new Map<string, Uint8Array>();
  const basenameCounts = new Map<string, number>();

  for (const [rawName, data] of Object.entries(providedFiles)) {
    const normalized = validateCompanionFile(rawName, data.byteLength);
    byNormalized.set(normalized, data);
    const base = normalized.split('/').pop() ?? normalized;
    basenameCounts.set(base, (basenameCounts.get(base) ?? 0) + 1);
    byBasename.set(base, data);
  }

  const matched: Record<string, Uint8Array> = {};
  const missing: string[] = [];
  let totalBytes = gltfBytes.byteLength;

  for (const reqUri of requiredUris) {
    const exact = byNormalized.get(reqUri);
    const base = reqUri.split('/').pop() ?? reqUri;
    const fallback =
      !exact && basenameCounts.get(base) === 1 ? byBasename.get(base) : undefined;
    const found = exact ?? fallback;

    if (!found) {
      missing.push(reqUri);
    } else {
      matched[reqUri] = found;
      totalBytes += found.byteLength;
    }
  }

  if (totalBytes > MAX_MODEL_BUNDLE_BYTES) {
    throw new Error(
      `Combined 3D model bundle is too large (${formatBytes(totalBytes)}). Maximum allowed is ${formatBytes(MAX_MODEL_BUNDLE_BYTES)}.`
    );
  }

  return { matched, missing, totalBytes };
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Rewrites external relative URIs in a .gltf JSON into inline base64 data: URIs
 * using the validated in-memory companionFiles map so Three.js GLTFLoader never
 * makes network requests and works identically in browser and test environments.
 */
function inlineGltfCompanions(
  gltfBytes: Uint8Array,
  companionFiles?: Record<string, Uint8Array>
): Uint8Array {
  const { requiredUris } = inspectGltfDependencies(gltfBytes);
  if (requiredUris.length === 0) {
    return gltfBytes;
  }

  const { matched, missing } = resolveGltfCompanions(
    gltfBytes,
    companionFiles ?? {}
  );
  if (missing.length > 0) {
    throw new Error(
      `Missing companion file(s) required by .gltf: ${missing.join(', ')}. Select the .gltf together with its .bin and texture files.`
    );
  }

  const text = new TextDecoder('utf-8').decode(gltfBytes);
  const parsed = JSON.parse(text) as {
    buffers?: Array<{ uri?: string }>;
    images?: Array<{ uri?: string; mimeType?: string }>;
  };

  const rewriteList = (items?: Array<{ uri?: string; mimeType?: string }>) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!item || typeof item.uri !== 'string' || /^data:/i.test(item.uri.trim())) {
        continue;
      }
      const norm = normalizeRelativeUri(item.uri);
      const bin = matched[norm];
      if (!bin) continue;
      const mime = item.mimeType || mimeTypeForCompanion(norm);
      item.uri = `data:${mime};base64,${uint8ArrayToBase64(bin)}`;
    }
  };

  rewriteList(parsed.buffers);
  rewriteList(parsed.images);

  return new TextEncoder().encode(JSON.stringify(parsed));
}

/**
 * Validates raw 3D model file name, extension, and byte size before parsing.
 */
export function validateModelFile(fileName: string, byteLength: number): ModelFormat {
  if (byteLength === 0) {
    throw new Error(`File "${fileName}" is empty.`);
  }
  if (byteLength > MAX_MODEL_FILE_BYTES) {
    throw new Error(
      `File "${fileName}" is too large (${formatBytes(byteLength)}). Maximum allowed model size is ${formatBytes(MAX_MODEL_FILE_BYTES)}.`
    );
  }

  const ext = getFileExtension(fileName);
  if (!ALLOWED_MODEL_EXTENSIONS.includes(ext as ModelFormat)) {
    throw new Error(
      `Unsupported file format ".${ext || 'unknown'}". Supported 3D formats: ${ALLOWED_MODEL_EXTENSIONS.map((e) => '.' + e.toUpperCase()).join(', ')}.`
    );
  }

  return ext as ModelFormat;
}

/**
 * Quick structural validation of model bytes (usable in headless tests and before Three.js parsing).
 */
export function validateModelBytes(format: ModelFormat, bytes: Uint8Array): void {
  if (bytes.byteLength === 0) {
    throw new Error('Model file is empty.');
  }
  if (bytes.byteLength > MAX_MODEL_FILE_BYTES) {
    throw new Error(
      `Model file exceeds maximum size of ${formatBytes(MAX_MODEL_FILE_BYTES)}.`
    );
  }

  if (format === 'glb') {
    if (bytes.byteLength < 12) {
      throw new Error('Invalid GLB file: header is truncated.');
    }
    const magic =
      String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic !== 'glTF') {
      throw new Error('Invalid GLB file: missing "glTF" binary header magic.');
    }
  } else if (format === 'gltf') {
    inspectGltfDependencies(bytes);
  } else if (format === 'obj') {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    if (!/^\s*v\s+[-+]?\d/m.test(text)) {
      throw new Error('Invalid OBJ file: no vertex ("v") definitions found.');
    }
  } else if (format === 'stl') {
    if (bytes.byteLength < 15) {
      throw new Error('Invalid STL file: file is too small.');
    }
    const header = new TextDecoder('ascii').decode(bytes.subarray(0, 80));
    const isAscii =
      header.trimStart().startsWith('solid') &&
      new TextDecoder('utf-8', { fatal: false }).decode(bytes).includes('facet');
    if (!isAscii && bytes.byteLength < 84) {
      throw new Error('Invalid binary STL file: file header is incomplete.');
    }
  }
}

/**
 * Parses GLB, GLTF (single-file or multi-file with companions), OBJ, or STL bytes
 * into a Three.js Group. Applies a neutral default PBR material when geometry has none
 * (e.g. STL/OBJ). Centers the model horizontally (X/Z) and rests its bottom at Y=0.
 */
export async function parseModelFromBytes(
  format: ModelFormat,
  bytes: Uint8Array,
  companionFiles?: Record<string, Uint8Array>
): Promise<ParsedModelResult> {
  validateModelBytes(format, bytes);

  const root = new THREE.Group();

  if (format === 'glb' || format === 'gltf') {
    const effectiveBytes =
      format === 'gltf' ? inlineGltfCompanions(bytes, companionFiles) : bytes;

    const loader = new GLTFLoader();
    const arrayBuffer = effectiveBytes.buffer.slice(
      effectiveBytes.byteOffset,
      effectiveBytes.byteOffset + effectiveBytes.byteLength
    ) as ArrayBuffer;

    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(
        arrayBuffer,
        '',
        (res) => resolve(res),
        (err) =>
          reject(
            new Error(
              `Failed to parse ${format.toUpperCase()} model: ${err instanceof Error ? err.message : String(err)}`
            )
          )
      );
    });
    root.add(gltf.scene);
  } else if (format === 'obj') {
    const loader = new OBJLoader();
    const text = new TextDecoder('utf-8').decode(bytes);
    const parsed = loader.parse(text);
    parsed.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        if (!mesh.material || (Array.isArray(mesh.material) && mesh.material.length === 0)) {
          mesh.material = new THREE.MeshStandardMaterial({
            color: '#60a5fa',
            roughness: 0.45,
            metalness: 0.25,
          });
        }
      }
    });
    root.add(parsed);
  } else if (format === 'stl') {
    const loader = new STLLoader();
    const arrayBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    const geometry = loader.parse(arrayBuffer);
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      roughness: 0.4,
      metalness: 0.3,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
  }

  // Compute bounding box and center horizontally with bottom at Y=0
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) {
    throw new Error(`Parsed ${format.toUpperCase()} file contains no renderable geometry.`);
  }

  const sizeVec = new THREE.Vector3();
  const centerVec = new THREE.Vector3();
  box.getSize(sizeVec);
  box.getCenter(centerVec);

  // Shift child inside wrapper so local origin sits at bottom-center (0, 0, 0)
  const centeredGroup = new THREE.Group();
  root.position.set(-centerVec.x, -box.min.y, -centerVec.z);
  centeredGroup.add(root);

  return {
    object: centeredGroup,
    size: {
      x: Math.max(0.01, sizeVec.x),
      y: Math.max(0.01, sizeVec.y),
      z: Math.max(0.01, sizeVec.z),
    },
    center: { x: centerVec.x, y: centerVec.y, z: centerVec.z },
    format,
  };
}

/** Rendering and mechanical proxies must resolve exactly the same GLB nodes. */
export function servoHinges(root: THREE.Object3D, rig: ServoRig) {
  const nodes = new Map<string, THREE.Object3D | null>();
  root.traverse((part) => {
    if (part instanceof THREE.Mesh) part.castShadow = part.receiveShadow = true;
    // GLTFLoader preserves the original node name before making it unique.
    const name = part.userData.name ?? part.name;
    if (name) nodes.set(name, nodes.has(name) ? null : part);
  });
  return rig.joints.map(({ node, axis }) => {
    const part = nodes.get(node);
    if (part === null) throw new Error(`Multiple GLB nodes are named “${node}”. Give each hinge a unique name.`);
    if (!part) throw new Error(`No GLB node named “${node}”. Check the spelling and case of the hinge name.`);
    return { part, rest: part.quaternion.clone(), axis: new THREE.Vector3(axis.x, axis.y, axis.z).normalize() };
  });
}

/** Bind once per imported instance. Rotations are absolute offsets from the
 * authored local pose, so a parent's bend carries all its descendants. */
export function bindServoRig(root: THREE.Object3D, rig: ServoRig) {
  const hinges = servoHinges(root, rig);
  return (readings?: (Pick<ServoReading, 'angleDeg'> | null)[]) => {
    hinges.forEach(({ part, rest, axis }, index) => {
      part.quaternion.copy(rest);
      const reading = readings?.[index];
      if (reading) part.rotateOnAxis(axis, THREE.MathUtils.degToRad(reading.angleDeg));
    });
  };
}

/**
 * Disposes Three.js geometries and materials recursively.
 */
export function disposeObject3D(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      mesh.geometry?.dispose();
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => m.dispose());
      } else {
        mesh.material?.dispose();
      }
    }
  });
}
