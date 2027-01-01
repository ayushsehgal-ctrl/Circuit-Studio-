import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { CommandDialog } from './components/CommandDialog';
import { Editor2D } from './components/Editor2D';
import { Editor3D } from './components/Editor3D';
import { ImportCscModal } from './components/ImportCscModal';
import { ImportModelModal } from './components/ImportModelModal';
import { ChevronUpIcon, TerminalIcon, WaveIcon } from './components/Icons';
import { InstrumentDock } from './components/InstrumentDock';
import { SerialDock } from './components/SerialDock';
import { InspectorSidebar, LibrarySidebar } from './components/Sidebars';
import { Toolbar } from './components/Toolbar';
import { TutorialGuide, type GuideProgress } from './components/TutorialGuide';
import { TutorialHint } from './components/tutorialHint';
import { useAvrSimulation } from './simulation/useAvrSimulation';
import { serialMonitorVisible, useCircuitStore } from './store/useCircuitStore';
import { shortcutFromEvent, shortcutOwner, useShortcuts } from './store/useShortcuts';
import { commands, executeCommand, type CommandId, type CommandOverlay } from './utils/commands';
import { readFileAsUint8Array } from './utils/download';
import {
  loadCspBytesIntoStore,
  openExternalCspPayload,
  openProjectCspNative,
  saveProjectCsp,
} from './utils/projectFiles';
import './App.css';

const ArduinoIdeWorkspace = lazy(() => import('./components/ArduinoIdeWorkspace')
  .then(({ ArduinoIdeWorkspace }) => ({ default: ArduinoIdeWorkspace })));
const PcbWorkspace = lazy(() => import('./components/pcb/PcbWorkspace'));
const ComponentDialog = lazy(() => import('./components/ComponentDialog'));
const BomDialog = lazy(() => import('./components/BomDialog'));
const ExportDrawingDialog = lazy(() => import('./components/ExportDrawingDialog'));
const VersionDialog = lazy(() => import('./components/VersionDialog'));
const TutorialDialog = lazy(() => import('./components/TutorialDialog'));

function SimulationClock() {
  const timeMs = useCircuitStore((s) => s.simulationResult?.timeMs);
  const speed = useCircuitStore((s) => s.simulationSpeed);
  const setSpeed = useCircuitStore((s) => s.setSimulationSpeed);
  if (timeMs === undefined) return null;
  return <span className="simulation-clock">
    <output aria-live="off" aria-label="Simulation time">{(timeMs / 1000).toFixed(3)} s</output>
    <select aria-label="Simulation speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
      {[1, 0.25, 0.1, 0.01].map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
    </select>
  </span>;
}

export function App() {
  const viewMode = useCircuitStore((s) => s.viewMode);
  const theme = useCircuitStore((s) => s.theme);
  const splitRatio = useCircuitStore((s) => s.splitRatio);
  const setSplitRatio = useCircuitStore((s) => s.setSplitRatio);
  const status = useCircuitStore((s) => s.status);
  const setStatus = useCircuitStore((s) => s.setStatus);

  const isHydrated = useCircuitStore((s) => s.isHydrated);
  const pendingAutosave = useCircuitStore((s) => s.pendingAutosave);
  const editRevision = useCircuitStore((s) => s.editRevision);
  const savedRevision = useCircuitStore((s) => s.savedRevision);
  const projectName = useCircuitStore((s) => s.projectName);
  const isDirty = editRevision !== savedRevision;
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationPaused = useCircuitStore((s) => s.simulationPaused);
  const serialOpen = useCircuitStore(serialMonitorVisible);
  const instrument = useCircuitStore((s) => s.instrument);
  const setInstrument = useCircuitStore((s) => s.setInstrument);
  const toggleSerial = useCircuitStore((s) => s.toggleSerial);
  const hasSerialOutput = useCircuitStore((s) => s.arduinoIdeInstanceId
    ? s.serialLogs.has(s.arduinoIdeInstanceId) : s.serialLogs.size > 0);
  const arduinoIdeInstanceId = useCircuitStore((s) => s.arduinoIdeInstanceId);
  const pcb = viewMode === 'pcb' && !arduinoIdeInstanceId;
  const projectSession = useCircuitStore((s) => s.projectSession);
  const circuit = useCircuitStore((s) => s.circuit);
  const hydrateFromStorage = useCircuitStore((s) => s.hydrateFromStorage);
  const saveAutosaveNow = useCircuitStore((s) => s.saveAutosaveNow);
  const restoreAutosave = useCircuitStore((s) => s.restoreAutosave);
  const dismissAutosave = useCircuitStore((s) => s.dismissAutosave);

  const { sendSerialText } = useAvrSimulation();

  const [panel, setPanel] = useState<{ session: number; value: CommandOverlay } | null>(null);
  const overlay = panel?.session === projectSession ? panel.value : null;
  const [progress, setProgress] = useState<GuideProgress | null>(null);
  const guide = progress?.session === projectSession ? progress : null;
  const step = guide?.tutorial.steps[guide.results.length];
  const done = useCircuitStore((s) => step?.check(s) ?? false);
  const hint = done ? undefined : step;
  const setOverlay = useCallback((value: CommandOverlay | null) => {
    setPanel(value ? { session: useCircuitStore.getState().projectSession, value } : null);
  }, []);
  const openFileRef = useRef<HTMLInputElement>(null);
  const [isResizingSplit, setIsResizingSplit] = useState(false);
  const editorsRef = useRef<HTMLElement | null>(null);

  const run = useCallback((id: CommandId) => {
    setOverlay(null);
    executeCommand(id, useCircuitStore.getState(), {
      show: setOverlay,
      openProject: () => {
        if (window.electronAPI) void openProjectCspNative();
        else openFileRef.current?.click();
      },
    });
  }, [setOverlay]);

  // Sync theme attribute on root element for modals & scrollbars
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // Hydrate custom library and check for autosaved project on startup
  useEffect(() => {
    void hydrateFromStorage();
  }, [hydrateFromStorage]);

  // Sync unsaved-changes state to Electron window title & close guard
  useEffect(() => {
    if (window.electronAPI) {
      window.electronAPI.setDirtyState(isDirty, projectName);
      return;
    }
    if (!isDirty) return;
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = '';
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty, projectName]);

  // Desktop IPC: open .csp passed via OS file association & handle native menu actions
  useEffect(() => {
    const api = window.electronAPI;
    if (!api || !isHydrated) return;

    const unsubOpen = api.onOpenCspExternal((payload) => {
      void openExternalCspPayload(payload);
    });

    const unsubMenu = api.onMenuAction((action) => {
      if (action === 'save-and-close') {
        void saveProjectCsp().then((saved) => api.confirmClose(saved));
      } else if (!document.querySelector('dialog[open], .modal-backdrop')) run(action);
    });
    api.rendererReady();

    return () => {
      unsubOpen();
      unsubMenu();
    };
  }, [isHydrated, run]);

  // Debounced autosave whenever the user edits the open project (after hydration & once any restore prompt is resolved)
  useEffect(() => {
    if (!isHydrated || editRevision === 0 || pendingAutosave) return;
    const timer = window.setTimeout(() => {
      void saveAutosaveNow();
    }, 800);
    return () => window.clearTimeout(timer);
  }, [isHydrated, editRevision, pendingAutosave, saveAutosaveNow]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (overlay || e.defaultPrevented || e.isComposing || e.getModifierState('AltGraph')) return;
      const key = shortcutFromEvent(e);
      if (!key) return;
      const id = shortcutOwner(useShortcuts.getState().keys, key);
      if (!id) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('dialog, .modal-backdrop')) return;
      // Keep normal Save available while typing. Text controls and Monaco own
      // their editing keys, including clipboard shortcuts and multi-key chords.
      const saving = (id === 'save' || id === 'save-as') && (key === 'Ctrl+S' || key === 'Ctrl+Shift+S');
      if (!saving && (target?.isContentEditable || target?.closest('input, textarea, select, .monaco-editor'))) return;
      const { group } = commands[id];
      if ((pcb || arduinoIdeInstanceId) && id !== 'undo' && id !== 'redo' && (group === 'Edit' || group === 'Layout')) return;
      e.preventDefault();
      if (!e.repeat) run(id);
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [arduinoIdeInstanceId, pcb, overlay, run]);

  function onDividerPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsResizingSplit(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onDividerPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!isResizingSplit || !editorsRef.current) return;
    const rect = editorsRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const nextRatio = (e.clientX - rect.left) / rect.width;
    setSplitRatio(nextRatio);
  }

  function onDividerPointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    setIsResizingSplit(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }

  return <TutorialHint value={hint}>
    <div className={`app-shell ${isResizingSplit ? 'is-resizing' : ''}`} data-theme={theme}>
      <Toolbar run={run} />
      <input ref={openFileRef} hidden type="file" accept=".csp,.zip" onChange={async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (file) await loadCspBytesIntoStore(await readFileAsUint8Array(file));
      }} />

      {pendingAutosave && (
        <div className="autosave-banner">
          <span>
            Autosaved project available:{' '}
            <strong>{pendingAutosave.projectName}</strong> (
            {pendingAutosave.circuit.instances.length} components,{' '}
            {pendingAutosave.circuit.wires.length} wires · saved{' '}
            {new Date(pendingAutosave.savedAt).toLocaleString()})
          </span>
          <div className="autosave-banner-actions">
            <button
              className="btn small primary"
              onClick={() => void restoreAutosave()}
            >
              Restore Autosave
            </button>
            <button
              className="btn small secondary"
              onClick={() => void dismissAutosave()}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {guide && <TutorialGuide guide={guide} done={done} change={setProgress} />}
      <div className="workspace">
        {!pcb && <LibrarySidebar
          openPart={setOverlay}
          onOpenImportCsc={() => run('import-csc')}
          onOpenImportModel={() => run('import-model')}
        />}

        <div className="center-column">
          {arduinoIdeInstanceId ? (
            <Suspense fallback={<div className="empty-state" role="status">Opening Arduino IDE…</div>}>
              <ArduinoIdeWorkspace
                key={arduinoIdeInstanceId}
                instanceId={arduinoIdeInstanceId}
                onSendSimSerial={sendSerialText}
              />
            </Suspense>
          ) : (
            <>
              {pcb ? (
                <Suspense fallback={<div className="empty-state" role="status">Opening PCB layout…</div>}>
                  <PcbWorkspace key={projectSession} />
                </Suspense>
              ) : <main ref={editorsRef} className={`editors-container mode-${viewMode}`}>
                {viewMode === 'split' ? (
                  <>
                    <div
                      className="split-pane"
                      style={{ flex: `0 0 calc(${(splitRatio * 100).toFixed(2)}% - 2px)` }}
                    >
                      <Editor2D />
                    </div>
                    <div
                      className={`split-divider ${isResizingSplit ? 'dragging' : ''}`}
                      role="separator"
                      aria-orientation="vertical"
                      aria-label="Resize 2D and 3D panes"
                      title="Drag to resize · Double-click to reset 50/50"
                      onPointerDown={onDividerPointerDown}
                      onPointerMove={onDividerPointerMove}
                      onPointerUp={onDividerPointerUp}
                      onDoubleClick={() => setSplitRatio(0.5)}
                    />
                    <div className="split-pane" style={{ flex: '1 1 0' }}>
                      <Editor3D />
                    </div>
                  </>
                ) : viewMode === '2d' ? (
                  <Editor2D />
                ) : (
                  <Editor3D />
                )}
              </main>}

              {instrument && <InstrumentDock panel={instrument} />}
              <SerialDock key={projectSession} onSendSerial={sendSerialText} />
            </>
          )}
        </div>

        {!pcb && <InspectorSidebar openPart={setOverlay} />}
      </div>

      {/* Bottom CAD Status Bar */}
      <footer className={`status-bar ${status?.type ?? 'idle'}`}>
        <div className="status-bar-left">
          <span className="status-message">
            {status ? status.text : 'Ready'}
          </span>
          {status && (
            <button
              className="status-dismiss"
              onClick={() => setStatus(null)}
              aria-label="Dismiss status"
              title="Dismiss message"
            >
              ×
            </button>
          )}
        </div>
        <div className="status-bar-right">
          <span className="status-meta">
            {circuit.instances.length} parts · {circuit.wires.length} wires
          </span>
          <span className="status-sep">|</span>
          <span className="status-meta">
            {simulationRunning ? 'Simulating' : simulationPaused ? 'Paused' : 'Idle'}
          </span>
          <SimulationClock />
          <span className="status-sep">|</span>
          {!arduinoIdeInstanceId && <button className={`status-dock-btn ${instrument ? 'active' : ''}`}
            data-guided={(!instrument && (hint?.target === 'meter' || hint?.target === 'scope')) || undefined}
            onClick={() => setInstrument(instrument ? null : 'meter')} aria-pressed={!!instrument}
            title="Open or close virtual instruments">
            <WaveIcon size={14} /> Instruments <ChevronUpIcon size={11} />
          </button>}
          <button
            className={`status-dock-btn ${serialOpen ? 'active' : ''}`}
            data-guided={hint?.target === 'serial' || undefined}
            onClick={toggleSerial}
            title="Toggle Serial Monitor"
            aria-pressed={serialOpen}
          >
            <TerminalIcon size={11} />
            <span>Serial</span>
            {hasSerialOutput && !serialOpen && <span className="status-dot" />}
            <ChevronUpIcon size={11} />
          </button>
        </div>
      </footer>

      {(overlay === 'palette' || overlay === 'shortcuts') && (
        <CommandDialog key={overlay} editing={overlay === 'shortcuts'} run={run} close={() => setOverlay(null)} />
      )}
      {overlay === 'import-csc' && <ImportCscModal onClose={() => setOverlay(null)} />}
      {overlay === 'import-model' && <ImportModelModal onClose={() => setOverlay(null)} />}
      {overlay === 'bom' && <Suspense fallback={null}><BomDialog close={() => setOverlay(null)} /></Suspense>}
      {overlay === 'export-drawing' && <Suspense fallback={null}><ExportDrawingDialog close={() => setOverlay(null)} /></Suspense>}
      {overlay === 'versions' && <Suspense fallback={null}><VersionDialog close={() => setOverlay(null)} /></Suspense>}
      {overlay === 'tutorials' && <Suspense fallback={null}><TutorialDialog close={() => setOverlay(null)}
        start={(tutorial, session) => setProgress({ session, tutorial, results: [] })} /></Suspense>}
      {overlay && typeof overlay === 'object' && <Suspense fallback={null}>
        <ComponentDialog panel={overlay} close={() => setOverlay(null)} />
      </Suspense>}
    </div>
  </TutorialHint>;
}

export default App;
