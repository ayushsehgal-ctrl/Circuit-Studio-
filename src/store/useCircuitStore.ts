import { create } from 'zustand';
import { DEFAULT_BLINK_SKETCH } from '../data/arduinoExamples';
import { BUILTIN_COMPONENTS } from '../data/builtinComponents';
import type { ArduinoPinSnapshot } from '../simulation/arduinoPinMap';
import { STAGE3_DEMO_HEX } from '../simulation/avrSampleHex';
import { solveCircuitDC, type SimulationResult } from '../simulation/dcSolver';
import { parseIntelHex } from '../simulation/intelHex';
import {
  indexedDbPersistence,
  type PersistenceBackend,
} from '../storage/persistence';
import type {
  AssetBinary,
  AutosaveSnapshot,
  CircuitData,
  ComponentDefinition,
  ComponentInstance,
  ComponentInstanceProperties,
  EditorTool,
  PinRef,
  Vec3,
  ViewMode,
  Wire,
} from '../types/circuit';
import { normalizeAngle, snapToGrid } from '../utils/geometry';
import {
  allocateNextWireLabel,
  auditCircuitWiring,
  ensureCircuitWireLabels,
  formatPinEndpoint,
  formatWireEndpoints,
  getWireDisplayLabel,
  samePinRef,
  validateInsertInWire,
  validateNewWire,
  validateReconnectWireEnd,
} from '../utils/wiringRules';

const MAX_HISTORY = 100;

let persistenceBackend: PersistenceBackend = indexedDbPersistence;

/**
 * Allows swapping the persistence backend (e.g. in-memory backend for unit tests).
 */
export function setPersistenceBackend(backend: PersistenceBackend): void {
  persistenceBackend = backend;
}

export function getPersistenceBackend(): PersistenceBackend {
  return persistenceBackend;
}

export interface StatusBanner {
  type: 'info' | 'success' | 'warning' | 'error';
  text: string;
}

export type UiTheme = 'dark' | 'light';

function loadInitialTheme(): UiTheme {
  try {
    const saved = window.localStorage.getItem('circuit-studio-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore in non-browser test environments
  }
  return 'dark';
}

export interface CircuitStudioState {
  projectName: string;
  createdAt: string;
  library: Record<string, ComponentDefinition>;
  assets: Record<string, AssetBinary>;
  circuit: CircuitData;
  selectedInstanceId: string | null;
  selectedWireId: string | null;
  activeTool: EditorTool;
  viewMode: ViewMode;
  pendingWireStart: PinRef | null;
  wireColor: string;
  status: StatusBanner | null;

  // Undo/Redo history
  past: CircuitData[];
  future: CircuitData[];
  transactionBaseline: CircuitData | null;

  // Persistence & Autosave
  isHydrated: boolean;
  pendingAutosave: AutosaveSnapshot | null;
  lastAutosavedAt: string | null;
  editRevision: number;
  savedRevision: number;
  currentFilePath: string | null;

  // DC + Arduino MCU Simulation (Stages 2 & 3)
  simulationRunning: boolean;
  simulationPaused: boolean;
  simulationResult: SimulationResult | null;
  arduinoSnapshots: Record<string, ArduinoPinSnapshot>;
  serialLog: string;
  simResetNonce: number;

  // UI Layout & Theme
  theme: UiTheme;
  libraryOpen: boolean;
  inspectorOpen: boolean;
  serialOpen: boolean;
  splitRatio: number;
  fitViewNonce: number;
  arduinoIdeInstanceId: string | null;

  // Project actions
  setProjectName: (name: string) => void;
  setStatus: (status: StatusBanner | null) => void;
  setActiveTool: (tool: EditorTool) => void;
  setViewMode: (mode: ViewMode) => void;
  setWireColor: (color: string) => void;
  setTheme: (theme: UiTheme) => void;
  toggleTheme: () => void;
  setLibraryOpen: (open: boolean) => void;
  toggleLibrary: () => void;
  setInspectorOpen: (open: boolean) => void;
  toggleInspector: () => void;
  setSerialOpen: (open: boolean) => void;
  toggleSerial: () => void;
  setSplitRatio: (ratio: number) => void;
  triggerFitView: () => void;
  openArduinoIde: (instanceId: string) => void;
  closeArduinoIde: () => void;
  updateArduinoSketch: (
    instanceId: string,
    patch: {
      sketchCode?: string;
      sketchFileName?: string;
      boardFqbn?: string;
    }
  ) => void;

  // Simulation actions
  startSimulation: () => void;
  pauseSimulation: () => void;
  stopSimulation: () => void;
  resetSimulation: () => void;
  recomputeSimulation: () => void;
  applyArduinoSnapshots: (snapshots: Record<string, ArduinoPinSnapshot>) => void;
  appendSerialOutput: (text: string) => void;
  clearSerialLog: () => void;
  loadArduinoFirmware: (instanceId: string, hex: string, fileName: string) => void;
  clearArduinoFirmware: (instanceId: string) => void;

  // History actions
  beginTransaction: () => void;
  commitTransaction: () => void;
  undo: () => void;
  redo: () => void;
  clearHistory: () => void;

  // Persistence actions
  hydrateFromStorage: () => Promise<void>;
  saveAutosaveNow: () => Promise<void>;
  restoreAutosave: () => Promise<void>;
  dismissAutosave: () => Promise<void>;

  // Library actions
  registerComponent: (def: ComponentDefinition, asset?: AssetBinary) => void;
  removeComponentFromLibrary: (componentId: string) => void;
  clearLibrary: () => void;
  restoreBuiltinLibrary: () => void;

  // Circuit editing actions (shared between 2D and 3D)
  addInstance: (componentId: string, position?: Partial<Vec3>) => ComponentInstance | null;
  moveInstance: (
    instanceId: string,
    position: Partial<Vec3>,
    snap?: boolean,
    recordHistory?: boolean
  ) => void;
  rotateInstance: (instanceId: string, deltaDeg: number) => void;
  setInstanceRotation: (instanceId: string, rotationDeg: number) => void;
  renameInstance: (instanceId: string, label: string) => void;
  updateInstanceProperties: (
    instanceId: string,
    patch: Partial<ComponentInstanceProperties>
  ) => void;
  toggleSwitch: (instanceId: string) => void;
  deleteInstance: (instanceId: string) => void;

  // Selection
  selectInstance: (instanceId: string | null) => void;
  selectWire: (wireId: string | null) => void;
  deleteSelection: () => void;

  // Wiring
  handlePinClick: (pinRef: PinRef) => void;
  addWire: (from: PinRef, to: PinRef, color?: string) => Wire | null;
  deleteWire: (wireId: string) => void;
  reconnectWireEnd: (wireId: string, end: 'from' | 'to', newPin: PinRef) => boolean;
  insertPartInWire: (
    instanceId: string,
    wireId: string,
    reversed?: boolean
  ) => { firstWire: Wire; secondWire: Wire } | null;
  swapPartWireDirection: (instanceId: string) => boolean;
  cancelPendingWire: () => void;

  // Save/Load
  loadProject: (payload: {
    projectName: string;
    createdAt: string;
    circuit: CircuitData;
    components: ComponentDefinition[];
    assets: AssetBinary[];
    replaceLibrary?: boolean;
    filePath?: string | null;
  }) => void;
  markProjectSaved: (filePath?: string | null) => void;
  newProject: () => void;
  loadStarterDemo: () => void;
}

function makeBuiltinLibrary(): Record<string, ComponentDefinition> {
  const map: Record<string, ComponentDefinition> = {};
  for (const comp of BUILTIN_COMPONENTS) {
    map[comp.id] = comp;
  }
  return map;
}

function makeStarterCircuit(): CircuitData {
  return {
    instances: [
      {
        id: 'inst-uno-1',
        componentId: 'builtin-arduino-uno',
        label: 'U1',
        position: { x: -20, y: 0, z: 0 },
        rotationDeg: 0,
        properties: {
          firmwareHex: STAGE3_DEMO_HEX,
          firmwareFileName: 'stage3_demo.ino.hex',
          sketchCode: DEFAULT_BLINK_SKETCH,
          sketchFileName: 'Blink.ino',
          boardFqbn: 'arduino:avr:uno',
        },
      },
      {
        id: 'inst-led-1',
        componentId: 'builtin-led',
        label: 'D1',
        position: { x: 52, y: 0, z: 0 },
        rotationDeg: 0,
      },
    ],
    wires: [
      {
        id: 'wire-1',
        label: 'W1',
        from: { instanceId: 'inst-uno-1', pinId: 'd13' },
        to: { instanceId: 'inst-led-1', pinId: 'anode' },
        color: '#2563eb',
      },
      {
        id: 'wire-2',
        label: 'W2',
        from: { instanceId: 'inst-led-1', pinId: 'cathode' },
        to: { instanceId: 'inst-uno-1', pinId: 'gnd1' },
        color: '#6b7280',
      },
    ],
    nextWireNumber: 3,
  };
}

function cloneCircuit(circuit: CircuitData): CircuitData {
  return {
    instances: circuit.instances.map((i) => ({
      ...i,
      position: { ...i.position },
      ...(i.properties ? { properties: { ...i.properties } } : {}),
    })),
    wires: circuit.wires.map((w) => ({
      ...w,
      from: { ...w.from },
      to: { ...w.to },
      ...(w.waypoints ? { waypoints: w.waypoints.map((pt) => ({ ...pt })) } : {}),
    })),
    ...(circuit.nextWireNumber !== undefined
      ? { nextWireNumber: circuit.nextWireNumber }
      : {}),
  };
}

function circuitsEqual(a: CircuitData, b: CircuitData): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function pushHistory(past: CircuitData[], snapshot: CircuitData): CircuitData[] {
  const next = [...past, cloneCircuit(snapshot)];
  return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
}

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

function nextLabelForComponent(
  def: ComponentDefinition,
  instances: ComponentInstance[]
): string {
  const prefix =
    def.category === 'microcontroller'
      ? 'U'
      : def.category === 'passive'
        ? 'R'
        : def.category === 'indicator'
          ? 'D'
          : def.category === 'actuator'
            ? 'M'
            : def.category === 'power'
              ? 'BAT'
              : def.category === 'control'
                ? 'SW'
                : 'C';
  let idx = 1;
  const used = new Set(instances.map((i) => i.label));
  while (used.has(`${prefix}${idx}`)) {
    idx += 1;
  }
  return `${prefix}${idx}`;
}

export const WIRE_COLORS = [
  { label: 'Red', value: '#ef4444' },
  { label: 'Slate', value: '#64748b' },
  { label: 'Amber', value: '#f59e0b' },
  { label: 'Sky', value: '#38bdf8' },
  { label: 'Green', value: '#10b981' },
  { label: 'Violet', value: '#a855f7' },
];

export const useCircuitStore = create<CircuitStudioState>((set, get) => ({
  projectName: 'Arduino Blink Starter',
  createdAt: new Date().toISOString(),
  library: makeBuiltinLibrary(),
  assets: {},
  circuit: makeStarterCircuit(),
  selectedInstanceId: null,
  selectedWireId: null,
  activeTool: 'select',
  viewMode: 'split',
  pendingWireStart: null,
  wireColor: '#38bdf8',
  status: null,

  past: [],
  future: [],
  transactionBaseline: null,

  isHydrated: false,
  pendingAutosave: null,
  lastAutosavedAt: null,
  editRevision: 0,
  savedRevision: 0,
  currentFilePath: null,

  simulationRunning: false,
  simulationPaused: false,
  simulationResult: null,
  arduinoSnapshots: {},
  serialLog: '',
  simResetNonce: 0,

  theme: loadInitialTheme(),
  libraryOpen: true,
  inspectorOpen: true,
  serialOpen: false,
  splitRatio: 0.5,
  fitViewNonce: 1,
  arduinoIdeInstanceId: null,

  setProjectName: (name) =>
    set((state) => ({ projectName: name, editRevision: state.editRevision + 1 })),
  setStatus: (status) => set({ status }),
  setActiveTool: (tool) =>
    set({
      activeTool: tool,
      pendingWireStart: tool === 'wire' ? get().pendingWireStart : null,
    }),
  setViewMode: (viewMode) => set({ viewMode }),
  setWireColor: (wireColor) => set({ wireColor }),
  setTheme: (theme) => {
    try {
      window.localStorage.setItem('circuit-studio-theme', theme);
    } catch {
      // ignore
    }
    set({ theme });
  },
  toggleTheme: () => {
    const next: UiTheme = get().theme === 'dark' ? 'light' : 'dark';
    get().setTheme(next);
  },
  setLibraryOpen: (open) => set({ libraryOpen: open }),
  toggleLibrary: () => set((s) => ({ libraryOpen: !s.libraryOpen })),
  setInspectorOpen: (open) => set({ inspectorOpen: open }),
  toggleInspector: () => set((s) => ({ inspectorOpen: !s.inspectorOpen })),
  setSerialOpen: (open) => set({ serialOpen: open }),
  toggleSerial: () => set((s) => ({ serialOpen: !s.serialOpen })),
  setSplitRatio: (ratio) =>
    set({ splitRatio: Math.max(0.22, Math.min(0.78, ratio)) }),
  triggerFitView: () => set((s) => ({ fitViewNonce: s.fitViewNonce + 1 })),

  openArduinoIde: (instanceId) =>
    set((state) => {
      const inst = state.circuit.instances.find((i) => i.id === instanceId);
      if (!inst) return state;
      return {
        arduinoIdeInstanceId: instanceId,
        selectedInstanceId: instanceId,
        selectedWireId: null,
      };
    }),

  closeArduinoIde: () => set({ arduinoIdeInstanceId: null }),

  updateArduinoSketch: (instanceId, patch) =>
    set((state) => {
      const target = state.circuit.instances.find((i) => i.id === instanceId);
      if (!target) return state;
      const prev = target.properties ?? {};
      const unchanged =
        (patch.sketchCode === undefined || patch.sketchCode === prev.sketchCode) &&
        (patch.sketchFileName === undefined ||
          patch.sketchFileName === prev.sketchFileName) &&
        (patch.boardFqbn === undefined || patch.boardFqbn === prev.boardFqbn);
      if (unchanged) return state;

      return {
        circuit: {
          ...state.circuit,
          instances: state.circuit.instances.map((inst) =>
            inst.id === instanceId
              ? {
                  ...inst,
                  properties: {
                    ...inst.properties,
                    ...patch,
                  },
                }
              : inst
          ),
        },
        editRevision: state.editRevision + 1,
      };
    }),

  startSimulation: () => {
    const state = get();
    const result = solveCircuitDC(state.circuit, state.library, {
      arduinoPins: state.arduinoSnapshots,
    });
    const errCount = result.warnings.filter((w) => w.severity === 'error').length;
    set({
      simulationRunning: true,
      simulationPaused: false,
      simulationResult: result,
      status:
        errCount > 0
          ? {
              type: 'error',
              text: `Simulation running with ${errCount} error(s) — check Diagnostics.`,
            }
          : {
              type: 'success',
              text: 'Simulation running. Toggle switches or view Serial Monitor for live output.',
            },
    });
  },

  pauseSimulation: () => {
    const state = get();
    if (!state.simulationRunning) return;
    set({
      simulationRunning: false,
      simulationPaused: true,
      status: { type: 'info', text: 'Simulation paused.' },
    });
  },

  stopSimulation: () =>
    set({
      simulationRunning: false,
      simulationPaused: false,
      simulationResult: null,
      arduinoSnapshots: {},
      status: { type: 'info', text: 'Simulation stopped.' },
    }),

  resetSimulation: () => {
    const state = get();
    const isActive = state.simulationRunning || state.simulationPaused;
    const nextResult = isActive
      ? solveCircuitDC(state.circuit, state.library)
      : null;
    set({
      arduinoSnapshots: {},
      serialLog: '',
      simulationResult: nextResult,
      simResetNonce: state.simResetNonce + 1,
      status: { type: 'info', text: 'Arduino MCU reset.' },
    });
  },

  recomputeSimulation: () => {
    const state = get();
    if (!state.simulationRunning && !state.simulationPaused) return;
    set({
      simulationResult: solveCircuitDC(state.circuit, state.library, {
        arduinoPins: state.arduinoSnapshots,
      }),
    });
  },

  applyArduinoSnapshots: (snapshots) => {
    const state = get();
    if (!state.simulationRunning && !state.simulationPaused) return;
    const result = solveCircuitDC(state.circuit, state.library, {
      arduinoPins: snapshots,
    });
    set({
      arduinoSnapshots: snapshots,
      simulationResult: result,
    });
  },

  appendSerialOutput: (text) =>
    set((state) => {
      const combined = state.serialLog + text;
      // Keep the latest 16 KB of serial text to stay responsive
      return {
        serialLog: combined.length > 16384 ? combined.slice(combined.length - 16384) : combined,
      };
    }),

  clearSerialLog: () => set({ serialLog: '' }),

  loadArduinoFirmware: (instanceId, hex, fileName) => {
    // Validate Intel HEX before accepting
    const parsed = parseIntelHex(hex);
    set((state) => ({
      past: pushHistory(state.past, state.circuit),
      future: [],
      circuit: {
        ...state.circuit,
        instances: state.circuit.instances.map((inst) =>
          inst.id === instanceId
            ? {
                ...inst,
                properties: {
                  ...inst.properties,
                  firmwareHex: hex,
                  firmwareFileName: fileName,
                },
              }
            : inst
        ),
      },
      editRevision: state.editRevision + 1,
      status: {
        type: 'success',
        text: `Loaded "${fileName}" (${parsed.byteCount} bytes) onto Arduino.`,
      },
    }));
  },

  clearArduinoFirmware: (instanceId) =>
    set((state) => ({
      past: pushHistory(state.past, state.circuit),
      future: [],
      circuit: {
        ...state.circuit,
        instances: state.circuit.instances.map((inst) => {
          if (inst.id !== instanceId) return inst;
          const nextProps = { ...inst.properties };
          delete nextProps.firmwareHex;
          delete nextProps.firmwareFileName;
          return {
            ...inst,
            properties: Object.keys(nextProps).length > 0 ? nextProps : undefined,
          };
        }),
      },
      editRevision: state.editRevision + 1,
      status: { type: 'info', text: 'Cleared firmware from Arduino.' },
    })),

  // History actions
  beginTransaction: () => {
    const state = get();
    if (state.transactionBaseline) return;
    set({ transactionBaseline: cloneCircuit(state.circuit) });
  },

  commitTransaction: () => {
    const state = get();
    const baseline = state.transactionBaseline;
    if (!baseline) return;
    if (circuitsEqual(baseline, state.circuit)) {
      set({ transactionBaseline: null });
      return;
    }
    set({
      past: pushHistory(state.past, baseline),
      future: [],
      transactionBaseline: null,
      editRevision: state.editRevision + 1,
    });
  },

  undo: () => {
    const state = get();
    if (state.past.length === 0) return;
    const previous = state.past[state.past.length - 1];
    const nextPast = state.past.slice(0, -1);
    const nextFuture = [cloneCircuit(state.circuit), ...state.future].slice(0, MAX_HISTORY);

    const stillHasSelectedInst =
      state.selectedInstanceId &&
      previous.instances.some((i) => i.id === state.selectedInstanceId);
    const stillHasSelectedWire =
      state.selectedWireId &&
      previous.wires.some((w) => w.id === state.selectedWireId);

    set({
      circuit: cloneCircuit(previous),
      past: nextPast,
      future: nextFuture,
      transactionBaseline: null,
      pendingWireStart: null,
      selectedInstanceId: stillHasSelectedInst ? state.selectedInstanceId : null,
      selectedWireId: stillHasSelectedWire ? state.selectedWireId : null,
      editRevision: state.editRevision + 1,
      status: { type: 'info', text: 'Undid last action.' },
    });
  },

  redo: () => {
    const state = get();
    if (state.future.length === 0) return;
    const next = state.future[0];
    const nextFuture = state.future.slice(1);
    const nextPast = pushHistory(state.past, state.circuit);

    set({
      circuit: cloneCircuit(next),
      past: nextPast,
      future: nextFuture,
      transactionBaseline: null,
      pendingWireStart: null,
      selectedInstanceId: null,
      selectedWireId: null,
      editRevision: state.editRevision + 1,
      status: { type: 'info', text: 'Redid action.' },
    });
  },

  clearHistory: () => set({ past: [], future: [], transactionBaseline: null }),

  // Persistence & Autosave
  hydrateFromStorage: async () => {
    try {
      const [{ components, assets }, autosave] = await Promise.all([
        persistenceBackend.loadCustomLibrary(),
        persistenceBackend.loadAutosave(),
      ]);

      set((state) => {
        const nextLibrary = { ...state.library };
        for (const comp of components) {
          nextLibrary[comp.id] = { ...comp, isBuiltin: false };
        }
        const nextAssets = { ...state.assets };
        for (const asset of assets) {
          nextAssets[asset.id] = asset;
        }
        return {
          library: nextLibrary,
          assets: nextAssets,
          pendingAutosave: autosave,
          isHydrated: true,
        };
      });
    } catch (err) {
      set({
        isHydrated: true,
        status: {
          type: 'error',
          text: `Failed to load local storage: ${err instanceof Error ? err.message : String(err)}`,
        },
      });
    }
  },

  saveAutosaveNow: async () => {
    const state = get();
    const usedIds = new Set(state.circuit.instances.map((i) => i.componentId));
    const components: ComponentDefinition[] = [];
    const assets: AssetBinary[] = [];
    const addedAssets = new Set<string>();

    for (const compId of usedIds) {
      const def = state.library[compId];
      if (!def) continue;
      components.push(def);
      if (def.model3D.kind === 'mesh' && def.model3D.assetId) {
        const asset = state.assets[def.model3D.assetId];
        if (asset && !addedAssets.has(asset.id)) {
          addedAssets.add(asset.id);
          assets.push(asset);
        }
      }
    }

    const savedAt = new Date().toISOString();
    const snapshot: AutosaveSnapshot = {
      schemaVersion: '1.0.0',
      projectName: state.projectName,
      createdAt: state.createdAt,
      savedAt,
      circuit: cloneCircuit(state.circuit),
      components,
      assets,
    };

    try {
      await persistenceBackend.saveAutosave(snapshot);
      set({ lastAutosavedAt: savedAt });
    } catch {
      // Non-fatal: don't interrupt editing if quota is exceeded
    }
  },

  restoreAutosave: async () => {
    const snapshot = get().pendingAutosave;
    if (!snapshot) return;

    set((state) => {
      const nextLibrary = { ...state.library };
      for (const comp of snapshot.components) {
        nextLibrary[comp.id] = comp;
      }
      const nextAssets = { ...state.assets };
      for (const asset of snapshot.assets) {
        nextAssets[asset.id] = asset;
      }
      const clonedCircuit = ensureCircuitWireLabels(cloneCircuit(snapshot.circuit));
      const wiringAudit = auditCircuitWiring(clonedCircuit, nextLibrary);
      return {
        projectName: snapshot.projectName,
        createdAt: snapshot.createdAt,
        library: nextLibrary,
        assets: nextAssets,
        circuit: clonedCircuit,
        selectedInstanceId: null,
        selectedWireId: null,
        pendingWireStart: null,
        arduinoIdeInstanceId: null,
        past: [],
        future: [],
        transactionBaseline: null,
        pendingAutosave: null,
        lastAutosavedAt: snapshot.savedAt,
        fitViewNonce: state.fitViewNonce + 1,
        status: wiringAudit.hasWarnings
          ? {
              type: 'warning',
              text: `Restored "${snapshot.projectName}" with wiring warnings: ${wiringAudit.summary}. Existing wires were kept unchanged.`,
            }
          : {
              type: 'success',
              text: `Restored autosaved project "${snapshot.projectName}".`,
            },
      };
    });
  },

  dismissAutosave: async () => {
    set({ pendingAutosave: null });
    try {
      await persistenceBackend.clearAutosave();
    } catch {
      // ignore
    }
  },

  registerComponent: (def, asset) => {
    set((state) => ({
      library: {
        ...state.library,
        [def.id]: def,
      },
      assets: asset
        ? {
            ...state.assets,
            [asset.id]: asset,
          }
        : state.assets,
    }));

    if (!def.isBuiltin) {
      void persistenceBackend.saveCustomComponent(def, asset).catch(() => {});
    }
  },

  removeComponentFromLibrary: (componentId) => {
    const existing = get().library[componentId];
    set((state) => {
      const nextLib = { ...state.library };
      delete nextLib[componentId];
      return { library: nextLib };
    });

    if (existing && !existing.isBuiltin) {
      void persistenceBackend
        .deleteCustomComponent(componentId, existing.model3D.assetId)
        .catch(() => {});
    }
  },

  clearLibrary: () =>
    set({
      library: {},
      assets: {},
      status: {
        type: 'info',
        text: 'Session library cleared. Open any .csp project to verify self-contained restoration.',
      },
    }),

  restoreBuiltinLibrary: () =>
    set((state) => ({
      library: {
        ...makeBuiltinLibrary(),
        ...state.library,
      },
      status: { type: 'info', text: 'Starter components restored.' },
    })),

  addInstance: (componentId, position) => {
    const state = get();
    const def = state.library[componentId];
    if (!def) return null;

    const offsetStep = (state.circuit.instances.length % 6) * 10;
    const defaultProps: ComponentInstanceProperties | undefined =
      def.id === 'builtin-battery'
        ? { voltageV: def.electricalLimits.maxVoltageV ?? 9 }
        : def.id === 'builtin-resistor'
          ? { resistanceOhm: def.electricalLimits.resistanceOhm ?? 220 }
          : def.id === 'builtin-switch'
            ? { closed: false }
            : undefined;

    const instance: ComponentInstance = {
      id: generateId('inst'),
      componentId,
      label: nextLabelForComponent(def, state.circuit.instances),
      position: {
        x: snapToGrid(position?.x ?? offsetStep - 20),
        y: snapToGrid(position?.y ?? offsetStep - 15),
        z: position?.z ?? 0,
      },
      rotationDeg: 0,
      ...(defaultProps ? { properties: defaultProps } : {}),
    };

    set({
      past: pushHistory(state.past, state.circuit),
      future: [],
      circuit: {
        ...state.circuit,
        instances: [...state.circuit.instances, instance],
      },
      selectedInstanceId: instance.id,
      selectedWireId: null,
      editRevision: state.editRevision + 1,
      status: { type: 'info', text: `Placed ${def.name} (${instance.label}).` },
    });

    return instance;
  },

  moveInstance: (instanceId, position, snap = true, recordHistory = true) =>
    set((state) => {
      const target = state.circuit.instances.find((i) => i.id === instanceId);
      if (!target) return state;

      const nextPos: Vec3 = {
        x:
          position.x !== undefined
            ? snap
              ? snapToGrid(position.x)
              : position.x
            : target.position.x,
        y:
          position.y !== undefined
            ? snap
              ? snapToGrid(position.y)
              : position.y
            : target.position.y,
        z: position.z !== undefined ? position.z : target.position.z,
      };

      if (
        nextPos.x === target.position.x &&
        nextPos.y === target.position.y &&
        nextPos.z === target.position.z
      ) {
        return state;
      }

      const shouldPush = recordHistory && !state.transactionBaseline;
      return {
        ...(shouldPush
          ? { past: pushHistory(state.past, state.circuit), future: [] }
          : {}),
        circuit: {
          ...state.circuit,
          instances: state.circuit.instances.map((inst) =>
            inst.id === instanceId ? { ...inst, position: nextPos } : inst
          ),
        },
        editRevision: state.editRevision + 1,
      };
    }),

  rotateInstance: (instanceId, deltaDeg) =>
    set((state) => {
      const target = state.circuit.instances.find((i) => i.id === instanceId);
      if (!target) return state;
      const nextRot = normalizeAngle(target.rotationDeg + deltaDeg);
      if (nextRot === target.rotationDeg) return state;

      return {
        past: pushHistory(state.past, state.circuit),
        future: [],
        circuit: {
          ...state.circuit,
          instances: state.circuit.instances.map((inst) =>
            inst.id === instanceId ? { ...inst, rotationDeg: nextRot } : inst
          ),
        },
        editRevision: state.editRevision + 1,
      };
    }),

  setInstanceRotation: (instanceId, rotationDeg) =>
    set((state) => {
      const target = state.circuit.instances.find((i) => i.id === instanceId);
      if (!target) return state;
      const nextRot = normalizeAngle(rotationDeg);
      if (nextRot === target.rotationDeg) return state;

      return {
        past: pushHistory(state.past, state.circuit),
        future: [],
        circuit: {
          ...state.circuit,
          instances: state.circuit.instances.map((inst) =>
            inst.id === instanceId ? { ...inst, rotationDeg: nextRot } : inst
          ),
        },
        editRevision: state.editRevision + 1,
      };
    }),

  renameInstance: (instanceId, label) =>
    set((state) => {
      const target = state.circuit.instances.find((i) => i.id === instanceId);
      if (!target || target.label === label) return state;
      return {
        past: pushHistory(state.past, state.circuit),
        future: [],
        circuit: {
          ...state.circuit,
          instances: state.circuit.instances.map((inst) =>
            inst.id === instanceId ? { ...inst, label } : inst
          ),
        },
        editRevision: state.editRevision + 1,
      };
    }),

  updateInstanceProperties: (instanceId, patch) =>
    set((state) => {
      const target = state.circuit.instances.find((i) => i.id === instanceId);
      if (!target) return state;
      const nextCircuit: CircuitData = {
        ...state.circuit,
        instances: state.circuit.instances.map((inst) =>
          inst.id === instanceId
            ? { ...inst, properties: { ...inst.properties, ...patch } }
            : inst
        ),
      };
      return {
        past: pushHistory(state.past, state.circuit),
        future: [],
        circuit: nextCircuit,
        editRevision: state.editRevision + 1,
        ...(state.simulationRunning
          ? { simulationResult: solveCircuitDC(nextCircuit, state.library) }
          : {}),
      };
    }),

  toggleSwitch: (instanceId) => {
    const inst = get().circuit.instances.find((i) => i.id === instanceId);
    if (!inst) return;
    const currentlyClosed = inst.properties?.closed ?? false;
    get().updateInstanceProperties(instanceId, { closed: !currentlyClosed });
  },

  deleteInstance: (instanceId) =>
    set((state) => {
      if (!state.circuit.instances.some((i) => i.id === instanceId)) {
        return state;
      }
      return {
        past: pushHistory(state.past, state.circuit),
        future: [],
        circuit: {
          instances: state.circuit.instances.filter((i) => i.id !== instanceId),
          wires: state.circuit.wires.filter(
            (w) =>
              w.from.instanceId !== instanceId && w.to.instanceId !== instanceId
          ),
        },
        selectedInstanceId:
          state.selectedInstanceId === instanceId ? null : state.selectedInstanceId,
        arduinoIdeInstanceId:
          state.arduinoIdeInstanceId === instanceId ? null : state.arduinoIdeInstanceId,
        pendingWireStart:
          state.pendingWireStart?.instanceId === instanceId
            ? null
            : state.pendingWireStart,
        editRevision: state.editRevision + 1,
      };
    }),

  selectInstance: (instanceId) =>
    set({ selectedInstanceId: instanceId, selectedWireId: null }),

  selectWire: (wireId) =>
    set({ selectedWireId: wireId, selectedInstanceId: null }),

  deleteSelection: () => {
    const state = get();
    if (state.selectedInstanceId) {
      state.deleteInstance(state.selectedInstanceId);
    } else if (state.selectedWireId) {
      state.deleteWire(state.selectedWireId);
    }
  },

  handlePinClick: (pinRef) => {
    const state = get();
    const start = state.pendingWireStart;

    if (!start) {
      const startLabel = formatPinEndpoint(pinRef, state.circuit, state.library);
      set({
        pendingWireStart: pinRef,
        activeTool: 'wire',
        status: {
          type: 'info',
          text: `Wire started at ${startLabel} — click a second pin in 2D or 3D view to connect.`,
        },
      });
      return;
    }

    state.addWire(start, pinRef);
    set({ pendingWireStart: null });
  },

  addWire: (from, to, color) => {
    const state = get();
    const validation = validateNewWire(from, to, state.circuit, state.library);
    if (!validation.ok) {
      set({
        status: {
          type: 'warning',
          text: validation.message,
        },
      });
      return null;
    }

    const { label, nextWireNumber } = allocateNextWireLabel(state.circuit);
    const wire: Wire = {
      id: generateId('wire'),
      label,
      from,
      to,
      color: color ?? state.wireColor,
    };

    const nextCircuit: CircuitData = {
      ...state.circuit,
      wires: [...state.circuit.wires, wire],
      nextWireNumber,
    };

    set({
      past: pushHistory(state.past, state.circuit),
      future: [],
      circuit: nextCircuit,
      selectedWireId: wire.id,
      selectedInstanceId: null,
      editRevision: state.editRevision + 1,
      status: {
        type: 'success',
        text: `Connected ${label}: ${formatWireEndpoints(wire, nextCircuit, state.library)}.`,
      },
    });
    return wire;
  },

  deleteWire: (wireId) =>
    set((state) => {
      if (!state.circuit.wires.some((w) => w.id === wireId)) {
        return state;
      }
      return {
        past: pushHistory(state.past, state.circuit),
        future: [],
        circuit: {
          ...state.circuit,
          wires: state.circuit.wires.filter((w) => w.id !== wireId),
        },
        selectedWireId:
          state.selectedWireId === wireId ? null : state.selectedWireId,
        editRevision: state.editRevision + 1,
      };
    }),

  reconnectWireEnd: (wireId, end, newPin) => {
    const state = get();
    const wire = state.circuit.wires.find((w) => w.id === wireId);
    if (!wire) return false;

    const currentPin = end === 'from' ? wire.from : wire.to;
    if (samePinRef(currentPin, newPin)) {
      return false;
    }

    const validation = validateReconnectWireEnd(
      wireId,
      end,
      newPin,
      state.circuit,
      state.library
    );
    if (!validation.ok) {
      set({
        status: {
          type: 'warning',
          text: validation.message,
        },
      });
      return false;
    }

    const updatedWire: Wire = {
      ...wire,
      from: end === 'from' ? newPin : wire.from,
      to: end === 'to' ? newPin : wire.to,
    };

    const nextCircuit: CircuitData = {
      ...state.circuit,
      wires: state.circuit.wires.map((w) => (w.id === wireId ? updatedWire : w)),
    };

    const wireIdx = state.circuit.wires.findIndex((w) => w.id === wireId);
    const wireTag = getWireDisplayLabel(updatedWire, Math.max(0, wireIdx));

    set({
      past: pushHistory(state.past, state.circuit),
      future: [],
      circuit: nextCircuit,
      selectedWireId: wireId,
      selectedInstanceId: null,
      editRevision: state.editRevision + 1,
      status: {
        type: 'success',
        text: `Reconnected ${wireTag}: ${formatWireEndpoints(updatedWire, nextCircuit, state.library)}.`,
      },
    });
    return true;
  },

  insertPartInWire: (instanceId, wireId, reversed = false) => {
    const state = get();
    const validation = validateInsertInWire(
      instanceId,
      wireId,
      state.circuit,
      state.library,
      reversed
    );
    if (!validation.ok) {
      set({
        status: {
          type: 'warning',
          text: validation.message,
        },
      });
      return null;
    }

    const inst = state.circuit.instances.find((i) => i.id === instanceId);
    const def = inst ? state.library[inst.componentId] : undefined;
    const wireIdx = state.circuit.wires.findIndex((w) => w.id === wireId);
    const wire = wireIdx >= 0 ? state.circuit.wires[wireIdx] : undefined;
    if (!inst || !def || !wire || def.pins.length !== 2) return null;

    const entryPin: PinRef = {
      instanceId,
      pinId: reversed ? def.pins[1].id : def.pins[0].id,
    };
    const exitPin: PinRef = {
      instanceId,
      pinId: reversed ? def.pins[0].id : def.pins[1].id,
    };

    const normalized = ensureCircuitWireLabels(state.circuit);
    const origWire = normalized.wires[wireIdx];
    const firstLabel = getWireDisplayLabel(origWire, wireIdx);
    const { label: secondLabel, nextWireNumber } = allocateNextWireLabel(normalized);

    const firstWire: Wire = {
      id: origWire.id,
      label: firstLabel,
      from: { ...origWire.from },
      to: entryPin,
      color: origWire.color,
    };
    const secondWire: Wire = {
      id: generateId('wire'),
      label: secondLabel,
      from: exitPin,
      to: { ...origWire.to },
      color: origWire.color,
    };

    const nextWires = [...normalized.wires];
    nextWires.splice(wireIdx, 1, firstWire, secondWire);

    const nextCircuit: CircuitData = {
      ...normalized,
      wires: nextWires,
      nextWireNumber,
    };

    set({
      past: pushHistory(state.past, state.circuit),
      future: [],
      circuit: nextCircuit,
      selectedInstanceId: instanceId,
      selectedWireId: null,
      editRevision: state.editRevision + 1,
      status: {
        type: 'success',
        text: `Inserted ${inst.label} in ${firstLabel}: ${formatPinEndpoint(firstWire.from, nextCircuit, state.library)} → ${inst.label} → ${formatPinEndpoint(secondWire.to, nextCircuit, state.library)} (${firstLabel}, ${secondLabel}).`,
      },
    });

    return { firstWire, secondWire };
  },

  swapPartWireDirection: (instanceId) => {
    const state = get();
    const inst = state.circuit.instances.find((i) => i.id === instanceId);
    const def = inst ? state.library[inst.componentId] : undefined;
    if (!inst || !def || def.pins.length !== 2) {
      set({
        status: {
          type: 'warning',
          text: 'Only two-pin components support swapping wire direction.',
        },
      });
      return false;
    }

    const pinAId = def.pins[0].id;
    const pinBId = def.pins[1].id;
    const hasAttached = state.circuit.wires.some(
      (w) => w.from.instanceId === instanceId || w.to.instanceId === instanceId
    );
    if (!hasAttached) {
      set({
        status: {
          type: 'info',
          text: `${inst.label} has no attached wires to swap.`,
        },
      });
      return false;
    }

    const swapPin = (ref: PinRef): PinRef => {
      if (ref.instanceId !== instanceId) return ref;
      if (ref.pinId === pinAId) return { instanceId, pinId: pinBId };
      if (ref.pinId === pinBId) return { instanceId, pinId: pinAId };
      return ref;
    };

    const nextWires = state.circuit.wires.map((w) => {
      if (w.from.instanceId !== instanceId && w.to.instanceId !== instanceId) {
        return w;
      }
      return {
        ...w,
        from: swapPin(w.from),
        to: swapPin(w.to),
      };
    });

    const nextCircuit: CircuitData = {
      ...state.circuit,
      wires: nextWires,
    };

    set({
      past: pushHistory(state.past, state.circuit),
      future: [],
      circuit: nextCircuit,
      selectedInstanceId: instanceId,
      selectedWireId: null,
      editRevision: state.editRevision + 1,
      status: {
        type: 'success',
        text: `Swapped wire direction on ${inst.label} (${def.pins[0].name} ⇄ ${def.pins[1].name}).`,
      },
    });
    return true;
  },

  cancelPendingWire: () => set({ pendingWireStart: null }),

  loadProject: ({
    projectName,
    createdAt,
    circuit,
    components,
    assets,
    replaceLibrary = false,
    filePath = null,
  }) => {
    set((state) => {
      const nextLibrary: Record<string, ComponentDefinition> = replaceLibrary
        ? {}
        : { ...state.library };
      for (const comp of components) {
        nextLibrary[comp.id] = comp;
      }

      const nextAssets: Record<string, AssetBinary> = replaceLibrary
        ? {}
        : { ...state.assets };
      for (const asset of assets) {
        nextAssets[asset.id] = asset;
      }

      const nextRevision = state.editRevision + 1;
      const clonedCircuit = ensureCircuitWireLabels(cloneCircuit(circuit));
      const wiringAudit = auditCircuitWiring(clonedCircuit, nextLibrary);

      return {
        projectName,
        createdAt,
        library: nextLibrary,
        assets: nextAssets,
        circuit: clonedCircuit,
        selectedInstanceId: null,
        selectedWireId: null,
        pendingWireStart: null,
        arduinoIdeInstanceId: null,
        past: [],
        future: [],
        transactionBaseline: null,
        pendingAutosave: null,
        editRevision: nextRevision,
        savedRevision: nextRevision,
        currentFilePath: filePath,
        fitViewNonce: state.fitViewNonce + 1,
        status: wiringAudit.hasWarnings
          ? {
              type: 'warning',
              text: `Loaded "${projectName}" with wiring warnings: ${wiringAudit.summary}. Existing wires were kept unchanged.`,
            }
          : {
              type: 'success',
              text: `Loaded "${projectName}" (${circuit.instances.length} components, ${circuit.wires.length} wires).`,
            },
      };
    });
  },

  markProjectSaved: (filePath) =>
    set((state) => ({
      savedRevision: state.editRevision,
      currentFilePath: filePath !== undefined ? filePath : state.currentFilePath,
    })),

  newProject: () =>
    set((state) => {
      const nextRevision = state.editRevision + 1;
      return {
        projectName: 'Untitled Circuit',
        createdAt: new Date().toISOString(),
        circuit: { instances: [], wires: [], nextWireNumber: 1 },
        selectedInstanceId: null,
        selectedWireId: null,
        pendingWireStart: null,
        arduinoIdeInstanceId: null,
        past: [],
        future: [],
        transactionBaseline: null,
        pendingAutosave: null,
        editRevision: nextRevision,
        savedRevision: nextRevision,
        currentFilePath: null,
        fitViewNonce: state.fitViewNonce + 1,
        status: { type: 'info', text: 'Started a new blank circuit.' },
      };
    }),

  loadStarterDemo: () =>
    set((state) => {
      const nextRevision = state.editRevision + 1;
      return {
        projectName: 'Arduino Blink Starter',
        createdAt: new Date().toISOString(),
        library: { ...makeBuiltinLibrary(), ...state.library },
        circuit: makeStarterCircuit(),
        selectedInstanceId: null,
        selectedWireId: null,
        pendingWireStart: null,
        arduinoIdeInstanceId: null,
        past: [],
        future: [],
        transactionBaseline: null,
        pendingAutosave: null,
        editRevision: nextRevision,
        savedRevision: nextRevision,
        currentFilePath: null,
        fitViewNonce: state.fitViewNonce + 1,
        status: { type: 'info', text: 'Loaded starter demo circuit.' },
      };
    }),
}));
