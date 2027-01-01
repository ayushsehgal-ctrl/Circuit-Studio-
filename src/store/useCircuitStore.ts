import { create } from 'zustand';
import { DEFAULT_ARDUINO_SKETCH } from '../data/arduinoExamples';
import { BUILTIN_COMPONENTS } from '../data/builtinComponents';
import { exportProjectToCsp, importProjectFromCsp } from '../formats/csp';
import { PcbLayoutSchema, type PcbLayout } from '../pcb/model';
import { syncLayout } from '../pcb/board';
import type { ArduinoPinSnapshot, SimulationFrame } from '../simulation/arduinoPinMap';
import type { AvrDebugInfo, AvrPause, DebugStep, SourceLine } from '../simulation/avrDebugger';
import { STAGE3_DEMO_HEX } from '../simulation/avrSampleHex';
import { solveCircuitDC, type SimulationResult } from '../simulation/dcSolver';
import type { ElectricalIssue } from '../simulation/electricalRules';
import type { Instrument, MeterMode, ProbeId, Probes } from '../simulation/probes';
import { TRACE_LIMIT, type TracePoint } from '../simulation/trace';
import { parseIntelHex } from '../simulation/intelHex';
import { BomPricingSchema, MAX_PARTS, MAX_WIRES } from '../schemas/validation';
import {
  indexedDbPersistence,
  type BlockInfo,
  type PersistenceBackend,
} from '../storage/persistence';
import type {
  AssetBinary,
  AutosaveSnapshot,
  BomPricing,
  CircuitData,
  CircuitFragment,
  ComponentDefinition,
  ComponentInstance,
  ComponentInstanceProperties,
  BuiltinComponentType,
  DrawingMode,
  EditorTool,
  NetTarget,
  PinRef,
  SignalBus,
  Vec3,
  ViewMode,
  Wire,
} from '../types/circuit';
import { normalizeAngle, snapToGrid } from '../utils/geometry';
import { drawingLibrary, placementOffset } from '../utils/drawing';
import { captureFragment, generateId, placeFragment } from '../utils/fragments';
import { protectedPins, validatedComponent } from '../utils/componentEditor';
import { editBus, MAX_NET_LABELS, netNameError, targetKey } from '../utils/nets';
import {
  arrangeParts, removeItems, retainedSelection, rotateParts, selection, selectionForTarget, selectionUnits, transformParts,
  withGroups, type Arrangement, type Selection,
} from '../utils/selection';
import {
  allocateNextWireLabel,
  auditCircuitWiring,
  ensureCircuitWireLabels,
  formatPinEndpoint,
  formatWireEndpoints,
  getWireDisplayLabel,
  hasPartConnections,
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
export type InspectorTab = 'properties' | 'nets' | 'checks';
type IdeTab = 'output' | 'problems' | 'serial' | 'plotter' | 'readings';

// Debug images and locations are session-only. They never replace the board's
// saved release firmware or enter project history, exports or autosaves.
export interface SimulationDebug {
  instanceId: string;
  source?: ComponentInstanceProperties;
  hex: string;
  info: AvrDebugInfo;
  breakpoints: SourceLine[];
  step: DebugStep;
  paused?: AvrPause;
}

function loadInitialTheme(): UiTheme {
  try {
    const saved = window.localStorage.getItem('circuit-studio-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore in non-browser test environments
  }
  return 'dark';
}

export interface CircuitStudioState extends Selection {
  projectId: string;
  projectName: string;
  createdAt: string;
  library: Record<string, ComponentDefinition>;
  assets: Record<string, AssetBinary>;
  circuit: CircuitData;
  selectedInstanceId: string | null;
  selectedWireId: string | null;
  clipboard: CircuitFragment | null;
  activeTool: EditorTool;
  viewMode: ViewMode;
  drawingMode: DrawingMode;
  pendingWireStart: PinRef | null;
  instrument: Instrument | null;
  meterMode: MeterMode;
  setMeterMode: (mode: MeterMode) => void;
  probes: Probes;
  tracePoints: TracePoint[];
  timeDivMs: number;
  setTimeDiv: (ms: number) => void;
  pickingProbe: ProbeId | null;
  setInstrument: (instrument: Instrument | null) => void;
  pickProbe: (probe: ProbeId | null) => void;
  setProbe: (probe: ProbeId | null, pin?: PinRef) => void;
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
  projectSession: number;
  editRevision: number;
  savedRevision: number;
  currentFilePath: string | null;

  // Transient circuit + Arduino MCU simulation
  simulationRunning: boolean;
  simulationSpeed: number;
  simulationPaused: boolean;
  simulationResult: SimulationResult | null;
  /** Pointer ID or keyboard key → momentary contact. Not a saved edit. */
  buttonHolds: ReadonlyMap<number | string, string>;
  holdButton: (id: string, input: number | string) => void;
  releaseButton: (input?: number | string) => void;
  arduinoSnapshots: Record<string, ArduinoPinSnapshot>;
  serialLogs: ReadonlyMap<string, string>;
  simResetNonce: number;
  simulationDebug: SimulationDebug | null;

  // UI Layout & Theme
  theme: UiTheme;
  libraryOpen: boolean;
  libraryTab: 'parts' | 'blocks';
  blocks: BlockInfo[];
  inspectorOpen: boolean;
  inspectorTab: InspectorTab;
  netEditorPin: PinRef | null;
  issueFocus: { issue: ElectricalIssue; revision: number } | null;
  serialOpen: boolean;
  splitRatio: number;
  fitViewNonce: number;
  arduinoIdeInstanceId: string | null;
  arduinoIdeTab: IdeTab;

  // Project actions
  setProjectName: (name: string) => void;
  setStatus: (status: StatusBanner | null) => void;
  setActiveTool: (tool: EditorTool) => void;
  setViewMode: (mode: ViewMode) => void;
  updatePcb: (layout: PcbLayout) => boolean;
  setBomPricing: (pricing: BomPricing) => void;
  setDrawingMode: (mode: DrawingMode) => void;
  setWireColor: (color: string) => void;
  setTheme: (theme: UiTheme) => void;
  toggleTheme: () => void;
  setLibraryOpen: (open: boolean) => void;
  setLibraryTab: (tab: 'parts' | 'blocks') => void;
  saveBlock: (name: string, archive?: Uint8Array) => Promise<void>;
  insertBlock: (id: string) => Promise<void>;
  deleteBlock: (id: string) => Promise<void>;
  toggleLibrary: () => void;
  setInspectorOpen: (open: boolean) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  jumpToIssue: (issue: ElectricalIssue) => void;
  toggleInspector: () => void;
  setSerialOpen: (open: boolean) => void;
  toggleSerial: () => void;
  setSplitRatio: (ratio: number) => void;
  triggerFitView: () => void;
  openArduinoIde: (instanceId: string) => void;
  closeArduinoIde: () => void;
  setArduinoIdeTab: (tab: IdeTab) => void;
  updateArduinoSketch: (
    instanceId: string,
    patch: Pick<ComponentInstanceProperties, 'sketchCode' | 'sketchFileName' | 'sketchFiles' | 'boardFqbn'>,
    recordHistory?: boolean
  ) => void;

  // Simulation actions
  startSimulation: (step?: DebugStep) => void;
  startArduinoDebug: (instanceId: string, hex: string, info: AvrDebugInfo, breakpoints: SourceLine[]) => void;
  setDebugBreakpoints: (points: SourceLine[]) => void;
  pauseArduinoDebug: (snapshot: AvrPause) => void;
  pauseSimulation: () => void;
  stopSimulation: () => void;
  resetSimulation: () => void;
  setSimulationSpeed: (speed: number) => void;
  applySimulationFrame: (frame: SimulationFrame) => void;
  appendSerialOutput: (instanceId: string, text: string) => void;
  clearSerialLog: (instanceId: string) => void;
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
  saveComponent: (draft: ComponentDefinition, source?: ComponentDefinition, copy?: boolean) => Promise<ComponentDefinition | null>;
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
  selectInstance: (instanceId: string | null, toggle?: boolean) => void;
  selectWire: (wireId: string | null, toggle?: boolean) => void;
  selectItems: (parts: string[], wires?: string[], additive?: boolean) => void;
  selectAll: () => void;
  copySelection: () => boolean;
  pasteSelection: () => void;
  insertFragment: (fragment: CircuitFragment, asGroup?: boolean) => boolean;
  groupSelection: (ungroup?: boolean) => void;
  arrangeSelection: (mode: Arrangement) => void;
  rotateSelection: (deltaDeg: number) => void;
  nudgeSelection: (dx: number, dy: number) => void;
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
  inspectNet: (target: NetTarget) => void;
  setNetLabel: (target: NetTarget, name: string) => string | null;
  updateBus: (originalName: string | null, bus: SignalBus | null) => string | null;

  // Save/Load
  loadProject: (payload: {
    projectId?: string;
    projectName: string;
    createdAt: string;
    circuit: CircuitData;
    components: ComponentDefinition[];
    assets: AssetBinary[];
    replaceLibrary?: boolean;
    imported?: boolean;
    example?: { viewMode: ViewMode; drawingMode: DrawingMode; guided: boolean };
    filePath?: string | null;
  }) => void;
  markProjectSaved: (filePath: string | null, revision: number) => void;
  newProject: () => void;
  loadStarterDemo: () => void;
}

export function serialMonitorVisible(state: CircuitStudioState) {
  return state.arduinoIdeInstanceId ? state.arduinoIdeTab === 'serial' : state.serialOpen;
}

export function focusedIssue(state: CircuitStudioState) {
  return state.inspectorOpen && state.inspectorTab === 'checks' && state.issueFocus?.revision === state.editRevision
    ? state.issueFocus.issue : null;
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
          ...DEFAULT_ARDUINO_SKETCH,
        },
      },
      {
        id: 'inst-led-1',
        componentId: 'builtin-led',
        label: 'D1',
        properties: { seriesResistanceOhm: 220 },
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

// A project can be replaced while a different circuit is running or paused.
function idleSimulation() {
  return {
    buttonHolds: new Map<number | string, string>(),
    tracePoints: [] as TracePoint[],
    simulationRunning: false,
    simulationPaused: false,
    simulationDebug: null,
    simulationResult: null,
    arduinoSnapshots: {},
    serialLogs: new Map<string, string>(),
  };
}

function circuitView(mode: ViewMode): ViewMode {
  return mode === 'pcb' ? '2d' : mode;
}

// PCB replaces both circuit sidebars. The IDE still shows them, even when
// returning from the IDE will restore a PCB layout.
function sidebarView(state: CircuitStudioState) {
  return state.arduinoIdeInstanceId ? state.viewMode : circuitView(state.viewMode);
}

// Reopening even the same .csp starts a new session. A pending save from the
// previous session must never change this project's path or dirty state.
function resetProjectState(state: CircuitStudioState, filePath: string | null = null, projectId = generateId('project')) {
  const revision = state.editRevision + 1;
  return {
    ...idleSimulation(),
    simResetNonce: state.simResetNonce + 1,
    projectSession: state.projectSession + 1,
    projectId,
    viewMode: circuitView(state.viewMode),
    instrument: null, meterMode: 'V' as const, probes: {}, pickingProbe: null,
    inspectorTab: 'properties' as const,
    netEditorPin: null,
    issueFocus: null,
    ...selection(),
    pendingWireStart: null,
    arduinoIdeInstanceId: null,
    past: [],
    future: [],
    transactionBaseline: null,
    pendingAutosave: null,
    lastAutosavedAt: null,
    editRevision: revision,
    savedRevision: revision,
    currentFilePath: filePath,
    fitViewNonce: state.fitViewNonce + 1,
  };
}

function withoutSerialLog(logs: ReadonlyMap<string, string>, id: string) {
  if (!logs.has(id)) return logs;
  const next = new Map(logs);
  next.delete(id);
  return next;
}

function cloneCircuit(circuit: CircuitData, detachLayout = false): CircuitData {
  // Board snapshots are immutable after updatePcb validates and copies them.
  // Share them within schematic history; detach at the persistence boundary.
  return {
    ...circuit,
    ...(detachLayout && circuit.pcb && { pcb: structuredClone(circuit.pcb) }),
    ...(detachLayout && circuit.bom && { bom: structuredClone(circuit.bom) }),
    instances: circuit.instances.map((i) => ({
      ...i,
      position: { ...i.position },
      ...(i.properties && {
        properties: {
          ...i.properties,
          ...(i.properties.physics && { physics: { ...i.properties.physics } }),
          ...(i.properties.sketchFiles && {
            sketchFiles: i.properties.sketchFiles.map((file) => ({ ...file })),
          }),
        },
      }),
    })),
    wires: circuit.wires.map((w) => ({
      ...w,
      from: { ...w.from },
      to: { ...w.to },
      ...(w.waypoints ? { waypoints: w.waypoints.map((pt) => ({ ...pt })) } : {}),
    })),
    ...(circuit.netLabels && { netLabels: circuit.netLabels.map((l) => ({ ...l, target: { ...l.target } })) }),
    ...(circuit.buses && { buses: circuit.buses.map((b) => ({ ...b })) }),
  };
}

function circuitsEqual(a: CircuitData, b: CircuitData): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function pushHistory(past: CircuitData[], snapshot: CircuitData): CircuitData[] {
  const next = [...past, cloneCircuit(snapshot)];
  return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
}

function circuitEdit(state: CircuitStudioState, circuit: CircuitData) {
  return {
    circuit,
    past: pushHistory(state.past, state.circuit),
    future: [],
    editRevision: state.editRevision + 1,
  };
}

function referencedComponent(state: CircuitStudioState, id: string) {
  return [state.circuit, ...state.past, ...state.future].some((c) => c.instances.some((i) => i.componentId === id));
}

function deleteItems(state: CircuitStudioState, items: Selection) {
  if (!items.selectedInstanceIds.length && !items.selectedWireIds.length) return state;
  const circuit = removeItems(state.circuit, items);
  if (circuit.instances.length === state.circuit.instances.length && circuit.wires.length === state.circuit.wires.length) return state;
  const removed = new Set(items.selectedInstanceIds);
  const serialLogs = new Map(state.serialLogs);
  for (const id of removed) serialLogs.delete(id);
  return {
    ...circuitEdit(state, circuit), ...retainedSelection(circuit, state), serialLogs,
    buttonHolds: new Map([...state.buttonHolds].filter(([, id]) => !removed.has(id))),
    arduinoIdeInstanceId: state.arduinoIdeInstanceId && removed.has(state.arduinoIdeInstanceId) ? null : state.arduinoIdeInstanceId,
    pendingWireStart: state.pendingWireStart && removed.has(state.pendingWireStart.instanceId) ? null : state.pendingWireStart,
    probes: Object.fromEntries(Object.entries(state.probes).filter(([, ref]) => !removed.has(ref.instanceId))),
    tracePoints: [],
  };
}

function nextLabelForComponent(
  def: ComponentDefinition,
  instances: ComponentInstance[]
): string {
  const special: Partial<Record<BuiltinComponentType, string>> = {
    breadboard: 'BB', capacitor: 'C', diode: 'D', transistor: 'Q',
    potentiometer: 'RV',
    'signal-generator': 'FG', 'bench-supply': 'PS', servo: 'SV', relay: 'K', 'motor-driver': 'U', display: 'DS',
  };
  const prefix = (def.model3D.builtinType && special[def.model3D.builtinType]) ?? {
    microcontroller: 'U', passive: 'R', indicator: 'D', actuator: 'M', power: 'BAT', control: 'SW', sensor: 'S', custom: 'C',
  }[def.category];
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
  projectId: generateId('project'),
  projectName: 'Arduino Blink Starter',
  createdAt: new Date().toISOString(),
  library: makeBuiltinLibrary(),
  assets: {},
  circuit: makeStarterCircuit(),
  ...selection(),
  clipboard: null,
  activeTool: 'select',
  viewMode: 'split',
  drawingMode: 'breadboard',
  pendingWireStart: null,
  wireColor: '#38bdf8',
  status: null,

  past: [],
  future: [],
  transactionBaseline: null,

  isHydrated: false,
  pendingAutosave: null,
  lastAutosavedAt: null,
  projectSession: 0,
  timeDivMs: 10,
  setTimeDiv: (timeDivMs) => set({ timeDivMs }),
  instrument: null, probes: {}, pickingProbe: null,
  meterMode: 'V',
  setMeterMode: (meterMode) => set({ meterMode }),
  setInstrument: (instrument) => set((s) => ({
    instrument, pickingProbe: null, pendingWireStart: null, tracePoints: [],
    meterMode: s.instrument === 'meter' ? s.meterMode : 'V',
    ...(instrument && { serialOpen: false }),
  })),
  pickProbe: (pickingProbe) => set({ pickingProbe, pendingWireStart: null }),
  setProbe: (probe, pin) => set((s) => {
    const probes = probe ? { ...s.probes } : {};
    if (probe && pin) probes[probe] = pin;
    else if (probe) delete probes[probe];
    return { probes, pickingProbe: null, pendingWireStart: null, tracePoints: [] };
  }),
  editRevision: 0,
  savedRevision: 0,
  currentFilePath: null,

  ...idleSimulation(),
  simResetNonce: 0,
  simulationSpeed: 1,

  theme: loadInitialTheme(),
  libraryOpen: true,
  libraryTab: 'parts',
  blocks: [],
  inspectorOpen: true,
  inspectorTab: 'properties',
  netEditorPin: null,
  issueFocus: null,
  serialOpen: false,
  splitRatio: 0.5,
  fitViewNonce: 1,
  arduinoIdeInstanceId: null,
  arduinoIdeTab: 'output',

  setProjectName: (name) =>
    set((state) => ({ projectName: name, editRevision: state.editRevision + 1 })),
  setStatus: (status) => set({ status }),
  setActiveTool: (tool) =>
    set({
      activeTool: tool,
      pendingWireStart: tool === 'wire' ? get().pendingWireStart : null,
    }),
  setViewMode: (viewMode) => set({
    viewMode, arduinoIdeInstanceId: null,
    ...(viewMode === 'pcb' && { pendingWireStart: null, issueFocus: null }),
  }),
  updatePcb: (layout) => {
    const parsed = PcbLayoutSchema.safeParse(layout);
    if (!parsed.success) {
      const error = parsed.error.issues[0];
      get().setStatus({ type: 'error', text: `PCB ${error.path.join('.')}: ${error.message}` });
      return false;
    }
    set((s) => circuitEdit(s, { ...s.circuit, pcb: parsed.data }));
    return true;
  },
  setBomPricing: (pricing) => {
    const bom = BomPricingSchema.parse(pricing);
    set((s) => {
      const old = s.circuit.bom ?? { currency: 'USD', prices: [] };
      if (JSON.stringify(bom) === JSON.stringify(old)) return s;
      return { ...circuitEdit(s, { ...s.circuit, bom }), status: { type: 'success', text: 'Updated project prices.' } };
    });
  },
  setDrawingMode: (drawingMode) => set((state) => ({
    drawingMode, viewMode: state.viewMode === '3d' || state.viewMode === 'pcb' ? '2d' : state.viewMode,
    arduinoIdeInstanceId: null,
  })),
  setWireColor: (wireColor) => set({ wireColor }),
  setInspectorTab: (inspectorTab) => set((s) => ({ viewMode: sidebarView(s), inspectorTab, inspectorOpen: true, issueFocus: null })),
  jumpToIssue: (issue) => set((state) => {
    const { target } = issue;
    return {
      ...selectionForTarget(state.circuit, target),
      issueFocus: { issue, revision: state.editRevision },
      netEditorPin: 'pinId' in target ? target : null,
      pendingWireStart: null, activeTool: 'select', arduinoIdeInstanceId: null, viewMode: circuitView(state.viewMode),
      inspectorOpen: true, inspectorTab: 'checks', fitViewNonce: state.fitViewNonce + 1,
    };
  }),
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
  setLibraryTab: (libraryTab) => set((s) => ({ viewMode: sidebarView(s), libraryOpen: true, libraryTab })),
  toggleLibrary: () => set((s) => ({ libraryOpen: !s.libraryOpen })),
  setInspectorOpen: (open) => set({ inspectorOpen: open }),
  toggleInspector: () => set((s) => ({ inspectorOpen: !s.inspectorOpen })),
  setSerialOpen: (open) => set({ serialOpen: open, ...(open && { instrument: null, pickingProbe: null }) }),
  // The toolbar and status bar target the visible monitor, preserving the
  // circuit dock's position while the IDE occupies the center pane.
  toggleSerial: () => set((s) => s.arduinoIdeInstanceId
    ? { arduinoIdeTab: s.arduinoIdeTab === 'serial' ? 'output' : 'serial' }
    : { serialOpen: !s.serialOpen, instrument: null, pickingProbe: null }),
  setSplitRatio: (ratio) =>
    set({ splitRatio: Math.max(0.22, Math.min(0.78, ratio)) }),
  triggerFitView: () => set((s) => ({ fitViewNonce: s.fitViewNonce + 1, issueFocus: null })),

  openArduinoIde: (instanceId) =>
    set((state) => {
      const inst = state.circuit.instances.find((i) => i.id === instanceId);
      if (!inst) return state;
      return {
        arduinoIdeInstanceId: instanceId,
        pickingProbe: null,
        issueFocus: null,
        arduinoIdeTab: state.arduinoIdeInstanceId === instanceId ? state.arduinoIdeTab : 'output',
        ...selectionForTarget(state.circuit, { instanceId }),
      };
    }),

  closeArduinoIde: () => set({ arduinoIdeInstanceId: null }),
  setArduinoIdeTab: (arduinoIdeTab) => set({ arduinoIdeTab }),

  updateArduinoSketch: (instanceId, patch, recordHistory = false) =>
    set((state) => {
      const target = state.circuit.instances.find((i) => i.id === instanceId);
      if (!target) return state;
      const prev = target.properties ?? {};
      const unchanged =
        (patch.sketchCode === undefined || patch.sketchCode === prev.sketchCode) &&
        (patch.sketchFileName === undefined ||
          patch.sketchFileName === prev.sketchFileName) &&
        (patch.sketchFiles === undefined || patch.sketchFiles === prev.sketchFiles) &&
        (patch.boardFqbn === undefined || patch.boardFqbn === prev.boardFqbn);
      if (unchanged) return state;

      return {
        // File operations are circuit edits; Monaco owns per-tab typing history.
        ...(recordHistory && { past: pushHistory(state.past, state.circuit) }),
        future: [],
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

  startArduinoDebug: (instanceId, hex, info, breakpoints) => {
    const target = get().circuit.instances.find((i) => i.id === instanceId);
    if (!target || get().arduinoIdeInstanceId !== instanceId) return;
    parseIntelHex(hex);
    set((state) => ({
      ...idleSimulation(),
      simResetNonce: state.simResetNonce + 1,
      simulationDebug: { instanceId, source: target.properties, hex, info, breakpoints, step: 'continue' },
    }));
    get().startSimulation();
  },

  setDebugBreakpoints: (breakpoints) => set(({ simulationDebug }) =>
    simulationDebug ? { simulationDebug: { ...simulationDebug, breakpoints } } : {}),

  pauseArduinoDebug: (paused) => {
    const { simulationDebug } = get();
    if (!simulationDebug) return;
    const location = paused.location;
    const where = location ? `${location.name}:${location.line}` : `PC 0x${paused.pc.toString(16)}`;
    set({
      simulationRunning: false,
      simulationPaused: true,
      simulationDebug: { ...simulationDebug, paused },
      status: { type: 'info', text: `Debugger paused at ${where}.` },
    });
  },

  startSimulation: (step = 'continue') => {
    const state = get();
    const result = state.simulationResult ?? solveCircuitDC(state.circuit, state.library, { transient: { stepMs: 0 } });
    const errCount = result.warnings.filter((w) => w.severity === 'error').length;
    set({
      simulationRunning: true,
      simulationPaused: false,
      simulationDebug: state.simulationDebug && { ...state.simulationDebug, step, paused: undefined },
      simulationResult: result,
      status:
        errCount > 0
          ? {
              type: 'error',
              text: `Simulation running with ${errCount} error(s) — check Diagnostics.`,
            }
          : {
              type: 'success',
              text: 'Simulation running. Toggle switches or inspect live readings.',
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
    set((state) => ({
      buttonHolds: new Map(),
      simResetNonce: state.simResetNonce + 1,
      simulationRunning: false,
      simulationPaused: false,
      simulationDebug: null,
      simulationResult: null,
      tracePoints: [],
      arduinoSnapshots: {},
      status: { type: 'info', text: 'Simulation stopped.' },
    })),

  resetSimulation: () => {
    const state = get();
    const isActive = state.simulationRunning || state.simulationPaused;
    const nextResult = isActive
      ? solveCircuitDC(state.circuit, state.library, { transient: { stepMs: 0 } })
      : null;
    set({
      buttonHolds: new Map(),
      arduinoSnapshots: {},
      serialLogs: new Map(),
      simulationResult: nextResult,
      tracePoints: [],
      simResetNonce: state.simResetNonce + 1,
      ...(state.simulationDebug && {
        simulationRunning: true,
        simulationPaused: false,
        simulationDebug: { ...state.simulationDebug, step: 'continue', paused: undefined },
      }),
      status: { type: 'info', text: 'Simulation reset to 0 s.' },
    });
  },

  setSimulationSpeed: (speed) => set({ simulationSpeed: speed }),
  holdButton: (id, input) => set((s) => ({ buttonHolds: new Map(s.buttonHolds).set(input, id) })),
  releaseButton: (input) => set((s) => {
    if (!s.buttonHolds.size || (input !== undefined && !s.buttonHolds.has(input))) return s;
    const buttonHolds = new Map(s.buttonHolds);
    if (input === undefined) buttonHolds.clear();
    else buttonHolds.delete(input);
    return { buttonHolds };
  }),
  applySimulationFrame: ({ snapshots, result, samples }) => set((state) => ({
    arduinoSnapshots: snapshots, simulationResult: result,
    tracePoints: samples?.length ? state.tracePoints.concat(samples).slice(-TRACE_LIMIT) : state.tracePoints,
  })),

  appendSerialOutput: (instanceId, text) =>
    set((state) => {
      // Discard queued worker messages after Stop or project replacement.
      if (!state.simulationRunning || !text ||
          (state.simulationDebug?.instanceId !== instanceId &&
           !state.circuit.instances.some((i) => i.id === instanceId && i.properties?.firmwareHex))) return state;
      const combined = (state.serialLogs.get(instanceId) ?? '') + text;
      return { serialLogs: new Map(state.serialLogs).set(instanceId, combined.slice(-16384)) };
    }),

  clearSerialLog: (id) => set((state) => ({ serialLogs: withoutSerialLog(state.serialLogs, id) })),

  loadArduinoFirmware: (instanceId, hex, fileName) => {
    // Validate Intel HEX before accepting
    const parsed = parseIntelHex(hex);
    set((state) => ({
      serialLogs: withoutSerialLog(state.serialLogs, instanceId),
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
      serialLogs: withoutSerialLog(state.serialLogs, instanceId),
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

    set({
      circuit: cloneCircuit(previous),
      arduinoIdeInstanceId: previous.instances.some((i) => i.id === state.arduinoIdeInstanceId)
        ? state.arduinoIdeInstanceId : null,
      past: nextPast,
      future: nextFuture,
      transactionBaseline: null,
      pendingWireStart: null,
      ...retainedSelection(previous, state),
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
    const ideTarget = next.instances.find((i) => i.id === state.arduinoIdeInstanceId)?.id ?? null;

    set({
      circuit: cloneCircuit(next),
      arduinoIdeInstanceId: ideTarget,
      past: nextPast,
      future: nextFuture,
      transactionBaseline: null,
      pendingWireStart: null,
      ...(ideTarget ? selectionForTarget(next, { instanceId: ideTarget }) : retainedSelection(next, state)),
      editRevision: state.editRevision + 1,
      status: { type: 'info', text: 'Redid action.' },
    });
  },

  clearHistory: () => set({ past: [], future: [], transactionBaseline: null }),

  // Persistence & Autosave
  hydrateFromStorage: async () => {
    try {
      const [{ components, assets }, autosave, blocks] = await Promise.all([
        persistenceBackend.loadCustomLibrary(),
        persistenceBackend.loadAutosave(),
        persistenceBackend.listBlocks(),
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
          issueFocus: null,
          assets: nextAssets,
          blocks,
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
      projectId: state.projectId,
      projectName: state.projectName,
      createdAt: state.createdAt,
      savedAt,
      circuit: cloneCircuit(state.circuit, true),
      components,
      assets,
    };

    try {
      await persistenceBackend.saveAutosave(snapshot);
      if (get().projectSession === state.projectSession) set({ lastAutosavedAt: savedAt });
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
      const clonedCircuit = ensureCircuitWireLabels(cloneCircuit(snapshot.circuit, true));
      const wiringAudit = auditCircuitWiring(clonedCircuit, nextLibrary);
      return {
        ...resetProjectState(state, null, snapshot.projectId),
        ...(clonedCircuit.pcb && { viewMode: 'pcb' as const }),
        projectName: snapshot.projectName,
        createdAt: snapshot.createdAt,
        library: nextLibrary,
        assets: nextAssets,
        circuit: clonedCircuit,
        // A recovered snapshot has no associated .csp and still needs saving.
        savedRevision: state.editRevision,
        lastAutosavedAt: snapshot.savedAt,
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

  saveBlock: async (input, archive) => {
    const state = get();
    const project = archive && await importProjectFromCsp(archive);
    const name = input.trim() || project?.manifest.name.trim();
    if (!name || name.length > 120) throw new Error('Use a block name of 1–120 characters.');
    const id = name.toLowerCase();
    if (get().blocks.some((b) => b.id === id)) throw new Error('Block name already in use. Choose another name.');
    const { circuit, components, assets } = project ?? captureFragment(state, state);
    if (!circuit.instances.length) throw new Error('A block needs at least one part.');
    const data = await exportProjectToCsp({
      projectName: name, circuit,
      library: Object.fromEntries(components.map((d) => [d.id, d])),
      assets: Object.fromEntries(assets.map((a) => [a.id, a])),
    });
    const info = { id, name, parts: circuit.instances.length, wires: circuit.wires.length };
    await persistenceBackend.saveBlock(info, data);
    set((s) => ({ blocks: [...s.blocks, info], status: { type: 'success', text: `Added “${name}” to Blocks.` } }));
  },

  insertBlock: async (id) => {
    const session = get().projectSession;
    const data = await persistenceBackend.getBlock(id);
    if (!data) throw new Error('This block is no longer available.');
    const fragment = await importProjectFromCsp(data);
    if (get().projectSession === session) get().insertFragment(fragment, true);
  },

  deleteBlock: async (id) => {
    await persistenceBackend.deleteBlock(id);
    set((s) => ({ blocks: s.blocks.filter((b) => b.id !== id) }));
  },

  registerComponent: (def, asset) => {
    set((state) => ({
      issueFocus: null,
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

  saveComponent: async (draft, source, copy = !!source?.isBuiltin) => {
    const state = get();
    if (source && state.library[source.id] !== source) throw new Error('This component changed. Reopen the editor.');
    // Placed definitions are immutable. A revision is a new library entry so
    // undo can relink every instance, including ones with a mesh or PCB pads.
    const fork = !source || copy || source.isBuiltin || source.id.startsWith('builtin-') || referencedComponent(state, source.id);
    const def = validatedComponent(draft, fork ? generateId('part') : source.id);
    const replace = source && !copy && state.circuit.instances.some((p) => p.componentId === source.id);
    if (source && !copy) {
      const keep = protectedPins(source, state.circuit, [state.pendingWireStart, ...Object.values(state.probes)]);
      for (const id of keep) {
        if (!def.pins.some((pin) => pin.id === id)) throw new Error(`Pin ${id} is in use. Keep it or save a separate copy.`);
      }
    }
    let asset = def.model3D.assetId ? state.assets[def.model3D.assetId] : undefined;
    if (def.model3D.kind === 'mesh' && !asset) throw new Error('The 3D model is missing. Reimport it first.');
    if (fork && asset) {
      asset = { ...asset, id: generateId('asset') };
      def.model3D.assetId = asset.id;
    }
    await persistenceBackend.saveCustomComponent(def, asset);
    const current = get();
    if (current.projectSession !== state.projectSession) return null;
    if (current.circuit !== state.circuit || (source && current.library[source.id] !== source)) {
      throw new Error('The project changed. Reopen the component editor.');
    }
    const library = { ...current.library, [def.id]: def };
    const circuit = { ...current.circuit };
    if (replace) {
      circuit.instances = circuit.instances.map((i) => i.componentId === source.id ? { ...i, componentId: def.id } : i);
      if (circuit.bom) circuit.bom = { ...circuit.bom, prices: circuit.bom.prices.map((price) =>
        price.componentId === source.id ? { ...price, componentId: def.id } : price) };
      if (circuit.pcb) circuit.pcb = syncLayout(circuit, library);
    }
    set({
      library, assets: asset ? { ...current.assets, [asset.id]: asset } : current.assets,
      ...(replace && { ...circuitEdit(current, circuit), fitViewNonce: current.fitViewNonce + 1 }),
      issueFocus: null,
      status: { type: 'success', text: `Saved “${def.name}” to Parts.${replace ? ' Updated linked parts. Undo to restore the previous definition.' : ''}` },
    });
    return def;
  },

  removeComponentFromLibrary: (componentId) => {
    const existing = get().library[componentId];
    if (existing?.isBuiltin || referencedComponent(get(), componentId)) {
      get().setStatus({ type: 'warning', text: 'This part is used in the project or its history.' });
      return;
    }
    set((state) => {
      const nextLib = { ...state.library };
      delete nextLib[componentId];
      return { library: nextLib, issueFocus: null };
    });

    if (existing && !existing.isBuiltin) {
      void persistenceBackend
        .deleteCustomComponent(componentId, Object.values(get().library).some((d) => d.model3D.assetId === existing.model3D.assetId)
          ? undefined : existing.model3D.assetId)
        .catch(() => {});
    }
  },

  clearLibrary: () =>
    set({
      issueFocus: null,
      library: {},
      assets: {},
      status: {
        type: 'info',
        text: 'Session library cleared. Open any .csp project to verify self-contained restoration.',
      },
    }),

  restoreBuiltinLibrary: () =>
    set((state) => ({
      issueFocus: null,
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
    if (state.circuit.instances.length >= MAX_PARTS) {
      state.setStatus({ type: 'warning', text: `Maximum of ${MAX_PARTS} parts reached.` });
      return null;
    }

    const defaultProps: ComponentInstanceProperties | undefined =
      def.id === 'builtin-battery' || def.model3D.builtinType === 'battery'
        ? { voltageV: def.electricalLimits.maxVoltageV ?? 9 }
        : def.id === 'builtin-resistor' || def.model3D.builtinType === 'resistor'
          ? { resistanceOhm: def.electricalLimits.resistanceOhm ?? 220 }
          : def.id === 'builtin-switch' || def.model3D.builtinType === 'switch'
            ? { closed: false }
            : def.model3D.builtinType === 'arduino-uno' || def.id === 'builtin-arduino-uno'
              ? { ...DEFAULT_ARDUINO_SKETCH }
              : undefined;

    const instance: ComponentInstance = {
      id: generateId('inst'),
      componentId,
      label: nextLabelForComponent(def, state.circuit.instances),
      position: {
        x: snapToGrid(position?.x ?? 0),
        y: snapToGrid(position?.y ?? 0),
        z: position?.z ?? 0,
      },
      rotationDeg: 0,
      ...(defaultProps ? { properties: defaultProps } : {}),
    };
    if (!position) Object.assign(instance.position, placementOffset(state.circuit.instances, [instance], state.library));

    const circuit = { ...state.circuit, instances: [...state.circuit.instances, instance] };
    if (circuit.pcb) circuit.pcb = syncLayout(circuit, state.library);
    set({
      ...circuitEdit(state, circuit),
      ...selection([instance.id]),
      fitViewNonce: state.fitViewNonce + 1,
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
      const moving = state.selectedInstanceIds.includes(instanceId) ? state.selectedInstanceIds : withGroups(state.circuit, [instanceId]);
      const dx = nextPos.x - target.position.x;
      const dy = nextPos.y - target.position.y;
      const dz = nextPos.z - target.position.z;
      const circuit = transformParts(state.circuit, moving, ({ x, y }) => ({ x: x + dx, y: y + dy }));
      if (dz) {
        const ids = new Set(moving);
        for (const part of circuit.instances) if (ids.has(part.id)) part.position.z += dz;
      }
      return {
        ...(shouldPush
          ? { past: pushHistory(state.past, state.circuit), future: [] }
          : {}),
        circuit,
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
        // A live input may publish many values during a single slider gesture.
        ...(!state.transactionBaseline && { past: pushHistory(state.past, state.circuit), future: [] }),
        circuit: nextCircuit,
        editRevision: state.editRevision + 1,
      };
    }),

  toggleSwitch: (instanceId) => {
    const inst = get().circuit.instances.find((i) => i.id === instanceId);
    if (!inst) return;
    const currentlyClosed = inst.properties?.closed ?? false;
    get().updateInstanceProperties(instanceId, { closed: !currentlyClosed });
  },

  deleteInstance: (id) => set((state) => deleteItems(state, selection([id]))),
  deleteSelection: () => set((state) => deleteItems(state, state)),

  selectItems: (parts, wires = [], additive = false) => set((state) => {
    const ids = withGroups(state.circuit, additive ? [...state.selectedInstanceIds, ...parts] : parts);
    const wireIds = additive ? [...new Set([...state.selectedWireIds, ...wires])] : wires;
    return {
      ...selection(ids, wireIds),
      issueFocus: null,
      ...(ids.length + wireIds.length > 1 && { inspectorTab: 'properties' as const }),
    };
  }),

  selectInstance: (id, toggle = false) => {
    const s = get();
    if (id && toggle && s.selectedInstanceIds.includes(id)) {
      const remove = new Set(withGroups(s.circuit, [id]));
      s.selectItems(s.selectedInstanceIds.filter((part) => !remove.has(part)), s.selectedWireIds);
    } else s.selectItems(id ? [id] : [], [], toggle);
  },

  selectWire: (id, toggle = false) => {
    const s = get();
    if (id && toggle && s.selectedWireIds.includes(id)) {
      s.selectItems(s.selectedInstanceIds, s.selectedWireIds.filter((wire) => wire !== id));
    } else s.selectItems([], id ? [id] : [], toggle);
  },

  selectAll: () => {
    const { circuit, selectItems } = get();
    selectItems(circuit.instances.map((i) => i.id), circuit.wires.map((w) => w.id));
  },

  copySelection: () => {
    try {
      const clipboard = captureFragment(get(), get());
      const { instances, wires } = clipboard.circuit;
      set({ clipboard, status: { type: 'info', text: `Copied ${instances.length} parts and ${wires.length} wires.` } });
      return true;
    } catch (e) {
      set({ status: { type: 'warning', text: e instanceof Error ? e.message : String(e) } });
      return false;
    }
  },

  pasteSelection: () => {
    const state = get();
    if (state.clipboard) state.insertFragment(state.clipboard);
  },

  insertFragment: (fragment, asGroup) => {
    const state = get();
    try {
      const { circuit, ...rest } = placeFragment(state, fragment, asGroup);
      if (circuit.pcb) circuit.pcb = syncLayout(circuit, rest.library);
      set({
        ...circuitEdit(state, circuit), ...rest, fitViewNonce: state.fitViewNonce + 1,
        pendingWireStart: null, arduinoIdeInstanceId: null, inspectorTab: 'properties',
        status: { type: 'success', text: `Placed ${fragment.circuit.instances.length} parts and ${fragment.circuit.wires.length} wires.` },
      });
      return true;
    } catch (e) {
      set({ status: { type: 'error', text: e instanceof Error ? e.message : String(e) } });
      return false;
    }
  },

  groupSelection: (ungroup = false) => set((state) => {
    const { circuit, selectedInstanceIds } = state;
    const units = selectionUnits(circuit.instances, selectedInstanceIds);
    if (ungroup ? !units.some((u) => u[0].groupId) : units.length < 2) return state;
    const selected = new Set(withGroups(circuit, selectedInstanceIds));
    const groupId = ungroup ? undefined : generateId('group');
    const instances = circuit.instances.map((p) => selected.has(p.id) ? { ...p, groupId } : p);
    return { ...circuitEdit(state, { ...circuit, instances }), ...selection([...selected], state.selectedWireIds) };
  }),

  arrangeSelection: (mode) => set((state) => {
    const defs = drawingLibrary(state.library, state.viewMode === '3d' ? 'breadboard' : state.drawingMode);
    const circuit = arrangeParts(state.circuit, state.selectedInstanceIds, defs, mode);
    return circuit === state.circuit ? state : circuitEdit(state, circuit);
  }),

  rotateSelection: (degrees) => set((state) => !state.selectedInstanceIds.length ? state :
    circuitEdit(state, rotateParts(state.circuit, state.selectedInstanceIds, degrees))),

  nudgeSelection: (dx, dy) => set((state) => !state.selectedInstanceIds.length ? state :
    circuitEdit(state, transformParts(state.circuit, state.selectedInstanceIds, (p) => ({ x: p.x + dx, y: p.y + dy })))),

  handlePinClick: (pinRef) => {
    const state = get();
    if (state.instrument && state.pickingProbe) {
      state.setProbe(state.pickingProbe, pinRef);
      return;
    }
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
    if (state.circuit.wires.length >= MAX_WIRES) {
      state.setStatus({ type: 'warning', text: `Maximum of ${MAX_WIRES} wires reached.` });
      return null;
    }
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
      ...selection([], [wire.id]),
      editRevision: state.editRevision + 1,
      status: {
        type: 'success',
        text: `Connected ${label}: ${formatWireEndpoints(wire, nextCircuit, state.library)}.`,
      },
    });
    return wire;
  },

  deleteWire: (wireId) => set((state) => deleteItems(state, selection([], [wireId]))),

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
      ...selection([], [wireId]),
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
      ...selectionForTarget(nextCircuit, { instanceId }),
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
    if (!hasPartConnections(state.circuit, instanceId)) {
      set({
        status: {
          type: 'info',
          text: `${inst.label} has no connections to swap.`,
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
      netLabels: state.circuit.netLabels?.map((label) => 'wireId' in label.target
        ? label : { ...label, target: swapPin(label.target) }),
    };

    set({
      past: pushHistory(state.past, state.circuit),
      future: [],
      circuit: nextCircuit,
      ...selectionForTarget(nextCircuit, { instanceId }),
      editRevision: state.editRevision + 1,
      status: {
        type: 'success',
        text: `Swapped wire direction on ${inst.label} (${def.pins[0].name} ⇄ ${def.pins[1].name}).`,
      },
    });
    return true;
  },

  cancelPendingWire: () => set({ pendingWireStart: null, pickingProbe: null }),

  inspectNet: (target) => set((state) => ({
    inspectorOpen: true, inspectorTab: 'nets', pendingWireStart: null, issueFocus: null,
    ...selectionForTarget(state.circuit, target),
    netEditorPin: 'instanceId' in target ? target : null,
  })),

  setNetLabel: (target, input) => {
    const state = get();
    const { circuit, library } = state;
    const name = input.trim();
    if (name) {
      const error = netNameError(name, circuit.buses);
      if (error) return error;
      if ('wireId' in target) {
        if (!circuit.wires.some((w) => w.id === target.wireId)) return 'Wire no longer exists.';
      } else {
        const inst = circuit.instances.find((i) => i.id === target.instanceId);
        if (!inst || !library[inst.componentId]?.pins.some((p) => p.id === target.pinId)) return 'Pin no longer exists.';
      }
    }
    const key = targetKey(target);
    const labels = circuit.netLabels ?? [];
    const current = labels.find((l) => targetKey(l.target) === key);
    if (name === (current?.name ?? '')) return null;
    const netLabels = labels.filter((l) => l !== current);
    if (name) netLabels.push({ name, target: { ...target } });
    if (netLabels.length > MAX_NET_LABELS) return `Maximum of ${MAX_NET_LABELS} labels reached.`;
    set({
      ...circuitEdit(state, { ...circuit, netLabels }),
      status: { type: 'success', text: name ? `Net label set to ${name}.` : 'Removed net label.' },
    });
    return null;
  },

  updateBus: (original, bus) => {
    const state = get();
    const circuit = editBus(state.circuit, original, bus);
    if (typeof circuit === 'string') return circuit;
    if (!circuitsEqual(state.circuit, circuit)) {
      set({
        ...circuitEdit(state, circuit),
        status: { type: 'success', text: bus ? `Saved ${bus.name}[${bus.width - 1}:0].` : `Removed ${original} and its taps.` },
      });
    }
    return null;
  },

  loadProject: ({
    projectId,
    projectName,
    createdAt,
    circuit,
    components,
    assets,
    replaceLibrary = false,
    imported = false,
    example,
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

      const clonedCircuit = ensureCircuitWireLabels(cloneCircuit(circuit, true));
      const wiringAudit = auditCircuitWiring(clonedCircuit, nextLibrary);

      return {
        ...resetProjectState(state, filePath, projectId),
        ...(clonedCircuit.pcb && { viewMode: 'pcb' as const }),
        ...(imported && { savedRevision: state.editRevision }),
        ...(example && {
          viewMode: example.viewMode, drawingMode: example.drawingMode, activeTool: 'select' as const,
          serialOpen: false, pendingAutosave: state.pendingAutosave,
          ...(example.guided && { libraryOpen: true, inspectorOpen: true, simulationSpeed: 1, timeDivMs: 10 }),
        }),
        projectName,
        createdAt,
        library: nextLibrary,
        assets: nextAssets,
        circuit: clonedCircuit,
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

  markProjectSaved: (filePath, revision) => set({ savedRevision: revision, currentFilePath: filePath }),

  newProject: () =>
    set((state) => ({
      ...resetProjectState(state),
      projectName: 'Untitled Circuit',
      createdAt: new Date().toISOString(),
      circuit: { instances: [], wires: [], nextWireNumber: 1 },
      status: { type: 'info', text: 'Started a new blank circuit.' },
    })),

  loadStarterDemo: () =>
    set((state) => ({
      ...resetProjectState(state),
      projectName: 'Arduino Blink Starter',
      createdAt: new Date().toISOString(),
      library: { ...makeBuiltinLibrary(), ...state.library },
      circuit: makeStarterCircuit(),
      status: { type: 'info', text: 'Loaded starter demo circuit.' },
    })),
}));
