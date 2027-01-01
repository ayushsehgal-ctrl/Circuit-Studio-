import { useCircuitStore } from '../store/useCircuitStore';
import { selectionUnits, type Arrangement } from '../utils/selection';

export const ARRANGEMENTS = [
  ['left', 'Left'], ['center-x', 'Center'], ['right', 'Right'],
  ['top', 'Top'], ['center-y', 'Middle'], ['bottom', 'Bottom'],
  ['distribute-x', 'Horizontal'], ['distribute-y', 'Vertical'],
] as const satisfies readonly [Arrangement, string][];

export function SelectionPanel() {
  const circuit = useCircuitStore((s) => s.circuit);
  const ids = useCircuitStore((s) => s.selectedInstanceIds);
  const wires = useCircuitStore((s) => s.selectedWireIds);
  const group = useCircuitStore((s) => s.groupSelection);
  const arrange = useCircuitStore((s) => s.arrangeSelection);
  const copy = useCircuitStore((s) => s.copySelection);
  const paste = useCircuitStore((s) => s.pasteSelection);
  const remove = useCircuitStore((s) => s.deleteSelection);
  const setLibraryTab = useCircuitStore((s) => s.setLibraryTab);
  const select = useCircuitStore((s) => s.selectInstance);
  const selectWire = useCircuitStore((s) => s.selectWire);
  const units = selectionUnits(circuit.instances, ids);
  const grouped = units.some((parts) => parts[0].groupId);
  const selectedWires = new Set(wires);
  return (
    <>
      <section className="inspector-section">
        <h3>{ids.length} parts · {wires.length} wires</h3>
        <p className="muted">Shift-click to add or remove. Drag a selected part to move the selection.</p>
        <div className="arrange-grid">
          <button className="btn small secondary" onClick={copy}>Copy</button>
          <button className="btn small secondary" onClick={() => { if (copy()) paste(); }}>Duplicate</button>
          <button className="btn small secondary" disabled={units.length < 2} onClick={() => group()}>Group</button>
          <button className="btn small secondary" disabled={!grouped} onClick={() => group(true)}>Ungroup</button>
        </div>
        <button className="btn small secondary" onClick={() => setLibraryTab('blocks')}>Save as block…</button>
        <button className="btn small danger" onClick={remove}>Delete selection</button>
      </section>
      {!!ids.length && <section className="inspector-section">
        <h4>Align</h4>
        <div className="arrange-grid thirds">
          {ARRANGEMENTS.slice(0, 6).map(([key, name]) => <button className="btn tiny secondary" key={key}
            disabled={units.length < 2} aria-label={`Align ${name.toLowerCase()}`} onClick={() => arrange(key)}>{name}</button>)}
        </div>
        <h4>Distribute centers</h4>
        <div className="arrange-grid">
          {ARRANGEMENTS.slice(6).map(([key, name]) => <button className="btn tiny secondary" key={key}
            disabled={units.length < 3} aria-label={`Distribute ${name.toLowerCase()}`} onClick={() => arrange(key)}>{name}</button>)}
        </div>
        {grouped && <p className="muted">Each group moves as one item. Ungroup to arrange its members.</p>}
      </section>}
      <section className="inspector-section">
        <h4>Selection</h4>
        <div className="pin-chips">
          {units.map((parts) => <button className="pin-chip" key={parts[0].id} onClick={() => select(parts[0].id)}>
            {parts.map((i) => i.label).join(' + ')}
          </button>)}
          {circuit.wires.filter((w) => selectedWires.has(w.id)).map((w) => (
            <button className="pin-chip" key={w.id} onClick={() => selectWire(w.id)}>{w.label}</button>
          ))}
        </div>
      </section>
    </>
  );
}
