import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Editor2D } from './components/Editor2D';
import { Editor3D } from './components/Editor3D';
import { ImportCscModal } from './components/ImportCscModal';
import { ImportModelModal } from './components/ImportModelModal';
import { ChevronUpIcon, TerminalIcon } from './components/Icons';
import { SerialDock } from './components/SerialDock';
import { InspectorSidebar, LibrarySidebar } from './components/Sidebars';
import { Toolbar } from './components/Toolbar';
import { useAvrSimulation } from './simulation/useAvrSimulation';
import { serialMonitorVisible, useCircuitStore } from './store/useCircuitStore';
import {
  openExternalCspPayload,
  openProjectCspNative,
  saveProjectCsp,
} from './utils/projectFiles';
import './App.css';

const ArduinoIdeWorkspace = lazy(() => import('./components/ArduinoIdeWorkspace')
  .then(({ ArduinoIdeWorkspace }) => ({ default: ArduinoIdeWorkspace })));

export function App() {
  const viewMode = useCircuitStore((s) => s.viewMode);
  const theme = useCircuitStore((s) => s.theme);
  const splitRatio = useCircuitStore((s) => s.splitRatio);
  const setSplitRatio = useCircuitStore((s) => s.setSplitRatio);
  const status = useCircuitStore((s) => s.status);
  const setStatus = useCircuitStore((s) => s.setStatus);
  const selectedInstanceId = useCircuitStore((s) => s.selectedInstanceId);
  const rotateInstance = useCircuitStore((s) => s.rotateInstance);
  const deleteSelection = useCircuitStore((s) => s.deleteSelection);
  const cancelPendingWire = useCircuitStore((s) => s.cancelPendingWire);
  const undo = useCircuitStore((s) => s.undo);
  const redo = useCircuitStore((s) => s.redo);

  const isHydrated = useCircuitStore((s) => s.isHydrated);
  const pendingAutosave = useCircuitStore((s) => s.pendingAutosave);
  const editRevision = useCircuitStore((s) => s.editRevision);
  const savedRevision = useCircuitStore((s) => s.savedRevision);
  const projectName = useCircuitStore((s) => s.projectName);
  const isDirty = editRevision !== savedRevision;
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationPaused = useCircuitStore((s) => s.simulationPaused);
  const serialOpen = useCircuitStore(serialMonitorVisible);
  const toggleSerial = useCircuitStore((s) => s.toggleSerial);
  const hasSerialOutput = useCircuitStore((s) => s.arduinoIdeInstanceId
    ? s.serialLogs.has(s.arduinoIdeInstanceId) : s.serialLogs.size > 0);
  const arduinoIdeInstanceId = useCircuitStore((s) => s.arduinoIdeInstanceId);
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const hydrateFromStorage = useCircuitStore((s) => s.hydrateFromStorage);
  const saveAutosaveNow = useCircuitStore((s) => s.saveAutosaveNow);
  const restoreAutosave = useCircuitStore((s) => s.restoreAutosave);
  const dismissAutosave = useCircuitStore((s) => s.dismissAutosave);
  const recomputeSimulation = useCircuitStore((s) => s.recomputeSimulation);
  const newProject = useCircuitStore((s) => s.newProject);

  const { sendSerialText } = useAvrSimulation();

  const [showImportCsc, setShowImportCsc] = useState(false);
  const [showImportModel, setShowImportModel] = useState(false);
  const [isResizingSplit, setIsResizingSplit] = useState(false);
  const editorsRef = useRef<HTMLElement | null>(null);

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
    if (!api) return;

    void api.consumePendingCsp().then((payload) => {
      if (payload) {
        void openExternalCspPayload(payload);
      }
    });

    const unsubOpen = api.onOpenCspExternal((payload) => {
      void openExternalCspPayload(payload);
    });

    const unsubMenu = api.onMenuAction((action) => {
      if (action === 'new') {
        newProject();
      } else if (action === 'open') {
        void openProjectCspNative();
      } else if (action === 'save') {
        void saveProjectCsp({ saveAs: false });
      } else if (action === 'save-as') {
        void saveProjectCsp({ saveAs: true });
      } else if (action === 'save-and-close') {
        void saveProjectCsp({ saveAs: false }).then((saved) => {
          if (saved) {
            api.confirmClose();
          }
        });
      }
    });

    return () => {
      unsubOpen();
      unsubMenu();
    };
  }, [newProject]);

  // Keep live DC simulation synchronized whenever circuit or library edits occur
  useEffect(() => {
    if (!simulationRunning && !simulationPaused) return;
    recomputeSimulation();
  }, [simulationRunning, simulationPaused, circuit, library, recomputeSimulation]);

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
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          Boolean(target.closest('.monaco-editor')))
      ) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && !showImportCsc && !showImportModel) {
        const key = e.key.toLowerCase();
        if (key === 'o') {
          e.preventDefault();
          void openProjectCspNative();
          return;
        }
        if (key === 's') {
          e.preventDefault();
          void saveProjectCsp({ saveAs: e.shiftKey });
          return;
        }
        if (key === 'z' && e.shiftKey) {
          e.preventDefault();
          redo();
          return;
        }
        if (key === 'z') {
          e.preventDefault();
          undo();
          return;
        }
        if (key === 'y') {
          e.preventDefault();
          redo();
          return;
        }
      }

      if (arduinoIdeInstanceId) {
        return;
      }

      if (e.key === 'Escape') {
        cancelPendingWire();
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        !showImportCsc &&
        !showImportModel
      ) {
        e.preventDefault();
        deleteSelection();
      } else if (
        (e.key === 'r' || e.key === 'R') &&
        !mod &&
        selectedInstanceId &&
        !showImportCsc &&
        !showImportModel
      ) {
        e.preventDefault();
        rotateInstance(selectedInstanceId, e.shiftKey ? -90 : 90);
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    arduinoIdeInstanceId,
    cancelPendingWire,
    deleteSelection,
    redo,
    rotateInstance,
    selectedInstanceId,
    showImportCsc,
    showImportModel,
    undo,
  ]);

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

  return (
    <div className={`app-shell ${isResizingSplit ? 'is-resizing' : ''}`} data-theme={theme}>
      <Toolbar
        onOpenImportCsc={() => setShowImportCsc(true)}
        onOpenImportModel={() => setShowImportModel(true)}
      />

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

      <div className="workspace">
        <LibrarySidebar
          onOpenImportCsc={() => setShowImportCsc(true)}
          onOpenImportModel={() => setShowImportModel(true)}
        />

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
              <main ref={editorsRef} className={`editors-container mode-${viewMode}`}>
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
              </main>

              <SerialDock onSendSerial={sendSerialText} />
            </>
          )}
        </div>

        <InspectorSidebar />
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
          <span className="status-sep">|</span>
          <button
            className={`status-dock-btn ${serialOpen ? 'active' : ''}`}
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

      {showImportCsc && (
        <ImportCscModal onClose={() => setShowImportCsc(false)} />
      )}
      {showImportModel && (
        <ImportModelModal onClose={() => setShowImportModel(false)} />
      )}
    </div>
  );
}

export default App;
