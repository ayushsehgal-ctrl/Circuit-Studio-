import { useRef } from 'react';
import { exportProjectToCsp, importProjectFromCsp } from '../formats/csp';
import { WIRE_COLORS, useCircuitStore } from '../store/useCircuitStore';
import { downloadUint8Array, readFileAsUint8Array } from '../utils/download';
import {
  BoltIcon,
  CubeIcon,
  FilePlusIcon,
  FolderOpenIcon,
  MoonIcon,
  PackageIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PauseIcon,
  PlayIcon,
  RedoIcon,
  ResetIcon,
  RotateIcon,
  SaveIcon,
  SparklesIcon,
  StopIcon,
  SunIcon,
  TrashIcon,
  UndoIcon,
} from './Icons';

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
  const simulationPaused = useCircuitStore((s) => s.simulationPaused);
  const theme = useCircuitStore((s) => s.theme);
  const libraryOpen = useCircuitStore((s) => s.libraryOpen);
  const inspectorOpen = useCircuitStore((s) => s.inspectorOpen);

  const setProjectName = useCircuitStore((s) => s.setProjectName);
  const setViewMode = useCircuitStore((s) => s.setViewMode);
  const setWireColor = useCircuitStore((s) => s.setWireColor);
  const toggleTheme = useCircuitStore((s) => s.toggleTheme);
  const toggleLibrary = useCircuitStore((s) => s.toggleLibrary);
  const toggleInspector = useCircuitStore((s) => s.toggleInspector);
  const startSimulation = useCircuitStore((s) => s.startSimulation);
  const pauseSimulation = useCircuitStore((s) => s.pauseSimulation);
  const stopSimulation = useCircuitStore((s) => s.stopSimulation);
  const resetSimulation = useCircuitStore((s) => s.resetSimulation);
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
      {/* Brand + Project Name */}
      <div className="toolbar-group brand-group">
        <span className="brand-badge">
          <span className="brand-icon">
            <BoltIcon size={14} />
          </span>
          <span className="brand-text">Circuit Studio</span>
        </span>
        <input
          className="project-name-input"
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          aria-label="Project name"
        />
      </div>

      <div className="toolbar-divider" />

      {/* File Group */}
      <div className="toolbar-group" role="group" aria-label="Project files">
        <button className="btn toolbar-btn secondary" onClick={newProject} title="New empty project">
          <FilePlusIcon size={14} />
          <span className="btn-label">New</span>
        </button>
        <button className="btn toolbar-btn secondary" onClick={loadStarterDemo} title="Load Arduino starter demo">
          <SparklesIcon size={14} />
          <span className="btn-label">Demo</span>
        </button>
        <button
          className="btn toolbar-btn secondary"
          onClick={() => openFileRef.current?.click()}
          title="Open .csp project file"
        >
          <FolderOpenIcon size={14} />
          <span className="btn-label">Open</span>
        </button>
        <button className="btn toolbar-btn secondary" onClick={handleSaveCsp} title="Save self-contained .csp project">
          <SaveIcon size={14} />
          <span className="btn-label">Save</span>
        </button>
        <input
          ref={openFileRef}
          type="file"
          accept=".csp,.zip"
          style={{ display: 'none' }}
          onChange={handleOpenCsp}
        />
      </div>

      <div className="toolbar-divider" />

      {/* Import Group */}
      <div className="toolbar-group" role="group" aria-label="Import components">
        <button className="btn toolbar-btn secondary" onClick={onOpenImportCsc} title="Import .csc component package">
          <PackageIcon size={14} />
          <span className="btn-label">.csc</span>
        </button>
        <button className="btn toolbar-btn secondary" onClick={onOpenImportModel} title="Import 3D model (.glb/.obj/.stl)">
          <CubeIcon size={14} />
          <span className="btn-label">3D</span>
        </button>
      </div>

      <div className="toolbar-divider" />

      {/* Edit Group */}
      <div className="toolbar-group" role="group" aria-label="Edit actions">
        <button
          className="btn toolbar-btn icon-only secondary"
          disabled={!canUndo}
          onClick={undo}
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
        >
          <UndoIcon size={14} />
        </button>
        <button
          className="btn toolbar-btn icon-only secondary"
          disabled={!canRedo}
          onClick={redo}
          title="Redo (Ctrl+Shift+Z)"
          aria-label="Redo"
        >
          <RedoIcon size={14} />
        </button>

        <label className="wire-color-picker" title="Active wire color">
          <span
            className="wire-color-dot"
            style={{ backgroundColor: wireColor }}
          />
          <select
            value={wireColor}
            onChange={(e) => setWireColor(e.target.value)}
            aria-label="Wire color"
          >
            {WIRE_COLORS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>

        {pendingWireStart && (
          <button className="btn toolbar-btn warning" onClick={cancelPendingWire}>
            Cancel Wire
          </button>
        )}

        <button
          className="btn toolbar-btn icon-only secondary"
          disabled={!selectedInstanceId}
          onClick={() => selectedInstanceId && rotateInstance(selectedInstanceId, 90)}
          title="Rotate selected component +90° (R)"
          aria-label="Rotate 90 degrees"
        >
          <RotateIcon size={14} />
        </button>
        <button
          className="btn toolbar-btn icon-only danger-ghost"
          disabled={!selectedInstanceId && !selectedWireId}
          onClick={deleteSelection}
          title="Delete selected item (Del)"
          aria-label="Delete selection"
        >
          <TrashIcon size={14} />
        </button>
      </div>

      <div className="toolbar-spacer" />

      {/* Simulation Group (Primary CTA) */}
      <div className="toolbar-group sim-group" role="group" aria-label="Simulation controls">
        {simulationRunning ? (
          <button
            className="btn sim-cta warning"
            onClick={pauseSimulation}
            title="Pause simulation"
          >
            <PauseIcon size={14} />
            <span>Pause</span>
          </button>
        ) : (
          <button
            className="btn sim-cta sim-run"
            onClick={startSimulation}
            title={simulationPaused ? 'Resume simulation' : 'Run DC & Arduino simulation'}
          >
            <PlayIcon size={14} />
            <span>{simulationPaused ? 'Resume' : 'Run'}</span>
          </button>
        )}
        <button
          className="btn toolbar-btn icon-only secondary"
          onClick={resetSimulation}
          disabled={!simulationRunning && !simulationPaused}
          title="Reset Arduino MCU and Serial Monitor"
          aria-label="Reset simulation"
        >
          <ResetIcon size={14} />
        </button>
        {(simulationRunning || simulationPaused) && (
          <button
            className="btn toolbar-btn danger"
            onClick={stopSimulation}
            title="Stop simulation"
          >
            <StopIcon size={13} />
            <span className="btn-label">Stop</span>
          </button>
        )}
      </div>

      <div className="toolbar-divider" />

      {/* View Mode, Sidebar Toggles, Theme */}
      <div className="toolbar-group" role="group" aria-label="Workspace layout">
        <div className="segmented-control">
          {(['split', '2d', '3d'] as const).map((mode) => (
            <button
              key={mode}
              className={`seg-btn ${viewMode === mode ? 'active' : ''}`}
              onClick={() => setViewMode(mode)}
            >
              {mode === 'split' ? 'Split' : mode.toUpperCase()}
            </button>
          ))}
        </div>

        <button
          className={`btn toolbar-btn icon-only ${libraryOpen ? 'active-toggle' : 'secondary'}`}
          onClick={toggleLibrary}
          title={libraryOpen ? 'Collapse Component Library' : 'Expand Component Library'}
          aria-label="Toggle Component Library"
        >
          <PanelLeftIcon size={15} />
        </button>

        <button
          className={`btn toolbar-btn icon-only ${inspectorOpen ? 'active-toggle' : 'secondary'}`}
          onClick={toggleInspector}
          title={inspectorOpen ? 'Collapse Inspector' : 'Expand Inspector'}
          aria-label="Toggle Inspector"
        >
          <PanelRightIcon size={15} />
        </button>

        <button
          className="btn toolbar-btn icon-only secondary"
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-label="Toggle color theme"
        >
          {theme === 'dark' ? <SunIcon size={15} /> : <MoonIcon size={15} />}
        </button>
      </div>
    </header>
  );
}
