import { useRef } from 'react';
import { exportProjectToCsp, importProjectFromCsp } from '../formats/csp';
import { WIRE_COLORS, useCircuitStore } from '../store/useCircuitStore';
import { downloadUint8Array, readFileAsUint8Array } from '../utils/download';

export function Toolbar({
  onOpenImportCsc,
  onOpenImportModel,
}: {
  onOpenImportCsc: () => void;
  onOpenImportModel: () => void;
}) {
  const projectName = useCircuitStore((s) => s.projectName);
  const createdAt = useCircuitStore((s) => s.createdAt);
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const assets = useCircuitStore((s) => s.assets);
  const viewMode = useCircuitStore((s) => s.viewMode);
  const wireColor = useCircuitStore((s) => s.wireColor);
  const selectedInstanceId = useCircuitStore((s) => s.selectedInstanceId);
  const selectedWireId = useCircuitStore((s) => s.selectedWireId);
  const pendingWireStart = useCircuitStore((s) => s.pendingWireStart);
  const canUndo = useCircuitStore((s) => s.past.length > 0);
  const canRedo = useCircuitStore((s) => s.future.length > 0);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);

  const setProjectName = useCircuitStore((s) => s.setProjectName);
  const setViewMode = useCircuitStore((s) => s.setViewMode);
  const setWireColor = useCircuitStore((s) => s.setWireColor);
  const startSimulation = useCircuitStore((s) => s.startSimulation);
  const stopSimulation = useCircuitStore((s) => s.stopSimulation);
  const undo = useCircuitStore((s) => s.undo);
  const redo = useCircuitStore((s) => s.redo);
  const rotateInstance = useCircuitStore((s) => s.rotateInstance);
  const deleteSelection = useCircuitStore((s) => s.deleteSelection);
  const cancelPendingWire = useCircuitStore((s) => s.cancelPendingWire);
  const loadProject = useCircuitStore((s) => s.loadProject);
  const newProject = useCircuitStore((s) => s.newProject);
  const loadStarterDemo = useCircuitStore((s) => s.loadStarterDemo);
  const setStatus = useCircuitStore((s) => s.setStatus);

  const openFileRef = useRef<HTMLInputElement | null>(null);

  async function handleSaveCsp() {
    try {
      const bytes = await exportProjectToCsp({
        projectName,
        circuit,
        library,
        assets,
        createdAt,
      });
      const safeName = (projectName.trim() || 'circuit').replace(/[^a-zA-Z0-9_-]/g, '_');
      downloadUint8Array(bytes, `${safeName}.csp`);
      setStatus({
        type: 'success',
        text: `Saved self-contained project "${safeName}.csp".`,
      });
    } catch (err) {
      setStatus({
        type: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function handleOpenCsp(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const bytes = await readFileAsUint8Array(file);
      const imported = await importProjectFromCsp(bytes);
      loadProject({
        projectName: imported.manifest.name,
        createdAt: imported.manifest.createdAt,
        circuit: imported.circuit,
        components: imported.components,
        assets: imported.assets,
      });
    } catch (err) {
      setStatus({
        type: 'error',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return (
    <header className="toolbar">
      <div className="toolbar-group brand-group">
        <span className="brand-badge">⚡ Circuit Studio</span>
        <input
          className="project-name-input"
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          aria-label="Project name"
        />
      </div>

      <div className="toolbar-group">
        <button className="btn small secondary" onClick={newProject}>
          New
        </button>
        <button className="btn small secondary" onClick={loadStarterDemo}>
          Demo
        </button>
        <button className="btn small primary" onClick={handleSaveCsp}>
          Save .csp
        </button>
        <button
          className="btn small secondary"
          onClick={() => openFileRef.current?.click()}
        >
          Open .csp
        </button>
        <input
          ref={openFileRef}
          type="file"
          accept=".csp,.zip"
          style={{ display: 'none' }}
          onChange={handleOpenCsp}
        />
      </div>

      <div className="toolbar-group">
        <button className="btn small accent" onClick={onOpenImportCsc}>
          Import .csc
        </button>
        <button className="btn small accent" onClick={onOpenImportModel}>
          Import 3D Model
        </button>
      </div>

      <div className="toolbar-group">
        {simulationRunning ? (
          <button
            className="btn small danger"
            onClick={stopSimulation}
            title="Stop DC simulation"
          >
            ■ Stop
          </button>
        ) : (
          <button
            className="btn small sim-run"
            onClick={startSimulation}
            title="Run steady-state DC simulation"
          >
            ▶ Run DC
          </button>
        )}
      </div>

      <div className="toolbar-group">
        <button
          className="btn small secondary"
          disabled={!canUndo}
          onClick={undo}
          title="Undo (Ctrl+Z)"
        >
          ↶ Undo
        </button>
        <button
          className="btn small secondary"
          disabled={!canRedo}
          onClick={redo}
          title="Redo (Ctrl+Shift+Z)"
        >
          ↷ Redo
        </button>
      </div>

      <div className="toolbar-group">
        <label className="wire-color-picker" title="Active wire color">
          <span>Wire:</span>
          <select
            value={wireColor}
            onChange={(e) => setWireColor(e.target.value)}
          >
            {WIRE_COLORS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>

        {pendingWireStart && (
          <button className="btn small warning" onClick={cancelPendingWire}>
            Cancel Wire
          </button>
        )}

        <button
          className="btn small secondary"
          disabled={!selectedInstanceId}
          onClick={() => selectedInstanceId && rotateInstance(selectedInstanceId, 90)}
          title="Rotate selected component +90° (R)"
        >
          Rotate 90°
        </button>
        <button
          className="btn small danger"
          disabled={!selectedInstanceId && !selectedWireId}
          onClick={deleteSelection}
          title="Delete selected item (Del)"
        >
          Delete
        </button>
      </div>

      <div className="toolbar-group view-switcher">
        {(['split', '2d', '3d'] as const).map((mode) => (
          <button
            key={mode}
            className={`btn small ${viewMode === mode ? 'primary' : 'secondary'}`}
            onClick={() => setViewMode(mode)}
          >
            {mode.toUpperCase()}
          </button>
        ))}
      </div>
    </header>
  );
}
