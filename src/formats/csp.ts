import JSZip from 'jszip';
import type {
  AssetBinary,
  CircuitData,
  ComponentDefinition,
  ProjectManifest,
} from '../types/circuit';
import {
  CircuitDataSchema,
  ComponentDefinitionSchema,
  MAX_CSP_FILE_BYTES,
  MAX_MODEL_BUNDLE_BYTES,
  MAX_MODEL_FILE_BYTES,
  MAX_SKETCH_FILE_BYTES,
  MAX_UNCOMPRESSED_ZIP_BYTES,
  MAX_ZIP_ENTRIES,
  ProjectManifestSchema,
  formatBytes,
  getFileExtension,
  validateAndSanitizeSvg,
} from '../schemas/validation';
import { validateCompanionFile } from '../utils/modelLoader';
import { decodeUtf8, mimeTypeForModelFormat, readSafeZip } from './zipSecurity';

export interface ExportProjectInput {
  projectId?: string;
  projectName: string;
  circuit: CircuitData;
  library: Record<string, ComponentDefinition>;
  assets: Record<string, AssetBinary>;
  createdAt?: string;
}

export interface ImportedProject {
  manifest: ProjectManifest;
  circuit: CircuitData;
  components: ComponentDefinition[];
  assets: AssetBinary[];
}

function sanitizeFileSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.{1,2}$/, '_');
}

/**
 * Exports a self-contained .csp ZIP archive containing:
 * - manifest.json (versioned)
 * - circuit.json (instances + wires)
 * - components/<id>.json (every component definition used in the circuit)
 * - assets/<assetId>.<ext> (every binary 3D model used by those components)
 * - sketches/<instanceId>.ino and sketches/<instanceId>/<companion filename>
 *
 * Because every used component and asset is bundled, the project opens cleanly
 * on another computer even with an empty component library.
 */
export async function exportProjectToCsp(
  input: ExportProjectInput
): Promise<Uint8Array> {
  const zip = new JSZip();
  const now = new Date().toISOString();
  const encoder = new TextEncoder();
  let totalBytes = 0;

  // Keep projects with many source tabs within the same limits used on open.
  function addFile(name: string, content: string | Uint8Array) {
    totalBytes += typeof content === 'string' ? encoder.encode(content).length : content.byteLength;
    if (totalBytes > MAX_UNCOMPRESSED_ZIP_BYTES) {
      throw new Error(`Cannot save project: contents exceed ${formatBytes(MAX_UNCOMPRESSED_ZIP_BYTES)}.`);
    }
    zip.file(name, content);
  }

  // Collect all unique component definitions referenced by circuit instances
  const usedComponentIds = Array.from(
    new Set(input.circuit.instances.map((inst) => inst.componentId))
  );

  const assetFiles: string[] = [];
  const bundledAssetIds = new Set<string>();

  for (const compId of usedComponentIds) {
    const def = input.library[compId];
    if (!def) {
      throw new Error(
        `Cannot save project: component definition "${compId}" is missing from library.`
      );
    }

    const clonedDef: ComponentDefinition = {
      ...def,
      symbol2D: { ...def.symbol2D },
      model3D: { ...def.model3D },
    };

    if (clonedDef.symbol2D.svgContent) {
      clonedDef.symbol2D.svgContent = validateAndSanitizeSvg(
        clonedDef.symbol2D.svgContent
      );
    }

    // Bundle binary 3D asset if this component uses a custom mesh
    if (clonedDef.model3D.kind === 'mesh' && clonedDef.model3D.assetId) {
      const asset = input.assets[clonedDef.model3D.assetId];
      if (!asset) {
        throw new Error(
          `Cannot save project: binary asset "${clonedDef.model3D.assetId}" for component "${def.name}" is missing.`
        );
      }

      const ext =
        clonedDef.model3D.format || getFileExtension(asset.fileName) || 'bin';
      const safeAssetSegment = sanitizeFileSegment(asset.id);
      const assetPath = `assets/${safeAssetSegment}.${ext}`;
      clonedDef.model3D.fileName = assetPath;

      if (asset.companionFiles && Object.keys(asset.companionFiles).length > 0) {
        const companionMap: Record<string, string> = {};
        for (const [relUri, companionBytes] of Object.entries(asset.companionFiles)) {
          const normalizedUri = validateCompanionFile(relUri, companionBytes.byteLength);
          const compAssetPath = `assets/${safeAssetSegment}_res/${normalizedUri}`;
          companionMap[normalizedUri] = compAssetPath;
          if (!bundledAssetIds.has(asset.id)) {
            assetFiles.push(compAssetPath);
            addFile(compAssetPath, companionBytes);
          }
        }
        clonedDef.model3D.companionFiles = companionMap;
      }

      if (!bundledAssetIds.has(asset.id)) {
        bundledAssetIds.add(asset.id);
        assetFiles.push(assetPath);
        addFile(assetPath, asset.data);
      }
    }

    const compPath = `components/${sanitizeFileSegment(compId)}.json`;
    addFile(compPath, JSON.stringify(clonedDef, null, 2));
  }

  const manifest: ProjectManifest = {
    format: 'circuit-studio-project',
    schemaVersion: '1.0.0',
    projectId: input.projectId,
    name: input.projectName.trim() || 'Untitled Circuit',
    createdAt: input.createdAt ?? now,
    updatedAt: now,
    appVersion: '0.1.0',
    componentIds: usedComponentIds,
    assetFiles,
  };

  ProjectManifestSchema.parse(manifest);
  CircuitDataSchema.parse(input.circuit);

  // circuit.json is authoritative; the readable copies keep the original .ino layout.
  for (const inst of input.circuit.instances) {
    const id = sanitizeFileSegment(inst.id);
    if (inst.properties?.firmwareHex) {
      addFile(`firmware/${id}.hex`, inst.properties.firmwareHex);
    }
    if (inst.properties?.sketchCode !== undefined) {
      addFile(`sketches/${id}.ino`, inst.properties.sketchCode);
    }
    for (const file of inst.properties?.sketchFiles ?? []) {
      addFile(`sketches/${id}/${file.name}`, file.text);
    }
  }

  addFile('manifest.json', JSON.stringify(manifest, null, 2));
  addFile('circuit.json', JSON.stringify(input.circuit, null, 2));
  if (Object.keys(zip.files).length > MAX_ZIP_ENTRIES) {
    throw new Error(`Cannot save project: archive exceeds ${MAX_ZIP_ENTRIES} entries.`);
  }

  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  if (bytes.byteLength > MAX_CSP_FILE_BYTES) {
    throw new Error(`Cannot save project: archive exceeds ${formatBytes(MAX_CSP_FILE_BYTES)}.`);
  }
  return bytes;
}

/**
 * Loads and validates a .csp project archive, returning the manifest,
 * circuit data, bundled component definitions, and binary assets.
 */
export async function importProjectFromCsp(
  data: Uint8Array | ArrayBuffer
): Promise<ImportedProject> {
  const { entries } = await readSafeZip(data, MAX_CSP_FILE_BYTES, '.csp project file');

  // 1. Validate manifest.json
  const manifestBytes = entries.get('manifest.json');
  if (!manifestBytes) {
    throw new Error('Invalid .csp project: missing "manifest.json".');
  }
  let manifestJson: unknown;
  try {
    manifestJson = JSON.parse(decodeUtf8(manifestBytes));
  } catch (err) {
    throw new Error(
      `Invalid .csp project: "manifest.json" is not valid JSON (${err instanceof Error ? err.message : String(err)}).`
    );
  }
  const manifestParsed = ProjectManifestSchema.safeParse(manifestJson);
  if (!manifestParsed.success) {
    const issueSummary = manifestParsed.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid manifest.json: ${issueSummary}`);
  }
  const manifest = manifestParsed.data;

  // 2. Validate circuit.json
  const circuitBytes = entries.get('circuit.json');
  if (!circuitBytes) {
    throw new Error('Invalid .csp project: missing "circuit.json".');
  }
  let circuitJson: unknown;
  try {
    circuitJson = JSON.parse(decodeUtf8(circuitBytes));
  } catch (err) {
    throw new Error(
      `Invalid .csp project: "circuit.json" is not valid JSON (${err instanceof Error ? err.message : String(err)}).`
    );
  }
  const circuitParsed = CircuitDataSchema.safeParse(circuitJson);
  if (!circuitParsed.success) {
    const issueSummary = circuitParsed.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid circuit.json: ${issueSummary}`);
  }
  const circuit = circuitParsed.data;

  // 3. Load and validate all bundled components
  const components: ComponentDefinition[] = [];
  const componentMap = new Map<string, ComponentDefinition>();
  const assets: AssetBinary[] = [];
  const loadedAssetIds = new Set<string>();

  for (const [entryPath, entryBytes] of entries.entries()) {
    if (!entryPath.startsWith('components/') || !entryPath.endsWith('.json')) {
      continue;
    }

    let compJson: unknown;
    try {
      compJson = JSON.parse(decodeUtf8(entryBytes));
    } catch (err) {
      throw new Error(
        `Invalid component file "${entryPath}": ${err instanceof Error ? err.message : String(err)}`
      );
    }

    const compParsed = ComponentDefinitionSchema.safeParse(compJson);
    if (!compParsed.success) {
      const issueSummary = compParsed.error.issues
        .slice(0, 3)
        .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
        .join('; ');
      throw new Error(`Invalid component definition in "${entryPath}": ${issueSummary}`);
    }

    const def: ComponentDefinition = { ...compParsed.data };
    if (def.symbol2D.svgContent) {
      def.symbol2D = {
        ...def.symbol2D,
        svgContent: validateAndSanitizeSvg(def.symbol2D.svgContent),
      };
    }

    // Load referenced binary asset if mesh-based
    if (def.model3D.kind === 'mesh') {
      const assetPath = def.model3D.fileName;
      if (!assetPath) {
        throw new Error(
          `Invalid .csp project: mesh component "${def.name}" is missing model3D.fileName.`
        );
      }
      const assetBytes = entries.get(assetPath);
      if (!assetBytes) {
        throw new Error(
          `Invalid .csp project: missing bundled 3D asset "${assetPath}" for "${def.name}".`
        );
      }
      if (assetBytes.byteLength > MAX_MODEL_FILE_BYTES) {
        throw new Error(
          `Asset "${assetPath}" exceeds maximum size of ${formatBytes(MAX_MODEL_FILE_BYTES)}.`
        );
      }

      const assetId = def.model3D.assetId || `asset-${def.id}`;
      def.model3D = { ...def.model3D, assetId };

      if (!loadedAssetIds.has(assetId)) {
        loadedAssetIds.add(assetId);
        let companionFiles: Record<string, Uint8Array> | undefined;
        if (def.model3D.companionFiles && Object.keys(def.model3D.companionFiles).length > 0) {
          companionFiles = {};
          let bundleBytes = assetBytes.byteLength;
          for (const [relUri, zipPath] of Object.entries(def.model3D.companionFiles)) {
            const companionBytes = entries.get(zipPath);
            if (!companionBytes) {
              throw new Error(
                `Invalid .csp project: missing bundled companion file "${zipPath}" for "${def.name}".`
              );
            }
            const normalizedUri = validateCompanionFile(relUri, companionBytes.byteLength);
            bundleBytes += companionBytes.byteLength;
            if (bundleBytes > MAX_MODEL_BUNDLE_BYTES) {
              throw new Error(
                `Asset bundle for "${def.name}" exceeds maximum size of ${formatBytes(MAX_MODEL_BUNDLE_BYTES)}.`
              );
            }
            companionFiles[normalizedUri] = companionBytes;
          }
        }

        const ext = def.model3D.format ?? getFileExtension(assetPath);
        assets.push({
          id: assetId,
          fileName: assetPath.split('/').pop() ?? assetPath,
          mimeType: mimeTypeForModelFormat(ext),
          data: assetBytes,
          ...(companionFiles ? { companionFiles } : {}),
        });
      }
    }

    components.push(def);
    componentMap.set(def.id, def);
  }

  // 4. Verify every instance references a bundled component & hydrate any external firmware/<id>.hex
  for (const inst of circuit.instances) {
    if (!componentMap.has(inst.componentId)) {
      throw new Error(
        `Invalid .csp project: instance "${inst.label}" references missing component "${inst.componentId}".`
      );
    }
    if (!inst.properties?.firmwareHex) {
      const hexPath = `firmware/${sanitizeFileSegment(inst.id)}.hex`;
      const hexBytes = entries.get(hexPath);
      if (hexBytes) {
        inst.properties = {
          ...inst.properties,
          firmwareHex: decodeUtf8(hexBytes),
          firmwareFileName: inst.properties?.firmwareFileName ?? `${inst.label}.hex`,
        };
      }
    }
    if (inst.properties?.sketchCode === undefined) {
      const inoPath = `sketches/${sanitizeFileSegment(inst.id)}.ino`;
      const inoBytes = entries.get(inoPath);
      if (inoBytes) {
        if (inoBytes.byteLength > MAX_SKETCH_FILE_BYTES) {
          throw new Error(`Sketch "${inoPath}" exceeds ${formatBytes(MAX_SKETCH_FILE_BYTES)}.`);
        }
        inst.properties = {
          ...inst.properties,
          sketchCode: decodeUtf8(inoBytes),
          sketchFileName: inst.properties?.sketchFileName ?? `${inst.label}.ino`,
        };
      }
    }
  }

  return { manifest, circuit, components, assets };
}
