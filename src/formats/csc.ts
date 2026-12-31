import JSZip from 'jszip';
import type { AssetBinary, ComponentDefinition, ModelFormat } from '../types/circuit';
import {
  ALLOWED_MODEL_EXTENSIONS,
  ComponentDefinitionSchema,
  MAX_CSC_FILE_BYTES,
  MAX_MODEL_BUNDLE_BYTES,
  MAX_MODEL_FILE_BYTES,
  formatBytes,
  getFileExtension,
  validateAndSanitizeSvg,
} from '../schemas/validation';
import { generateDefaultSymbolSvg } from '../utils/geometry';
import { validateCompanionFile } from '../utils/modelLoader';
import { decodeUtf8, mimeTypeForModelFormat, readSafeZip } from './zipSecurity';

export interface ImportedCscComponent {
  component: ComponentDefinition;
  asset?: AssetBinary;
}

/**
 * Packages a ComponentDefinition (plus optional 3D mesh binary) into a .csc ZIP archive.
 */
export async function exportComponentToCsc(
  component: ComponentDefinition,
  asset?: AssetBinary
): Promise<Uint8Array> {
  const zip = new JSZip();

  const svgMarkup =
    component.symbol2D.svgContent && component.symbol2D.svgContent.trim().length > 0
      ? validateAndSanitizeSvg(component.symbol2D.svgContent)
      : generateDefaultSymbolSvg(
          component.name,
          component.dimensions.width,
          component.dimensions.depth
        );

  const symbolFileName = 'symbol.svg';
  zip.file(symbolFileName, svgMarkup);

  let modelFileName: string | undefined = component.model3D.fileName;
  let packagedCompanions: Record<string, string> | undefined;
  if (component.model3D.kind === 'mesh') {
    if (!asset) {
      throw new Error(
        `Cannot export component "${component.name}": missing 3D model binary asset.`
      );
    }
    const ext = component.model3D.format ?? getFileExtension(asset.fileName);
    if (!ALLOWED_MODEL_EXTENSIONS.includes(ext as ModelFormat)) {
      throw new Error(`Unsupported 3D model format ".${ext}".`);
    }
    modelFileName = `model.${ext}`;
    zip.file(modelFileName, asset.data);

    if (asset.companionFiles && Object.keys(asset.companionFiles).length > 0) {
      packagedCompanions = {};
      for (const [relUri, companionBytes] of Object.entries(asset.companionFiles)) {
        const normalizedUri = validateCompanionFile(relUri, companionBytes.byteLength);
        const zipPath = `resources/${normalizedUri}`;
        packagedCompanions[normalizedUri] = zipPath;
        zip.file(zipPath, companionBytes);
      }
    }
  }

  const packagedDef: ComponentDefinition = {
    ...component,
    isBuiltin: false,
    symbol2D: {
      ...component.symbol2D,
      fileName: symbolFileName,
      svgContent: svgMarkup,
    },
    model3D: {
      ...component.model3D,
      fileName: modelFileName,
      ...(packagedCompanions ? { companionFiles: packagedCompanions } : {}),
    },
  };

  // Validate before writing
  ComponentDefinitionSchema.parse(packagedDef);

  zip.file('component.json', JSON.stringify(packagedDef, null, 2));

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/**
 * Validates and imports a .csc component archive.
 * Rejects unsafe ZIP paths, oversized files, invalid schemas, and unsafe SVGs.
 */
export async function importComponentFromCsc(
  data: Uint8Array | ArrayBuffer
): Promise<ImportedCscComponent> {
  const { entries } = await readSafeZip(data, MAX_CSC_FILE_BYTES, '.csc component package');

  const componentJsonBytes = entries.get('component.json');
  if (!componentJsonBytes) {
    throw new Error('Invalid .csc package: missing required "component.json".');
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(decodeUtf8(componentJsonBytes));
  } catch (err) {
    throw new Error(
      `Invalid .csc package: "component.json" is not valid JSON (${err instanceof Error ? err.message : String(err)}).`
    );
  }

  const parsed = ComponentDefinitionSchema.safeParse(rawJson);
  if (!parsed.success) {
    const issueSummary = parsed.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid component.json schema: ${issueSummary}`);
  }

  const def: ComponentDefinition = { ...parsed.data, isBuiltin: false };

  // Validate 2D symbol
  const symbolFile = def.symbol2D.fileName ?? 'symbol.svg';
  const symbolBytes = entries.get(symbolFile);
  let svgContent: string | undefined;
  if (symbolBytes) {
    svgContent = validateAndSanitizeSvg(decodeUtf8(symbolBytes));
  } else if (def.symbol2D.svgContent) {
    svgContent = validateAndSanitizeSvg(def.symbol2D.svgContent);
  } else if (def.symbol2D.kind === 'svg') {
    throw new Error(`Invalid .csc package: missing 2D symbol file "${symbolFile}".`);
  }

  def.symbol2D = {
    ...def.symbol2D,
    svgContent,
  };

  // Validate 3D model if mesh-based
  let asset: AssetBinary | undefined;
  if (def.model3D.kind === 'mesh') {
    const modelFile = def.model3D.fileName;
    if (!modelFile) {
      throw new Error('Invalid .csc package: mesh component must specify model3D.fileName.');
    }
    const modelBytes = entries.get(modelFile);
    if (!modelBytes) {
      throw new Error(`Invalid .csc package: missing 3D model file "${modelFile}".`);
    }
    if (modelBytes.byteLength > MAX_MODEL_FILE_BYTES) {
      throw new Error(
        `3D model "${modelFile}" is too large (${formatBytes(modelBytes.byteLength)}). Maximum allowed is ${formatBytes(MAX_MODEL_FILE_BYTES)}.`
      );
    }

    const ext = (def.model3D.format ?? getFileExtension(modelFile)).toLowerCase();
    if (!ALLOWED_MODEL_EXTENSIONS.includes(ext as ModelFormat)) {
      throw new Error(
        `Unsupported 3D model format ".${ext}". Allowed: ${ALLOWED_MODEL_EXTENSIONS.join(', ')}.`
      );
    }

    const assetId = def.model3D.assetId || `asset-${def.id}`;
    let companionFiles: Record<string, Uint8Array> | undefined;
    if (def.model3D.companionFiles && Object.keys(def.model3D.companionFiles).length > 0) {
      companionFiles = {};
      let bundleBytes = modelBytes.byteLength;
      for (const [relUri, zipPath] of Object.entries(def.model3D.companionFiles)) {
        const companionBytes = entries.get(zipPath);
        if (!companionBytes) {
          throw new Error(
            `Invalid .csc package: missing companion file "${zipPath}" for "${relUri}".`
          );
        }
        const normalizedUri = validateCompanionFile(relUri, companionBytes.byteLength);
        bundleBytes += companionBytes.byteLength;
        if (bundleBytes > MAX_MODEL_BUNDLE_BYTES) {
          throw new Error(
            `3D model bundle exceeds maximum size of ${formatBytes(MAX_MODEL_BUNDLE_BYTES)}.`
          );
        }
        companionFiles[normalizedUri] = companionBytes;
      }
    }

    asset = {
      id: assetId,
      fileName: modelFile,
      mimeType: mimeTypeForModelFormat(ext),
      data: modelBytes,
      ...(companionFiles ? { companionFiles } : {}),
    };
    def.model3D = {
      ...def.model3D,
      format: ext as ModelFormat,
      assetId,
    };
  }

  return { component: def, asset };
}
