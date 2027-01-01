import { useState } from 'react';
import { useCircuitStore } from '../store/useCircuitStore';
import type { NetTarget, SignalBus } from '../types/circuit';
import { busTap, MAX_BUS_WIDTH, targetKey } from '../utils/nets';
import { formatPinEndpoint, getWireDisplayLabel } from '../utils/wiringRules';

function LabelForm({ target, current, signals, buses }: {
  target: NetTarget;
  current: string;
  signals: string[];
  buses: SignalBus[];
}) {
  const setNetLabel = useCircuitStore((s) => s.setNetLabel);
  const [value, setValue] = useState(current);
  const [error, setError] = useState<string | null>(null);
  function submit(name: string) {
    const message = setNetLabel(target, name);
    setError(message);
    if (!message) setValue(name.trim());
  }
  return (
    <form className="cad-form" onSubmit={(e) => { e.preventDefault(); submit(value); }}>
      <label className="form-row">Net label
        <input value={value} placeholder="e.g. CLK or +5V" maxLength={44}
          onChange={(e) => { setValue(e.target.value); setError(null); }} />
      </label>
      {(buses.length > 0 || signals.length > 0) && (
        <select aria-label="Choose existing net or bus lane" value=""
          onChange={(e) => { setValue(e.target.value); setError(null); }}>
          <option value="" disabled>Existing net or bus lane…</option>
          {signals.map((name) => <option key={name}>{name}</option>)}
          {buses.map(({ name, width }) => (
            <optgroup key={name} label={`${name}[${width - 1}:0]`}>
              {Array.from({ length: width }, (_, i) => <option key={i}>{`${name}[${i}]`}</option>)}
            </optgroup>
          ))}
        </select>
      )}
      {error && <span role="alert">{error}</span>}
      <div className="inline-controls">
        <button className="btn small primary" disabled={!value.trim() || current === value.trim()}>Apply label</button>
        {current && <button type="button" className="btn small secondary" onClick={() => submit('')}>Remove</button>}
      </div>
    </form>
  );
}

function BusForm({ bus, count = 0 }: { bus?: SignalBus; count?: number }) {
  const updateBus = useCircuitStore((s) => s.updateBus);
  const [editing, setEditing] = useState(!bus);
  const [name, setName] = useState(bus?.name ?? '');
  const [width, setWidth] = useState(String(bus?.width ?? 8));
  const [error, setError] = useState<string | null>(null);
  if (bus && !editing) return (
    <button className="net-row" onClick={() => setEditing(true)} title={`Edit bus ${bus.name}`}>
      <strong>{bus.name}[{bus.width - 1}:0]</strong><span>{count} taps · Edit</span>
    </button>
  );
  function save(next: SignalBus | null) {
    const message = updateBus(bus?.name ?? null, next);
    setError(message);
    if (!message) {
      if (bus) setEditing(false);
      else setName('');
    }
  }
  return (
    <form className="cad-form" onSubmit={(e) => { e.preventDefault(); save({ name: name.trim(), width: Number(width) }); }}>
      <div className="inline-controls">
        <label className="form-row">{bus ? 'Rename bus' : 'Bus name'}
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="DATA" required />
        </label>
        <label className="form-row bus-width">Lanes
          <input type="number" value={width} min={2} max={MAX_BUS_WIDTH} required onChange={(e) => setWidth(e.target.value)} />
        </label>
      </div>
      {error && <span role="alert">{error}</span>}
      <div className="inline-controls">
        <button className={`btn small ${bus ? 'primary' : 'secondary'}`}>{bus ? 'Update bus' : 'Create bus'}</button>
        {bus && <button type="button" className="btn small secondary" onClick={() => {
          setName(bus.name); setWidth(String(bus.width)); setEditing(false); setError(null);
        }}>Cancel</button>}
      </div>
      {bus && <button type="button" className="btn tiny danger" onClick={() => save(null)}>
        Delete bus{count ? ` and ${count} taps` : ''}
      </button>}
    </form>
  );
}

export function NetPanel() {
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const selectedId = useCircuitStore((s) => s.selectedInstanceId);
  const wireId = useCircuitStore((s) => s.selectedWireId);
  const pin = useCircuitStore((s) => s.netEditorPin);
  const inspect = useCircuitStore((s) => s.inspectNet);
  const part = circuit.instances.find((i) => i.id === selectedId);
  const pins = part && library[part.componentId]?.pins;
  const activePin = pins?.find((p) => pin?.instanceId === part?.id && p.id === pin?.pinId) ?? pins?.[0];
  const target = wireId ? { wireId } : part && activePin ? { instanceId: part.id, pinId: activePin.id } : null;
  const wires = new Map(circuit.wires.map((w, i) => [w.id, getWireDisplayLabel(w, i)]));
  const labels = circuit.netLabels ?? [];
  const current = target ? labels.find((l) => targetKey(l.target) === targetKey(target))?.name ?? '' : '';
  const signals = [...new Set(labels.map((l) => l.name).filter((n) => !busTap(n)))].sort();
  const buses = circuit.buses ?? [];
  return (
    <div className="inspector-body">
      <section className="inspector-section">
        <h3>{part?.label ?? (wireId && wires.get(wireId)) ?? 'Net labels'}</h3>
        {part && pins && activePin && <label className="form-row">Pin
          <select value={activePin.id} onChange={(e) => inspect({ instanceId: part.id, pinId: e.target.value })}>
            {pins.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.id}</option>)}
          </select>
        </label>}
        {target ? <LabelForm key={`${targetKey(target)}:${current}`} target={target} current={current} signals={signals} buses={buses} />
          : <p className="muted">Select a part or wire, or right-click a pin in the drawing to label it.</p>}
        <p className="muted">Matching names connect electrically. Names are case-sensitive.</p>
      </section>
      <section className="inspector-section">
        <h3>Buses</h3>
        <p className="muted">Each lane is a separate net. Pick a lane above to add a tap.</p>
        {buses.map((bus) => <BusForm key={`${bus.name}:${bus.width}`} bus={bus}
          count={labels.filter((l) => busTap(l.name)?.bus === bus.name).length} />)}
        <BusForm />
      </section>
      {!!labels.length && <section className="inspector-section">
        <h4>Connections ({labels.length})</h4>
        {labels.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map((label) => (
          <button className="net-row" key={targetKey(label.target)} aria-pressed={Boolean(target && targetKey(target) === targetKey(label.target))}
            onClick={() => inspect(label.target)}>
            <strong>{label.name}</strong>
            <span>{'wireId' in label.target ? wires.get(label.target.wireId) : formatPinEndpoint(label.target, circuit, library)}</span>
          </button>
        ))}
      </section>}
    </div>
  );
}
