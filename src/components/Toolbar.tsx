import { WIRE_COLORS, serialMonitorVisible, useCircuitStore } from '../store/useCircuitStore';
import { shortcutLabel, shortcutTitle, useShortcuts } from '../store/useShortcuts';
import { commands, type CommandId } from '../utils/commands';
import { useTutorialHint } from './tutorialHint';
import {
  BoltIcon,
  BookIcon,
  CopyIcon,
  CubeIcon,
  ExportIcon,
  FilePlusIcon,
  FolderOpenIcon,
  HistoryIcon,
  MaterialsIcon,
  MoonIcon,
  PackageIcon,
  PanelLeftIcon,
  PanelRightIcon,
  PasteIcon,
  PauseIcon,
  PlayIcon,
  RedoIcon,
  ResetIcon,
  RotateIcon,
  SaveIcon,
  SearchIcon,
  SparklesIcon,
  StopIcon,
  SunIcon,
  TerminalIcon,
  TrashIcon,
  UndoIcon,
} from './Icons';

export function Toolbar({ run }: { run: (id: CommandId) => void }) {
  const { highlight } = useTutorialHint();
  const keys = useShortcuts((s) => s.keys);
  const projectName = useCircuitStore((s) => s.projectName);
  const viewMode = useCircuitStore((s) => s.arduinoIdeInstanceId ? null : s.viewMode);
  const wireColor = useCircuitStore((s) => s.wireColor);
  const selected = useCircuitStore(commands.copy.enabled);
  const canRotate = useCircuitStore(commands.rotate.enabled);
  const canPaste = useCircuitStore(commands.paste.enabled);
  const pendingWireStart = useCircuitStore((s) => s.pendingWireStart);
  const canUndo = useCircuitStore(commands.undo.enabled);
  const canRedo = useCircuitStore(commands.redo.enabled);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationPaused = useCircuitStore((s) => s.simulationPaused);
  const theme = useCircuitStore((s) => s.theme);
  const libraryOpen = useCircuitStore((s) => s.libraryOpen);
  const inspectorOpen = useCircuitStore((s) => s.inspectorOpen);
  const serialOpen = useCircuitStore(serialMonitorVisible);
  const isDirty = useCircuitStore((s) => s.editRevision !== s.savedRevision);

  const setProjectName = useCircuitStore((s) => s.setProjectName);
  const setWireColor = useCircuitStore((s) => s.setWireColor);

  function action(id: CommandId, title?: string) {
    const target = id === 'run' && simulationRunning ? 'pause' : id;
    const visible = id !== viewMode && !(id === 'run' && !viewMode);
    return { onClick: () => run(id), title: shortcutTitle(keys, id, title), ...(visible && highlight(target)) };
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
          {...action('new', 'New empty project')}
          aria-label="New project"
        >
          <FilePlusIcon size={14} />
        </button>
        <button
          className="cad-icon-btn"
          {...action('starter')}
          aria-label="Load starter circuit"
        >
          <SparklesIcon size={14} />
        </button>
        <button className="cad-icon-btn" {...action('tutorials')} aria-label="Tutorials and example projects" aria-haspopup="dialog">
          <BookIcon size={15} />
        </button>
        <button
          className="cad-icon-btn"
          {...action('open')}
          aria-label="Open project"
        >
          <FolderOpenIcon size={14} />
        </button>
        <button
          className={`cad-icon-btn ${isDirty ? 'has-dot' : ''}`}
          {...action('save', isDirty ? 'Save .csp project — unsaved changes' : 'Save .csp project')}
          aria-label="Save project"
        >
          <SaveIcon size={14} />
        </button>
        <button className="cad-icon-btn" {...action('versions')} aria-label="Version history" aria-haspopup="dialog">
          <HistoryIcon />
        </button>
        <button className="cad-icon-btn" {...action('bom')} aria-label="Bill of materials" aria-haspopup="dialog">
          <MaterialsIcon />
        </button>
        <button className="cad-icon-btn" {...action('export-drawing')} aria-label="Export drawing" aria-haspopup="dialog">
          <ExportIcon />
        </button>
      </div>

      <div className="toolbar-divider" />

      {/* Import Group */}
      <div className="toolbar-group" role="group" aria-label="Import components">
        <button
          className="cad-icon-btn"
          {...action('import-csc')}
          aria-label="Import .csc component"
        >
          <PackageIcon size={14} />
        </button>
        <button
          className="cad-icon-btn"
          {...action('import-model', 'Import 3D model (GLB + optional joint JSON, glTF, OBJ or STL)')}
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
          {...action('undo')}
          aria-label="Undo"
        >
          <UndoIcon size={14} />
        </button>
        <button
          className="cad-icon-btn"
          disabled={!canRedo}
          {...action('redo')}
          aria-label="Redo"
        >
          <RedoIcon size={14} />
        </button>
        {viewMode === 'pcb' ? (
          <button className="btn small" {...action('schematic')}>Schematic</button>
        ) : <>
        <button className="cad-icon-btn" disabled={!selected} {...action('copy')} aria-label="Copy selection">
          <CopyIcon />
        </button>
        <button className="cad-icon-btn" disabled={!canPaste} {...action('paste')} aria-label="Paste selection">
          <PasteIcon />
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
            {...action('cancelWire')}
          >
            Cancel Wire
          </button>
        )}

        <button
          className="cad-icon-btn"
          disabled={!canRotate}
          {...action('rotate')}
          aria-label="Rotate 90 degrees"
        >
          <RotateIcon size={14} />
        </button>
        <button
          className="cad-icon-btn danger-hover"
          disabled={!selected}
          {...action('delete')}
          aria-label="Delete selection"
        >
          <TrashIcon size={14} />
        </button>
        </>}
      </div>

      <div className="toolbar-spacer" />

      <button className="btn command-trigger" {...action('palette')} aria-label="Command palette" aria-haspopup="dialog">
        <SearchIcon size={13} /><span>Commands</span>
        {!!keys.palette.length && <kbd>{shortcutLabel(keys.palette[0])}</kbd>}
      </button>

      <div className="toolbar-spacer" />

      {/* Simulation Group */}
      <div className="toolbar-group sim-group" role="group" aria-label="Simulation controls">
        {simulationRunning ? (
          <button
            className="btn sim-cta active"
            {...action('run', 'Pause simulation')}
          >
            <PauseIcon size={13} />
            <span>Pause</span>
          </button>
        ) : (
          <button
            className="btn sim-cta"
            {...action('run', simulationPaused ? 'Resume simulation' : 'Run circuit & Arduino simulation')}
          >
            <PlayIcon size={13} />
            <span>{simulationPaused ? 'Resume' : 'Run'}</span>
          </button>
        )}
        <button
          className="cad-icon-btn"
          {...action('reset', 'Reset time, components, Arduino and serial logs')}
          disabled={!simulationRunning && !simulationPaused}
          aria-label="Reset simulation"
        >
          <ResetIcon size={14} />
        </button>
        {(simulationRunning || simulationPaused) && (
          <button
            className="cad-icon-btn danger-hover"
            {...action('stop')}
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
          {(['split', '2d', '3d', 'pcb'] as const).map((mode) => (
            <button
              key={mode}
              className={`seg-btn ${viewMode === mode ? 'active' : ''}`}
              aria-pressed={viewMode === mode}
              {...action(mode, `Switch to ${mode === 'split' ? 'Split 2D/3D' : mode.toUpperCase()} view`)}
            >
              {mode === 'split' ? 'Split' : mode.toUpperCase()}
            </button>
          ))}
        </div>

        <button
          className={`cad-icon-btn ${libraryOpen ? 'active' : ''}`}
          {...action('library', libraryOpen ? 'Hide Library panel' : 'Show Library panel')}
          aria-label="Toggle Library panel"
        >
          <PanelLeftIcon size={14} />
        </button>

        <button
          className={`cad-icon-btn ${inspectorOpen ? 'active' : ''}`}
          {...action('inspector', inspectorOpen ? 'Hide Properties panel' : 'Show Properties panel')}
          aria-label="Toggle Properties panel"
        >
          <PanelRightIcon size={14} />
        </button>

        <button
          className={`cad-icon-btn ${serialOpen ? 'active' : ''}`}
          {...action('serial', serialOpen ? 'Hide Serial Monitor' : 'Show Serial Monitor')}
          aria-label="Toggle Serial Monitor"
          aria-pressed={serialOpen}
        >
          <TerminalIcon size={14} />
        </button>

        <button
          className="cad-icon-btn"
          {...action('theme', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme')}
          aria-label="Toggle color theme"
        >
          {theme === 'dark' ? <SunIcon size={14} /> : <MoonIcon size={14} />}
        </button>
      </div>
    </header>
  );
}
