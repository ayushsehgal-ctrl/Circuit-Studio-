import { useLayoutEffect, useRef, useState } from 'react';
import { ComponentCategorySchema, PinTypeSchema } from '../schemas/validation';
import { useCircuitStore } from '../store/useCircuitStore';
import type { ComponentDefinition, PinDefinition, Vec2 } from '../types/circuit';
import type { PartPanel } from '../utils/commands';
import { defaultSymbol, newComponent, nextPin, pinFunction, ratings, readSymbol } from '../utils/componentEditor';
import { PIN_COLORS } from '../utils/drawing';
import { footprintFor } from '../pcb/board';
import { PinDiagram } from './PinDiagram';
import { NumericSetting } from './PartParameters';
import { StudioDialog } from './StudioDialog';
import './ComponentDialog.css';

const ratingKeys = Object.keys(ratings) as (keyof typeof ratings)[];
const message = (e: unknown) => e instanceof Error ? e.message : String(e);

function Datasheet({ def, error }: { def: ComponentDefinition; error: (message: string) => void }) {
  const { manufacturer, partNumber, datasheetUrl, electricalLimits, dimensions, model3D } = def;
  const specs = ratingKeys.filter((key) => electricalLimits[key] !== undefined);
  const footprint = model3D.builtinType !== 'breadboard' && def.pins.length ? footprintFor(def).name : null;
  return <section className="part-sheet">
    <div><h2>{def.name}</h2>
      <div className="studio-muted">{[manufacturer, partNumber, def.category].filter(Boolean).join(' · ')}</div></div>
    {def.description && <p>{def.description}</p>}
    <dl>
      <div><dt>Size · W × D × H</dt><dd>{dimensions.width} × {dimensions.depth} × {dimensions.height} mm</dd></div>
      {footprint && <div><dt>Default footprint</dt><dd>{footprint}</dd></div>}
      {specs.map((key) => <div key={key}><dt>{ratings[key]}</dt><dd>{electricalLimits[key]}</dd></div>)}
      {model3D.servoRig && <div><dt>Servo joints</dt><dd>{model3D.servoRig.joints.length}</dd></div>}
    </dl>
    {electricalLimits.notes && <p className="part-note">{electricalLimits.notes}</p>}
    {datasheetUrl && <a className="part-url" href={datasheetUrl} target="_blank" rel="noopener noreferrer" title={datasheetUrl}
      onClick={(e) => {
        if (!window.electronAPI) return;
        e.preventDefault();
        void window.electronAPI.openDatasheet(datasheetUrl).catch((err) => error(message(err)));
      }}>Publisher datasheet · {new URL(datasheetUrl).hostname} ↗</a>}
  </section>;
}

function PartFields({ def, patch, error }: {
  def: ComponentDefinition; patch: (patch: Partial<ComponentDefinition>) => void; error: (message: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const { dimensions, electricalLimits, model3D } = def;
  async function loadSymbol(file: File) {
    try {
      if (file.size > 2_000_000) throw new Error('Choose a smaller SVG file.');
      patch({ symbol2D: { kind: 'svg', svgContent: readSymbol(await file.text()) } });
      error('');
    } catch (e) { error(message(e)); }
  }
  return <>
    <section className="studio-fields">
      <label>Component name<input data-initial-focus maxLength={120} value={def.name} placeholder="e.g. Hall sensor"
        onChange={(e) => patch({ name: e.target.value })} /></label>
      <label>Category<select value={def.category} onChange={(e) => patch({ category: ComponentCategorySchema.parse(e.target.value) })}>
        {ComponentCategorySchema.options.map((key) => <option key={key}>{key}</option>)}</select></label>
      <label>Manufacturer<input maxLength={120} value={def.manufacturer ?? ''} onChange={(e) => patch({ manufacturer: e.target.value })} /></label>
      <label>Part number<input maxLength={120} value={def.partNumber ?? ''} onChange={(e) => patch({ partNumber: e.target.value })} /></label>
      <label className="studio-span">Description<textarea maxLength={1000} rows={2} value={def.description ?? ''}
        onChange={(e) => patch({ description: e.target.value })} /></label>
      <label className="studio-span">Datasheet URL<input type="url" maxLength={2048} placeholder="https://…" value={def.datasheetUrl ?? ''}
        onChange={(e) => patch({ datasheetUrl: e.target.value })} /></label>
    </section>
    <section className="part-section">
      <div className="studio-heading"><h4>Body & symbol</h4><span className="studio-muted">{model3D.builtinType || model3D.format?.toUpperCase() || '3D box'}</span></div>
      {model3D.builtinType ? <p className="studio-muted">The built-in model sets its dimensions, pin types and positions. Edit the labels and ratings for your variant.</p> : <>
        <div className="studio-fields thirds">
          {(['width', 'depth', 'height'] as const).map((axis) => <NumericSetting key={axis} label={`${axis[0].toUpperCase()}${axis.slice(1)} (mm)`}
            min={0.001} max={2000} value={dimensions[axis]} change={(v) => patch({ dimensions: { ...dimensions, [axis]: v } })} />)}
        </div>
        <div className="studio-line">
          <input ref={input} type="file" hidden accept=".svg,image/svg+xml" onChange={(e) => {
            const file = e.target.files?.[0]; e.target.value = ''; if (file) void loadSymbol(file);
          }} />
          <button className="btn small" onClick={() => input.current?.click()}>Import SVG…</button>
          {def.symbol2D.svgContent ? <button className="btn small secondary" onClick={() => patch({ symbol2D: { kind: 'svg' } })}>Use automatic symbol</button>
            : <span className="studio-muted">Automatic symbol</span>}
        </div>
      </>}
    </section>
    <section className="part-section">
      <h4>Electrical ratings</h4>
      <div className="studio-fields">
        {ratingKeys.map((key) => <label key={key}>{ratings[key]}
          <input type="number" min="0" step="any" value={electricalLimits[key] ?? ''} placeholder="Unspecified"
            onChange={(e) => patch({ electricalLimits: { ...electricalLimits, [key]: e.target.value === '' ? undefined : e.target.valueAsNumber } })} />
        </label>)}
        <label className="studio-span">Application notes<textarea rows={2} maxLength={500} value={electricalLimits.notes ?? ''}
          onChange={(e) => patch({ electricalLimits: { ...electricalLimits, notes: e.target.value } })} /></label>
      </div>
    </section>
  </>;
}

function PinFields({ pin, fixed, change, move, remove }: {
  pin: PinDefinition; fixed: boolean; change: (patch: Partial<PinDefinition>) => void;
  move: (pin: PinDefinition, point: Vec2) => void; remove: () => void;
}) {
  return <>
    <div className="studio-heading"><h4>Pin <code>{pin.id}</code></h4>
      {!fixed && <button className="btn small danger" onClick={remove}>Remove pin</button>}
    </div>
    <section className="studio-fields">
      <label>Pin name<input value={pin.name} maxLength={64} onChange={(e) => change({ name: e.target.value })} /></label>
      <label>Pin type<select disabled={fixed} value={pin.type} onChange={(e) => change({ type: PinTypeSchema.parse(e.target.value) })}>
        {PinTypeSchema.options.map((key) => <option key={key}>{key}</option>)}
      </select></label>
      <label className="studio-span">Pin function<textarea maxLength={300} value={pin.description ?? ''} rows={2}
        onChange={(e) => change({ description: e.target.value })} /></label>
    </section>
    {!fixed && <>
      <section className="part-section"><h4>Top view · mm from center</h4>
        <div className="studio-fields">{(['x', 'y'] as const).map((axis) => <NumericSetting key={axis} label={`Pin ${axis.toUpperCase()} (mm)`}
          value={pin.position2D[axis]} min={-10000} max={10000} change={(v) => move(pin, { ...pin.position2D, [axis]: v })} />)}</div>
        <p className="studio-muted">Drag the pin on the diagram or enter its position. Moving it also sets 3D X and Z.</p>
      </section>
      <section className="part-section"><h4>3D terminal · Y is height</h4>
        <div className="studio-fields thirds">{(['x', 'y', 'z'] as const).map((axis) => <NumericSetting key={axis} label={`3D ${axis.toUpperCase()} (mm)`}
          value={pin.position3D[axis]} min={-10000} max={10000}
          change={(v) => change({ position3D: { ...pin.position3D, [axis]: v } })} />)}</div>
      </section>
    </>}
    <p className="part-note">Wires and PCB pads follow the pin ID, even when you rename the pin.</p>
  </>;
}

export default function ComponentDialog({ panel, close }: { panel: PartPanel; close: () => void }) {
  const source = useCircuitStore((s) => panel.partId ? s.library[panel.partId] : undefined);
  const used = useCircuitStore((s) => s.circuit.instances.filter((p) => p.componentId === source?.id).length);
  const [def, setDef] = useState(() => {
    if (!source) return newComponent();
    const draft = structuredClone(source);
    if (draft.symbol2D.kind === 'svg' && draft.symbol2D.svgContent === defaultSymbol(draft)) delete draft.symbol2D.svgContent;
    return draft;
  });
  const [editing, setEditing] = useState(panel.mode === 'edit');
  const [pins, setPins] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, choose] = useState(def.pins[0]?.id);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const fixed = !!def.model3D.builtinType;
  const geometry = fixed || !!def.footprint;
  const matches = def.pins.filter((pin) => !query || [pin.id, pin.type, pin.name, pinFunction(def, pin)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const active = matches.find((pin) => pin.id === selected) ?? matches[0];
  useLayoutEffect(() => {
    list.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }, [active?.id, editing]);
  function pick(id: string) {
    choose(id);
    setQuery('');
    if (editing) setPins(true);
  }
  function patch(values: Partial<ComponentDefinition>) { setDef((d) => ({ ...d, ...values })); }
  function changePin(pin: PinDefinition, values: Partial<PinDefinition>) {
    patch({ pins: def.pins.map((p) => p.id === pin.id ? { ...p, ...values } : p) });
  }
  function move(pin: PinDefinition, point: Vec2) {
    changePin(pin, { position2D: point, position3D: { x: point.x, y: pin.position3D.y, z: point.y } });
  }
  async function save(copy: boolean, place = false) {
    setBusy(true);
    try {
      const saved = await useCircuitStore.getState().saveComponent(def, source, copy);
      if (!saved) return;
      if (place) useCircuitStore.getState().addInstance(saved.id);
      close();
    } catch (e) { setError(message(e)); setBusy(false); }
  }
  const pinList = <div className="pin-list">
    <div className="studio-heading">
      <h4>Pinout · {def.pins.length}</h4>
      <input aria-label="Search pins" placeholder="Find pin or function…" type="search" data-initial-focus={!editing || undefined}
        value={query} onChange={(e) => setQuery(e.target.value)} />
      {editing && !geometry && <button className="btn small" disabled={def.pins.length >= 256} onClick={() => {
        const pin = nextPin(def, source);
        patch({ pins: [...def.pins, pin] }); pick(pin.id);
      }}>+ Add pin</button>}
    </div>
    <div ref={list} className="pin-rows">
      {matches.map((pin) => <button key={pin.id} className="pin-row" onClick={() => pick(pin.id)} aria-pressed={pin.id === active?.id}>
        <b><i style={{ background: PIN_COLORS[pin.type] }} />{pin.name}</b>
        <span>{pin.type}</span><span>{pinFunction(def, pin) || `ID · ${pin.id}`}</span>
      </button>)}
      {!matches.length && <p className="empty-state">{def.pins.length ? 'No matching pins.' : 'No pins defined.'}</p>}
    </div>
  </div>;
  const title = editing ? 'Component editor' : 'Datasheet & pinout';
  const variant = !!source && (source.isBuiltin || source.id.startsWith('builtin-'));
  return <StudioDialog title={title} className="part-dialog" close={() => { if (!busy) close(); }} error={error}
    footer={editing ? <>
      <span className="studio-hint">{variant ? 'Built-in · Saves a custom copy.' : used ? `Used ${used}× · Updates all linked parts as one undoable revision.`
        : 'Saved to this device. Export .csc to share.'}</span>
      <button className="btn secondary" disabled={busy} onClick={close}>Cancel</button>
      {source && (!variant || used > 0) && <button className="btn secondary" disabled={busy} onClick={() => void save(true)}>Save as copy</button>}
      <button className="btn primary" disabled={busy} onClick={() => void save(false)}>
        {used ? (variant ? `Use copy for ${used} part${used === 1 ? '' : 's'}` : 'Save revision') : variant ? 'Save as copy' : 'Save component'}
      </button>
      {!source && <button className="btn primary" disabled={busy} onClick={() => void save(false, true)}>Save & place</button>}
    </> : <>
      <span className="studio-hint">{used ? `Used ${used}× in this project` : 'Library component'}</span>
      <button className="btn secondary" onClick={() => { setQuery(''); setEditing(true); }}>{variant ? 'Edit a copy' : 'Edit component'}</button>
      <button className="btn primary" onClick={close}>Close</button>
    </>}>
    <div className="part-columns">
      <div className="part-visual">
        <div className="studio-heading"><h4>Top view</h4><span className="studio-muted">{def.dimensions.width} × {def.dimensions.depth} mm</span></div>
        <PinDiagram def={def} active={active} select={pick} move={editing && !geometry ? move : undefined} />
        <div className="pin-coords">{active ? <><strong>{active.name}</strong> · {active.id} · X {active.position2D.x} / Y {active.position2D.y} mm</> : 'Select a pin'}</div>
        {editing ? pinList : <Datasheet def={def} error={setError} />}
      </div>
      {editing ? <div className="part-config">
        <div className="drawing-switch" role="group" aria-label="Component editor sections">
          <button aria-pressed={!pins} onClick={() => setPins(false)}>Component</button>
          <button aria-pressed={pins} onClick={() => setPins(true)}>Pins ({def.pins.length})</button>
        </div>
        <div className="part-scroll" key={String(pins)}>
          {!pins ? <PartFields def={def} patch={patch} error={setError} />
            : active ? <PinFields key={active.id} pin={active} fixed={geometry} change={(v) => changePin(active, v)} move={move}
              remove={() => patch({ pins: def.pins.filter((p) => p.id !== active.id) })} />
              : <p className="studio-muted">{geometry ? 'No matching pins.' : 'Choose a pin on the left or add a pin.'}</p>}
        </div>
      </div> : pinList}
    </div>
  </StudioDialog>;
}
