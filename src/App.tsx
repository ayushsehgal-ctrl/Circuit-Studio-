import { useEffect, useState } from 'react';
import { Editor2D } from './components/Editor2D';
import { Editor3D } from './components/Editor3D';
import { ImportCscModal } from './components/ImportCscModal';
import { ImportModelModal } from './components/ImportModelModal';
import { InspectorSidebar, LibrarySidebar } from './components/Sidebars';
import { Toolbar } from './components/Toolbar';
import { useCircuitStore } from './store/useCircuitStore';
import './App.css';

export function App() {
  const viewMode = useCircuitStore((s) => s.viewMode);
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
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const hydrateFromStorage = useCircuitStore((s) => s.hydrateFromStorage);
  const saveAutosaveNow = useCircuitStore((s) => s.saveAutosaveNow);
  const restoreAutosave = useCircuitStore((s) => s.restoreAutosave);
  const dismissAutosave = useCircuitStore((s) => s.dismissAutosave);
  const recomputeSimulation = useCircuitStore((s) => s.recomputeSimulation);

  const [showImportCsc, setShowImportCsc] = useState(false);
  const [showImportModel, setShowImportModel] = useState(false);

  // Hydrate custom library and check for autosaved project on startup
  useEffect(() => {
    void hydrateFromStorage();
  }, [hydrateFromStorage]);

  // Keep live DC simulation synchronized whenever circuit or library edits occur
  useEffect(() => {
    if (!simulationRunning) return;
    recomputeSimulation();
  }, [simulationRunning, circuit, library, recomputeSimulation]);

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
          target.tagName === 'SELECT')
      ) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && !showImportCsc && !showImportModel) {
        const key = e.key.toLowerCase();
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
    cancelPendingWire,
    deleteSelection,
    redo,
    rotateInstance,
    selectedInstanceId,
    showImportCsc,
    showImportModel,
    undo,
  ]);

  return (
    <div className="app-shell">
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

      {status && (
        <div className={`status-bar ${status.type}`}>
          <span>{status.text}</span>
          <button
            className="icon-btn"
            onClick={() => setStatus(null)}
            aria-label="Dismiss status"
          >
            ✕
          </button>
        </div>
      )}

      <div className="workspace">
        <LibrarySidebar
          onOpenImportCsc={() => setShowImportCsc(true)}
          onOpenImportModel={() => setShowImportModel(true)}
        />

        <main className={`editors-container mode-${viewMode}`}>
          {(viewMode === 'split' || viewMode === '2d') && <Editor2D />}
          {(viewMode === 'split' || viewMode === '3d') && <Editor3D />}
        </main>

        <InspectorSidebar />
      </div>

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
