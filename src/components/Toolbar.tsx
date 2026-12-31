import { useRef } from 'react';
import { WIRE_COLORS, serialMonitorVisible, useCircuitStore } from '../store/useCircuitStore';
import { readFileAsUint8Array } from '../utils/download';
import {
  loadCspBytesIntoStore,
  openProjectCspNative,
  saveProjectCsp,
} from '../utils/projectFiles';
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
  TerminalIcon,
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
  const viewMode = useCircuitStore((s) => s.arduinoIdeInstanceId ? null : s.viewMode);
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
  const serialOpen = useCircuitStore(serialMonitorVisible);
  const isDirty = useCircuitStore((s) => s.editRevision !== s.savedRevision);

  const setProjectName = useCircuitStore((s) => s.setProjectName);
  const setViewMode = useCircuitStore((s) => s.setViewMode);
  const setWireColor = useCircuitStore((s) => s.setWireColor);
  const toggleTheme = useCircuitStore((s) => s.toggleTheme);
  const toggleLibrary = useCircuitStore((s) => s.toggleLibrary);
  const toggleInspector = useCircuitStore((s) => s.toggleInspector);
  const toggleSerial = useCircuitStore((s) => s.toggleSerial);
  const startSimulation = useCircuitStore((s) => s.startSimulation);
  const pauseSimulation = useCircuitStore((s) => s.pauseSimulation);
  const stopSimulation = useCircuitStore((s) => s.stopSimulation);
  const resetSimulation = useCircuitStore((s) => s.resetSimulation);
  const undo = useCircuitStore((s) => s.undo);
  const redo = useCircuitStore((s) => s.redo);
  const rotateInstance = useCircuitStore((s) => s.rotateInstance);
  const deleteSelection = useCircuitStore((s) => s.deleteSelection);
  const cancelPendingWire = useCircuitStore((s) => s.cancelPendingWire);
  const newProject = useCircuitStore((s) => s.newProject);
  const loadStarterDemo = useCircuitStore((s) => s.loadStarterDemo);

  const openFileRef = useRef<HTMLInputElement | null>(null);

  async function handleOpenClick() {
    const handledNatively = await openProjectCspNative();
    if (!handledNatively) {
      openFileRef.current?.click();
    }
  }

  async function handleOpenCsp(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const bytes = await readFileAsUint8Array(file);
    await loadCspBytesIntoStore(bytes, null);
  }

  return (
    <header className="toolbar">
      {/* Brand + Project Name */}
      <div className="toolbar-group brand-group">
        <span className="brand-badge" title="Circuit Studio">
          <BoltIcon size={13} />
        </span>
        <input
          className="project-name-input"
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          aria-label="Project name"
          title="Project name"
        />
      </div>

      <div className="toolbar-divider" />

      {/* File Group (slim icon-only with tooltips) */}
      <div className="toolbar-group" role="group" aria-label="Project files">
        <button
          className="cad-icon-btn"
          onClick={newProject}
          title="New empty project"
          aria-label="New project"
        >
          <FilePlusIcon size={14} />
        </button>
        <button
          className="cad-icon-btn"
          onClick={loadStarterDemo}
          title="Load starter circuit"
          aria-label="Load starter circuit"
        >
          <SparklesIcon size={14} />
        </button>
        <button
          className="cad-icon-btn"
          onClick={() => void handleOpenClick()}
          title="Open .csp project (Ctrl+O)"
          aria-label="Open project"
        >
          <FolderOpenIcon size={14} />
        </button>
        <button
          className={`cad-icon-btn ${isDirty ? 'has-dot' : ''}`}
          onClick={() => void saveProjectCsp({ saveAs: false })}
          title={isDirty ? 'Save .csp project — unsaved changes (Ctrl+S)' : 'Save .csp project (Ctrl+S)'}
          aria-label="Save project"
        >
          <SaveIcon size={14} />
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
        <button
          className="cad-icon-btn"
          onClick={onOpenImportCsc}
          title="Import .csc component package"
          aria-label="Import .csc component"
        >
          <PackageIcon size={14} />
        </button>
        <button
          className="cad-icon-btn"
          onClick={onOpenImportModel}
          title="Import 3D model (.glb / .obj / .stl)"
          aria-label="Import 3D model"
        >
          <CubeIcon size={14} />
        </button>
      </div>

      <div className="toolbar-divider" />

      {/* Edit Group */}
      <div className="toolbar-group" role="group" aria-label="Edit actions">
        <button
          className="cad-icon-btn"
          disabled={!canUndo}
          onClick={undo}
          title="Undo (Ctrl+Z)"
          aria-label="Undo"
        >
          <UndoIcon size={14} />
        </button>
        <button
          className="cad-icon-btn"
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
          <button
            className="btn tiny warning"
            onClick={cancelPendingWire}
            title="Cancel pending wire (Esc)"
          >
            Cancel Wire
          </button>
        )}

        <button
          className="cad-icon-btn"
          disabled={!selectedInstanceId}
          onClick={() => selectedInstanceId && rotateInstance(selectedInstanceId, 90)}
          title="Rotate selected component +90° (R)"
          aria-label="Rotate 90 degrees"
        >
          <RotateIcon size={14} />
        </button>
        <button
          className="cad-icon-btn danger-hover"
          disabled={!selectedInstanceId && !selectedWireId}
          onClick={deleteSelection}
          title="Delete selected item (Del)"
          aria-label="Delete selection"
        >
          <TrashIcon size={14} />
        </button>
      </div>

      <div className="toolbar-spacer" />

      {/* Simulation Group */}
      <div className="toolbar-group sim-group" role="group" aria-label="Simulation controls">
        {simulationRunning ? (
          <button
            className="btn sim-cta active"
            onClick={pauseSimulation}
            title="Pause simulation"
          >
            <PauseIcon size={13} />
            <span>Pause</span>
          </button>
        ) : (
          <button
            className="btn sim-cta"
            onClick={() => startSimulation()}
            title={simulationPaused ? 'Resume simulation' : 'Run DC & Arduino simulation'}
          >
            <PlayIcon size={13} />
            <span>{simulationPaused ? 'Resume' : 'Run'}</span>
          </button>
        )}
        <button
          className="cad-icon-btn"
          onClick={resetSimulation}
          disabled={!simulationRunning && !simulationPaused}
          title="Reset Arduino MCU and Serial Monitor"
          aria-label="Reset simulation"
        >
          <ResetIcon size={14} />
        </button>
        {(simulationRunning || simulationPaused) && (
          <button
            className="cad-icon-btn danger-hover"
            onClick={stopSimulation}
            title="Stop simulation"
            aria-label="Stop simulation"
          >
            <StopIcon size={13} />
          </button>
        )}
      </div>

      <div className="toolbar-divider" />

      {/* View Mode & Panel Toggles */}
      <div className="toolbar-group" role="group" aria-label="Workspace layout">
        <div className="segmented-control">
          {(['split', '2d', '3d'] as const).map((mode) => (
            <button
              key={mode}
              className={`seg-btn ${viewMode === mode ? 'active' : ''}`}
              aria-pressed={viewMode === mode}
              onClick={() => setViewMode(mode)}
              title={`Switch to ${mode === 'split' ? 'Split 2D/3D' : mode.toUpperCase()} view`}
            >
              {mode === 'split' ? 'Split' : mode.toUpperCase()}
            </button>
          ))}
        </div>

        <button
          className={`cad-icon-btn ${libraryOpen ? 'active' : ''}`}
          onClick={toggleLibrary}
          title={libraryOpen ? 'Hide Library panel' : 'Show Library panel'}
          aria-label="Toggle Library panel"
        >
          <PanelLeftIcon size={14} />
        </button>

        <button
          className={`cad-icon-btn ${inspectorOpen ? 'active' : ''}`}
          onClick={toggleInspector}
          title={inspectorOpen ? 'Hide Properties panel' : 'Show Properties panel'}
          aria-label="Toggle Properties panel"
        >
          <PanelRightIcon size={14} />
        </button>

        <button
          className={`cad-icon-btn ${serialOpen ? 'active' : ''}`}
          onClick={toggleSerial}
          title={serialOpen ? 'Hide Serial Monitor' : 'Show Serial Monitor'}
          aria-label="Toggle Serial Monitor"
          aria-pressed={serialOpen}
        >
          <TerminalIcon size={14} />
        </button>

        <button
          className="cad-icon-btn"
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-label="Toggle color theme"
        >
          {theme === 'dark' ? <SunIcon size={14} /> : <MoonIcon size={14} />}
        </button>
      </div>
    </header>
  );
}
