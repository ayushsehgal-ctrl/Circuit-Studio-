import { useEffect, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { Grid, Html, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { exportComponentToCsc } from '../formats/csc';
import { useCircuitStore } from '../store/useCircuitStore';
import type {
  AssetBinary,
  ComponentCategory,
  ComponentDefinition,
  ModelFormat,
  PinDefinition,
  PinType,
  Vec3,
} from '../types/circuit';
import { downloadUint8Array, readFileAsUint8Array } from '../utils/download';
import { generateDefaultSymbolSvg } from '../utils/geometry';
import {
  disposeObject3D,
  inspectGltfDependencies,
  parseModelFromBytes,
  resolveGltfCompanions,
  validateCompanionFile,
  validateModelFile,
} from '../utils/modelLoader';
import { ALLOWED_MODEL_EXTENSIONS, getFileExtension } from '../schemas/validation';
import { mimeTypeForModelFormat } from '../formats/zipSecurity';

const DEG_TO_RAD = Math.PI / 180;

const PIN_TYPES: PinType[] = [
  'digital',
  'power',
  'ground',
  'analog',
  'pwm',
  'passive',
  'communication',
];

const CATEGORIES: ComponentCategory[] = [
  'custom',
  'sensor',
  'actuator',
  'microcontroller',
  'passive',
  'indicator',
];

function PreviewModelStage({
  object,
  scale,
  rotation,
  pins,
  placingPin,
  onPlacePin,
}: {
  object: THREE.Group;
  scale: number;
  rotation: Vec3;
  pins: PinDefinition[];
  placingPin: boolean;
  onPlacePin: (point: Vec3) => void;
}) {
  return (
    <>
      <color attach="background" args={['#0b1120']} />
      <ambientLight intensity={0.85} />
      <directionalLight position={[60, 90, 60]} intensity={1.2} />
      <directionalLight position={[-50, 40, -60]} intensity={0.45} />
      <OrbitControls makeDefault />
      <Grid args={[120, 120]} cellSize={5} sectionSize={20} cellColor="#1e293b" sectionColor="#334155" />

      <group
        scale={[scale, scale, scale]}
        rotation={[
          rotation.x * DEG_TO_RAD,
          rotation.y * DEG_TO_RAD,
          rotation.z * DEG_TO_RAD,
        ]}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          if (!placingPin) return;
          e.stopPropagation();
          onPlacePin({
            x: Number(e.point.x.toFixed(1)),
            y: Number(e.point.y.toFixed(1)),
            z: Number(e.point.z.toFixed(1)),
          });
        }}
      >
        <primitive object={object} />
      </group>

      {pins.map((pin) => (
        <group
          key={pin.id}
          position={[pin.position3D.x, pin.position3D.y, pin.position3D.z]}
        >
          <mesh>
            <sphereGeometry args={[1.6, 14, 14]} />
            <meshStandardMaterial color="#facc15" emissive="#f59e0b" emissiveIntensity={0.5} />
          </mesh>
          <Html position={[0, 3, 0]} center style={{ pointerEvents: 'none' }}>
            <div className="pin-tooltip-3d">{pin.name}</div>
          </Html>
        </group>
      ))}
    </>
  );
}

export function ImportModelModal({ onClose }: { onClose: () => void }) {
  const registerComponent = useCircuitStore((s) => s.registerComponent);
  const addInstance = useCircuitStore((s) => s.addInstance);
  const setStatus = useCircuitStore((s) => s.setStatus);

  const [fileName, setFileName] = useState('');
  const [format, setFormat] = useState<ModelFormat | null>(null);
  const [rawBytes, setRawBytes] = useState<Uint8Array | null>(null);
  const [companionFiles, setCompanionFiles] = useState<Record<string, Uint8Array>>({});
  const [requiredCompanions, setRequiredCompanions] = useState<string[]>([]);
  const [missingCompanions, setMissingCompanions] = useState<string[]>([]);
  const [parsedObj, setParsedObj] = useState<THREE.Group | null>(null);
  const [rawSize, setRawSize] = useState<Vec3>({ x: 20, y: 15, z: 20 });

  const [name, setName] = useState('Custom Part');
  const [category, setCategory] = useState<ComponentCategory>('custom');
  const [maxVoltageV, setMaxVoltageV] = useState('5');
  const [maxCurrentMa, setMaxCurrentMa] = useState('100');
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState<Vec3>({ x: 0, y: 0, z: 0 });
  const [pins, setPins] = useState<PinDefinition[]>([]);
  const [placingPin, setPlacingPin] = useState(true);

  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    return () => {
      if (parsedObj) disposeObject3D(parsedObj);
    };
  }, [parsedObj]);

  async function parseAndApplyModel(
    detectedFormat: ModelFormat,
    modelName: string,
    bytes: Uint8Array,
    companions: Record<string, Uint8Array>
  ) {
    const parsed = await parseModelFromBytes(detectedFormat, bytes, companions);
    if (parsedObj) disposeObject3D(parsedObj);
    setParsedObj(parsed.object);
    setRawBytes(bytes);
    setFormat(detectedFormat);
    setRawSize(parsed.size);

    const maxDim = Math.max(parsed.size.x, parsed.size.y, parsed.size.z);
    const suggestedScale =
      maxDim < 2
        ? Number((25 / maxDim).toFixed(2))
        : maxDim > 200
          ? Number((40 / maxDim).toFixed(3))
          : 1;
    setScale(suggestedScale);

    const baseName = modelName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
    setName(baseName || 'Custom Part');
    setPins([]);
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (fileList.length === 0) return;

    setError(null);
    setLoading(true);

    try {
      // Find the primary 3D model file among the selected files
      const modelFiles = fileList.filter((f) =>
        (ALLOWED_MODEL_EXTENSIONS as readonly string[]).includes(
          getFileExtension(f.name)
        )
      );

      if (modelFiles.length === 0) {
        validateModelFile(fileList[0].name, fileList[0].size);
        return;
      }
      if (modelFiles.length > 1) {
        throw new Error(
          'Please select only one 3D model file (along with its optional .bin and texture files).'
        );
      }

      const primaryFile = modelFiles[0];
      const detectedFormat = validateModelFile(primaryFile.name, primaryFile.size);
      setFileName(primaryFile.name);

      const bytes = await readFileAsUint8Array(primaryFile);

      if (detectedFormat === 'gltf') {
        const { requiredUris } = inspectGltfDependencies(bytes);
        setRequiredCompanions(requiredUris);

        // Read any companion files selected alongside the .gltf
        const extraFiles = fileList.filter((f) => f !== primaryFile);
        const provided: Record<string, Uint8Array> = {};
        for (const extra of extraFiles) {
          const relName =
            extra.webkitRelativePath && extra.webkitRelativePath.includes('/')
              ? extra.webkitRelativePath.split('/').slice(1).join('/')
              : extra.name;
          validateCompanionFile(relName, extra.size);
          provided[relName] = await readFileAsUint8Array(extra);
        }

        const resolved = resolveGltfCompanions(bytes, provided);
        setRawBytes(bytes);
        setFormat('gltf');
        setCompanionFiles(resolved.matched);
        setMissingCompanions(resolved.missing);

        if (resolved.missing.length > 0) {
          if (parsedObj) disposeObject3D(parsedObj);
          setParsedObj(null);
          return;
        }

        await parseAndApplyModel('gltf', primaryFile.name, bytes, resolved.matched);
      } else {
        setRequiredCompanions([]);
        setMissingCompanions([]);
        setCompanionFiles({});
        await parseAndApplyModel(detectedFormat, primaryFile.name, bytes, {});
      }
    } catch (err) {
      setParsedObj(null);
      setRawBytes(null);
      setFormat(null);
      setCompanionFiles({});
      setRequiredCompanions([]);
      setMissingCompanions([]);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function handleAddCompanions(e: React.ChangeEvent<HTMLInputElement>) {
    const fileList = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (fileList.length === 0 || !rawBytes || format !== 'gltf') return;

    setError(null);
    setLoading(true);
    try {
      const merged: Record<string, Uint8Array> = { ...companionFiles };
      for (const extra of fileList) {
        validateCompanionFile(extra.name, extra.size);
        merged[extra.name] = await readFileAsUint8Array(extra);
      }

      const resolved = resolveGltfCompanions(rawBytes, merged);
      setCompanionFiles(resolved.matched);
      setMissingCompanions(resolved.missing);

      if (resolved.missing.length === 0) {
        await parseAndApplyModel('gltf', fileName, rawBytes, resolved.matched);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  function handlePlacePin(pt: Vec3) {
    const idx = pins.length + 1;
    const newPin: PinDefinition = {
      id: `pin-${idx}-${Date.now().toString(36)}`,
      name: `P${idx}`,
      type: 'digital',
      position2D: { x: pt.x, y: pt.z },
      position3D: pt,
    };
    setPins((prev) => [...prev, newPin]);
  }

  function addManualPin() {
    const idx = pins.length + 1;
    const x = Number(((idx - 1) * 5 - 5).toFixed(1));
    handlePlacePin({ x, y: 2, z: Number(((rawSize.z * scale) / 2).toFixed(1)) });
  }

  function updatePin(pinId: string, patch: Partial<PinDefinition>) {
    setPins((prev) =>
      prev.map((p) => {
        if (p.id !== pinId) return p;
        const next = { ...p, ...patch };
        if (patch.position3D) {
          next.position2D = { x: patch.position3D.x, y: patch.position3D.z };
        }
        return next;
      })
    );
  }

  function removePin(pinId: string) {
    setPins((prev) => prev.filter((p) => p.id !== pinId));
  }

  function buildComponentAndAsset(): {
    def: ComponentDefinition;
    asset: AssetBinary;
  } {
    if (!rawBytes || !format) {
      throw new Error('Please choose a valid 3D model first.');
    }
    const cleanName = name.trim() || 'Custom Part';
    const compId = `custom-${cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const assetId = `asset-${compId}`;

    const width = Math.max(8, Number((rawSize.x * scale).toFixed(1)));
    const height = Math.max(4, Number((rawSize.y * scale).toFixed(1)));
    const depth = Math.max(8, Number((rawSize.z * scale).toFixed(1)));

    const hasCompanions = Object.keys(companionFiles).length > 0;
    const asset: AssetBinary = {
      id: assetId,
      fileName: `model.${format}`,
      mimeType: mimeTypeForModelFormat(format),
      data: rawBytes,
      ...(hasCompanions ? { companionFiles } : {}),
    };

    const def: ComponentDefinition = {
      schemaVersion: '1.0.0',
      id: compId,
      name: cleanName,
      category,
      description: `Imported from ${fileName}`,
      dimensions: { width, height, depth },
      electricalLimits: {
        maxVoltageV: maxVoltageV ? Number(maxVoltageV) : undefined,
        maxCurrentMa: maxCurrentMa ? Number(maxCurrentMa) : undefined,
      },
      pins,
      symbol2D: {
        kind: 'svg',
        fileName: 'symbol.svg',
        svgContent: generateDefaultSymbolSvg(cleanName, width, depth),
      },
      model3D: {
        kind: 'mesh',
        format,
        fileName: `model.${format}`,
        assetId,
        scale,
        rotation,
        offset: { x: 0, y: 0, z: 0 },
      },
      isBuiltin: false,
    };

    return { def, asset };
  }

  async function handleFinish(downloadCsc: boolean, placeImmediately: boolean) {
    setError(null);
    if (pins.length === 0) {
      setError('Add at least one pin (click on the 3D model or click "+ Add Pin") so the part can be wired.');
      return;
    }

    try {
      const { def, asset } = buildComponentAndAsset();
      if (downloadCsc) {
        const cscBytes = await exportComponentToCsc(def, asset);
        const safeFile = `${def.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.csc`;
        downloadUint8Array(cscBytes, safeFile);
      }
      registerComponent(def, asset);
      if (placeImmediately) {
        addInstance(def.id);
      }
      setStatus({
        type: 'success',
        text: downloadCsc
          ? `Saved "${def.name}.csc" and added to library.`
          : `Added custom 3D component "${def.name}" to library.`,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-lg" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Import 3D Model → .csc Component</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="modal-body model-import-grid">
          {/* Left: 3D Preview & Click-to-Place Pins */}
          <div className="model-import-left">
            <label className="file-dropzone">
              <input
                type="file"
                multiple
                accept=".glb,.gltf,.obj,.stl,.bin,.png,.jpg,.jpeg,.webp,.ktx2"
                onChange={handleFileChange}
              />
              <span>
                {fileName
                  ? `Model: ${fileName} (${format?.toUpperCase() ?? '?'})`
                  : 'Choose .GLB, .OBJ, .STL, or multi-file .GLTF + .bin/textures…'}
              </span>
            </label>

            {missingCompanions.length > 0 && (
              <div className="alert info companion-prompt">
                <div>
                  <strong>Missing .gltf companion file(s):</strong>{' '}
                  {missingCompanions.join(', ')}
                </div>
                <label className="btn small primary companion-btn">
                  <input
                    type="file"
                    multiple
                    accept=".bin,.png,.jpg,.jpeg,.webp,.ktx2"
                    style={{ display: 'none' }}
                    onChange={handleAddCompanions}
                  />
                  Add .bin / Texture Files
                </label>
              </div>
            )}

            {requiredCompanions.length > 0 && missingCompanions.length === 0 && (
              <div className="alert info">
                Bundled {requiredCompanions.length} companion file(s):{' '}
                {requiredCompanions.join(', ')}
              </div>
            )}

            {loading && <div className="alert info">Loading and validating 3D mesh…</div>}
            {error && <div className="alert error">{error}</div>}

            <div className="model-stage-wrapper">
              {parsedObj ? (
                <Canvas camera={{ position: [45, 38, 52], fov: 42 }}>
                  <PreviewModelStage
                    object={parsedObj}
                    scale={scale}
                    rotation={rotation}
                    pins={pins}
                    placingPin={placingPin}
                    onPlacePin={handlePlacePin}
                  />
                </Canvas>
              ) : (
                <div className="stage-placeholder">
                  Select a 3D model to preview scale, orientation, and place pins directly on its surface.
                </div>
              )}
            </div>

            {parsedObj && (
              <div className="stage-toolbar">
                <label className="toggle-inline">
                  <input
                    type="checkbox"
                    checked={placingPin}
                    onChange={(e) => setPlacingPin(e.target.checked)}
                  />
                  <span>Click model surface to place pins</span>
                </label>
                <span className="muted">
                  Size: {(rawSize.x * scale).toFixed(1)} × {(rawSize.z * scale).toFixed(1)} ×{' '}
                  {(rawSize.y * scale).toFixed(1)} mm
                </span>
              </div>
            )}
          </div>

          {/* Right: Metadata, Scale/Orientation, Pin List */}
          <div className="model-import-right">
            <div className="form-section">
              <h3>Component Details</h3>
              <div className="form-row">
                <label>Name</label>
                <input value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="form-row two-col">
                <div>
                  <label>Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as ComponentCategory)}
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label>Scale</label>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    max="1000"
                    value={scale}
                    onChange={(e) => setScale(Math.max(0.01, Number(e.target.value) || 1))}
                  />
                </div>
              </div>

              <div className="form-row three-col">
                <div>
                  <label>Rot X (°)</label>
                  <input
                    type="number"
                    step="15"
                    value={rotation.x}
                    onChange={(e) =>
                      setRotation((r) => ({ ...r, x: Number(e.target.value) || 0 }))
                    }
                  />
                </div>
                <div>
                  <label>Rot Y (°)</label>
                  <input
                    type="number"
                    step="15"
                    value={rotation.y}
                    onChange={(e) =>
                      setRotation((r) => ({ ...r, y: Number(e.target.value) || 0 }))
                    }
                  />
                </div>
                <div>
                  <label>Rot Z (°)</label>
                  <input
                    type="number"
                    step="15"
                    value={rotation.z}
                    onChange={(e) =>
                      setRotation((r) => ({ ...r, z: Number(e.target.value) || 0 }))
                    }
                  />
                </div>
              </div>

              <div className="form-row two-col">
                <div>
                  <label>Max Voltage (V)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={maxVoltageV}
                    onChange={(e) => setMaxVoltageV(e.target.value)}
                  />
                </div>
                <div>
                  <label>Max Current (mA)</label>
                  <input
                    type="number"
                    step="1"
                    value={maxCurrentMa}
                    onChange={(e) => setMaxCurrentMa(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="form-section">
              <div className="section-header-row">
                <h3>Pins ({pins.length})</h3>
                <button
                  type="button"
                  className="btn small secondary"
                  disabled={!parsedObj}
                  onClick={addManualPin}
                >
                  + Add Pin
                </button>
              </div>
              {pins.length === 0 ? (
                <p className="muted">
                  Click anywhere on the 3D model to place pins, or click "+ Add Pin".
                </p>
              ) : (
                <div className="pin-editor-list">
                  {pins.map((pin) => (
                    <div key={pin.id} className="pin-editor-row">
                      <input
                        className="pin-name-input"
                        value={pin.name}
                        onChange={(e) => updatePin(pin.id, { name: e.target.value })}
                        title="Pin name"
                      />
                      <select
                        value={pin.type}
                        onChange={(e) =>
                          updatePin(pin.id, { type: e.target.value as PinType })
                        }
                      >
                        {PIN_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                      <span className="pin-coords">
                        ({pin.position3D.x}, {pin.position3D.y}, {pin.position3D.z})
                      </span>
                      <button
                        type="button"
                        className="icon-btn danger"
                        onClick={() => removePin(pin.id)}
                        title="Remove pin"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn secondary"
            disabled={!parsedObj}
            onClick={() => handleFinish(false, true)}
          >
            Add &amp; Place
          </button>
          <button
            className="btn primary"
            disabled={!parsedObj}
            onClick={() => handleFinish(true, true)}
          >
            Save .csc &amp; Add to Library
          </button>
        </div>
      </div>
    </div>
  );
}
