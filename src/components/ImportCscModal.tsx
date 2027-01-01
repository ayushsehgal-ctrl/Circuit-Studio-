import { useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { importComponentFromCsc } from '../formats/csc';
import type { ImportedCscComponent } from '../formats/csc';
import { useCircuitStore } from '../store/useCircuitStore';
import { readFileAsUint8Array } from '../utils/download';
import { mergeLibrary } from '../utils/fragments';
import { BuiltinMesh3D, CustomMesh3D, PackageBody } from './BuiltinModels3D';

export function ImportCscModal({ onClose }: { onClose: () => void }) {
  const registerComponent = useCircuitStore((s) => s.registerComponent);
  const addInstance = useCircuitStore((s) => s.addInstance);
  const setStatus = useCircuitStore((s) => s.setStatus);

  const [fileName, setFileName] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<ImportedCscComponent | null>(null);

  async function loadCscBytes(name: string, bytes: Uint8Array) {
    setFileName(name);
    setError(null);
    setPreview(null);
    setLoading(true);
    try {
      const imported = await importComponentFromCsc(bytes);
      setPreview(imported);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function handleNativePickCsc() {
    if (!window.electronAPI) return;
    try {
      const file = await window.electronAPI.openCscDialog();
      if (!file) return;
      await loadCscBytes(file.name, file.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const bytes = await readFileAsUint8Array(file);
    await loadCscBytes(file.name, bytes);
  }

  function handleAdd(placeImmediately: boolean) {
    if (!preview) return;
    const merged = mergeLibrary(useCircuitStore.getState(), {
      components: [preview.component], assets: preview.asset ? [preview.asset] : [],
    });
    const part = merged.library[merged.componentIds.get(preview.component.id)!];
    registerComponent(part, part.model3D.assetId ? merged.assets[part.model3D.assetId] : undefined);
    if (placeImmediately) {
      addInstance(part.id);
    }
    setStatus({
      type: 'success',
      text: `Imported "${preview.component.name}" into library.`,
    });
    onClose();
  }

  const svgUri = preview?.component.symbol2D.svgContent
    ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview.component.symbol2D.svgContent)}`
    : null;
  const rig = preview?.component.model3D.servoRig ? preview.component.dimensions : null;
  const distance = rig ? Math.max(rig.width * 0.6, (rig.height + rig.depth * 0.5) * 1.7) : 0;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-md" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Import Component (.csc)</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="modal-body">
          {window.electronAPI ? (
            <button
              type="button"
              className="file-dropzone"
              onClick={() => void handleNativePickCsc()}
            >
              <span>
                {fileName ? `Selected: ${fileName}` : 'Choose a .csc component package…'}
              </span>
            </button>
          ) : (
            <label className="file-dropzone">
              <input
                type="file"
                accept=".csc,.zip"
                onChange={handleFileChange}
              />
              <span>
                {fileName ? `Selected: ${fileName}` : 'Choose a .csc component package…'}
              </span>
            </label>
          )}

          {loading && <div className="alert info">Validating .csc archive…</div>}
          {error && <div className="alert error">{error}</div>}

          {preview && (
            <div className="csc-preview">
              <div className="csc-preview-visuals">
                <div className="preview-box">
                  <div className="preview-label">2D Symbol</div>
                  {svgUri ? (
                    <img
                      src={svgUri}
                      alt={preview.component.name}
                      className="preview-svg-img"
                    />
                  ) : (
                    <div className="muted">No SVG symbol</div>
                  )}
                </div>

                <div className="preview-box">
                  <div className="preview-label">3D Model</div>
                  <div className="preview-3d-canvas">
                    <Canvas camera={{ position: rig
                      ? [distance * 0.15, rig.height / 2 + distance * 0.3, distance]
                      : [40, 35, 45], fov: 40 }}>
                      <color attach="background" args={['#0b1120']} />
                      <ambientLight intensity={0.8} />
                      <directionalLight position={[40, 60, 40]} intensity={1.1} />
                      <OrbitControls enablePan={false} target={[0, (rig?.height ?? 0) / 2, 0]} />
                      {preview.component.model3D.kind === 'builtin' &&
                      preview.component.model3D.builtinType ? (
                        <BuiltinMesh3D type={preview.component.model3D.builtinType} />
                      ) : preview.component.model3D.kind === 'builtin' ? (
                        <PackageBody dimensions={preview.component.dimensions} />
                      ) : (
                        <CustomMesh3D
                          model3D={preview.component.model3D}
                          asset={preview.asset}
                        />
                      )}
                    </Canvas>
                  </div>
                </div>
              </div>

              <div className="csc-meta">
                <h3>{preview.component.name}</h3>
                <p className="muted">
                  Category: <strong>{preview.component.category}</strong> · Dimensions:{' '}
                  {preview.component.dimensions.width} × {preview.component.dimensions.depth} ×{' '}
                  {preview.component.dimensions.height} mm · Pins:{' '}
                  <strong>{preview.component.pins.length}</strong>
                </p>
                {preview.component.electricalLimits.maxVoltageV !== undefined && (
                  <p className="muted">
                    Max Voltage: {preview.component.electricalLimits.maxVoltageV}V
                    {preview.component.electricalLimits.maxCurrentMa !== undefined
                      ? ` · Max Current: ${preview.component.electricalLimits.maxCurrentMa} mA`
                      : ''}
                  </p>
                )}
                <div className="pin-chips">
                  {preview.component.pins.map((p) => (
                    <span key={p.id} className="pin-chip">
                      {p.name} <em>({p.type})</em>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn secondary"
            disabled={!preview}
            onClick={() => handleAdd(false)}
          >
            Add to Library
          </button>
          <button
            className="btn primary"
            disabled={!preview}
            onClick={() => handleAdd(true)}
          >
            Add &amp; Place
          </button>
        </div>
      </div>
    </div>
  );
}
