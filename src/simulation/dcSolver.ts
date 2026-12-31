import type {
  CircuitData,
  ComponentDefinition,
  ComponentInstance,
} from '../types/circuit';
import {
  ARDUINO_UNO_PIN_MAP,
  type ArduinoPinDrive,
  type ArduinoPinSnapshot,
} from './arduinoPinMap';

export interface SolveCircuitOptions {
  /** Live GPIO/PWM pin snapshots from running Arduino Uno instances, keyed by instanceId */
  arduinoPins?: Record<string, ArduinoPinSnapshot>;
}

export type SimulationWarningCode =
  | 'short-circuit'
  | 'missing-ground'
  | 'open-circuit'
  | 'limit-exceeded'
  | 'not-simulated'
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
  kind:
    | 'battery'
    | 'arduino-uno'
    | 'resistor'
    | 'switch'
    | 'led'
    | 'dc-motor'
    | 'unsupported';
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
  /** DC motor angular speed in RPM (signed by polarity) */
  motorRpm?: number;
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
  valid: boolean;
  hasGroundReference: boolean;
  converged: boolean;
  /** Pin voltage map keyed by `${instanceId}::${pinId}` */
  pinVoltages: Record<string, number>;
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
export const LED_OFF_RESISTANCE_OHM = 1e8;
export const LED_NOMINAL_CURRENT_A = 0.02;
export const SWITCH_CLOSED_RESISTANCE_OHM = 0.01;
export const SWITCH_OPEN_RESISTANCE_OHM = 1e9;
export const DEFAULT_MOTOR_RESISTANCE_OHM = 15.0;
export const MOTOR_NOMINAL_VOLTAGE_V = 6.0;
export const MOTOR_NOMINAL_RPM = 3000;
export const SHORT_CIRCUIT_CURRENT_A = 5.0;
export const ARDUINO_IO_OUTPUT_IMPEDANCE_OHM = 25.0;
export const ARDUINO_IO_PULLUP_OHM = 30_000.0;
export const ARDUINO_IO_INPUT_LEAK_OHM = 10_000_000.0;
export const ARDUINO_IO_RECOMMENDED_MA = 20.0;
export const ARDUINO_IO_ABS_MAX_MA = 40.0;
export const ARDUINO_LOGIC_HIGH_THRESHOLD_V = 2.5;
const GMIN = 1e-11; // Minimal conductance to ground to prevent floating-node singularities

type SupportedKind = ComponentSimResult['kind'];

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

interface LedSpec {
  instanceId: string;
  label: string;
  anodeNet: number;
  cathodeNet: number;
  conducting: boolean;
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

export function pinKey(instanceId: string, pinId: string): string {
  return `${instanceId}::${pinId}`;
}

export function classifyComponent(def: ComponentDefinition | undefined): SupportedKind {
  if (!def) return 'unsupported';
  const builtin = def.model3D.builtinType ?? def.symbol2D.builtinType;
  if (
    builtin === 'battery' ||
    builtin === 'arduino-uno' ||
    builtin === 'resistor' ||
    builtin === 'switch' ||
    builtin === 'led' ||
    builtin === 'dc-motor'
  ) {
    return builtin;
  }
  switch (def.id) {
    case 'builtin-battery':
      return 'battery';
    case 'builtin-arduino-uno':
      return 'arduino-uno';
    case 'builtin-resistor':
      return 'resistor';
    case 'builtin-switch':
      return 'switch';
    case 'builtin-led':
      return 'led';
    case 'builtin-dc-motor':
      return 'dc-motor';
    default:
      return 'unsupported';
  }
}

/**
 * Solves Ax = b using Gaussian elimination with partial pivoting.
 * Returns null if the system is singular.
 */
function solveLinearSystem(A: number[][], b: number[]): number[] | null {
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

class UnionFind {
  private parent = new Map<string, string>();

  add(key: string): void {
    if (!this.parent.has(key)) {
      this.parent.set(key, key);
    }
  }

  find(key: string): string {
    this.add(key);
    let root = key;
    while (this.parent.get(root) !== root) {
      root = this.parent.get(root)!;
    }
    let curr = key;
    while (curr !== root) {
      const next = this.parent.get(curr)!;
      this.parent.set(curr, root);
      curr = next;
    }
    return root;
  }

  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) {
      this.parent.set(ra, rb);
    }
  }
}

/**
 * Pure, UI-independent steady-state DC circuit solver using Modified Nodal Analysis (MNA).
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
  const uf = new UnionFind();
  const instanceMap = new Map<string, ComponentInstance>();
  const kindMap = new Map<string, SupportedKind>();
  const wiredPins = new Set<string>();

  for (const inst of circuit.instances) {
    instanceMap.set(inst.id, inst);
    const def = library[inst.componentId];
    const kind = classifyComponent(def);
    kindMap.set(inst.id, kind);
    if (def) {
      for (const pin of def.pins) {
        uf.add(pinKey(inst.id, pin.id));
      }
    }
  }

  for (const wire of circuit.wires) {
    const fromInst = instanceMap.get(wire.from.instanceId);
    const toInst = instanceMap.get(wire.to.instanceId);
    if (!fromInst || !toInst) continue;
    const k1 = pinKey(wire.from.instanceId, wire.from.pinId);
    const k2 = pinKey(wire.to.instanceId, wire.to.pinId);
    uf.union(k1, k2);
    wiredPins.add(k1);
    wiredPins.add(k2);
  }

  // Internally tie Arduino Uno's 3 GND header pins (gnd1, gnd2, gnd3) and IOREF/5V to their board nets
  for (const inst of circuit.instances) {
    if (kindMap.get(inst.id) === 'arduino-uno') {
      uf.union(pinKey(inst.id, 'gnd1'), pinKey(inst.id, 'gnd2'));
      uf.union(pinKey(inst.id, 'gnd1'), pinKey(inst.id, 'gnd3'));
      uf.union(pinKey(inst.id, '5v'), pinKey(inst.id, 'ioref'));
    }
  }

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
  const resistors: ResistorSpec[] = [];
  const leds: LedSpec[] = [];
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

    if (kind === 'unsupported') {
      pushWarning(
        'not-simulated',
        'info',
        `${inst.label} (${def?.name ?? inst.componentId}) is a custom component without a DC simulation model — marked "not simulated".`,
        inst.id
      );
      continue;
    }

    if (kind === 'battery') {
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
      const has5vWire = wiredPins.has(pinKey(inst.id, '5v'));
      const has33vWire = wiredPins.has(pinKey(inst.id, '3v3'));
      const hasAnyGpioWire = ARDUINO_UNO_PIN_MAP.some((m) =>
        wiredPins.has(pinKey(inst.id, m.pinId))
      );

      if (hasGndWire || has5vWire || has33vWire || hasAnyGpioWire) {
        explicitGroundNets.add(gndNet);
      }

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
    } else if (kind === 'switch') {
      const n1 = getNet(inst.id, 'p1');
      const n2 = getNet(inst.id, 'p2');
      const closed = inst.properties?.closed ?? false;
      switches.push({ instanceId: inst.id, label: inst.label, n1, n2, closed });
    } else if (kind === 'led') {
      const anodeNet = getNet(inst.id, 'anode');
      const cathodeNet = getNet(inst.id, 'cathode');
      leds.push({
        instanceId: inst.id,
        label: inst.label,
        anodeNet,
        cathodeNet,
        conducting: false,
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
  for (const gpio of arduinoGpios) addIslandEdge(gpio.pinNet, gpio.gndNet);
  for (const r of resistors) addIslandEdge(r.n1, r.n2);
  for (const sw of switches) addIslandEdge(sw.n1, sw.n2);
  for (const led of leds) addIslandEdge(led.anodeNet, led.cathodeNet);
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
      (k) => k !== 'unsupported'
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

  // Track voltage constraints between nets via spanning forest to detect conflicting voltage loops
  const vsNetParent = new Map<number, number>();
  const vsNetPotential = new Map<number, number>(); // potential relative to component root
  const findVsRoot = (net: number): { root: number; offset: number } => {
    if (!vsNetParent.has(net)) {
      vsNetParent.set(net, net);
      vsNetPotential.set(net, 0);
      return { root: net, offset: 0 };
    }
    let curr = net;
    let totalOffset = 0;
    while (vsNetParent.get(curr) !== curr) {
      totalOffset += vsNetPotential.get(curr) ?? 0;
      curr = vsNetParent.get(curr)!;
    }
    return { root: curr, offset: totalOffset };
  };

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

    const rPos = findVsRoot(src.posNet);
    const rNeg = findVsRoot(src.negNet);
    if (rPos.root === rNeg.root) {
      const existingDiff = rPos.offset - rNeg.offset;
      if (Math.abs(existingDiff - src.voltageV) > 1e-4) {
        shortedSourceIds.add(src.id);
        pushWarning(
          'short-circuit',
          'error',
          `Short circuit: conflicting voltage sources connected directly in parallel at ${src.label}!`,
          src.instanceId
        );
        continue;
      } else {
        // Redundant identical voltage source in parallel; skip duplicate row to keep matrix non-singular
        continue;
      }
    } else {
      // Union rPos.root under rNeg.root such that posNet - negNet = voltageV
      vsNetParent.set(rPos.root, rNeg.root);
      vsNetPotential.set(rPos.root, src.voltageV + rNeg.offset - rPos.offset);
      activeSources.push(src);
    }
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
    const ledConducting = leds.map(() => false);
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

      // Tiny GMIN to ground on every non-ground net prevents singular matrix on floating islands
      for (let i = 0; i < numNodeVars; i++) {
        A[i][i] += GMIN;
      }

      // Stamp resistors
      for (const r of resistors) {
        stampConductance(r.n1, r.n2, 1 / r.resistanceOhm);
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

      // Stamp LEDs (piecewise-linear: OFF -> R_off; ON -> Vf in series with R_on)
      for (let li = 0; li < leds.length; li++) {
        const led = leds[li];
        if (ledConducting[li]) {
          const gOn = 1 / LED_ON_RESISTANCE_OHM;
          stampConductance(led.anodeNet, led.cathodeNet, gOn);
          stampCurrentSource(led.cathodeNet, led.anodeNet, LED_FORWARD_VOLTAGE_V * gOn);
        } else {
          stampConductance(led.anodeNet, led.cathodeNet, 1 / LED_OFF_RESISTANCE_OHM);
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
      for (let li = 0; li < leds.length; li++) {
        const led = leds[li];
        const vAk = passNodeVoltages[led.anodeNet] - passNodeVoltages[led.cathodeNet];
        if (!ledConducting[li]) {
          if (vAk > LED_FORWARD_VOLTAGE_V + 1e-4) {
            ledConducting[li] = true;
            changed = true;
          }
        } else {
          const iLed = (vAk - LED_FORWARD_VOLTAGE_V) / LED_ON_RESISTANCE_OHM;
          if (iLed < -1e-6) {
            ledConducting[li] = false;
            changed = true;
          }
        }
      }

      if (!changed) {
        passConverged = true;
        break;
      }
      if (iter === MAX_ITERS - 1) {
        passConverged = true;
      }
    }

    return {
      converged: passConverged,
      nodeVoltages: passNodeVoltages,
      sourceCurrents: passSourceCurrents,
      ledConducting,
    };
  };

  const pwmGpios = arduinoGpios.filter((g) => g.drive.mode === 'pwm');
  const hasPwm = pwmGpios.length > 0;

  const avgPass = runMnaPass('avg');
  const highPass = hasPwm ? runMnaPass('high') : null;
  const lowPass = hasPwm ? runMnaPass('low') : null;

  const converged = avgPass.converged;
  const nodeVoltages = avgPass.nodeVoltages;
  const sourceCurrents = avgPass.sourceCurrents;
  for (let li = 0; li < leds.length; li++) {
    leds[li].conducting = avgPass.ledConducting[li];
  }

  // Helper to find the single PWM pin driving a given component (e.g. LED) if any
  const findDrivingPwmDuty = (netA: number, netB: number): number | null => {
    if (!hasPwm) return null;
    const pwmByNet = new Map<number, number>();
    for (const g of pwmGpios) {
      pwmByNet.set(g.pinNet, g.drive.duty);
    }
    // BFS through passive/switch/LED branches without crossing fixed supply rails or ground
    const blockedNets = new Set<number>(groundNets);
    for (const src of filteredSources) {
      blockedNets.add(src.posNet);
      blockedNets.add(src.negNet);
    }
    const adj = new Map<number, number[]>();
    const addAdj = (u: number, v: number) => {
      if (!adj.has(u)) adj.set(u, []);
      if (!adj.has(v)) adj.set(v, []);
      adj.get(u)!.push(v);
      adj.get(v)!.push(u);
    };
    for (const r of resistors) addAdj(r.n1, r.n2);
    for (const sw of switches) {
      if (sw.closed) addAdj(sw.n1, sw.n2);
    }
    for (const l of leds) addAdj(l.anodeNet, l.cathodeNet);

    const visited = new Set<number>();
    const queue: number[] = [];
    for (const start of [netA, netB]) {
      if (!blockedNets.has(start) && !visited.has(start)) {
        visited.add(start);
        queue.push(start);
      }
    }
    const foundDuties: number[] = [];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const d = pwmByNet.get(cur);
      if (d !== undefined) {
        foundDuties.push(d);
      }
      for (const nxt of adj.get(cur) ?? []) {
        if (!blockedNets.has(nxt) && !visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    return foundDuties.length === 1 ? foundDuties[0] : null;
  };

  // 6. Build pin voltage map
  const pinVoltages: Record<string, number> = {};
  for (const inst of circuit.instances) {
    const def = library[inst.componentId];
    if (!def) continue;
    for (const pin of def.pins) {
      const net = getNet(inst.id, pin.id);
      const rawV = nodeVoltages[net] ?? 0;
      pinVoltages[pinKey(inst.id, pin.id)] = Math.abs(rawV) < 1e-7 ? 0 : rawV;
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

    if (kind === 'unsupported') {
      components[inst.id] = {
        instanceId: inst.id,
        label: inst.label,
        kind: 'unsupported',
        simulated: false,
        voltageV: 0,
        currentA: 0,
        powerW: 0,
        pinVoltages: localPins,
        limitExceeded: false,
        statusText: 'Not simulated',
      };
      continue;
    }

    if (kind === 'battery') {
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
    } else if (kind === 'resistor') {
      const rSpec = resistors.find((r) => r.instanceId === inst.id)!;
      const vDrop = (localPins['p1'] ?? 0) - (localPins['p2'] ?? 0);
      const currentA = vDrop / rSpec.resistanceOhm;
      const powerW = Math.abs(vDrop * currentA);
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
    } else if (kind === 'switch') {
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
        kind: 'switch',
        simulated: true,
        voltageV: Math.abs(vDrop) < 1e-7 ? 0 : vDrop,
        currentA: Math.abs(currentA) < 1e-7 ? 0 : currentA,
        powerW: Math.abs(vDrop * currentA),
        switchClosed: swSpec.closed,
        pinVoltages: localPins,
        limitExceeded,
        statusText: swSpec.closed
          ? `CLOSED · ${(Math.abs(currentA) * 1000).toFixed(1)} mA`
          : 'OPEN',
      };
    } else if (kind === 'led') {
      const ledIdx = leds.findIndex((l) => l.instanceId === inst.id);
      const ledSpec = leds[ledIdx]!;
      const vAkAvg = (localPins['anode'] ?? 0) - (localPins['cathode'] ?? 0);
      const pwmDuty = findDrivingPwmDuty(ledSpec.anodeNet, ledSpec.cathodeNet);

      let currentA = 0;
      let peakCurrentA = 0;
      let vAk = vAkAvg;

      if (pwmDuty !== null && highPass && lowPass) {
        const vHigh =
          highPass.nodeVoltages[ledSpec.anodeNet] -
          highPass.nodeVoltages[ledSpec.cathodeNet];
        const iHigh = highPass.ledConducting[ledIdx]
          ? Math.max(0, (vHigh - LED_FORWARD_VOLTAGE_V) / LED_ON_RESISTANCE_OHM)
          : 0;
        const vLow =
          lowPass.nodeVoltages[ledSpec.anodeNet] -
          lowPass.nodeVoltages[ledSpec.cathodeNet];
        const iLow = lowPass.ledConducting[ledIdx]
          ? Math.max(0, (vLow - LED_FORWARD_VOLTAGE_V) / LED_ON_RESISTANCE_OHM)
          : 0;
        currentA = pwmDuty * iHigh + (1 - pwmDuty) * iLow;
        peakCurrentA = Math.max(iHigh, iLow);
        vAk = pwmDuty * vHigh + (1 - pwmDuty) * vLow;
      } else {
        currentA = ledSpec.conducting
          ? Math.max(0, (vAkAvg - LED_FORWARD_VOLTAGE_V) / LED_ON_RESISTANCE_OHM)
          : 0;
        peakCurrentA = currentA;
      }

      const powerW = Math.abs(vAk * currentA);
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
        powerW * 1000 > def.electricalLimits.powerRatingMw + 0.5
      ) {
        limitExceeded = true;
        pushWarning(
          'limit-exceeded',
          'warning',
          `${inst.label} power (${(powerW * 1000).toFixed(1)} mW) exceeds max ${def.electricalLimits.powerRatingMw} mW.`,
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
        ledLit,
        ledBrightness,
        pinVoltages: localPins,
        limitExceeded,
        statusText: ledLit
          ? pwmDuty !== null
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
      const spinning = absV >= 0.4 && Math.abs(currentA) >= 0.01;
      const motorRpm = spinning
        ? Math.round((vDiff / MOTOR_NOMINAL_VOLTAGE_V) * MOTOR_NOMINAL_RPM)
        : 0;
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
        pinVoltages: localPins,
        limitExceeded,
        statusText: spinning
          ? `${motorRpm} RPM · ${absV.toFixed(2)}V · ${(Math.abs(currentA) * 1000).toFixed(0)} mA`
          : 'STOPPED',
      };
    }
  }

  // 8. Detect open circuits when a power source exists and isn't shorted
  if (hasActivePowerSource && !anyLowOhmShort) {
    // Check for open switches with voltage across them
    for (const sw of switches) {
      if (!sw.closed) {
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
      if (res.kind !== 'resistor' && res.kind !== 'led' && res.kind !== 'dc-motor') {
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
    valid: converged && !hasError,
    hasGroundReference,
    converged,
    pinVoltages,
    components,
    wires,
    arduinoDigitalInputs,
    warnings,
  };
}
