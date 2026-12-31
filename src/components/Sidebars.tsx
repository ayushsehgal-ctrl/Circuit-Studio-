import { exportComponentToCsc } from '../formats/csc';
import { useCircuitStore } from '../store/useCircuitStore';
import type { ComponentDefinition } from '../types/circuit';
import { downloadUint8Array } from '../utils/download';

export function LibrarySidebar({
  onOpenImportCsc,
  onOpenImportModel,
}: {
  onOpenImportCsc: () => void;
  onOpenImportModel: () => void;
}) {
  const library = useCircuitStore((s) => s.library);
  const assets = useCircuitStore((s) => s.assets);
  const addInstance = useCircuitStore((s) => s.addInstance);
  const removeComponentFromLibrary = useCircuitStore((s) => s.removeComponentFromLibrary);
  const clearLibrary = useCircuitStore((s) => s.clearLibrary);
  const restoreBuiltinLibrary = useCircuitStore((s) => s.restoreBuiltinLibrary);
  const setStatus = useCircuitStore((s) => s.setStatus);

  const items = Object.values(library);

  async function handleExportCsc(def: ComponentDefinition) {
    try {
      const asset = def.model3D.assetId ? assets[def.model3D.assetId] : undefined;
      const bytes = await exportComponentToCsc(def, asset);
      const safeName = def.name.replace(/[^a-zA-Z0-9_-]/g, '_');
      downloadUint8Array(bytes, `${safeName}.csc`);
      setStatus({ type: 'success', text: `Exported "${safeName}.csc".` });
    } catch (err) {
      setStatus({
        type: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return (
    <aside className="sidebar left-sidebar">
      <div className="sidebar-header">
        <span>Component Library ({items.length})</span>
      </div>

      <div className="sidebar-actions">
        <button className="btn small accent full-width" onClick={onOpenImportModel}>
          + Import 3D Model (.glb/.obj/.stl)
        </button>
        <button className="btn small secondary full-width" onClick={onOpenImportCsc}>
          + Import .csc Component
        </button>
      </div>

      <div className="library-list">
        {items.length === 0 ? (
          <div className="empty-state">
            <p>Library is empty.</p>
            <p className="muted">
              Open a .csp project to verify self-contained loading, or restore starter parts.
            </p>
            <button className="btn small primary" onClick={restoreBuiltinLibrary}>
              Restore Starter Parts
            </button>
          </div>
        ) : (
          items.map((def) => (
            <div key={def.id} className="library-item">
              <div className="library-item-info">
                <div className="library-item-name">{def.name}</div>
                <div className="library-item-meta">
                  {def.category} · {def.pins.length} pins
                  {def.model3D.kind === 'mesh' ? ` · ${def.model3D.format?.toUpperCase()}` : ''}
                </div>
              </div>
              <div className="library-item-btns">
                <button
                  className="btn tiny primary"
                  onClick={() => addInstance(def.id)}
                  title="Place on circuit"
                >
                  Place
                </button>
                <button
                  className="btn tiny secondary"
                  onClick={() => handleExportCsc(def)}
                  title="Export as .csc package"
                >
                  .csc
                </button>
                {!def.isBuiltin && (
                  <button
                    className="btn tiny danger"
                    onClick={() => removeComponentFromLibrary(def.id)}
                    title="Delete custom component from saved library"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="sidebar-footer">
        <button className="btn tiny secondary" onClick={clearLibrary} title="Test reopening .csp with an empty library">
          Clear Library
        </button>
        <button className="btn tiny secondary" onClick={restoreBuiltinLibrary}>
          Restore Starters
        </button>
      </div>
    </aside>
  );
}

export function InspectorSidebar() {
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const selectedInstanceId = useCircuitStore((s) => s.selectedInstanceId);
  const selectedWireId = useCircuitStore((s) => s.selectedWireId);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationResult = useCircuitStore((s) => s.simulationResult);

  const moveInstance = useCircuitStore((s) => s.moveInstance);
  const rotateInstance = useCircuitStore((s) => s.rotateInstance);
  const setInstanceRotation = useCircuitStore((s) => s.setInstanceRotation);
  const renameInstance = useCircuitStore((s) => s.renameInstance);
  const updateInstanceProperties = useCircuitStore((s) => s.updateInstanceProperties);
  const toggleSwitch = useCircuitStore((s) => s.toggleSwitch);
  const deleteInstance = useCircuitStore((s) => s.deleteInstance);
  const deleteWire = useCircuitStore((s) => s.deleteWire);

  const selectedInstance = circuit.instances.find((i) => i.id === selectedInstanceId);
  const selectedDef = selectedInstance ? library[selectedInstance.componentId] : undefined;
  const selectedWire = circuit.wires.find((w) => w.id === selectedWireId);
  const selectedSim =
    simulationRunning && selectedInstance
      ? simulationResult?.components[selectedInstance.id]
      : undefined;
  const selectedWireSim =
    simulationRunning && selectedWire
      ? simulationResult?.wires[selectedWire.id]
      : undefined;

  const isBattery =
    selectedDef?.model3D.builtinType === 'battery' ||
    selectedDef?.id === 'builtin-battery';
  const isResistor =
    selectedDef?.model3D.builtinType === 'resistor' ||
    selectedDef?.id === 'builtin-resistor';
  const isSwitch =
    selectedDef?.model3D.builtinType === 'switch' ||
    selectedDef?.id === 'builtin-switch';

  return (
    <aside className="sidebar right-sidebar">
      <div className="sidebar-header">
        <span>Inspector</span>
      </div>

      <div className="inspector-body">
        {selectedInstance && selectedDef ? (
          <>
            <div className="inspector-section">
              <h3>{selectedDef.name}</h3>
              <p className="muted">{selectedDef.description}</p>
            </div>

            <div className="inspector-section">
              <div className="form-row">
                <label>Label</label>
                <input
                  value={selectedInstance.label}
                  onChange={(e) => renameInstance(selectedInstance.id, e.target.value)}
                />
              </div>

              <div className="form-row two-col">
                <div>
                  <label>X (mm)</label>
                  <input
                    type="number"
                    step="2.5"
                    value={selectedInstance.position.x}
                    onChange={(e) =>
                      moveInstance(
                        selectedInstance.id,
                        { x: Number(e.target.value) || 0 },
                        false
                      )
                    }
                  />
                </div>
                <div>
                  <label>Y (mm)</label>
                  <input
                    type="number"
                    step="2.5"
                    value={selectedInstance.position.y}
                    onChange={(e) =>
                      moveInstance(
                        selectedInstance.id,
                        { y: Number(e.target.value) || 0 },
                        false
                      )
                    }
                  />
                </div>
              </div>

              <div className="form-row">
                <label>Rotation (°)</label>
                <div className="inline-controls">
                  <button
                    className="btn tiny secondary"
                    onClick={() => rotateInstance(selectedInstance.id, -90)}
                  >
                    -90°
                  </button>
                  <input
                    type="number"
                    step="15"
                    value={selectedInstance.rotationDeg}
                    onChange={(e) =>
                      setInstanceRotation(
                        selectedInstance.id,
                        Number(e.target.value) || 0
                      )
                    }
                  />
                  <button
                    className="btn tiny secondary"
                    onClick={() => rotateInstance(selectedInstance.id, 90)}
                  >
                    +90°
                  </button>
                </div>
              </div>

              <button
                className="btn small danger full-width"
                onClick={() => deleteInstance(selectedInstance.id)}
              >
                Delete Component
              </button>
            </div>

            {(isBattery || isResistor || isSwitch) && (
              <div className="inspector-section">
                <h4>Component Parameters</h4>
                {isBattery && (
                  <div className="form-row">
                    <label>Battery Voltage (V)</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      max="48"
                      value={selectedInstance.properties?.voltageV ?? 9}
                      onChange={(e) =>
                        updateInstanceProperties(selectedInstance.id, {
                          voltageV: Math.max(0.5, Number(e.target.value) || 9),
                        })
                      }
                    />
                  </div>
                )}
                {isResistor && (
                  <div className="form-row">
                    <label>Resistance (Ω)</label>
                    <input
                      type="number"
                      step="10"
                      min="1"
                      max="10000000"
                      value={
                        selectedInstance.properties?.resistanceOhm ??
                        selectedDef.electricalLimits.resistanceOhm ??
                        220
                      }
                      onChange={(e) =>
                        updateInstanceProperties(selectedInstance.id, {
                          resistanceOhm: Math.max(1, Number(e.target.value) || 220),
                        })
                      }
                    />
                  </div>
                )}
                {isSwitch && (
                  <button
                    className={`btn small full-width ${selectedInstance.properties?.closed ? 'sim-run' : 'warning'}`}
                    onClick={() => toggleSwitch(selectedInstance.id)}
                  >
                    Switch: {selectedInstance.properties?.closed ? 'CLOSED (Click to Open)' : 'OPEN (Click to Close)'}
                  </button>
                )}
              </div>
            )}

            {selectedSim && (
              <div className={`inspector-section ${selectedSim.limitExceeded ? 'sim-card-warn' : 'sim-card'}`}>
                <h4>DC Simulation Readout</h4>
                {!selectedSim.simulated ? (
                  <div className="muted">Not simulated (no DC model for this custom part).</div>
                ) : (
                  <div className="meta-kv">
                    <div>Status: <strong>{selectedSim.statusText}</strong></div>
                    <div>Voltage: {selectedSim.voltageV.toFixed(2)} V</div>
                    <div>Current: {(selectedSim.currentA * 1000).toFixed(2)} mA</div>
                    <div>Power: {(selectedSim.powerW * 1000).toFixed(1)} mW</div>
                    {selectedSim.motorRpm !== undefined && (
                      <div>Speed: {selectedSim.motorRpm} RPM</div>
                    )}
                    <div className="pin-voltages-list">
                      {Object.entries(selectedSim.pinVoltages).map(([pid, v]) => (
                        <span key={pid} className="pin-chip">
                          {pid}: {v.toFixed(2)}V
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="inspector-section">
              <h4>Electrical Limits</h4>
              <div className="meta-kv">
                {selectedDef.electricalLimits.maxVoltageV !== undefined && (
                  <div>Max Voltage: {selectedDef.electricalLimits.maxVoltageV} V</div>
                )}
                {selectedDef.electricalLimits.maxCurrentMa !== undefined && (
                  <div>Max Current: {selectedDef.electricalLimits.maxCurrentMa} mA</div>
                )}
                {selectedDef.electricalLimits.resistanceOhm !== undefined && (
                  <div>Resistance: {selectedDef.electricalLimits.resistanceOhm} Ω</div>
                )}
                {selectedDef.electricalLimits.notes && (
                  <div className="muted">{selectedDef.electricalLimits.notes}</div>
                )}
              </div>
            </div>

            <div className="inspector-section">
              <h4>Pins ({selectedDef.pins.length})</h4>
              <div className="pin-chips">
                {selectedDef.pins.map((p) => (
                  <span key={p.id} className="pin-chip">
                    {p.name} <em>({p.type})</em>
                  </span>
                ))}
              </div>
            </div>
          </>
        ) : selectedWire ? (
          <div className="inspector-section">
            <h3>Selected Wire</h3>
            <p className="muted">
              From: <code>{selectedWire.from.instanceId}.{selectedWire.from.pinId}</code>
              <br />
              To: <code>{selectedWire.to.instanceId}.{selectedWire.to.pinId}</code>
            </p>
            {selectedWireSim && (
              <div className="meta-kv">
                <div>Node Voltage: <strong>{selectedWireSim.voltageV.toFixed(2)} V</strong></div>
              </div>
            )}
            <button
              className="btn small danger full-width"
              onClick={() => deleteWire(selectedWire.id)}
            >
              Delete Wire
            </button>
          </div>
        ) : (
          <div className="empty-state">
            <p>Nothing selected.</p>
            <p className="muted">
              Click any component or wire in 2D or 3D to inspect, move, rotate, or delete it. Double-click a switch to toggle it.
            </p>
            <div className="stats-box">
              <div>Components: {circuit.instances.length}</div>
              <div>Wires: {circuit.wires.length}</div>
            </div>
          </div>
        )}

        {simulationRunning && simulationResult && (
          <div className="inspector-section">
            <h4>
              Simulation Diagnostics ({simulationResult.warnings.length})
            </h4>
            {simulationResult.warnings.length === 0 ? (
              <div className="sim-ok">All simulated components within limits.</div>
            ) : (
              <div className="sim-warnings-list">
                {simulationResult.warnings.map((w) => (
                  <div key={w.id} className={`sim-warning-item ${w.severity}`}>
                    <strong>[{w.code}]</strong> {w.message}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
