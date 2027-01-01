import { useRef, useState } from 'react';
import { PartParameters } from './PartParameters';
import { JointLoad, PhysicsControls } from './PhysicsControls';
import { saveComponentCsc } from '../utils/projectFiles';
import { BLINK_SAMPLE_HEX, STAGE3_DEMO_HEX } from '../simulation/avrSampleHex';
import type { ComponentSimResult } from '../simulation/dcSolver';
import { supportsPhysics } from '../simulation/mechanics/settings';
import { servoRigFor } from '../simulation/servo';
import { useCircuitStore } from '../store/useCircuitStore';
import { shortcutLabel, shortcutTitle, useShortcuts } from '../store/useShortcuts';
import type { ComponentDefinition } from '../types/circuit';
import type { PartPanel } from '../utils/commands';
import { formatWireEndpoints, getWireDisplayLabel, hasPartConnections } from '../utils/wiringRules';
import { ChevronLeftIcon, ChevronRightIcon } from './Icons';
import { NetPanel } from './NetPanel';
import { SelectionPanel } from './SelectionPanel';
import { BlockLibrary } from './BlockLibrary';
import { ChecksPanel } from './ChecksPanel';
import { useTutorialHint } from './tutorialHint';

export function LibrarySidebar({
  openPart,
  onOpenImportCsc,
  onOpenImportModel,
}: {
  openPart: (panel: PartPanel) => void;
  onOpenImportCsc: () => void;
  onOpenImportModel: () => void;
}) {
  const library = useCircuitStore((s) => s.library);
  const assets = useCircuitStore((s) => s.assets);
  const libraryOpen = useCircuitStore((s) => s.libraryOpen);
  const libraryTab = useCircuitStore((s) => s.libraryTab);
  const setLibraryTab = useCircuitStore((s) => s.setLibraryTab);
  const toggleLibrary = useCircuitStore((s) => s.toggleLibrary);
  const addInstance = useCircuitStore((s) => s.addInstance);
  const removeComponentFromLibrary = useCircuitStore((s) => s.removeComponentFromLibrary);
  const clearLibrary = useCircuitStore((s) => s.clearLibrary);
  const restoreBuiltinLibrary = useCircuitStore((s) => s.restoreBuiltinLibrary);
  const setStatus = useCircuitStore((s) => s.setStatus);

  const items = Object.values(library);
  const [query, setQuery] = useState('');
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = items.filter((def) => {
    const words = [def.name, def.category, def.id, def.description, def.manufacturer, def.partNumber].join(' ').toLowerCase();
    return terms.every((term) => words.includes(term));
  });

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
      const saved = await saveComponentCsc(def, asset);
      if (saved) setStatus({ type: 'success', text: `Exported "${saved}".` });
    } catch (err) {
      setStatus({
        type: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return (
    <aside className="sidebar left-sidebar">
      <div className="sidebar-header inspector-header">
        <div className="drawing-switch" role="group" aria-label="Library">
          <button aria-pressed={libraryTab === 'parts'} onClick={() => setLibraryTab('parts')}>Parts ({items.length})</button>
          <button aria-pressed={libraryTab === 'blocks'} onClick={() => setLibraryTab('blocks')}>Blocks</button>
        </div>
        <button
          className="sidebar-collapse-btn"
          onClick={toggleLibrary}
          title="Collapse Library"
          aria-label="Collapse Library"
        >
          <ChevronLeftIcon size={13} />
        </button>
      </div>

      {libraryTab === 'blocks' ? <BlockLibrary /> : <>
      <div className="sidebar-actions">
        <button className="btn small secondary full-width" onClick={() => openPart({ mode: 'edit' })}>
          + New component
        </button>
        <button className="btn small secondary full-width" onClick={onOpenImportModel}
          title="GLB with optional servo joint JSON, glTF, OBJ or STL">
          + 3D Model / Servo Rig
        </button>
        <button className="btn small secondary full-width" onClick={onOpenImportCsc}>
          + Component (.csc)
        </button>
        <input className="part-search" type="search" placeholder="Search parts…" aria-label="Search parts"
          value={query} onChange={(e) => setQuery(e.target.value)} />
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
        ) : !matches.length ? (
          <div className="empty-state">No matches. <button className="btn tiny secondary" onClick={() => setQuery('')}>Clear search</button></div>
        ) : (
          matches.map((def) => (
            <div key={def.id} className="library-item">
              <div className="library-item-info">
                <div className="library-item-name">{def.name}</div>
                <div className="library-item-meta">
                  {def.category} · {def.pins.length} pins
                  {def.model3D.builtinType === 'esp32' && ' · wiring only'}
                  {def.model3D.kind === 'mesh' ? ` · ${def.model3D.format?.toUpperCase()}` : ''}
                  {def.model3D.servoRig && ` · ${def.model3D.servoRig.joints.length} joints`}
                </div>
              </div>
              <div className="library-item-btns library-item-actions">
                <button
                  className="btn tiny primary"
                  onClick={() => addInstance(def.id)}
                  title="Place on circuit"
                >
                  Place
                </button>
                <button className="btn tiny secondary" title={`Datasheet & pinout · ${def.name}`}
                  onClick={() => openPart({ mode: 'datasheet', partId: def.id })}>Pinout</button>
                <button className="btn tiny secondary" title={def.isBuiltin ? 'Edit a copy' : 'Edit component'}
                  onClick={() => openPart({ mode: 'edit', partId: def.id })}>Edit</button>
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
      </>}
    </aside>
  );
}

function ServoReadout({ def, sim }: { def: ComponentDefinition; sim?: ComponentSimResult }) {
  const rig = servoRigFor(def);
  if (!rig) return null;
  return (
    <div className="inspector-section servo-readout">
      <h4>Servo joints {sim && <span>{sim.voltageV.toFixed(1)} V</span>}</h4>
      {rig.joints.map(({ node, servoPin, minDeg, maxDeg }, index) => {
        const reading = sim?.servoJoints?.[index];
        const joint = sim?.motion?.joints[index];
        const angle = joint?.angleDeg ?? reading?.angleDeg;
        const text = angle !== undefined ? `${Number(angle.toFixed(1))}°` : undefined;
        const limited = reading && reading.angleDeg !== reading.commandDeg;
        const signal = def.pins.find((pin) => pin.id === servoPin)?.name;
        return (
          <div className={`servo-joint${limited ? ' limited' : ''}`} key={node}>
            <div>
              <span><code>{signal}</code> {node}</span>
              <strong title={joint && 'Actual angle'}>{text ?? '—'}</strong>
            </div>
            <meter aria-label={`${node} angle`} min={minDeg} max={maxDeg}
              aria-valuetext={text ?? (sim ? 'No signal' : 'Idle')}
              value={angle ?? minDeg} />
            <div className="servo-detail">
              <span title={reading ? `${reading.pulseUs} µs` : undefined}>
                {reading ? `${reading.source} sent ${reading.commandDeg}°` : sim ? 'No signal' : 'Idle'}
              </span>
              <span>{limited && 'Limit · '}{minDeg}–{maxDeg}°</span>
            </div>
            {joint && <JointLoad joint={joint} state={!reading ? 'Free' : Math.abs(reading.angleDeg - joint.angleDeg) < 1 ? 'Holding' : 'Driving'} />}
          </div>
        );
      })}
      {!sim && <span className="muted">Run to see live angles.</span>}
      {sim && !sim.servoJoints?.some(Boolean) && <span className="check-warning">{sim.statusText}</span>}
    </div>
  );
}

export function InspectorSidebar({ openPart }: { openPart: (panel: PartPanel) => void }) {
  const { highlight } = useTutorialHint();
  const keys = useShortcuts((s) => s.keys);
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const inspectorOpen = useCircuitStore((s) => s.inspectorOpen);
  const inspectorTab = useCircuitStore((s) => s.inspectorTab);
  const setInspectorTab = useCircuitStore((s) => s.setInspectorTab);
  const inspectNet = useCircuitStore((s) => s.inspectNet);
  const toggleInspector = useCircuitStore((s) => s.toggleInspector);
  const selectedInstanceId = useCircuitStore((s) => s.selectedInstanceId);
  const selectedWireId = useCircuitStore((s) => s.selectedWireId);
  const multi = useCircuitStore((s) => s.selectedInstanceIds.length + s.selectedWireIds.length > 1);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationPaused = useCircuitStore((s) => s.simulationPaused);
  const simulationActive = simulationRunning || simulationPaused;
  const simulationResult = useCircuitStore((s) => s.simulationResult);

  const moveInstance = useCircuitStore((s) => s.moveInstance);
  const rotateInstance = useCircuitStore((s) => s.rotateInstance);
  const setInstanceRotation = useCircuitStore((s) => s.setInstanceRotation);
  const renameInstance = useCircuitStore((s) => s.renameInstance);
  const updateInstanceProperties = useCircuitStore((s) => s.updateInstanceProperties);
  const toggleSwitch = useCircuitStore((s) => s.toggleSwitch);
  const loadArduinoFirmware = useCircuitStore((s) => s.loadArduinoFirmware);
  const clearArduinoFirmware = useCircuitStore((s) => s.clearArduinoFirmware);
  const openArduinoIde = useCircuitStore((s) => s.openArduinoIde);
  const setStatus = useCircuitStore((s) => s.setStatus);
  const deleteInstance = useCircuitStore((s) => s.deleteInstance);
  const deleteWire = useCircuitStore((s) => s.deleteWire);
  const swapPartWireDirection = useCircuitStore((s) => s.swapPartWireDirection);

  const hexInputRef = useRef<HTMLInputElement | null>(null);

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
  const hasLedResistor = selectedDef?.model3D.builtinType === 'led' && !!selectedInstance?.properties?.seriesResistanceOhm;
  const junction = hasLedResistor ? selectedSim?.ledJunction : undefined;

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

  if (!inspectorOpen) {
    return (
      <aside className="sidebar-rail right-rail">
        <button
          className="rail-toggle-btn"
          onClick={toggleInspector}
          title="Expand Properties"
          aria-label="Expand Properties"
        >
          <ChevronLeftIcon size={14} />
          <span className="rail-label">Properties</span>
        </button>
      </aside>
    );
  }

  return (
    <aside className="sidebar right-sidebar">
      <div className="sidebar-header inspector-header">
        <div className="drawing-switch" role="group" aria-label="Inspector">
          <button aria-pressed={inspectorTab === 'properties'} onClick={() => setInspectorTab('properties')}>Properties</button>
          <button aria-pressed={inspectorTab === 'nets'} title={shortcutTitle(keys, 'nets')} onClick={() => setInspectorTab('nets')}>Nets</button>
          <button aria-pressed={inspectorTab === 'checks'} title={shortcutTitle(keys, 'checks')} onClick={() => setInspectorTab('checks')}>Checks</button>
        </div>
        <button
          className="sidebar-collapse-btn"
          onClick={toggleInspector}
          title="Collapse Properties"
          aria-label="Collapse Properties"
        >
          <ChevronRightIcon size={13} />
        </button>
      </div>

      {inspectorTab === 'checks' ? <ChecksPanel /> : inspectorTab === 'nets' ? <NetPanel /> : (
      <div className="inspector-body">
        {multi ? <SelectionPanel /> : selectedInstance && selectedDef ? (
          <>
            <div className="inspector-section">
              <h3>{selectedDef.name}</h3>
              <p className="muted">{selectedDef.description}</p>
              <div className="library-item-actions">
                <button className="btn small secondary" onClick={() => openPart({ mode: 'datasheet', partId: selectedDef.id })}>Datasheet & pinout</button>
                <button className="btn small secondary" onClick={() => openPart({ mode: 'edit', partId: selectedDef.id })}>
                  {selectedDef.isBuiltin ? 'Edit copy' : 'Edit part'}
                </button>
              </div>
            </div>

            <ServoReadout def={selectedDef} sim={selectedSim} />
            {supportsPhysics(selectedDef) && <PhysicsControls key={`motion-${selectedInstance.id}`}
              def={selectedDef} instance={selectedInstance} sim={selectedSim} />}
            <PartParameters key={selectedInstance.id} kind={selectedDef.model3D.builtinType} instance={selectedInstance} />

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

              {selectedDef.pins.length === 2 && hasPartConnections(circuit, selectedInstance.id) && (
                  <button
                    className="btn small secondary full-width"
                    onClick={() => swapPartWireDirection(selectedInstance.id)}
                    title="Swap the wires and net labels on this part's two pins"
                  >
                    Swap Wire Direction ⇄
                  </button>
                )}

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
                    <label htmlFor="resistor-value">Resistance (Ω)</label>
                    <input
                      id="resistor-value"
                      {...highlight('resistance', selectedInstance.id)}
                      type="number"
                      step="any"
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
                  <h4>Arduino IDE & Firmware</h4>
                  <button
                    {...highlight('ide', selectedInstance.id)}
                    className="btn small primary full-width"
                  onClick={() => openArduinoIde(selectedInstance.id)}
                  title="Open the built-in Arduino IDE workspace for this board"
                >
                  Open Arduino IDE
                </button>
                <div className="meta-kv">
                  <div>
                    Sketch:{' '}
                    <strong>
                      {selectedInstance.properties?.sketchFileName ?? 'Blink.ino'}
                    </strong>
                  </div>
                  <div>
                    Firmware:{' '}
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

            {selectedSim && !servoRigFor(selectedDef) && (
              <div className={`inspector-section ${selectedSim.limitExceeded ? 'sim-card-warn' : 'sim-card'}`}>
                <h4>Simulation Readout</h4>
                {!selectedSim.simulated ? (
                  <div className="muted">{selectedSim.kind === 'esp32' ? 'Wiring only' : 'Not simulated (no DC model for this custom part).'}</div>
                ) : (
                  <div className="meta-kv">
                    <div>Status: <strong>{selectedSim.statusText}</strong></div>
                    <div>{junction ? 'Terminal voltage' : 'Voltage'}: {selectedSim.voltageV.toFixed(2)} V</div>
                    <div>Current: {(selectedSim.currentA * 1000).toFixed(2)} mA</div>
                    <div>{junction ? 'Total power' : 'Power'}: {(selectedSim.powerW * 1000).toFixed(1)} mW</div>
                    {junction && <>
                      <div>LED: {junction.voltageV.toFixed(2)} V · {(junction.powerW * 1000).toFixed(1)} mW</div>
                      <div>Resistor: {(selectedSim.voltageV - junction.voltageV).toFixed(2)} V · {((selectedSim.powerW - junction.powerW) * 1000).toFixed(1)} mW</div>
                    </>}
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
              <h4>{hasLedResistor ? 'LED limits' : 'Electrical Limits'}</h4>
              <div className="meta-kv">
                {selectedDef.electricalLimits.maxVoltageV !== undefined && (
                  <div>Max Voltage: {selectedDef.electricalLimits.maxVoltageV} V</div>
                )}
                {selectedDef.electricalLimits.maxCurrentMa !== undefined && (
                  <div>Max Current: {selectedDef.electricalLimits.maxCurrentMa} mA</div>
                )}
                {selectedDef.electricalLimits.powerRatingMw !== undefined && (
                  <div>Power Rating: {selectedDef.electricalLimits.powerRatingMw} mW</div>
                )}
                {selectedDef.electricalLimits.resistanceOhm !== undefined && (
                  <div>Resistance: {selectedInstance.properties?.resistanceOhm ?? selectedDef.electricalLimits.resistanceOhm} Ω</div>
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
                  <button key={p.id} className="pin-chip" title={`Label ${p.name} or connect to a bus`}
                    onClick={() => inspectNet({ instanceId: selectedInstance.id, pinId: p.id })}>
                    {p.name} <em>({p.type})</em>
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : selectedWire ? (
          <div className="inspector-section">
            <h3>
              Wire{' '}
              {getWireDisplayLabel(
                selectedWire,
                Math.max(0, circuit.wires.findIndex((w) => w.id === selectedWire.id))
              )}
            </h3>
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
            <button className="btn small secondary" onClick={() => inspectNet({ wireId: selectedWire.id })}>Net label / bus</button>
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
              Shift-click parts or wires to multi-select. In 2D, drag a box to select or {shortcutLabel('Alt')}-drag to pan. Double-click a switch to toggle it.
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
              Diagnostics ({simulationResult.warnings.length})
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
      </div>)}
    </aside>
  );
}
