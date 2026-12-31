import { useEffect, useRef, useState } from 'react';
import { exportComponentToCsc } from '../formats/csc';
import { BLINK_SAMPLE_HEX, STAGE3_DEMO_HEX } from '../simulation/avrSampleHex';
import { useCircuitStore } from '../store/useCircuitStore';
import type { ComponentDefinition } from '../types/circuit';
import { downloadUint8Array } from '../utils/download';
import { formatWireEndpoints } from '../utils/wiringRules';
import { ChevronLeftIcon, ChevronRightIcon } from './Icons';

export function LibrarySidebar({
  onOpenImportCsc,
  onOpenImportModel,
}: {
  onOpenImportCsc: () => void;
  onOpenImportModel: () => void;
}) {
  const library = useCircuitStore((s) => s.library);
  const assets = useCircuitStore((s) => s.assets);
  const libraryOpen = useCircuitStore((s) => s.libraryOpen);
  const toggleLibrary = useCircuitStore((s) => s.toggleLibrary);
  const addInstance = useCircuitStore((s) => s.addInstance);
  const removeComponentFromLibrary = useCircuitStore((s) => s.removeComponentFromLibrary);
  const clearLibrary = useCircuitStore((s) => s.clearLibrary);
  const restoreBuiltinLibrary = useCircuitStore((s) => s.restoreBuiltinLibrary);
  const setStatus = useCircuitStore((s) => s.setStatus);

  const items = Object.values(library);

  if (!libraryOpen) {
    return (
      <aside className="sidebar-rail left-rail">
        <button
          className="rail-toggle-btn"
          onClick={toggleLibrary}
          title="Expand Component Library"
          aria-label="Expand Component Library"
        >
          <ChevronRightIcon size={15} />
          <span className="rail-label">Library</span>
        </button>
      </aside>
    );
  }

  async function handleExportCsc(def: ComponentDefinition) {
    try {
      const asset = def.model3D.assetId ? assets[def.model3D.assetId] : undefined;
      const bytes = await exportComponentToCsc(def, asset);
      const safeName = def.name.replace(/[^a-zA-Z0-9_-]/g, '_');
      if (window.electronAPI) {
        const saved = await window.electronAPI.saveCscDialog({
          suggestedName: `${safeName}.csc`,
          data: bytes,
        });
        if (!saved) return;
        setStatus({ type: 'success', text: `Exported "${saved.name}".` });
        return;
      }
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
        <button
          className="sidebar-collapse-btn"
          onClick={toggleLibrary}
          title="Collapse Component Library"
          aria-label="Collapse Component Library"
        >
          <ChevronLeftIcon size={14} />
        </button>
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

export function InspectorSidebar({
  onSendSerial,
}: {
  onSendSerial?: (instanceId: string, text: string) => void;
}) {
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const inspectorOpen = useCircuitStore((s) => s.inspectorOpen);
  const toggleInspector = useCircuitStore((s) => s.toggleInspector);
  const selectedInstanceId = useCircuitStore((s) => s.selectedInstanceId);
  const selectedWireId = useCircuitStore((s) => s.selectedWireId);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationPaused = useCircuitStore((s) => s.simulationPaused);
  const simulationActive = simulationRunning || simulationPaused;
  const simulationResult = useCircuitStore((s) => s.simulationResult);
  const serialLog = useCircuitStore((s) => s.serialLog);

  const moveInstance = useCircuitStore((s) => s.moveInstance);
  const rotateInstance = useCircuitStore((s) => s.rotateInstance);
  const setInstanceRotation = useCircuitStore((s) => s.setInstanceRotation);
  const renameInstance = useCircuitStore((s) => s.renameInstance);
  const updateInstanceProperties = useCircuitStore((s) => s.updateInstanceProperties);
  const toggleSwitch = useCircuitStore((s) => s.toggleSwitch);
  const loadArduinoFirmware = useCircuitStore((s) => s.loadArduinoFirmware);
  const clearArduinoFirmware = useCircuitStore((s) => s.clearArduinoFirmware);
  const clearSerialLog = useCircuitStore((s) => s.clearSerialLog);
  const setStatus = useCircuitStore((s) => s.setStatus);
  const deleteInstance = useCircuitStore((s) => s.deleteInstance);
  const deleteWire = useCircuitStore((s) => s.deleteWire);

  const hexInputRef = useRef<HTMLInputElement | null>(null);
  const serialPreRef = useRef<HTMLPreElement | null>(null);
  const [serialInput, setSerialInput] = useState('');

  useEffect(() => {
    if (serialPreRef.current) {
      serialPreRef.current.scrollTop = serialPreRef.current.scrollHeight;
    }
  }, [serialLog]);

  const selectedInstance = circuit.instances.find((i) => i.id === selectedInstanceId);
  const selectedDef = selectedInstance ? library[selectedInstance.componentId] : undefined;
  const selectedWire = circuit.wires.find((w) => w.id === selectedWireId);
  const selectedSim =
    simulationActive && selectedInstance
      ? simulationResult?.components[selectedInstance.id]
      : undefined;
  const selectedWireSim =
    simulationActive && selectedWire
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
  const isArduino =
    selectedDef?.model3D.builtinType === 'arduino-uno' ||
    selectedDef?.id === 'builtin-arduino-uno';

  const arduinoInstances = circuit.instances.filter((inst) => {
    const d = library[inst.componentId];
    return d?.model3D.builtinType === 'arduino-uno' || d?.id === 'builtin-arduino-uno';
  });
  const activeSerialTargetId =
    (isArduino && selectedInstance ? selectedInstance.id : arduinoInstances[0]?.id) ?? null;

  async function handleOpenHexClick() {
    if (!selectedInstance) return;
    if (window.electronAPI) {
      try {
        const file = await window.electronAPI.openHexDialog();
        if (!file) return;
        loadArduinoFirmware(selectedInstance.id, file.text, file.name);
      } catch (err) {
        setStatus({
          type: 'error',
          text: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }
    hexInputRef.current?.click();
  }

  async function handleHexFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedInstance) return;
    try {
      const text = await file.text();
      loadArduinoFirmware(selectedInstance.id, text, file.name);
    } catch (err) {
      setStatus({
        type: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  }

  function handleSendSerial() {
    if (!activeSerialTargetId || !serialInput.trim() || !onSendSerial) return;
    onSendSerial(activeSerialTargetId, serialInput + '\n');
    setSerialInput('');
  }

  if (!inspectorOpen) {
    return (
      <aside className="sidebar-rail right-rail">
        <button
          className="rail-toggle-btn"
          onClick={toggleInspector}
          title="Expand Inspector"
          aria-label="Expand Inspector"
        >
          <ChevronLeftIcon size={15} />
          <span className="rail-label">Inspector</span>
        </button>
      </aside>
    );
  }

  return (
    <aside className="sidebar right-sidebar">
      <div className="sidebar-header">
        <span>Inspector</span>
        <button
          className="sidebar-collapse-btn"
          onClick={toggleInspector}
          title="Collapse Inspector"
          aria-label="Collapse Inspector"
        >
          <ChevronRightIcon size={14} />
        </button>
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

            {isArduino && (
              <div className="inspector-section">
                <h4>Arduino Firmware (.hex)</h4>
                <div className="meta-kv">
                  <div>
                    Loaded:{' '}
                    <strong>
                      {selectedInstance.properties?.firmwareFileName ?? 'None'}
                    </strong>
                  </div>
                </div>
                <div className="inline-controls">
                  <button
                    className="btn small primary"
                    onClick={() => void handleOpenHexClick()}
                  >
                    Load .hex File
                  </button>
                  {selectedInstance.properties?.firmwareHex && (
                    <button
                      className="btn small secondary"
                      onClick={() => clearArduinoFirmware(selectedInstance.id)}
                    >
                      Clear
                    </button>
                  )}
                </div>
                <input
                  ref={hexInputRef}
                  type="file"
                  accept=".hex,text/plain"
                  style={{ display: 'none' }}
                  onChange={handleHexFileChange}
                />
                <div className="inline-controls">
                  <button
                    className="btn tiny secondary"
                    onClick={() =>
                      loadArduinoFirmware(
                        selectedInstance.id,
                        STAGE3_DEMO_HEX,
                        'stage3_demo.ino.hex'
                      )
                    }
                    title="Load built-in Stage 3 demo (Blink + Switch + Serial + PWM)"
                  >
                    Sample: Demo
                  </button>
                  <button
                    className="btn tiny secondary"
                    onClick={() =>
                      loadArduinoFirmware(
                        selectedInstance.id,
                        BLINK_SAMPLE_HEX,
                        'blink.ino.hex'
                      )
                    }
                    title="Load built-in 500ms Blink sketch on D13"
                  >
                    Sample: Blink
                  </button>
                </div>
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
                      {Object.entries(selectedSim.pinVoltages).map(([pid, v]) => {
                        const iMa =
                          selectedSim.pinCurrents?.[pid] !== undefined
                            ? selectedSim.pinCurrents[pid] * 1000
                            : undefined;
                        return (
                          <span key={pid} className="pin-chip">
                            {pid}: {v.toFixed(2)}V
                            {iMa !== undefined && Math.abs(iMa) >= 0.1
                              ? ` (${iMa.toFixed(1)}mA)`
                              : ''}
                          </span>
                        );
                      })}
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
            <div className="meta-kv">
              <div className="wire-endpoints-label">
                <strong>{formatWireEndpoints(selectedWire, circuit, library)}</strong>
              </div>
            </div>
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

        {simulationActive && simulationResult && (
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

        {arduinoInstances.length > 0 && (
          <div className="inspector-section">
            <div className="serial-header">
              <h4>Serial Monitor (9600)</h4>
              <button
                className="btn tiny secondary"
                onClick={clearSerialLog}
                disabled={!serialLog}
              >
                Clear
              </button>
            </div>
            <pre ref={serialPreRef} className="serial-output">
              {serialLog ||
                (simulationRunning
                  ? 'Waiting for Serial output...'
                  : 'Press ▶ Run to start Arduino Serial output.')}
            </pre>
            <div className="serial-input-row">
              <input
                value={serialInput}
                onChange={(e) => setSerialInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSendSerial();
                }}
                placeholder="Send to Serial RX..."
                disabled={!simulationRunning || !activeSerialTargetId}
              />
              <button
                className="btn tiny primary"
                onClick={handleSendSerial}
                disabled={!simulationRunning || !activeSerialTargetId || !serialInput.trim()}
              >
                Send
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
