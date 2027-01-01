import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { importServoModel, MAX_RIG_JSON_BYTES } from '../formats/servoModel';
import { mimeTypeForModelFormat } from '../formats/zipSecurity';
import {
  ALLOWED_MODEL_EXTENSIONS, ComponentCategorySchema, ComponentDefinitionSchema, getFileExtension, PinTypeSchema,
} from '../schemas/validation';
import { clampServoAngle } from '../simulation/servo';
import { useCircuitStore } from '../store/useCircuitStore';
import type {
  AssetBinary, ComponentCategory, ComponentDefinition, ModelFormat, PinDefinition, PinType, Vec3,
} from '../types/circuit';
import { readFileAsUint8Array } from '../utils/download';
import { generateId } from '../utils/fragments';
import { generateDefaultSymbolSvg } from '../utils/geometry';
import {
  disposeObject3D, parseModelFromBytes, resolveGltfCompanions, validateCompanionFile, validateModelFile,
  type ParsedModelResult,
} from '../utils/modelLoader';
import { saveComponentCsc } from '../utils/projectFiles';
import { CubeIcon, FolderOpenIcon, ResetIcon, TrashIcon } from './Icons';
import { ModelPreview, type ServoPreview } from './ModelPreview';

const ZERO = { x: 0, y: 0, z: 0 };
const COMPANIONS = '.bin,.png,.jpg,.jpeg,.webp,.ktx2';
const AXES = ['x', 'y', 'z'] as const;

interface Source {
  name: string;
  format: ModelFormat;
  bytes: Uint8Array;
  companions: Record<string, Uint8Array>;
  missing: string[];
  model?: ParsedModelResult;
}

async function loadModel(files: File[], previous: Source | null): Promise<Source> {
  const models = files.filter((f) => ALLOWED_MODEL_EXTENSIONS.includes(getFileExtension(f.name) as ModelFormat));
  if (models.length > 1) throw new Error('Select only one model and its companion files.');
  const primary = models[0];
  let source: Source;
  if (primary) {
    const format = validateModelFile(primary.name, primary.size);
    source = { name: primary.name, format, bytes: await readFileAsUint8Array(primary), companions: {}, missing: [] };
  } else if (previous?.missing.length) {
    source = { ...previous, companions: { ...previous.companions } };
  } else {
    throw new Error('Choose a GLB, glTF, OBJ or STL model first.');
  }
  if (source.format === 'gltf') {
    for (const extra of files) {
      if (extra === primary) continue;
      const path = extra.webkitRelativePath?.split('/').slice(1).join('/') || extra.name;
      validateCompanionFile(path, extra.size);
      source.companions[path] = await readFileAsUint8Array(extra);
    }
    const { matched, missing } = resolveGltfCompanions(source.bytes, source.companions);
    source.companions = matched;
    source.missing = missing;
    if (missing.length) return source;
  }
  source.model = await parseModelFromBytes(source.format, source.bytes, source.companions);
  return source;
}

async function loadJoints(model: ParsedModelResult, name: string, files: File[]) {
  const json = files.filter((f) => getFileExtension(f.name) === 'json');
  const svg = files.filter((f) => getFileExtension(f.name) === 'svg');
  if (json.length !== 1 || svg.length > 1) throw new Error('Choose one joint JSON file and optionally one SVG symbol.');
  if (json[0].size > MAX_RIG_JSON_BYTES) throw new Error('Joint JSON must be at most 1 MB.');
  if (svg[0]?.size > 500_000) throw new Error('The SVG symbol must be at most 500 KB.');
  return importServoModel(model, name, await json[0].text(), await svg[0]?.text());
}

function FilePicker({ label, accept, disabled, onFiles }: {
  label: string; accept: string; disabled: boolean; onFiles: (files: File[]) => void;
}) {
  return <label className="btn secondary model-file">
    <FolderOpenIcon /> {label}
    <input type="file" multiple aria-label={label} accept={accept} disabled={disabled} onChange={(e) => {
      const files = Array.from(e.target.files ?? []);
      e.target.value = '';
      if (files.length) onFiles(files);
    }} />
  </label>;
}

export function ImportModelModal({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const session = useCircuitStore((s) => s.projectSession);
  const initialSession = useRef(session);
  const [source, setSource] = useState<Source | null>(null);
  const [motion, setMotion] = useState<{ files: string; binding?: ServoPreview } | null>(null);
  const [commands, setCommands] = useState(new Map<string, number>());
  const [name, setName] = useState('Custom Part');
  const [category, setCategory] = useState<ComponentCategory>('custom');
  const [maxVoltageV, setMaxVoltageV] = useState('5');
  const [maxCurrentMa, setMaxCurrentMa] = useState('100');
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState<Vec3>(ZERO);
  const [pins, setPins] = useState<PinDefinition[]>([]);
  const [placingPin, setPlacingPin] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const model = source?.model;
  const binding = motion?.binding;
  const authored = binding?.component;
  const rig = binding?.rig;
  const transform = authored?.model3D ?? { scale, rotation, offset: ZERO };
  const pads = authored?.pins ?? pins;
  const pose = rig?.joints.map((joint) => {
    const command = commands.get(joint.servoPin);
    return command === undefined ? null : { angleDeg: clampServoAngle(joint, command) };
  }) ?? [];
  const dimensions = authored?.dimensions ?? {
    width: Math.max(8, Number(((model?.size.x ?? 0) * scale).toFixed(1))),
    height: Math.max(4, Number(((model?.size.y ?? 0) * scale).toFixed(1))),
    depth: Math.max(8, Number(((model?.size.z ?? 0) * scale).toFixed(1))),
  };
  const canAdd = !!model && !busy && !!pads.length && (!motion || !!binding);
  const active = () => dialog.current?.open && useCircuitStore.getState().projectSession === initialSession.current;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector<HTMLInputElement>('input[type=file]')?.focus();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    if (initialSession.current !== session) onClose();
  }, [session, onClose]);
  useEffect(() => () => { if (model) disposeObject3D(model.object); }, [model]);

  async function selectFiles(files: File[]) {
    const metadata = files.filter((f) => ['json', 'svg'].includes(getFileExtension(f.name)));
    const mesh = files.filter((f) => !metadata.includes(f));
    setBusy('Checking model files…');
    setError('');
    setMotion(null);
    setCommands(new Map());
    try {
      let selected = model;
      let title = name;
      if (mesh.length) {
        if (!source?.missing.length) setSource(null);
        const next = await loadModel(mesh, source);
        if (!active()) {
          if (next.model) disposeObject3D(next.model.object);
          return;
        }
        setSource(next);
        selected = next.model;
        title = next.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 120) || 'Custom Part';
        setName(title);
        setPins([]);
        setRotation(ZERO);
        if (!selected) return;
        const { x, y, z } = selected.size;
        const longest = Math.max(x, y, z);
        setScale(longest < 2 ? Number((25 / longest).toFixed(2)) : longest > 200 ? 40 / longest : 1);
      }
      if (metadata.length) {
        if (!selected) throw new Error('Select a multipart GLB with the joint JSON file.');
        // An invalid replacement must never leave Add enabled for the previous rig.
        const files = metadata.map((f) => f.name).join(' + ');
        setMotion({ files });
        const binding = await loadJoints(selected, title, metadata);
        if (!active()) return;
        setMotion({ files, binding });
        setName(binding.component.name);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy('');
    }
  }

  function placePin(point: Vec3) {
    if (motion || busy) return;
    setPins((prev) => [...prev, {
      id: generateId('pin'), name: `P${prev.length + 1}`, type: 'digital',
      position2D: { x: point.x, y: point.z }, position3D: point,
    }]);
  }

  function editPin(id: string, patch: Partial<PinDefinition>) {
    setPins((prev) => prev.map((pin) => pin.id === id ? { ...pin, ...patch } : pin));
  }

  async function finish(save: boolean) {
    if (!source || !canAdd || !active()) return;
    setError('');
    const cleanName = name.trim() || 'Custom Part';
    const { format, bytes, companions } = source;
    const id = authored?.id ?? generateId('custom');
    const asset: AssetBinary = {
      id: authored?.model3D.assetId ?? `asset-${id}`, fileName: `model.${format}`,
      mimeType: mimeTypeForModelFormat(format), data: bytes,
      ...(Object.keys(companions).length ? { companionFiles: companions } : {}),
    };
    const def: ComponentDefinition = {
      schemaVersion: '1.0.0', id, category, isBuiltin: false, pins, dimensions,
      description: `Imported from ${source.name}`,
      electricalLimits: {
        maxVoltageV: maxVoltageV ? Number(maxVoltageV) : undefined,
        maxCurrentMa: maxCurrentMa ? Number(maxCurrentMa) : undefined,
      },
      model3D: { kind: 'mesh', format, fileName: asset.fileName, assetId: asset.id, scale, rotation, offset: ZERO },
      ...authored,
      name: cleanName,
      symbol2D: authored && !binding?.autoSymbol ? authored.symbol2D : {
        kind: 'svg', fileName: 'symbol.svg', svgContent: generateDefaultSymbolSvg(cleanName, dimensions.width, dimensions.depth),
      },
    };
    const checked = ComponentDefinitionSchema.safeParse(def);
    if (!checked.success) {
      const issue = checked.error.issues[0];
      setError(`${issue.path.join('.')}: ${issue.message}`);
      return;
    }
    try {
      let file;
      if (save) {
        setBusy('Saving component…');
        file = await saveComponentCsc(def, asset);
        if (!file || !active()) return;
      }
      const store = useCircuitStore.getState();
      store.registerComponent(def, asset);
      if (store.addInstance(def.id)) {
        store.setStatus({ type: 'success', text: `${file ? `Saved “${file}”. ` : ''}Added “${cleanName}” to the library and circuit.` });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy('');
    }
  }

  const pinName = (id: string) => pads.find((p) => p.id === id)?.name ?? id;
  return <dialog ref={dialog} className="modal-card model-import" aria-labelledby="model-title" onCancel={onClose}
    onKeyDown={(e) => e.stopPropagation()} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="modal-header">
      <h2 id="model-title"><CubeIcon size={17} /> Import 3D model</h2>
      <button className="icon-btn" onClick={onClose} aria-label="Close model import">✕</button>
    </div>
    <div className="modal-body">
      <div className="model-source">
        <FilePicker label="Choose model" accept={`.glb,.gltf,.obj,.stl,.json,.svg,${COMPANIONS}`} disabled={!!busy} onFiles={selectFiles} />
        <span>{source?.name ?? 'GLB, glTF with companion files, OBJ or STL'}</span>
        {source?.format === 'glb' && <FilePicker label={motion ? 'Replace joint JSON' : 'Attach joint JSON'}
          accept=".json,.svg" disabled={!!busy} onFiles={selectFiles} />}
        {motion && <>
          <span>{motion.files}</span>
          <button className="cad-icon-btn danger-hover" aria-label="Remove joint JSON" title="Remove joint JSON" disabled={!!busy}
            onClick={() => { setMotion(null); setError(''); }}><TrashIcon /></button>
        </>}
      </div>
      {!!source?.missing.length && <div className="model-source">
        <FilePicker label="Add companion files" accept={COMPANIONS} disabled={!!busy} onFiles={selectFiles} />
        <span>Missing: {source.missing.join(', ')}</span>
      </div>}
      {model && source?.format === 'gltf' && !!Object.keys(source.companions).length &&
        <p className="muted">Bundled: {Object.keys(source.companions).join(', ')}</p>}
      {busy && <span role="status">{busy}</span>}
      {error && <div className="error-box" role="alert">{error}</div>}
      <div className="model-import-grid">
        <div className="model-import-left">
          <div className="model-stage-wrapper">
            {model ? <ModelPreview object={binding?.preview ?? model.object} transform={transform} pins={pads}
              binding={binding} pose={pose} onPlacePin={placingPin && !motion ? placePin : undefined} /> :
              <div className="stage-placeholder">
                <CubeIcon size={36} />
                <strong>Choose a model to preview it here</strong>
                <span>For servo motion, select a multipart GLB and its joint JSON together. You can include a 2D SVG symbol.</span>
              </div>}
          </div>
          {model && <div className="stage-toolbar">
            {motion ? <span>Drag to orbit · Scroll to zoom</span> :
              <label><input type="checkbox" checked={placingPin} onChange={(e) => setPlacingPin(e.target.checked)} /> Click surface to place pins</label>}
            <span>{[dimensions.width, dimensions.depth, dimensions.height].map((n) => Number(n.toFixed(2))).join(' × ')} mm</span>
          </div>}
        </div>
        <div className="model-settings">
          <label className="form-row">Component name
            <input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </label>
          {rig ? <>
            <div className="model-joints-header">
              <h3>Servo joints ({rig.joints.length})</h3>
              <button className="btn small secondary" onClick={() => setCommands(new Map())}><ResetIcon /> Rest pose</button>
            </div>
            <p>Move a slider to preview the hinge. In the circuit, wire each signal to an Arduino servo output.</p>
            {rig.joints.map((joint, i) => {
              const { node, servoPin, minDeg, maxDeg } = joint;
              const angle = pose[i]?.angleDeg;
              return <label className="model-joint" key={node}>
                <strong>{node}</strong><span>{pinName(servoPin)} · {minDeg}–{maxDeg}°</span>
                <input type="range" aria-label={`Preview ${node}`} min={minDeg} max={maxDeg} step="any" value={angle ?? minDeg}
                  onChange={(e) => setCommands(new Map(commands).set(servoPin, Number(e.target.value)))} />
                <output>{angle === undefined && minDeg ? 'Rest' : `${Number((angle ?? 0).toFixed(1))}°`}</output>
              </label>;
            })}
            <h3>Connector ({pads.length} pins)</h3>
            <p>{pinName(rig.powerPin)}: 4.5–{Math.min(6, authored?.electricalLimits.maxVoltageV ?? 6)} V · {pinName(rig.groundPin)}: common ground</p>
            <div className="pin-chips">{pads.map((p) => <span key={p.id} className="pin-chip" title={p.id}>{p.name} <em>{p.type}</em></span>)}</div>
          </> : motion ? <p>Replace the joint file or remove it to place pins manually.</p> : <>
            <div className="form-row two-col">
              <label>Category<select value={category} onChange={(e) => setCategory(e.target.value as ComponentCategory)}>
                {ComponentCategorySchema.options.map((c) => <option key={c}>{c}</option>)}
              </select></label>
              <label>Scale<input type="number" step="any" min={0.001} max={10000} value={scale}
                onChange={(e) => setScale(Math.max(0.001, Number(e.target.value) || 1))} /></label>
            </div>
            <div className="form-row three-col">{AXES.map((axis) => <label key={axis}>Rot {axis.toUpperCase()} (°)
              <input type="number" step="15" value={rotation[axis]}
                onChange={(e) => setRotation({ ...rotation, [axis]: Number(e.target.value) || 0 })} />
            </label>)}</div>
            <div className="form-row two-col">
              <label>Max voltage (V)<input type="number" min={0} step="0.1" value={maxVoltageV} onChange={(e) => setMaxVoltageV(e.target.value)} /></label>
              <label>Max current (mA)<input type="number" min={0} value={maxCurrentMa} onChange={(e) => setMaxCurrentMa(e.target.value)} /></label>
            </div>
            <div className="model-joints-header">
              <h3>Pins ({pins.length})</h3>
              <button className="btn small secondary" disabled={!model || !!busy || pins.length >= 256}
                onClick={() => placePin({ x: pins.length * 5 - 5, y: 2, z: dimensions.depth / 2 })}>+ Add Pin</button>
            </div>
            {!pins.length && <p>Place at least one pin on the model or use Add Pin to make a connector.</p>}
            {pins.map((pin, i) => <div key={pin.id} className="pin-editor-row">
              <input aria-label={`Pin ${i + 1} name`} maxLength={64} value={pin.name} onChange={(e) => editPin(pin.id, { name: e.target.value })} />
              <select aria-label={`Pin ${i + 1} type`} value={pin.type} onChange={(e) => editPin(pin.id, { type: e.target.value as PinType })}>
                {PinTypeSchema.options.map((t) => <option key={t}>{t}</option>)}
              </select>
              <span>{AXES.map((a) => pin.position3D[a]).join(', ')}</span>
              <button className="cad-icon-btn danger-hover" onClick={() => setPins(pins.filter((p) => p !== pin))}
                aria-label={`Remove pin ${i + 1}`} title="Remove pin"><TrashIcon /></button>
            </div>)}
          </>}
        </div>
      </div>
    </div>
    <div className="modal-footer">
      <button className="btn secondary" onClick={onClose}>Cancel</button>
      <button className="btn secondary" disabled={!canAdd} onClick={() => finish(true)}>Save .csc &amp; Place</button>
      <button className="btn primary" disabled={!canAdd} onClick={() => finish(false)}>Add &amp; Place</button>
    </div>
  </dialog>;
}
