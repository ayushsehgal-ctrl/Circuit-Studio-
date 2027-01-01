import type { CircuitData, ComponentDefinition } from '../types/circuit';
import { displayText, SEGMENTS } from '../data/display';
import { buildNetlist, type classifyComponent, pinKey, SourceVoltages, UnionFind } from './netlist';
import { readServo, servoRigFor, servoSupplyIssue, type ServoReading } from './servo';
import type { Motion } from './mechanics/settings';
import { stampTransistor, transistorReading, type Region, type Stamps, type Transistor } from './transistor';
import { benchSupply, generator, regulation, type LabSource, type Regulation } from './instruments';
import { lightSensor, motorDriver, potentiometer, rangefinder, relay, thermometer, type ModuleModel } from './moduleModels';
export { classifyComponent, pinKey } from './netlist';
import {
  ARDUINO_UNO_PIN_MAP,
  type ArduinoPinDrive,
  type ArduinoPinSnapshot,
} from './arduinoPinMap';

export interface SolveCircuitOptions {
  /** Live GPIO/PWM pin snapshots from running Arduino Uno instances, keyed by instanceId */
  arduinoPins?: Record<string, ArduinoPinSnapshot>;
  /** Absent for a steady-state DC analysis. Zero re-evaluates an edit at the same time. */
  transient?: { stepMs: number; previous?: SimulationResult | null };
  /** Reused only while the circuit and its definitions are unchanged. */
  netlist?: ReturnType<typeof buildNetlist>;
  openFaults?: ReadonlySet<string>;
}

export type SimulationWarningCode =
  | 'short-circuit'
  | 'missing-ground'
  | 'open-circuit'
  | 'limit-exceeded'
  | 'not-simulated'
  | 'no-convergence'
  | 'burnt-out'
  | 'reverse-bias';

export type SimulationWarningSeverity = 'error' | 'warning' | 'info';

export interface SimulationWarning {
  id: string;
  code: SimulationWarningCode;
  severity: SimulationWarningSeverity;
  message: string;
  instanceId?: string;
}

export interface ComponentSimResult {
  instanceId: string;
  label: string;
  kind: ReturnType<typeof classifyComponent>;
  simulated: boolean;
  /** Voltage across primary terminals in Volts (e.g. V+ - V-, Vanode - Vcathode, Vp1 - Vp2) */
  voltageV: number;
  /** Current through the component in Amperes (positive from pin1 -> pin2; for supplies, delivered current) */
  currentA: number;
  /** Power dissipated (or delivered for supplies) in Watts */
  powerW: number;
  /** LED normalized brightness [0..1] */
  ledBrightness?: number;
  /** LED conducting state */
  ledLit?: boolean;
  /** The LED's own ratings exclude any built-in series resistor. */
  ledJunction?: { voltageV: number; powerW: number; rmsCurrentA: number };
  segmentMask?: number;
  burntOut?: boolean;
  generatorPhase?: number;
  /** DC motor angular speed in RPM (signed by polarity) */
  motorRpm?: number;
  /** Signed shaft revolutions accumulated on the simulation clock. */
  motorTurns?: number;
  /** Measured electrical commands and clipped targets, in model joint order. */
  servoJoints?: (ServoReading | null)[];
  /** Actual motion, including free hinges with no valid electrical command. */
  motion?: Motion;
  /** Switch state */
  switchClosed?: boolean;
  /** Pin voltages keyed by pinId */
  pinVoltages: Record<string, number>;
  /** Optional per-pin currents in Amperes (positive = sourcing out of pin; used for Arduino GPIO) */
  pinCurrents?: Record<string, number>;
  /** True if any electrical limit was exceeded */
  limitExceeded: boolean;
  /** Short human-readable status note */
  statusText: string;
}

export interface WireSimResult {
  wireId: string;
  voltageV: number;
  energized: boolean;
}

export interface SimulationResult {
  timeMs: number;
  valid: boolean;
  hasGroundReference: boolean;
  converged: boolean;
  /** Pin voltage map keyed by `${instanceId}::${pinId}` */
  pinVoltages: Record<string, number>;
  /** Separate floating circuits can each have a local 0 V. A differential
   * probe cannot compare the references of two unrelated islands. */
  pinIslands: Record<string, string>;
  /** Per-instance electrical results keyed by instanceId */
  components: Record<string, ComponentSimResult>;
  /** Per-wire voltage/energized status keyed by wireId */
  wires: Record<string, WireSimResult>;
  /** Resolved digital logic input levels (V_pin - V_gnd >= 2.5V) for each Arduino Uno instance */
  arduinoDigitalInputs: Record<string, Record<string, boolean>>;
  warnings: SimulationWarning[];
}

// Electrical model constants (documented simplifications for Stage 2/3 DC solver)
export const LED_FORWARD_VOLTAGE_V = 2.0;
export const LED_ON_RESISTANCE_OHM = 1.0;
const SEGMENT_RESISTANCE_OHM = 330 + LED_ON_RESISTANCE_OHM;
export const LED_OFF_RESISTANCE_OHM = 1e8;
export const LED_NOMINAL_CURRENT_A = 0.02;
export const SWITCH_CLOSED_RESISTANCE_OHM = 0.01;
export const SWITCH_OPEN_RESISTANCE_OHM = 1e9;
export const DEFAULT_MOTOR_RESISTANCE_OHM = 15.0;
export const MOTOR_NOMINAL_VOLTAGE_V = 6.0;
export const MOTOR_NOMINAL_RPM = 3000;
export function motorFreeRpm(voltageV: number, currentA: number) {
  return Math.abs(voltageV) >= 0.4 && Math.abs(currentA) >= 0.01
    ? Math.round((voltageV / MOTOR_NOMINAL_VOLTAGE_V) * MOTOR_NOMINAL_RPM) : 0;
}
export const SHORT_CIRCUIT_CURRENT_A = 5.0;
export const ARDUINO_IO_OUTPUT_IMPEDANCE_OHM = 25.0;
export const ARDUINO_IO_PULLUP_OHM = 30_000.0;
export const ARDUINO_IO_INPUT_LEAK_OHM = 10_000_000.0;
export const ARDUINO_IO_RECOMMENDED_MA = 20.0;
export const ARDUINO_IO_ABS_MAX_MA = 40.0;
export const ARDUINO_LOGIC_HIGH_THRESHOLD_V = 2.5;
const GMIN = 1e-11; // Minimal conductance to ground to prevent floating-node singularities

interface VoltageSourceSpec {
  id: string;
  instanceId: string;
  label: string;
  posNet: number;
  negNet: number;
  voltageV: number;
  maxCurrentMa?: number;
}

interface ResistorSpec {
  instanceId: string;
  n1: number;
  n2: number;
  resistanceOhm: number;
}

interface DiodeSpec {
  instanceId: string;
  anodeNet: number;
  cathodeNet: number;
  forwardV: number;
  resistance: number;
}

interface MotorSpec {
  instanceId: string;
  label: string;
  posNet: number;
  negNet: number;
  resistanceOhm: number;
}

interface SwitchSpec {
  instanceId: string;
  label: string;
  n1: number;
  n2: number;
  closed: boolean;
}

interface ArduinoGpioSpec {
  instanceId: string;
  instanceLabel: string;
  pinId: string;
  pinLabel: string;
  pinNet: number;
  gndNet: number;
  v5Net: number;
  drive: ArduinoPinDrive;
}

/**
 * Solves Ax = b using Gaussian elimination with partial pivoting.
 * Returns null if the system is singular.
 */
export function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  if (n === 0) return [];

  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    // Partial pivot selection
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(M[row][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = row;
      }
    }

    if (maxAbs < 1e-13) {
      return null;
    }

    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let row = col + 1; row < n; row++) {
      const factor = M[row][col] / pivot;
      if (factor === 0) continue;
      M[row][col] = 0;
      for (let k = col + 1; k <= n; k++) {
        M[row][k] -= factor * M[col][k];
      }
    }
  }

  // Back substitution
  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let sum = M[row][n];
    for (let k = row + 1; k < n; k++) {
      sum -= M[row][k] * x[k];
    }
    x[row] = sum / M[row][row];
    if (!Number.isFinite(x[row])) return null;
  }

  return x;
}

/**
 * Pure, UI-independent Modified Nodal Analysis (MNA) operating point or transient step.
 * Supports optional live Arduino Uno GPIO/PWM pin states from avr8js.
 * Never executes scripts from component definitions.
 */
export function solveCircuitDC(
  circuit: CircuitData,
  library: Record<string, ComponentDefinition>,
  options?: SolveCircuitOptions
): SimulationResult {
  const warnings: SimulationWarning[] = [];
  let warnCounter = 0;
  const pushWarning = (
    code: SimulationWarningCode,
    severity: SimulationWarningSeverity,
    message: string,
    instanceId?: string
  ) => {
    warnings.push({
      id: `warn-${++warnCounter}`,
      code,
      severity,
      message,
      instanceId,
    });
  };

  // 1. Build electrical netlist via Union-Find across all pins and wires
  const { uf, wiredPins, kindMap } = options?.netlist ?? buildNetlist(circuit, library);
  const transient = options?.transient;
  const timeMs = (transient?.previous?.timeMs ?? 0) + (transient?.stepMs ?? 0);

  // Assign compact integer net IDs
  const rootToNetId = new Map<string, number>();
  let nextNetId = 0;
  const getNet = (instanceId: string, pinId: string): number => {
    const root = uf.find(pinKey(instanceId, pinId));
    let id = rootToNetId.get(root);
    if (id === undefined) {
      id = nextNetId++;
      rootToNetId.set(root, id);
    }
    return id;
  };

  // 2. Collect circuit elements and classify unsupported custom components
  const voltageSources: VoltageSourceSpec[] = [];
  const labSources = new Map<string, LabSource>();
  const resistors: ResistorSpec[] = [];
  const capacitors = new Map<string, { n1: number; n2: number; g: number; previousV: number }>();
  const diodes: DiodeSpec[] = [];
  const transistors = new Map<string, Transistor>();
  const modules = new Map<string, ModuleModel>();
  const motors: MotorSpec[] = [];
  const switches: SwitchSpec[] = [];
  const arduinoGpios: ArduinoGpioSpec[] = [];
  const arduinoGndNets = new Map<string, number>();
  const explicitGroundNets = new Set<number>();
  const batteryNegNets: number[] = [];
  const batteryPosNets = new Set<number>();
  const arduinoPinsMap = options?.arduinoPins;

  for (const inst of circuit.instances) {
    const def = library[inst.componentId];
    const kind = kindMap.get(inst.id) ?? 'unsupported';

    // An open failure removes the branch from MNA entirely. Its terminals
    // still belong to their respective nets and can be measured separately.
    if (options?.openFaults?.has(inst.id)) continue;

    if (kind === 'unsupported') {
      pushWarning(
        'not-simulated',
        'info',
        `${inst.label} (${def?.name ?? inst.componentId}) is a custom component without a DC simulation model — marked "not simulated".`,
        inst.id
      );
      continue;
    }

    const pin = (id: string) => getNet(inst.id, id);
    if (kind === 'relay') {
      modules.set(inst.id, relay(pin));
    } else if (kind === 'motor-driver') {
      modules.set(inst.id, motorDriver(pin));
    } else if (kind === 'potentiometer') {
      modules.set(inst.id, potentiometer(pin, inst.properties));
    } else if (kind === 'temperature-sensor') {
      modules.set(inst.id, thermometer(pin, inst.properties?.temperatureC));
    } else if (kind === 'light-sensor') {
      modules.set(inst.id, lightSensor(pin, inst.properties?.illuminanceLux));
    } else if (kind === 'distance-sensor') {
      modules.set(inst.id, rangefinder(pin, inst.properties?.distanceCm));
    } else if (kind === 'signal-generator' || kind === 'bench-supply') {
      const pos = getNet(inst.id, 'pos'), neg = getNet(inst.id, 'neg');
      const source = kind === 'bench-supply' ? benchSupply(pos, neg, inst.properties)
        : generator(pos, neg, inst.properties, transient?.previous?.components[inst.id]?.generatorPhase, transient?.stepMs);
      labSources.set(inst.id, source);
      if (source.enabled) {
        batteryNegNets.push(neg);
        batteryPosNets.add(pos);
      }
    } else if (kind === 'battery') {
      const posNet = getNet(inst.id, 'pos');
      const negNet = getNet(inst.id, 'neg');
      const voltageV =
        inst.properties?.voltageV ?? def?.electricalLimits.maxVoltageV ?? 9;
      batteryNegNets.push(negNet);
      batteryPosNets.add(posNet);
      voltageSources.push({
        id: `${inst.id}:vbat`,
        instanceId: inst.id,
        label: inst.label,
        posNet,
        negNet,
        voltageV,
        maxCurrentMa: def?.electricalLimits.maxCurrentMa ?? 1000,
      });
    } else if (kind === 'arduino-uno') {
      const gndNet = getNet(inst.id, 'gnd1');
      const v5Net = getNet(inst.id, '5v');
      const v33Net = getNet(inst.id, '3v3');
      arduinoGndNets.set(inst.id, gndNet);

      const hasGndWire =
        wiredPins.has(pinKey(inst.id, 'gnd1')) ||
        wiredPins.has(pinKey(inst.id, 'gnd2')) ||
        wiredPins.has(pinKey(inst.id, 'gnd3'));
      const has5vWire = wiredPins.has(pinKey(inst.id, '5v')) || wiredPins.has(pinKey(inst.id, 'ioref'));
      const has33vWire = wiredPins.has(pinKey(inst.id, '3v3'));
      // A probe is non-invasive: even a board with no jumpers has a local
      // 0 V reference, or a single-ended reading would float with GMIN.
      explicitGroundNets.add(gndNet);

      // Always stamp 5V & 3.3V rails relative to gnd1
      voltageSources.push({
        id: `${inst.id}:5v`,
        instanceId: inst.id,
        label: `${inst.label} (5V)`,
        posNet: v5Net,
        negNet: gndNet,
        voltageV: 5.0,
        maxCurrentMa: def?.electricalLimits.maxCurrentMa ?? 500,
      });
      voltageSources.push({
        id: `${inst.id}:3v3`,
        instanceId: inst.id,
        label: `${inst.label} (3.3V)`,
        posNet: v33Net,
        negNet: gndNet,
        voltageV: 3.3,
        maxCurrentMa: 150,
      });

      if ((has5vWire || has33vWire) && !hasGndWire) {
        pushWarning(
          'missing-ground',
          'warning',
          `${inst.label} power pin is wired, but ${inst.label} GND is not connected to the circuit.`,
          inst.id
        );
      }

      // Collect GPIO / PWM pin drives from live avr8js snapshot (if firmware is active)
      const snapshot = arduinoPinsMap?.[inst.id];
      if (snapshot) {
        for (const mapping of ARDUINO_UNO_PIN_MAP) {
          const drive = snapshot.pins[mapping.pinId];
          if (!drive) continue;
          const pinNet = getNet(inst.id, mapping.pinId);
          arduinoGpios.push({
            instanceId: inst.id,
            instanceLabel: inst.label,
            pinId: mapping.pinId,
            pinLabel: mapping.label,
            pinNet,
            gndNet,
            v5Net,
            drive,
          });
        }
      }
    } else if (kind === 'resistor') {
      const n1 = getNet(inst.id, 'p1');
      const n2 = getNet(inst.id, 'p2');
      const resistanceOhm = Math.max(
        1e-3,
        inst.properties?.resistanceOhm ??
          def?.electricalLimits.resistanceOhm ??
          220
      );
      resistors.push({ instanceId: inst.id, n1, n2, resistanceOhm });
    } else if (kind === 'transistor') {
      transistors.set(inst.id, {
        b: getNet(inst.id, 'base'), c: getNet(inst.id, 'collector'), e: getNet(inst.id, 'emitter'),
        sign: inst.properties?.polarity === 'pnp' ? -1 : 1, gain: inst.properties?.gain ?? 100,
      });
    } else if (kind === 'capacitor') {
      // Backward Euler: I = C/dt * (V - Vprevious). DC is an open circuit;
      // on a zero-time edit hold the previous voltage with a stiff companion.
      const previous = transient?.previous?.components[inst.id];
      const capacitance = (inst.properties?.capacitanceUf ?? 100) * 1e-6;
      capacitors.set(inst.id, {
        n1: getNet(inst.id, 'p1'), n2: getNet(inst.id, 'p2'),
        g: !transient ? 0 : transient.stepMs ? capacitance * 1000 / transient.stepMs : 1e4,
        previousV: previous?.kind === 'capacitor' ? previous.voltageV : 0,
      });
    } else if (kind === 'switch' || kind === 'button') {
      const n1 = getNet(inst.id, 'p1');
      const n2 = getNet(inst.id, 'p2');
      const closed = inst.properties?.closed ?? false;
      switches.push({ instanceId: inst.id, label: inst.label, n1, n2, closed });
    } else if (kind === 'display') {
      for (const segment of SEGMENTS) {
        diodes.push({ instanceId: inst.id, anodeNet: pin(segment.id), cathodeNet: pin('com'),
          forwardV: LED_FORWARD_VOLTAGE_V, resistance: SEGMENT_RESISTANCE_OHM });
      }
    } else if (kind === 'led' || kind === 'diode') {
      const anodeNet = getNet(inst.id, 'anode');
      const cathodeNet = getNet(inst.id, 'cathode');
      diodes.push({
        instanceId: inst.id,
        anodeNet,
        cathodeNet,
        forwardV: kind === 'led' ? LED_FORWARD_VOLTAGE_V : inst.properties?.forwardVoltageV ?? 0.7,
        resistance: LED_ON_RESISTANCE_OHM + (kind === 'led' ? inst.properties?.seriesResistanceOhm ?? 0 : 0),
      });
    } else if (kind === 'dc-motor') {
      const posNet = getNet(inst.id, 'pos');
      const negNet = getNet(inst.id, 'neg');
      const resistanceOhm = Math.max(
        0.5,
        def?.electricalLimits.resistanceOhm ?? DEFAULT_MOTOR_RESISTANCE_OHM
      );
      motors.push({
        instanceId: inst.id,
        label: inst.label,
        posNet,
        negNet,
        resistanceOhm,
      });
    }
  }

  // 3. Determine ground reference net(s)
  // Build electrical connectivity islands across all components so an electrically isolated
  // battery subcircuit (not sharing wires with Arduino) gets its own 0V reference at battery negative.
  const islandUf = new UnionFind();
  const addIslandEdge = (a: number, b: number) => {
    islandUf.union(String(a), String(b));
  };
  for (const src of voltageSources) addIslandEdge(src.posNet, src.negNet);
  for (const module of modules.values()) {
    for (const [first, ...others] of module.islands) for (const net of others) addIslandEdge(first, net);
  }
  for (const src of labSources.values()) if (src.enabled) addIslandEdge(src.pos, src.neg);
  for (const gpio of arduinoGpios) addIslandEdge(gpio.pinNet, gpio.gndNet);
  for (const r of resistors) addIslandEdge(r.n1, r.n2);
  for (const cap of capacitors.values()) addIslandEdge(cap.n1, cap.n2);
  for (const q of transistors.values()) {
    addIslandEdge(q.b, q.e);
    addIslandEdge(q.c, q.e);
  }
  for (const sw of switches) addIslandEdge(sw.n1, sw.n2);
  for (const diode of diodes) addIslandEdge(diode.anodeNet, diode.cathodeNet);
  for (const m of motors) addIslandEdge(m.posNet, m.negNet);

  const groundNets = new Set<number>(explicitGroundNets);
  const groundedIslands = new Set<string>();
  for (const g of groundNets) {
    groundedIslands.add(islandUf.find(String(g)));
  }

  // Group battery negative terminals by island; for any ungrounded island, anchor its bottom battery negative to 0V
  const islandBatNegs = new Map<string, number[]>();
  for (const negNet of batteryNegNets) {
    const island = islandUf.find(String(negNet));
    if (groundedIslands.has(island)) continue;
    const list = islandBatNegs.get(island) ?? [];
    list.push(negNet);
    islandBatNegs.set(island, list);
  }
  for (const [island, negs] of islandBatNegs.entries()) {
    const bottomNeg = negs.find((net) => !batteryPosNets.has(net)) ?? negs[0];
    groundNets.add(bottomNeg);
    groundedIslands.add(island);
  }

  const hasGroundReference = groundNets.size > 0;
  if (!hasGroundReference && circuit.instances.length > 0) {
    const hasSimulatedParts = Array.from(kindMap.values()).some(
      (k) => k !== 'unsupported' && k !== 'breadboard' && k !== 'esp32'
    );
    if (hasSimulatedParts) {
      pushWarning(
        'missing-ground',
        'warning',
        'Missing ground / power reference. Add a Battery or connect Arduino 5V/3.3V and GND.'
      );
    }
  }

  // 4. Detect direct zero-ohm short circuits and conflicting voltage source loops before MNA
  const shortedSourceIds = new Set<string>();
  const activeSources: VoltageSourceSpec[] = [];

  const supplyVolts = new SourceVoltages<number>();

  for (const src of voltageSources) {
    if (src.posNet === src.negNet) {
      shortedSourceIds.add(src.id);
      pushWarning(
        'short-circuit',
        'error',
        `Short circuit: ${src.label} positive and negative terminals are directly connected together!`,
        src.instanceId
      );
      continue;
    }

    const existingDiff = supplyVolts.connect(src.posNet, src.negNet, src.voltageV);
    if (existingDiff !== null) {
      if (Math.abs(existingDiff - src.voltageV) > 1e-4) {
        shortedSourceIds.add(src.id);
        pushWarning(
          'short-circuit',
          'error',
          `Short circuit: conflicting voltage sources connected directly in parallel at ${src.label}!`,
          src.instanceId
        );
      }
      // Also skip identical parallel sources to keep the matrix non-singular.
      continue;
    }
    activeSources.push(src);
  }

  // Also check if two different groundNets are connected across a voltage source (short between ground and rail)
  // Since all groundNets are constrained to 0V, any voltage source whose posNet and negNet are both in groundNets is a short.
  const filteredSources: VoltageSourceSpec[] = [];
  for (const src of activeSources) {
    if (groundNets.has(src.posNet) && groundNets.has(src.negNet)) {
      shortedSourceIds.add(src.id);
      pushWarning(
        'short-circuit',
        'error',
        `Short circuit: ${src.label} is shorted directly to ground!`,
        src.instanceId
      );
    } else {
      filteredSources.push(src);
    }
  }

  // 5. Build unknown net index map (all non-ground nets)
  // An ideal source or wire enforces the initial capacitor voltage directly.
  // There is no finite current reading for an instantaneous voltage step.
  if (transient?.stepMs === 0) {
    for (const cap of capacitors.values()) {
      if (supplyVolts.difference(cap.n1, cap.n2) !== null) cap.g = 0;
    }
  }
  const netToVarIdx = new Map<number, number>();
  let numNodeVars = 0;
  for (let net = 0; net < nextNetId; net++) {
    if (!groundNets.has(net)) {
      netToVarIdx.set(net, numNodeVars++);
    }
  }

  // Iterative piecewise-linear MNA solve helper (converges LED ON/OFF states).
  // `pwmPhase` controls how PWM pins are driven:
  //  - 'avg': V = 5 * duty (used for node voltages & non-PWM steady state)
  //  - 'high': V = 5.0 V (ON portion of PWM cycle)
  //  - 'low':  V = 0.0 V (OFF portion of PWM cycle)
  const MAX_ITERS = 20;
  const runMnaPass = (pwmPhase: 'avg' | 'high' | 'low') => {
    const conducting = diodes.map(() => false);
    const regions = new Map<string, Region>();
    const regulationModes = new Map<string, Regulation>();
    const moduleModes = new Map<string, number>();
    let passConverged = true;
    let passNodeVoltages = new Array<number>(nextNetId).fill(0);
    let passSourceCurrents = new Map<string, number>();

    for (let iter = 0; iter < MAX_ITERS; iter++) {
      const numVs = filteredSources.length;
      const dim = numNodeVars + numVs;

      const A: number[][] = Array.from({ length: dim }, () =>
        new Array<number>(dim).fill(0)
      );
      const b: number[] = new Array<number>(dim).fill(0);

      const stampConductance = (n1: number, n2: number, g: number) => {
        const i1 = netToVarIdx.get(n1);
        const i2 = netToVarIdx.get(n2);
        if (i1 !== undefined) A[i1][i1] += g;
        if (i2 !== undefined) A[i2][i2] += g;
        if (i1 !== undefined && i2 !== undefined) {
          A[i1][i2] -= g;
          A[i2][i1] -= g;
        }
      };

      const stampCurrentSource = (fromNet: number, toNet: number, currentA: number) => {
        const iFrom = netToVarIdx.get(fromNet);
        const iTo = netToVarIdx.get(toNet);
        if (iFrom !== undefined) b[iFrom] -= currentA;
        if (iTo !== undefined) b[iTo] += currentA;
      };

      // Voltage-controlled current source gm * (Vplus - Vminus).
      const controlled: Stamps['controlled'] = (from, to, plus, minus, gm) => {
        const p = netToVarIdx.get(plus), n = netToVarIdx.get(minus);
        const a = netToVarIdx.get(from), b = netToVarIdx.get(to);
        if (a !== undefined && p !== undefined) A[a][p] += gm;
        if (a !== undefined && n !== undefined) A[a][n] -= gm;
        if (b !== undefined && p !== undefined) A[b][p] -= gm;
        if (b !== undefined && n !== undefined) A[b][n] += gm;
      };
      const stamps = { conductance: stampConductance, current: stampCurrentSource, controlled };
      for (const [id, module] of modules) module.stamp(stamps, moduleModes.get(id) ?? 0);
      for (const [id, q] of transistors) stampTransistor(q, regions.get(id) ?? 'Cutoff', stamps);

      // Tiny GMIN to ground on every non-ground net prevents singular matrix on floating islands
      for (let i = 0; i < numNodeVars; i++) {
        A[i][i] += GMIN;
      }

      for (const [id, src] of labSources) {
        const mode = regulationModes.get(id);
        if (!src.enabled || mode === 'Blocked') continue;
        if (mode === 'CC') stampCurrentSource(src.neg, src.pos, src.limitA!);
        else {
          stampConductance(src.pos, src.neg, 1 / src.ohms);
          stampCurrentSource(src.neg, src.pos, src.setpoint / src.ohms);
        }
      }

      // Stamp resistors
      for (const r of resistors) {
        stampConductance(r.n1, r.n2, 1 / r.resistanceOhm);
      }
      for (const { n1, n2, g, previousV } of capacitors.values()) {
        stampConductance(n1, n2, g);
        stampCurrentSource(n2, n1, g * previousV);
      }

      // Stamp switches
      for (const sw of switches) {
        const r = sw.closed
          ? SWITCH_CLOSED_RESISTANCE_OHM
          : SWITCH_OPEN_RESISTANCE_OHM;
        stampConductance(sw.n1, sw.n2, 1 / r);
      }

      // Stamp DC motors
      for (const m of motors) {
        stampConductance(m.posNet, m.negNet, 1 / m.resistanceOhm);
      }

      // Stamp Arduino GPIO / PWM pins (Thevenin -> Norton equivalent, no extra MNA variables)
      for (const gpio of arduinoGpios) {
        if (gpio.drive.mode === 'input') {
          stampConductance(gpio.pinNet, gpio.gndNet, 1 / ARDUINO_IO_INPUT_LEAK_OHM);
        } else if (gpio.drive.mode === 'input-pullup') {
          // Internal ~30 kΩ pull-up resistor to 5V rail
          stampConductance(gpio.pinNet, gpio.v5Net, 1 / ARDUINO_IO_PULLUP_OHM);
        } else {
          // Output or PWM pin: 25 Ω output driver to 0V..5V relative to gndNet
          const vDrive =
            gpio.drive.mode === 'pwm'
              ? pwmPhase === 'high'
                ? 5.0
                : pwmPhase === 'low'
                  ? 0.0
                  : 5.0 * gpio.drive.duty
              : gpio.drive.high
                ? 5.0
                : 0.0;
          const gOut = 1 / ARDUINO_IO_OUTPUT_IMPEDANCE_OHM;
          stampConductance(gpio.pinNet, gpio.gndNet, gOut);
          if (vDrive !== 0) {
            stampCurrentSource(gpio.gndNet, gpio.pinNet, vDrive * gOut);
          }
        }
      }

      // Piecewise-linear junctions: OFF -> R_off; ON -> Vf in series with R_on.
      for (const [i, diode] of diodes.entries()) {
        if (conducting[i]) {
          const gOn = 1 / diode.resistance;
          stampConductance(diode.anodeNet, diode.cathodeNet, gOn);
          stampCurrentSource(diode.cathodeNet, diode.anodeNet, diode.forwardV * gOn);
        } else {
          stampConductance(diode.anodeNet, diode.cathodeNet, 1 / LED_OFF_RESISTANCE_OHM);
        }
      }

      // Stamp ideal voltage sources
      for (let k = 0; k < numVs; k++) {
        const src = filteredSources[k];
        const vsIdx = numNodeVars + k;
        const iPos = netToVarIdx.get(src.posNet);
        const iNeg = netToVarIdx.get(src.negNet);
        if (iPos !== undefined) {
          A[iPos][vsIdx] += 1;
          A[vsIdx][iPos] += 1;
        }
        if (iNeg !== undefined) {
          A[iNeg][vsIdx] -= 1;
          A[vsIdx][iNeg] -= 1;
        }
        b[vsIdx] = src.voltageV;
      }

      const sol = solveLinearSystem(A, b);
      if (!sol) {
        passConverged = false;
        break;
      }

      passNodeVoltages = new Array<number>(nextNetId).fill(0);
      for (const [net, idx] of netToVarIdx.entries()) {
        passNodeVoltages[net] = sol[idx];
      }

      passSourceCurrents = new Map<string, number>();
      for (let k = 0; k < numVs; k++) {
        const src = filteredSources[k];
        passSourceCurrents.set(src.id, -sol[numNodeVars + k]);
      }

      let changed = false;
      for (const [id, module] of modules) {
        if (!module.mode) continue;
        const previous = moduleModes.get(id) ?? 0;
        const mode = module.mode(passNodeVoltages, previous);
        if (mode !== previous) {
          moduleModes.set(id, mode);
          changed = true;
        }
      }
      for (const [id, src] of labSources) {
        const previous = regulationModes.get(id) ?? 'CV';
        const mode = regulation(src, passNodeVoltages[src.pos] - passNodeVoltages[src.neg], previous);
        if (mode !== previous) {
          regulationModes.set(id, mode);
          changed = true;
        }
      }
      for (const [id, q] of transistors) {
        const previous = regions.get(id) ?? 'Cutoff';
        const { region } = transistorReading(q, passNodeVoltages, previous);
        if (region !== previous) {
          regions.set(id, region);
          changed = true;
        }
      }
      for (const [i, { anodeNet, cathodeNet, forwardV }] of diodes.entries()) {
        const excess = passNodeVoltages[anodeNet] - passNodeVoltages[cathodeNet] - forwardV;
        if (conducting[i] ? excess < -1e-6 : excess > 1e-4) {
          conducting[i] = !conducting[i];
          changed = true;
        }
      }

      if (!changed) {
        passConverged = true;
        break;
      }
      if (iter === MAX_ITERS - 1) {
        passConverged = false;
      }
    }

    return {
      converged: passConverged,
      nodeVoltages: passNodeVoltages,
      sourceCurrents: passSourceCurrents,
      conducting,
      regions,
      regulationModes,
      moduleModes,
    };
  };

  const pwmGpios = arduinoGpios.filter((g) => g.drive.mode === 'pwm');
  const hasPwm = pwmGpios.length > 0;

  const avgPass = runMnaPass('avg');
  const highPass = hasPwm ? runMnaPass('high') : null;
  const lowPass = hasPwm ? runMnaPass('low') : null;

  const converged = avgPass.converged && (highPass?.converged ?? true) && (lowPass?.converged ?? true);
  if (!converged) pushWarning('no-convergence', 'error', 'No stable electrical solution. Check supplies and device wiring.');
  const nodeVoltages = avgPass.nodeVoltages;
  const sourceCurrents = avgPass.sourceCurrents;
  for (const [id, src] of labSources) {
    if (src.enabled && src.limitA !== undefined && avgPass.regulationModes.get(id) !== 'Blocked') {
      supplyVolts.connect(src.pos, src.neg, nodeVoltages[src.pos] - nodeVoltages[src.neg]);
    }
  }

  // Resolve each single-driver PWM branch once. Shared rails must not couple
  // independent duty cycles. Ambiguous branches retain the DC approximation.
  const pwmDutyByNet: (number | undefined)[] = [];
  if (hasPwm) {
    const rails = new Set(groundNets);
    for (const src of filteredSources) {
      rails.add(src.posNet);
      rails.add(src.negNet);
    }
    const branches = new UnionFind();
    const link = (a: number, b: number) => {
      if (!rails.has(a) && !rails.has(b)) branches.union(String(a), String(b));
    };
    for (const r of resistors) link(r.n1, r.n2);
    for (const sw of switches) if (sw.closed) link(sw.n1, sw.n2);
    for (const d of diodes) link(d.anodeNet, d.cathodeNet);
    const dutyByBranch = new Map<string, number | null>();
    for (const gpio of pwmGpios) {
      if (rails.has(gpio.pinNet)) continue;
      const branch = branches.find(String(gpio.pinNet));
      dutyByBranch.set(branch, dutyByBranch.has(branch) ? null : gpio.drive.duty);
    }
    for (let net = 0; net < nextNetId; net++) {
      const duty = dutyByBranch.get(branches.find(String(net)));
      if (duty != null) pwmDutyByNet[net] = duty;
    }
  }

  // Average current and heating after solving each PWM phase. An LED or
  // display segment can conduct even when its average voltage is below Vf.
  const readDiode = (index: number) => {
    const { anodeNet, cathodeNet, forwardV, resistance } = diodes[index];
    const pwmDuty = pwmDutyByNet[anodeNet] ?? pwmDutyByNet[cathodeNet];
    const current = (pass: typeof avgPass) => {
      if (!pass.conducting[index]) return 0;
      const drop = pass.nodeVoltages[anodeNet] - pass.nodeVoltages[cathodeNet];
      return Math.max(0, (drop - forwardV) / resistance);
    };
    let currentA: number, peakCurrentA: number, meanSquareA2: number;
    if (pwmDuty !== undefined && highPass && lowPass) {
      const high = current(highPass), low = current(lowPass);
      currentA = pwmDuty * high + (1 - pwmDuty) * low;
      peakCurrentA = Math.max(high, low);
      meanSquareA2 = pwmDuty * high ** 2 + (1 - pwmDuty) * low ** 2;
    } else {
      currentA = current(avgPass);
      peakCurrentA = currentA;
      meanSquareA2 = currentA ** 2;
    }
    const powerW = forwardV * currentA + resistance * meanSquareA2;
    return { currentA, peakCurrentA, meanSquareA2, powerW, pwmDuty };
  };

  // 6. Build pin voltage map
  const pinVoltages: Record<string, number> = {};
  const pinIslands: Record<string, string> = {};
  for (const inst of circuit.instances) {
    const def = library[inst.componentId];
    if (!def) continue;
    for (const pin of def.pins) {
      const net = getNet(inst.id, pin.id);
      const duty = pwmDutyByNet[net];
      const rawV = duty !== undefined && highPass && lowPass
        ? duty * highPass.nodeVoltages[net] + (1 - duty) * lowPass.nodeVoltages[net]
        : nodeVoltages[net] ?? 0;
      const key = pinKey(inst.id, pin.id);
      pinVoltages[key] = Math.abs(rawV) < 1e-7 ? 0 : rawV;
      pinIslands[key] = islandUf.find(String(net));
    }
  }

  // 7. Compute per-component results, detect low-resistance shorts, open circuits, and limit violations
  const components: Record<string, ComponentSimResult> = {};
  let hasActivePowerSource = false;
  let anyLowOhmShort = shortedSourceIds.size > 0;

  for (const inst of circuit.instances) {
    const def = library[inst.componentId];
    const kind = kindMap.get(inst.id) ?? 'unsupported';
    const localPins: Record<string, number> = {};
    if (def) {
      for (const pin of def.pins) {
        localPins[pin.id] = pinVoltages[pinKey(inst.id, pin.id)] ?? 0;
      }
    }

    if (options?.openFaults?.has(inst.id)) {
      const [a, b] = def.pins;
      components[inst.id] = {
        instanceId: inst.id, label: inst.label, kind, simulated: true, pinVoltages: localPins,
        voltageV: localPins[a.id] - localPins[b.id], currentA: 0, powerW: 0,
        burntOut: true, ledLit: false, ledBrightness: 0, limitExceeded: true, statusText: 'Burnt out · Open',
      };
      const fix = kind === 'led'
        ? 'Check polarity and limit current with a series resistor or the Built-in resistor setting.'
        : `Reduce dissipation below the ${def.electricalLimits.powerRatingMw} mW rating.`;
      pushWarning('burnt-out', 'error', `${inst.label} burnt out and is open-circuit. ${fix} Click Reset to replace it.`, inst.id);
      continue;
    }
    if (kind === 'unsupported' || kind === 'breadboard' || kind === 'esp32') {
      components[inst.id] = {
        instanceId: inst.id,
        label: inst.label,
        kind,
        simulated: kind === 'breadboard',
        voltageV: 0,
        currentA: 0,
        powerW: 0,
        pinVoltages: localPins,
        limitExceeded: false,
        statusText: kind === 'breadboard' ? 'Tie strips' : kind === 'esp32' ? 'Wiring only' : 'Not simulated',
      };
      continue;
    }

    if (kind === 'display') {
      const pinCurrents: Record<string, number> = {};
      const firstSegment = diodes.findIndex((d) => d.instanceId === inst.id);
      let voltageV = 0, currentA = 0, powerW = 0, segmentMask = 0;
      for (const [i, { id }] of SEGMENTS.entries()) {
        const drop = localPins[id] - localPins.com;
        const segment = readDiode(firstSegment + i);
        pinCurrents[id] = -segment.currentA;
        voltageV = Math.max(voltageV, Math.abs(drop));
        currentA += segment.currentA;
        powerW += segment.powerW;
        if (segment.currentA >= 0.0003) segmentMask |= 1 << i;
      }
      pinCurrents.com = currentA;
      const limitExceeded = voltageV > (def.electricalLimits.maxVoltageV ?? 5.5) + 1e-4;
      if (limitExceeded) pushWarning('limit-exceeded', 'warning', `${inst.label}: use 0–5 V segment inputs.`, inst.id);
      components[inst.id] = {
        instanceId: inst.id, label: inst.label, kind, simulated: true, pinVoltages: localPins,
        voltageV, currentA, powerW, segmentMask, pinCurrents, limitExceeded,
        statusText: `${displayText(segmentMask)} · ${(currentA * 1000).toFixed(1)} mA`,
      };
      continue;
    }
    const module = modules.get(inst.id);
    if (module) {
      const { issue, ...reading } = module.read(nodeVoltages, avgPass.moduleModes.get(inst.id) ?? 0);
      if (issue) pushWarning('limit-exceeded', 'warning', `${inst.label}: ${issue}`, inst.id);
      components[inst.id] = {
        instanceId: inst.id, label: inst.label, kind, simulated: true, pinVoltages: localPins,
        ...reading, limitExceeded: !!issue,
      };
      continue;
    }
    const rig = servoRigFor(def);
    if (rig) {
      // Ideal, high-impedance receivers. Only a wired supply and a single
      // output sharing the receiver's ground can drive a hinge.
      const gnd = getNet(inst.id, rig.groundPin);
      const supply = getNet(inst.id, rig.powerPin);
      const connected = supplyVolts.difference(supply, gnd) !== null;
      const voltageV = connected ? localPins[rig.powerPin] - localPins[rig.groundPin] : 0;
      const issue = connected ? servoSupplyIssue(voltageV, def.electricalLimits.maxVoltageV) : null;
      if (issue) pushWarning('limit-exceeded', 'warning', `${inst.label}: ${issue}`, inst.id);
      const powered = converged && connected && !issue;
      const servoJoints = rig.joints.map((joint) => {
        if (!powered) return null;
        const net = getNet(inst.id, joint.servoPin);
        if (groundNets.has(net) || filteredSources.some((s) => s.posNet === net || s.negNet === net)) return null;
        for (const src of labSources.values()) if (src.enabled && (src.pos === net || src.neg === net)) return null;
        const outputs = arduinoGpios.filter((g) => g.pinNet === net &&
          (g.drive.mode === 'pwm' || g.drive.mode === 'output'));
        const driver = outputs[0];
        if (outputs.length !== 1 || driver.gndNet !== gnd || driver.drive.servoPulseUs === undefined) return null;
        return readServo(driver.pinId.toUpperCase(), driver.drive.servoPulseUs, joint);
      });
      components[inst.id] = {
        instanceId: inst.id, label: inst.label, kind, simulated: true, pinVoltages: localPins,
        voltageV, currentA: 0, powerW: 0, limitExceeded: !!issue, servoJoints,
        statusText: !powered ? 'Check supply' : !servoJoints.some(Boolean) ? 'Waiting for pulses'
          : servoJoints.map((reading) => reading ? `${reading.angleDeg}°` : '—').join(' / '),
      };
      continue;
    }

    if (kind === 'signal-generator' || kind === 'bench-supply') {
      const src = labSources.get(inst.id)!;
      hasActivePowerSource ||= src.enabled;
      const mode = avgPass.regulationModes.get(inst.id) ?? 'CV';
      const voltageV = nodeVoltages[src.pos] - nodeVoltages[src.neg];
      const currentA = !src.enabled || mode === 'Blocked' ? 0 : mode === 'CC' ? src.limitA! : (src.setpoint - voltageV) / src.ohms;
      const limitExceeded = Math.abs(currentA) * 1000 > (def.electricalLimits.maxCurrentMa ?? Infinity) + 0.001;
      if (limitExceeded) pushWarning('limit-exceeded', 'warning', `${inst.label} exceeds the generator output rating.`, inst.id);
      if (src.enabled && src.pos === src.neg) {
        pushWarning('short-circuit', 'error', `${inst.label} output shorted. Separate the terminals.`, inst.id);
      }
      components[inst.id] = {
        instanceId: inst.id, label: inst.label, kind, simulated: true, pinVoltages: localPins,
        voltageV, currentA, powerW: voltageV * currentA, generatorPhase: src.phase, limitExceeded,
        statusText: !src.enabled ? 'Output off' : kind === 'bench-supply'
          ? `${mode} · ${voltageV.toFixed(2)} V · ${(currentA * 1000).toFixed(1)} mA`
          : `${inst.properties?.frequencyHz ?? 10} Hz · ${voltageV.toFixed(2)} V`,
      };
    } else if (kind === 'battery') {
      hasActivePowerSource = true;
      const srcId = `${inst.id}:vbat`;
      const isShorted = shortedSourceIds.has(srcId);
      const vNominal =
        inst.properties?.voltageV ?? def?.electricalLimits.maxVoltageV ?? 9;
      const vDiff = isShorted
        ? 0
        : (localPins['pos'] ?? 0) - (localPins['neg'] ?? 0);
      const currentA = isShorted ? 999 : sourceCurrents.get(srcId) ?? 0;
      const absI = Math.abs(currentA);
      let limitExceeded = isShorted;

      if (!isShorted && absI >= SHORT_CIRCUIT_CURRENT_A) {
        anyLowOhmShort = true;
        limitExceeded = true;
        pushWarning(
          'short-circuit',
          'error',
          `Short circuit on ${inst.label}: excessive current (${absI.toFixed(2)} A)! Add a limiting resistor.`,
          inst.id
        );
      } else if (
        !isShorted &&
        def?.electricalLimits.maxCurrentMa !== undefined &&
        absI * 1000 > def.electricalLimits.maxCurrentMa + 1e-3
      ) {
        limitExceeded = true;
        pushWarning(
          'limit-exceeded',
          'warning',
          `${inst.label} current (${(absI * 1000).toFixed(1)} mA) exceeds rated limit (${def.electricalLimits.maxCurrentMa} mA).`,
          inst.id
        );
      }

      components[inst.id] = {
        instanceId: inst.id,
        label: inst.label,
        kind: 'battery',
        simulated: true,
        voltageV: isShorted ? 0 : vDiff || vNominal,
        currentA: Math.abs(currentA) < 1e-7 ? 0 : currentA,
        powerW: isShorted ? 0 : Math.abs(vDiff * currentA),
        pinVoltages: localPins,
        limitExceeded,
        statusText: isShorted
          ? 'SHORT CIRCUIT'
          : `${vNominal.toFixed(1)}V · ${(absI * 1000).toFixed(1)} mA`,
      };
    } else if (kind === 'arduino-uno') {
      hasActivePowerSource = true;
      const s5Short = shortedSourceIds.has(`${inst.id}:5v`);
      const s33Short = shortedSourceIds.has(`${inst.id}:3v3`);
      const i5 = s5Short ? 999 : sourceCurrents.get(`${inst.id}:5v`) ?? 0;
      const i33 = s33Short ? 999 : sourceCurrents.get(`${inst.id}:3v3`) ?? 0;

      // Compute per-pin GPIO currents and check ATmega328P pin current limits (20 mA rec / 40 mA abs max)
      const pinCurrents: Record<string, number> = {};
      let gpioCurrentSumA = 0;
      let limitExceeded = s5Short || s33Short;

      const instGpios = arduinoGpios.filter((g) => g.instanceId === inst.id);
      for (const gpio of instGpios) {
        if (gpio.drive.mode === 'input' || gpio.drive.mode === 'input-pullup') {
          pinCurrents[gpio.pinId] = 0;
          continue;
        }
        const computePinCurrent = (
          voltages: number[],
          vDrive: number
        ): number => {
          const vPinRel = voltages[gpio.pinNet] - voltages[gpio.gndNet];
          return (vDrive - vPinRel) / ARDUINO_IO_OUTPUT_IMPEDANCE_OHM;
        };

        let avgCurrentA = 0;
        let peakCurrentA = 0;
        if (gpio.drive.mode === 'pwm' && highPass && lowPass) {
          const iHigh = computePinCurrent(highPass.nodeVoltages, 5.0);
          const iLow = computePinCurrent(lowPass.nodeVoltages, 0.0);
          avgCurrentA = gpio.drive.duty * iHigh + (1 - gpio.drive.duty) * iLow;
          peakCurrentA = Math.max(Math.abs(iHigh), Math.abs(iLow));
        } else {
          const vDrive = gpio.drive.high ? 5.0 : 0.0;
          avgCurrentA = computePinCurrent(nodeVoltages, vDrive);
          peakCurrentA = Math.abs(avgCurrentA);
        }

        pinCurrents[gpio.pinId] = Math.abs(avgCurrentA) < 1e-7 ? 0 : avgCurrentA;
        gpioCurrentSumA += Math.abs(avgCurrentA);

        const peakMa = peakCurrentA * 1000;
        if (peakMa > ARDUINO_IO_ABS_MAX_MA + 0.1) {
          limitExceeded = true;
          pushWarning(
            'limit-exceeded',
            'error',
            `${inst.label} pin ${gpio.pinLabel} current (${peakMa.toFixed(1)} mA) exceeds ATmega328P absolute max (${ARDUINO_IO_ABS_MAX_MA} mA)! Add a current-limiting resistor.`,
            inst.id
          );
        } else if (peakMa > ARDUINO_IO_RECOMMENDED_MA + 0.1) {
          limitExceeded = true;
          pushWarning(
            'limit-exceeded',
            'warning',
            `${inst.label} pin ${gpio.pinLabel} current (${peakMa.toFixed(1)} mA) exceeds recommended ${ARDUINO_IO_RECOMMENDED_MA} mA limit.`,
            inst.id
          );
        }
      }

      const totalCurrentA = Math.abs(i5) + Math.abs(i33) + gpioCurrentSumA;

      if (!limitExceeded && totalCurrentA >= SHORT_CIRCUIT_CURRENT_A) {
        anyLowOhmShort = true;
        limitExceeded = true;
        pushWarning(
          'short-circuit',
          'error',
          `Short circuit on ${inst.label} power rail (${totalCurrentA.toFixed(2)} A)!`,
          inst.id
        );
      } else if (
        !s5Short &&
        !s33Short &&
        def?.electricalLimits.maxCurrentMa !== undefined &&
        totalCurrentA * 1000 > def.electricalLimits.maxCurrentMa + 1e-3
      ) {
        limitExceeded = true;
        pushWarning(
          'limit-exceeded',
          'warning',
          `${inst.label} supply current (${(totalCurrentA * 1000).toFixed(1)} mA) exceeds ${def.electricalLimits.maxCurrentMa} mA limit.`,
          inst.id
        );
      }

      const hasFirmwareRunning = Boolean(arduinoPinsMap?.[inst.id]);
      components[inst.id] = {
        instanceId: inst.id,
        label: inst.label,
        kind: 'arduino-uno',
        simulated: true,
        voltageV: 5.0,
        currentA: totalCurrentA < 1e-7 ? 0 : totalCurrentA,
        powerW: Math.abs(5.0 * i5) + Math.abs(3.3 * i33) + 5.0 * gpioCurrentSumA,
        pinVoltages: localPins,
        ...(instGpios.length > 0 ? { pinCurrents } : {}),
        limitExceeded,
        statusText:
          s5Short || s33Short
            ? 'SHORT CIRCUIT'
            : hasFirmwareRunning
              ? `MCU · ${(totalCurrentA * 1000).toFixed(1)} mA`
              : `5V / 3.3V · ${(totalCurrentA * 1000).toFixed(1)} mA`,
      };
    } else if (kind === 'transistor') {
      const q = transistors.get(inst.id)!;
      const { region, ...reading } = transistorReading(q, nodeVoltages, avgPass.regions.get(inst.id) ?? 'Cutoff');
      const limits = def.electricalLimits;
      const limitExceeded = Math.abs(reading.voltageV) > (limits.maxVoltageV ?? Infinity)
        || Math.abs(reading.currentA) * 1000 > (limits.maxCurrentMa ?? Infinity)
        || reading.powerW * 1000 > (limits.powerRatingMw ?? Infinity);
      if (limitExceeded) pushWarning('limit-exceeded', 'warning', `${inst.label} exceeds its transistor rating.`, inst.id);
      components[inst.id] = {
        instanceId: inst.id, label: inst.label, kind, simulated: true, pinVoltages: localPins,
        ...reading, limitExceeded, statusText: `${region} · ${(reading.currentA * 1000).toFixed(2)} mA`,
      };
    } else if (kind === 'capacitor') {
      const { n1, n2, previousV, g } = capacitors.get(inst.id)!;
      const voltageV = nodeVoltages[n1] - nodeVoltages[n2];
      const currentA = (voltageV - previousV) * g;
      const limitExceeded = Math.abs(voltageV) > (def.electricalLimits.maxVoltageV ?? Infinity) + 1e-6;
      if (limitExceeded) pushWarning('limit-exceeded', 'warning', `${inst.label} exceeds its capacitor voltage rating.`, inst.id);
      components[inst.id] = {
        instanceId: inst.id, label: inst.label, kind, simulated: true, pinVoltages: localPins,
        voltageV, currentA, powerW: voltageV * currentA, limitExceeded,
        statusText: `${voltageV.toFixed(3)} V · ${inst.properties?.capacitanceUf ?? 100} µF`,
      };
    } else if (kind === 'resistor') {
      const rSpec = resistors.find((r) => r.instanceId === inst.id)!;
      const vDrop = (localPins['p1'] ?? 0) - (localPins['p2'] ?? 0);
      const currentA = vDrop / rSpec.resistanceOhm;
      const { n1, n2 } = rSpec;
      const duty = pwmDutyByNet[n1] ?? pwmDutyByNet[n2];
      // Heating is proportional to the mean square, not the squared average.
      const powerW = duty !== undefined && highPass && lowPass
        ? (duty * (highPass.nodeVoltages[n1] - highPass.nodeVoltages[n2]) ** 2
          + (1 - duty) * (lowPass.nodeVoltages[n1] - lowPass.nodeVoltages[n2]) ** 2) / rSpec.resistanceOhm
        : vDrop * currentA;
      let limitExceeded = false;

      if (
        def?.electricalLimits.powerRatingMw !== undefined &&
        powerW * 1000 > def.electricalLimits.powerRatingMw + 1e-3
      ) {
        limitExceeded = true;
        pushWarning(
          'limit-exceeded',
          'warning',
          `${inst.label} power (${(powerW * 1000).toFixed(1)} mW) exceeds rating (${def.electricalLimits.powerRatingMw} mW).`,
          inst.id
        );
      }

      components[inst.id] = {
        instanceId: inst.id,
        label: inst.label,
        kind: 'resistor',
        simulated: true,
        voltageV: Math.abs(vDrop) < 1e-7 ? 0 : vDrop,
        currentA: Math.abs(currentA) < 1e-7 ? 0 : currentA,
        powerW,
        pinVoltages: localPins,
        limitExceeded,
        statusText: `${rSpec.resistanceOhm}Ω · ${(Math.abs(currentA) * 1000).toFixed(2)} mA`,
      };
    } else if (kind === 'switch' || kind === 'button') {
      const swSpec = switches.find((s) => s.instanceId === inst.id)!;
      const vDrop = (localPins['p1'] ?? 0) - (localPins['p2'] ?? 0);
      const r = swSpec.closed
        ? SWITCH_CLOSED_RESISTANCE_OHM
        : SWITCH_OPEN_RESISTANCE_OHM;
      const currentA = vDrop / r;
      let limitExceeded = false;

      if (
        swSpec.closed &&
        def?.electricalLimits.maxCurrentMa !== undefined &&
        Math.abs(currentA) * 1000 > def.electricalLimits.maxCurrentMa + 1e-3
      ) {
        limitExceeded = true;
        pushWarning(
          'limit-exceeded',
          'warning',
          `${inst.label} current (${(Math.abs(currentA) * 1000).toFixed(1)} mA) exceeds switch rating (${def.electricalLimits.maxCurrentMa} mA).`,
          inst.id
        );
      }

      components[inst.id] = {
        instanceId: inst.id,
        label: inst.label,
        kind,
        simulated: true,
        voltageV: Math.abs(vDrop) < 1e-7 ? 0 : vDrop,
        currentA: Math.abs(currentA) < 1e-7 ? 0 : currentA,
        powerW: Math.abs(vDrop * currentA),
        switchClosed: swSpec.closed,
        pinVoltages: localPins,
        limitExceeded,
        statusText: kind === 'button' ? (swSpec.closed ? 'Pressed' : 'Released') : swSpec.closed
          ? `CLOSED · ${(Math.abs(currentA) * 1000).toFixed(1)} mA`
          : 'OPEN',
      };
    } else if (kind === 'led' || kind === 'diode') {
      const diodeIdx = diodes.findIndex((d) => d.instanceId === inst.id);
      const { forwardV, resistance } = diodes[diodeIdx];
      const vAk = (localPins['anode'] ?? 0) - (localPins['cathode'] ?? 0);
      const { currentA, peakCurrentA, meanSquareA2, powerW, pwmDuty } = readDiode(diodeIdx);
      if (kind === 'diode') {
        const limitExceeded = peakCurrentA * 1000 > (def.electricalLimits.maxCurrentMa ?? Infinity)
          || -vAk > (def.electricalLimits.maxVoltageV ?? Infinity);
        if (limitExceeded) pushWarning('limit-exceeded', 'warning', `${inst.label} exceeds its diode rating.`, inst.id);
        components[inst.id] = {
          instanceId: inst.id, label: inst.label, kind, simulated: true, voltageV: vAk, currentA, powerW,
          pinVoltages: localPins, limitExceeded,
          statusText: currentA > 1e-7 ? `Forward · ${(1000 * currentA).toFixed(2)} mA` : vAk < 0 ? 'Reverse' : 'Off',
        };
        continue;
      }
      const ledJunction = {
        voltageV: vAk - (resistance - LED_ON_RESISTANCE_OHM) * currentA,
        powerW: forwardV * currentA + LED_ON_RESISTANCE_OHM * meanSquareA2,
        rmsCurrentA: Math.sqrt(meanSquareA2),
      };
      const ledLit = currentA >= 0.0003; // 0.3 mA visible glow threshold (supports low-duty PWM)
      const ledBrightness = ledLit
        ? Math.min(1, Math.max(0.05, currentA / LED_NOMINAL_CURRENT_A))
        : 0;
      let limitExceeded = false;

      if (
        def?.electricalLimits.maxCurrentMa !== undefined &&
        peakCurrentA * 1000 > def.electricalLimits.maxCurrentMa + 0.1
      ) {
        limitExceeded = true;
        pushWarning(
          'limit-exceeded',
          'error',
          `${inst.label} overcurrent: ${(peakCurrentA * 1000).toFixed(1)} mA exceeds max ${def.electricalLimits.maxCurrentMa} mA! Add a current-limiting resistor.`,
          inst.id
        );
      } else if (
        def?.electricalLimits.powerRatingMw !== undefined &&
        ledJunction.powerW * 1000 > def.electricalLimits.powerRatingMw + 0.5
      ) {
        limitExceeded = true;
        pushWarning(
          'limit-exceeded',
          'warning',
          `${inst.label} LED power (${(ledJunction.powerW * 1000).toFixed(1)} mW) exceeds max ${def.electricalLimits.powerRatingMw} mW.`,
          inst.id
        );
      }

      if (!ledLit && vAk < -0.5) {
        pushWarning(
          'reverse-bias',
          'info',
          `${inst.label} is reverse-biased (${vAk.toFixed(2)} V) and will not conduct.`,
          inst.id
        );
      }

      const pct = Math.round(ledBrightness * 100);
      components[inst.id] = {
        instanceId: inst.id,
        label: inst.label,
        kind: 'led',
        simulated: true,
        voltageV: Math.abs(vAk) < 1e-7 ? 0 : vAk,
        currentA: currentA < 1e-7 ? 0 : currentA,
        powerW,
        ledJunction,
        ledLit,
        ledBrightness,
        pinVoltages: localPins,
        limitExceeded,
        statusText: ledLit
          ? pwmDuty !== undefined
            ? `PWM ${Math.round(pwmDuty * 100)}% · ${(currentA * 1000).toFixed(1)} mA`
            : `ON (${pct}%) · ${(currentA * 1000).toFixed(1)} mA`
          : 'OFF',
      };
    } else if (kind === 'dc-motor') {
      const mSpec = motors.find((m) => m.instanceId === inst.id)!;
      const vDiff = (localPins['pos'] ?? 0) - (localPins['neg'] ?? 0);
      const currentA = vDiff / mSpec.resistanceOhm;
      const powerW = Math.abs(vDiff * currentA);
      const absV = Math.abs(vDiff);
      const motorRpm = motorFreeRpm(vDiff, currentA);
      const motorTurns = (transient?.previous?.components[inst.id]?.motorTurns ?? 0)
        + motorRpm * (transient?.stepMs ?? 0) / 60_000;
      let limitExceeded = false;

      if (
        def?.electricalLimits.maxVoltageV !== undefined &&
        absV > def.electricalLimits.maxVoltageV + 0.05
      ) {
        limitExceeded = true;
        pushWarning(
          'limit-exceeded',
          'warning',
          `${inst.label} voltage (${absV.toFixed(2)} V) exceeds rated ${def.electricalLimits.maxVoltageV} V.`,
          inst.id
        );
      }
      if (
        def?.electricalLimits.maxCurrentMa !== undefined &&
        Math.abs(currentA) * 1000 > def.electricalLimits.maxCurrentMa + 1
      ) {
        limitExceeded = true;
        pushWarning(
          'limit-exceeded',
          'warning',
          `${inst.label} current (${(Math.abs(currentA) * 1000).toFixed(1)} mA) exceeds max ${def.electricalLimits.maxCurrentMa} mA.`,
          inst.id
        );
      }

      components[inst.id] = {
        instanceId: inst.id,
        label: inst.label,
        kind: 'dc-motor',
        simulated: true,
        voltageV: Math.abs(vDiff) < 1e-7 ? 0 : vDiff,
        currentA: Math.abs(currentA) < 1e-7 ? 0 : currentA,
        powerW,
        motorRpm,
        motorTurns,
        pinVoltages: localPins,
        limitExceeded,
        statusText: motorRpm
          ? `${motorRpm} RPM · ${absV.toFixed(2)}V · ${(Math.abs(currentA) * 1000).toFixed(0)} mA`
          : 'STOPPED',
      };
    }
  }

  // 8. Detect open circuits when a power source exists and isn't shorted
  if (hasActivePowerSource && !anyLowOhmShort) {
    // Check for open switches with voltage across them
    for (const sw of switches) {
      if (!sw.closed && kindMap.get(sw.instanceId) !== 'button') {
        const res = components[sw.instanceId];
        const hasBothWired =
          wiredPins.has(pinKey(sw.instanceId, 'p1')) &&
          wiredPins.has(pinKey(sw.instanceId, 'p2'));
        if (hasBothWired && Math.abs(res?.voltageV ?? 0) > 0.1) {
          pushWarning(
            'open-circuit',
            'info',
            `Open circuit: switch ${sw.label} is open (${Math.abs(res.voltageV).toFixed(2)} V across open terminals).`,
            sw.instanceId
          );
        }
      }
    }

    // Check for loads (resistors, LEDs, motors) that have 0 current because at least one terminal is unconnected or floating
    for (const inst of circuit.instances) {
      const res = components[inst.id];
      if (!res || !res.simulated) continue;
      if (!['resistor', 'capacitor', 'diode', 'led', 'dc-motor'].includes(res.kind)) {
        continue;
      }
      const def = library[inst.componentId];
      if (!def) continue;
      const connectedPinCount = def.pins.filter((p) =>
        wiredPins.has(pinKey(inst.id, p.id))
      ).length;
      if (connectedPinCount < 2) {
        pushWarning(
          'open-circuit',
          'info',
          `Open circuit: ${inst.label} has an unconnected terminal.`,
          inst.id
        );
      }
    }
  }

  // 9. Build per-wire results & resolved Arduino digital inputs
  const wires: Record<string, WireSimResult> = {};
  for (const wire of circuit.wires) {
    const v = pinVoltages[pinKey(wire.from.instanceId, wire.from.pinId)] ?? 0;
    wires[wire.id] = {
      wireId: wire.id,
      voltageV: v,
      energized: Math.abs(v) > 0.05,
    };
  }

  const arduinoDigitalInputs: Record<string, Record<string, boolean>> = {};
  for (const [instId, gndNet] of arduinoGndNets.entries()) {
    const vGnd = nodeVoltages[gndNet] ?? 0;
    const inputs: Record<string, boolean> = {};
    for (const mapping of ARDUINO_UNO_PIN_MAP) {
      const vPin = pinVoltages[pinKey(instId, mapping.pinId)] ?? vGnd;
      inputs[mapping.pinId] = vPin - vGnd >= ARDUINO_LOGIC_HIGH_THRESHOLD_V;
    }
    arduinoDigitalInputs[instId] = inputs;
  }

  const hasError = warnings.some((w) => w.severity === 'error');
  return {
    timeMs,
    valid: converged && !hasError,
    hasGroundReference,
    converged,
    pinVoltages,
    pinIslands,
    components,
    wires,
    arduinoDigitalInputs,
    warnings,
  };
}
