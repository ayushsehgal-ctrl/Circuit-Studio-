import { expect, it } from 'vitest';
import { circuit, library } from './testCircuit';
import { BLINK_SAMPLE_HEX } from '../avrSampleHex';
import { CircuitEngine } from '../circuitEngine';
import { solveCircuitDC } from '../dcSolver';

it('charges and discharges a 100 ms RC network across edits, separately from steady-state DC', () => {
  const engine = new CircuitEngine();
  const parts: Parameters<typeof circuit>[0] = [
    ['B', 'battery', { voltageV: 5 }], ['R', 'resistor', { resistanceOhm: 1000 }], ['C', 'capacitor', { capacitanceUf: 100 }],
  ];
  const charging = circuit(parts, ['B.pos R.p1', 'R.p2 C.p1', 'C.p2 B.neg']);
  const initial = engine.configure(charging, library).result;
  expect(initial.components.C.voltageV).toBeCloseTo(0, 5);
  expect(initial.components.C.currentA).toBeCloseTo(0.005, 6);
  expect(solveCircuitDC(charging, library).components.C.voltageV).toBeCloseTo(5, 5);
  const halfway = engine.advance(100).frame.result;
  expect(halfway.components.C.voltageV).toBeCloseTo(5 * (1 - Math.exp(-1)), 2);
  expect(halfway.components.C.currentA).toBeCloseTo(halfway.components.R.currentA, 8);
  const discharging = circuit(parts, ['B.neg R.p1 C.p2', 'R.p2 C.p1']);
  const edited = engine.configure(discharging, library).result;
  expect(edited.timeMs).toBe(100);
  expect(edited.components.C.voltageV).toBeCloseTo(halfway.components.C.voltageV, 5);
  expect(edited.components.C.currentA).toBeLessThan(0);
  expect(engine.advance(100).frame.result.components.C.voltageV).toBeCloseTo(halfway.components.C.voltageV / Math.E, 2);
  expect(new CircuitEngine().configure(discharging, library).result.components.C.voltageV).toBeCloseTo(0, 6);
});

it('rectifies a source and holds capacitor charge when the diode becomes reverse biased', () => {
  const engine = new CircuitEngine();
  const rectifier = (voltageV: number) => circuit([
    ['B', 'battery', { voltageV }], ['D', 'diode', { forwardVoltageV: 0.5 }],
    ['R', 'resistor', { resistanceOhm: 100 }], ['C', 'capacitor'],
  ], ['B.pos D.anode', 'D.cathode R.p1', 'R.p2 C.p1', 'C.p2 B.neg']);
  const start = engine.configure(rectifier(5), library).result;
  expect(start.components.D.currentA).toBeCloseTo(4.5 / 101, 6);
  expect(engine.advance(100).frame.result.components.C.voltageV).toBeCloseTo(4.5, 3);
  engine.configure(rectifier(1), library);
  const reverse = engine.advance(100).frame.result;
  expect(reverse.converged).toBe(true);
  expect(reverse.components.D.voltageV).toBeLessThan(-3.4);
  expect(reverse.components.D.currentA).toBe(0);
  expect(reverse.components.C.voltageV).toBeCloseTo(4.5, 3);
});

it.each(['npn', 'pnp'] as const)('resolves %s cutoff, current gain, and load-limited saturation', (polarity) => {
  const sign = polarity === 'npn' ? 1 : -1;
  const read = (resistanceOhm: number, driven: boolean) => {
    const result = solveCircuitDC(circuit([
      ['B', 'battery', { voltageV: 5 }], ['Q', 'transistor', { gain: 50, polarity }],
      ['RB', 'resistor', { resistanceOhm }], ['RC', 'resistor', { resistanceOhm: 100 }],
    ], [`B.${sign === 1 ? 'pos' : 'neg'} RC.p1${driven ? ' RB.p1' : ''}`,
      `B.${sign === 1 ? 'neg' : 'pos'} Q.emitter${driven ? '' : ' RB.p1'}`, 'RB.p2 Q.base', 'RC.p2 Q.collector']), library);
    expect(result.converged).toBe(true);
    expect(result.components.RC.currentA).toBeCloseTo(result.components.Q.currentA, 6);
    return result.components.Q;
  };
  expect(read(1000, false).currentA).toBeCloseTo(0, 6);
  expect(read(10000, true).currentA).toBeCloseTo(sign * 50 * 4.32 / 10025, 6);
  const saturated = read(1000, true);
  expect(saturated.currentA).toBeCloseTo(sign * 4.85 / 100.5, 6);
  expect(saturated.statusText).toContain('Saturated');
});

it('stops the RC clock exactly with the debugger and delivers solved voltages to the Uno ADC', () => {
  const engine = new CircuitEngine();
  engine.load('U', BLINK_SAMPLE_HEX, { sites: [], globals: [] });
  const rc = circuit([['U', 'arduino-uno'], ['R', 'resistor', { resistanceOhm: 1000 }], ['C', 'capacitor']],
    ['U.5v R.p1', 'R.p2 C.p1 U.a0', 'U.gnd1 C.p2']);
  engine.configure(rc, library);
  const { frame, paused } = engine.advance(20);
  expect(paused?.reason).toBe('entry');
  expect(frame.result.timeMs).toBe(paused!.cycles / 16000);
  engine.target!.debugger.resume('continue');
  const { snapshots, result } = engine.advance(20).frame;
  expect(result.timeMs).toBeCloseTo(snapshots.U.simTimeMs, 7);
  expect(engine.runners.get('U')!.adc.channelValues[0]).toBeCloseTo(5 * (1 - Math.exp(-0.2)), 2);
});

it('opens a burnt LED, keeping the fault across edits but clearing it on a new run', () => {
  const engine = new CircuitEngine();
  const led = (seriesResistanceOhm: number) => circuit([
    ['B', 'battery', { voltageV: 5 }], ['D', 'led', { seriesResistanceOhm }],
  ], ['B.pos D.anode', 'D.cathode B.neg']);
  engine.configure(led(0), library);
  expect(engine.advance(100).frame.result.components.D.ledLit).toBe(true);
  const fault = engine.advance(50).frame.result;
  expect(fault.components.D).toMatchObject({ burntOut: true, ledLit: false, currentA: 0, voltageV: 5 });
  expect(fault.components.B.currentA).toBe(0);
  expect(fault.warnings.map((w) => w.code)).toContain('burnt-out');
  expect(engine.configure(led(220), library).result.components.D.burntOut).toBe(true);
  const reset = new CircuitEngine();
  reset.configure(led(220), library);
  const safe = reset.advance(60000).frame.result;
  expect(safe.components.D).toMatchObject({ ledLit: true, limitExceeded: false });
  expect(safe.components.B.currentA).toBeCloseTo(3 / 221, 6);
});

it('delivers the same LED current and power with a built-in or external resistor under PWM', () => {
  // D9 sources for 25% of the cycle; D10 sinks for the same fraction.
  const data = circuit([['U', 'arduino-uno'], ['D1', 'led', { seriesResistanceOhm: 220 }],
    ['D2', 'led'], ['R', 'resistor', { resistanceOhm: 220 }]], [
    'U.d9 D1.anode', 'D1.cathode U.gnd1', 'U.5v R.p1', 'R.p2 D2.anode', 'D2.cathode U.d10',
  ]);
  const { D1, D2, R } = solveCircuitDC(data, library, { arduinoPins: { U: { cycles: 16000, simTimeMs: 1, pins: {
    d9: { mode: 'pwm', duty: 0.25, high: false }, d10: { mode: 'pwm', duty: 0.75, high: true },
  } } } }).components;
  const onCurrent = (5 - 2) / (25 + 220 + 1);
  for (const part of [D1, D2, R]) expect(part.currentA).toBeCloseTo(0.25 * onCurrent, 7);
  expect(R.powerW).toBeCloseTo(0.25 * onCurrent ** 2 * 220, 7);
  expect(D1.powerW).toBeCloseTo(D2.powerW + R.powerW, 7);
  expect(D1.voltageV).toBeCloseTo(D1.pinVoltages.anode, 7);
  expect(D1.ledJunction!.voltageV).toBeCloseTo(D2.voltageV, 6);
  expect(D1.ledJunction!.powerW).toBeCloseTo(0.25 * onCurrent * (2 + onCurrent), 7);
  expect(D1.ledJunction!.rmsCurrentA).toBeCloseTo(0.5 * onCurrent, 7);
});

it('integrates motor rotation only for elapsed simulation time across braking and reversal', () => {
  const engine = new CircuitEngine();
  const drive = (nets: string[]) => circuit([['B', 'battery', { voltageV: 6 }], ['M', 'dc-motor']], nets);
  const forward = drive(['B.pos M.pos', 'B.neg M.neg']);
  engine.configure(forward, library);
  expect(engine.advance(50).frame.result.components.M.motorTurns).toBeCloseTo(2.5);
  engine.configure(drive(['B.neg M.pos M.neg']), library);
  expect(engine.advance(500).frame.result.components.M.motorTurns).toBeCloseTo(2.5);
  const reversed = engine.configure(drive(['B.pos M.neg', 'B.neg M.pos']), library).result;
  expect(reversed.components.M).toMatchObject({ motorRpm: -3000, motorTurns: 2.5 });
  expect(engine.advance(20).frame.result.components.M.motorTurns).toBeCloseTo(1.5);
  expect(new CircuitEngine().configure(forward, library).result.components.M.motorTurns).toBe(0);
});

it('lets a short resistor overload cool but opens a sustained overload', () => {
  const engine = new CircuitEngine();
  const load = (closed: boolean) => circuit([
    ['B', 'battery', { voltageV: 10 }], ['S', 'switch', { closed }], ['R', 'resistor', { resistanceOhm: 100 }],
  ], ['B.pos R.p1', 'R.p2 S.p1', 'S.p2 B.neg']);
  engine.configure(load(true), library);
  engine.advance(1000);
  engine.configure(load(false), library);
  engine.advance(4000);
  engine.configure(load(true), library);
  expect(engine.advance(1000).frame.result.components.R.currentA).toBeCloseTo(0.1, 3);
  expect(engine.advance(1000).frame.result.components.R.burntOut).toBe(true);
});
