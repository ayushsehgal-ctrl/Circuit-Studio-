import { expect, it } from 'vitest';
import type { ComponentInstanceProperties } from '../../types/circuit';
import { CircuitEngine } from '../circuitEngine';
import { STAGE3_DEMO_HEX } from '../avrSampleHex';
import { channelStats, TRACE_LIMIT, traceWindow } from '../trace';
import { branchCurrent, passiveResistance, probeKey, sampleVoltage } from '../probes';
import { useCircuitStore } from '../../store/useCircuitStore';
import { circuit, library } from './testCircuit';

const pin = (instanceId: string, pinId: string) => ({ instanceId, pinId });

it('captures sub-frame waveform peaks and locks a complete sweep to a rising or falling edge', () => {
  const engine = new CircuitEngine();
  engine.setTrace({ inputs: ['G::pos', 'G::neg'], com: 'G::neg', intervalMs: 0.025 });
  engine.configure(circuit([['G', 'signal-generator', { frequencyHz: 200 }]], []), library);
  const frame = engine.advance(25).frame;
  const samples = frame.samples!;
  expect(samples[0].ms).toBe(0);
  expect(samples.at(-1)!.ms).toBeCloseTo(25, 6);
  const stats = channelStats(samples, 0, 2.5);
  expect(stats.max - stats.min).toBeCloseTo(5, 4);
  expect(stats.hz).toBeCloseTo(200, 0);
  expect(stats.duty).toBeCloseTo(50, 0);
  for (const edge of ['rising', 'falling'] as const) {
    const sweep = traceWindow(samples, 10, edge, 2.5);
    expect(sweep.locked).toBe(true);
    expect(sweep.start).toBeCloseTo(edge === 'rising' ? 13 : 10.5, 1);
    expect(sweep.points.every((p) => p.values[1] === 0)).toBe(true);
  }
  expect(traceWindow(samples, 10, 'rising', 6).locked).toBe(false);
  expect(engine.advance(110).frame.samples!.length).toBe(TRACE_LIMIT);
  engine.setTrace();
  expect(engine.advance(1).frame.samples).toBeUndefined();
});

it('samples actual AVR PWM levels while preserving the duty measurement window', () => {
  const engine = new CircuitEngine();
  engine.load('U', STAGE3_DEMO_HEX);
  engine.configure(circuit([['U', 'arduino-uno']], []), library);
  engine.setTrace({ inputs: ['U::d9'], com: 'U::gnd1', intervalMs: 0.02 });
  const { snapshots, samples } = engine.advance(9).frame;
  const levels = samples!.map((p) => p.values[0]!);
  expect(Math.max(...levels)).toBeCloseTo(5, 5);
  expect(Math.min(...levels)).toBe(0);
  expect(levels.every((v) => v === 0 || v > 4.99)).toBe(true);
  expect(snapshots.U.pins.d9.mode).toBe('pwm');
  expect(snapshots.U.pins.d9.duty).toBeCloseTo(0.1, 1);
});

it('decodes independent logic channels, programmable duty and trigger thresholds across worker batches', () => {
  const engine = new CircuitEngine();
  engine.setTrace({ inputs: ['G::neg', 'G::pos', 'R::p2', undefined], intervalMs: 0.05 });
  engine.configure(circuit([['G', 'signal-generator', { waveform: 'square', frequencyHz: 100, dutyPercent: 35 }],
    ['R', 'resistor', { resistanceOhm: 50 }]], ['G.pos R.p1', 'G.neg R.p2']), library);
  const samples = Array.from({ length: 5 }, () => engine.advance(11).frame.samples!).flat();
  expect(traceWindow(samples, 15, 'rising', 1.2, 0).locked).toBe(false);
  expect(traceWindow(samples, 15, 'rising', 1.2, 1).locked).toBe(true);
  const logic = channelStats(samples, 1, 1.2);
  expect(logic.edges).toBe(11);
  expect(logic.duty).toBeCloseTo(35, 1);
  expect(channelStats(samples, 1, 3).edges).toBe(0);
  expect(channelStats(samples, 2, 1.2).last).toBe(0);
  expect(channelStats(samples, 3, 1.2).last).toBeNull();
});

it('measures signed voltage, branch current and unpowered equivalent resistance without joining floating supplies', () => {
  const data = circuit([
    ['B', 'battery', { voltageV: 3 }], ['X', 'battery'], ['R1', 'resistor'], ['R2', 'resistor'], ['R3', 'resistor'],
  ], ['B.pos R1.p1 R2.p1', 'R1.p2 R2.p2 R3.p1', 'B.neg R3.p2']);
  const { result } = new CircuitEngine().configure(data, library);
  const A = pin('R3', 'p1'), COM = pin('R3', 'p2');
  expect(sampleVoltage(result, probeKey(COM), probeKey(A))).toBeCloseTo(-2, 6);
  expect(sampleVoltage(result, probeKey(A), probeKey(pin('X', 'neg')))).toBeNull();
  expect(branchCurrent(result, { A, COM })).toBeCloseTo(3 / 330, 6);
  expect(branchCurrent(result, { A: COM, COM: A })).toBeCloseTo(-3 / 330, 6);
  expect(branchCurrent(result, { A, COM: pin('B', 'neg') })).toBeNull();
  expect(passiveResistance(data, library, { A: pin('B', 'pos'), COM })).toBeCloseTo(330, 6);
  expect(passiveResistance(data, library, { A: pin('B', 'neg'), COM })).toBe(0);
  expect(passiveResistance(data, library, { A: pin('X', 'pos'), COM })).toBe(Infinity);
});

it('routes only the armed pin click to a probe and never saves it in circuit history', () => {
  const state = useCircuitStore.getState;
  state().loadStarterDemo();
  const initial = state().circuit;
  const ref = pin(initial.instances[1].id, 'anode');
  state().setInstrument('meter');
  state().pickProbe('A');
  state().handlePinClick(ref);
  expect(state().probes.A).toEqual(ref);
  expect(state().pickingProbe).toBeNull();
  expect(state().pendingWireStart).toBeNull();
  state().handlePinClick(ref);
  expect(state().pendingWireStart).toEqual(ref);
  expect(state().circuit).toBe(initial);
  expect(state().past).toHaveLength(0);
  state().newProject();
  expect(state().probes).toEqual({});
});

it('regulates voltage or current on the same live supply, including a short and disabled output', () => {
  const engine = new CircuitEngine();
  const connect = (currentLimitMa: number, outputEnabled = true) => engine.configure(circuit([
    ['P', 'bench-supply', { setVoltageV: 6, currentLimitMa, outputEnabled }],
    ['R', 'resistor', { resistanceOhm: 100 }],
  ], ['P.pos R.p1', 'P.neg R.p2']), library).result.components;
  expect(connect(100).R.voltageV).toBeCloseTo(6, 2);
  const limited = connect(20);
  expect(limited.P.statusText).toContain('CC');
  expect(limited.R.currentA).toBeCloseTo(0.02, 7);
  expect(limited.P.voltageV).toBeCloseTo(2, 6);
  expect(connect(20, false).R.currentA).toBe(0);
  const short = engine.configure(circuit([['P', 'bench-supply']], ['P.pos P.neg']), library).result;
  expect(short.components.P.currentA).toBeCloseTo(0.1, 7);
  expect(short.warnings[0].code).toBe('short-circuit');
});

it('charges a capacitor with a linear current ramp, then switches to constant voltage', () => {
  const engine = new CircuitEngine();
  engine.configure(circuit([['P', 'bench-supply', { currentLimitMa: 10 }], ['C', 'capacitor']],
    ['P.pos C.p1', 'P.neg C.p2']), library);
  expect(engine.advance(20).frame.result.components.C.voltageV).toBeCloseTo(2, 4);
  const charged = engine.advance(40).frame.result;
  expect(charged.converged).toBe(true);
  expect(charged.components.C.voltageV).toBeCloseTo(5, 4);
  expect(charged.components.P.statusText).toContain('CV');
});

it('drives a matched 50 Ω load with sine, triangle and pulse waveforms and keeps phase across tuning', () => {
  const engine = new CircuitEngine();
  const connect = (props: ComponentInstanceProperties) => engine.configure(circuit([
    ['G', 'signal-generator', { amplitudeV: 2, offsetV: 0, frequencyHz: 10, ...props }],
    ['R', 'resistor', { resistanceOhm: 50 }],
  ], ['G.pos R.p1', 'G.neg R.p2']), library).result.components.R.voltageV;
  const read = (ms: number) => engine.advance(ms).frame.result.components.R.voltageV;
  expect(connect({})).toBeCloseTo(0, 6);
  expect(read(25)).toBeCloseTo(1, 6);
  expect(connect({ frequencyHz: 20 })).toBeCloseTo(1, 6);
  expect(read(25)).toBeCloseTo(-1, 6);
  expect(connect({ waveform: 'triangle' })).toBeCloseTo(0, 6);
  expect(read(25)).toBeCloseTo(-1, 6);
  expect(connect({ waveform: 'square', offsetV: 2, dutyPercent: 25 })).toBeCloseTo(2, 6);
  expect(read(24.99)).toBeCloseTo(2, 6);
  expect(read(0.01)).toBeCloseTo(0, 6);
  expect(read(80)).toBeCloseTo(2, 6);
  expect(connect({ outputEnabled: false })).toBeCloseTo(0, 6);
});
