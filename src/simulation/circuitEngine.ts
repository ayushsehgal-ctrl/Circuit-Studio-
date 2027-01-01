import type { CircuitData, ComponentDefinition } from '../types/circuit';
import type { SimulationFrame } from './arduinoPinMap';
import { AvrDebugger, type AvrDebugInfo, type AvrPause } from './avrDebugger';
import { ARDUINO_UNO_FREQ_HZ, AvrRunner } from './avrRunner';
import { solveCircuitDC, type SimulationResult } from './dcSolver';
import { supportsPhysics } from './mechanics/settings';
import type { MechanicalWorld } from './mechanics/world';
import { buildNetlist } from './netlist';
import { Overload } from './overload';
import { TraceSampler, type TraceRequest } from './trace';

const CYCLES_PER_MS = ARDUINO_UNO_FREQ_HZ / 1000;

/** One clock per run, even for circuits with no Arduino. Compile connectivity
 * once per edit. Charge and other runtime state live only in the previous solve. */
export class CircuitEngine {
  readonly runners = new Map<string, AvrRunner>();
  target?: { id: string; debugger: AvrDebugger };
  private circuit: CircuitData = { instances: [], wires: [] };
  private library: Record<string, ComponentDefinition> = {};
  private netlist = buildNetlist(this.circuit, this.library);
  private result?: SimulationResult;
  private overload = new Overload();
  private maxStepMs = Infinity;
  private driveStepMs = Infinity;
  private sampler?: TraceSampler;
  private mechanics?: MechanicalWorld;

  setTrace(request?: TraceRequest) {
    this.sampler = request && new TraceSampler(request);
    if (this.result) this.sampler?.observe(this.result);
  }

  load(id: string, hex: string, debug?: AvrDebugInfo) {
    this.unload(id);
    const runner = new AvrRunner(hex);
    // Firmware can enable INPUT_PULLUP and read PIN in the same batch. Settle
    // the actual load before that read without advancing time or closing PWM.
    runner.onPullUpsChanged = () => this.solve(0, false);
    this.runners.set(id, runner);
    if (debug) this.target = { id, debugger: new AvrDebugger(runner, debug) };
  }

  unload(id: string) {
    if (this.target?.id === id) this.target = undefined;
    this.runners.delete(id);
  }

  /** Only the simulation worker needs the optional WASM runtime. Reuse its
   * bodies and velocities across edits, including edits made while paused. */
  async configureRun(circuit: CircuitData, library: Record<string, ComponentDefinition>, models?: Map<string, Uint8Array>) {
    if (circuit.instances.some((i) => i.properties?.physics?.enabled && supportsPhysics(library[i.componentId]))) {
      if (!this.mechanics) {
        const { MechanicalWorld } = await import('./mechanics/world');
        this.mechanics = await MechanicalWorld.create();
      }
      await this.mechanics.configure(circuit, library, models);
    } else this.releaseMechanics();
    return this.configure(circuit, library);
  }

  releaseMechanics() {
    this.mechanics?.free();
    this.mechanics = undefined;
  }

  configure(circuit: CircuitData, library: Record<string, ComponentDefinition>): SimulationFrame {
    this.circuit = circuit;
    this.library = library;
    this.netlist = buildNetlist(circuit, library);
    this.overload.configure(circuit, library);
    const kinds = new Set(this.netlist.kindMap.values());
    this.maxStepMs = kinds.has('capacitor') ? (this.runners.size ? 0.125 : 0.5) : Infinity;
    // A PWM enable gates the H-bridge; its average voltage is not a valid
    // digital control input. Sample the instantaneous AVR output instead.
    if (this.runners.size && kinds.has('motor-driver')) this.maxStepMs = 0.05;
    this.driveStepMs = this.mechanics?.stepMs ?? Infinity;
    for (const part of circuit.instances) {
      if (this.mechanics && this.runners.size && part.properties?.physics?.enabled && this.netlist.kindMap.get(part.id) === 'dc-motor') {
        this.driveStepMs = 0.05; // Include direct/transistor PWM even without an H-bridge.
      }
      if (this.netlist.kindMap.get(part.id) === 'signal-generator' && part.properties?.outputEnabled !== false) {
        const samplesPerCycle = part.properties?.waveform === 'square' ? 128 : 48;
        this.maxStepMs = Math.min(this.maxStepMs, 1000 / (part.properties?.frequencyHz ?? 10) / samplesPerCycle);
      }
    }
    const frame = this.solve(0, false);
    this.mechanics?.publish(frame.result);
    this.sampler?.observe(frame.result);
    return frame;
  }

  private capture(closeWindow: boolean) {
    return Object.fromEntries(Array.from(this.runners, ([id, runner]) => [id, runner.captureSnapshot(closeWindow)]));
  }

  private solve(stepMs: number, closeWindow: boolean): SimulationFrame {
    const snapshots = this.capture(closeWindow);
    this.result = solveCircuitDC(this.circuit, this.library, {
      netlist: this.netlist, arduinoPins: snapshots, openFaults: this.overload.open,
      transient: { previous: this.result, stepMs },
    });
    // Re-solve the open circuit at this same instant so sources, MCU inputs
    // and probes all see the failure together, without advancing charge twice.
    if (this.overload.advance(this.result, stepMs)) {
      this.result = solveCircuitDC(this.circuit, this.library, {
        netlist: this.netlist, arduinoPins: snapshots, openFaults: this.overload.open,
        transient: { previous: this.result, stepMs: 0 },
      });
    }
    for (const [id, runner] of this.runners) {
      const inputs = this.result.arduinoDigitalInputs[id];
      if (inputs) runner.setExternalInputs(inputs, this.result.components[id].pinVoltages);
    }
    return { snapshots, result: this.result };
  }

  /** A breakpoint or the worker's computation budget shortens the whole frame.
   * No steps are skipped and simulated time never advances while paused. */
  advance(durationMs: number, deadline = Infinity) {
    let remaining = Math.max(1, Math.round(durationMs * CYCLES_PER_MS));
    const substeps = this.maxStepMs !== Infinity || !!this.sampler;
    const stepLimit = Math.min(this.maxStepMs, this.driveStepMs);
    let paused: AvrPause | undefined;
    let frame: SimulationFrame;
    do {
      const step = Math.min(stepLimit, this.sampler?.untilSample(this.result?.timeMs ?? 0) ?? Infinity);
      let cycles = Math.min(remaining, Math.max(1, Math.round(step * CYCLES_PER_MS)));
      const clock = this.target?.id ?? this.runners.keys().next().value;
      if (clock) {
        const runner = this.runners.get(clock)!;
        const before = runner.cpu.cycles;
        if (this.target) paused = this.target.debugger.advance(cycles);
        else runner.stepCycles(cycles);
        cycles = runner.cpu.cycles - before;
        for (const [id, other] of this.runners) if (id !== clock) other.stepCycles(cycles);
      }
      const elapsed = cycles / CYCLES_PER_MS;
      frame = this.solve(elapsed, !substeps && !this.mechanics);
      this.mechanics?.advance(frame.result, elapsed);
      this.sampler?.observe(frame.result);
      remaining -= cycles;
    } while (remaining > 0 && !paused && performance.now() < deadline);
    if (substeps) frame.snapshots = this.capture(true);
    // Mechanics subdivides even a DC operating point. Preserve the normal
    // full-frame PWM duty measurement without advancing the clock twice.
    else if (this.mechanics && this.runners.size) frame = this.solve(0, true);
    this.mechanics?.publish(frame.result);
    if (this.sampler) frame.samples = this.sampler.drain();
    return { frame, paused };
  }
}
