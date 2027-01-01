import { expect, it } from 'vitest';
import { ComponentDefinitionSchema } from '../../schemas/validation';
import { isArduinoComponent } from '../../utils/wiringRules';
import { schematicDefinition } from '../../utils/drawing';
import { checkElectricalRules } from '../electricalRules';
import { solveCircuitDC } from '../dcSolver';
import { passiveResistance, sampleVoltage } from '../probes';
import { circuit, library } from './testCircuit';
import { CircuitEngine } from '../circuitEngine';
import { BLINK_SAMPLE_HEX } from '../avrSampleHex';

it('checks known module supply and signal voltages without treating analog inputs as drivers', () => {
  const parts: Parameters<typeof circuit>[0] = [['U', 'arduino-uno'], ['S', 'distance-sensor']];
  const checks = (...nets: string[]) => checkElectricalRules(circuit(parts, nets), library)
    .filter((i) => 'instanceId' in i.target && i.target.instanceId === 'S')
    .map((i) => [i.code, 'pinId' in i.target && i.target.pinId]);
  expect(checks('U.3v3 S.vcc', 'U.gnd2 S.gnd', 'U.a2 S.out')).toEqual([]);
  expect(checks('U.5v S.vcc', 'U.gnd3 S.gnd')).toEqual([['unconnected-pin', 'out']]);
  expect(checks('U.gnd1 S.vcc S.gnd', 'U.a2 S.out')).toEqual([['short-circuit', 'vcc']]);
  expect(checks('U.5v S.vcc S.out', 'U.gnd1 S.gnd')).toEqual([['bypassed', 'out']]);
  expect(checks('U.gnd1 S.vcc', 'U.5v S.gnd', 'U.a2 S.out')).toEqual([['limit-exceeded', 'vcc']]);
  parts[1] = ['S', 'relay'];
  expect(checks('U.3v3 S.vcc', 'U.gnd2 S.gnd', 'U.d3 S.in')).toEqual([['limit-exceeded', 'vcc']]);
  parts[1] = ['S', 'motor-driver'];
  parts.push(['B', 'battery', { voltageV: 14 }]);
  expect(checks('B.pos S.vm', 'B.neg S.gnd U.gnd1', 'U.d9 S.en')).toEqual([['limit-exceeded', 'vm']]);
  parts[1] = ['S', 'display'];
  expect(checks('U.5v S.b', 'B.pos S.c', 'U.gnd1 B.neg S.com')).toEqual([['limit-exceeded', 'c']]);
});

it('checks the whole track and independently loaded wiper sections for overload', () => {
  function overload(resistanceOhm: number, tied: boolean) {
    const data = circuit([['U', 'arduino-uno'], ['P', 'potentiometer', { resistanceOhm, wiperPercent: 5 }]],
      ['U.gnd1 P.a', tied ? 'U.5v P.b P.w' : 'U.5v P.b']);
    const warning = checkElectricalRules(data, library).some((i) => i.code === 'limit-exceeded');
    expect(solveCircuitDC(data, library).components.P.limitExceeded).toBe(warning);
    return warning;
  }
  expect(overload(1000, false)).toBe(false);
  expect(overload(1000, true)).toBe(true);
  expect(overload(50, false)).toBe(true);
});

it('measures module pull-downs and idle loads with the relay and buffered outputs unpowered', () => {
  const data = circuit([['H', 'motor-driver'], ['K', 'relay'], ['T', 'temperature-sensor']],
    ['H.gnd K.gnd T.gnd', 'H.en K.in', 'K.no T.out']);
  const measure = (instanceId: string, pinId: string) => passiveResistance(data, library, {
    A: { instanceId, pinId }, COM: { instanceId: 'H', pinId: 'gnd' },
  });
  expect(measure('K', 'in')).toBeCloseTo(50000);
  expect(measure('T', 'vcc')).toBeCloseTo(100000);
  expect(measure('K', 'com')).toBe(Infinity);
  expect(measure('T', 'out')).toBe(Infinity);
});

it('follows live distance edits, detecting loss of supply and a back-driven OUT', () => {
  const engine = new CircuitEngine();
  engine.load('U', BLINK_SAMPLE_HEX);
  const set = (distanceCm: number, supply = '3v3') => {
    const data = circuit([['U', 'arduino-uno'], ['S', 'distance-sensor', { distanceCm }]],
      ['U.gnd1 S.gnd', `U.${supply} S.vcc`, 'U.a3 S.out']);
    engine.configure(data, library);
    const { result } = engine.advance(2).frame;
    expect(result.converged).toBe(true);
    return engine.runners.get('U')!.adc.channelValues[3];
  };
  expect(set(300)).toBeCloseTo(3, 4);
  expect(set(2)).toBeCloseTo(0.02, 4);
  expect(set(150, '5v')).toBeCloseTo(1.5, 4);
  expect(set(150, 'gnd2')).toBe(0);
  const driven = solveCircuitDC(circuit([['U', 'arduino-uno'], ['S', 'distance-sensor']],
    ['U.gnd1 S.gnd', 'U.3v3 S.vcc', 'U.5v S.out']), library);
  expect(driven.components.S.limitExceeded).toBe(true);
  expect(driven.components.S.pinCurrents?.out).toBeCloseTo(-0.04, 5);
  expect(driven.components.U.currentA).toBeCloseTo(0.0433, 5);
});

it('solves an LDR divider in darkness, under load and at full light, with both legs measurable', () => {
  const engine = new CircuitEngine();
  engine.load('U', BLINK_SAMPLE_HEX);
  function set(illuminanceLux: number, loaded = false) {
    const data = circuit([['U', 'arduino-uno'], ['L', 'light-sensor', { illuminanceLux }], ['R', 'resistor', { resistanceOhm: 10000 }]],
      ['U.5v L.vcc', 'U.gnd1 L.gnd R.p2', loaded ? 'U.a2 L.out R.p1' : 'U.a2 L.out']);
    engine.configure(data, library);
    engine.advance(1);
    return { data, voltage: engine.runners.get('U')!.adc.channelValues[2] };
  }
  const dark = set(0);
  expect(dark.voltage).toBeCloseTo(5 / 101, 4);
  const ohms = (pinId: string) => passiveResistance(dark.data, library, {
    A: { instanceId: 'L', pinId: 'out' }, COM: { instanceId: 'L', pinId },
  });
  expect(ohms('vcc')).toBeCloseTo(1e6);
  expect(ohms('gnd')).toBeCloseTo(10000);
  expect(set(100).voltage).toBeCloseTo(2.5, 2);
  expect(set(100, true).voltage).toBeCloseTo(5 / 3, 2);
  expect(set(100000).voltage).toBeGreaterThan(4.95);
});

it('presents TMP36 voltages to the running ADC and releases the line when power is lost', () => {
  const engine = new CircuitEngine();
  engine.load('U', BLINK_SAMPLE_HEX);
  function set(temperatureC: number, powered = true) {
    const data = circuit([['U', 'arduino-uno'], ['T', 'temperature-sensor', { temperatureC }]],
      ['T.out U.a1', 'U.gnd1 T.gnd', ...(powered ? ['U.3v3 T.vcc'] : [])]);
    engine.configure(data, library);
    const { result } = engine.advance(5).frame;
    expect(result.converged).toBe(true);
    return engine.runners.get('U')!.adc.channelValues[1];
  }
  expect(set(25)).toBeCloseTo(0.75, 4);
  expect(set(-40)).toBeCloseTo(0.1, 4);
  expect(set(125)).toBeCloseTo(1.75, 4);
  expect(set(20, false)).toBe(0);
  const data = circuit([['U', 'arduino-uno'], ['T', 'temperature-sensor'], ['R', 'resistor', { resistanceOhm: 900 }]],
    ['U.5v T.vcc', 'U.gnd1 T.gnd R.p2', 'R.p1 T.out']);
  const { components } = solveCircuitDC(data, library);
  expect(components.T.pinVoltages.out).toBeCloseTo(0.675, 5);
  expect(components.U.currentA).toBeCloseTo(0.0008, 6);
});

it('loads a potentiometer wiper electrically, including both stops, the ohmmeter and live ADC', () => {
  const engine = new CircuitEngine();
  engine.load('U', BLINK_SAMPLE_HEX);
  function set(wiperPercent: number, load = false) {
    const data = circuit([['U', 'arduino-uno'], ['P', 'potentiometer', { wiperPercent }], ['R', 'resistor', { resistanceOhm: 5000 }]],
      ['U.gnd1 P.a R.p2', 'U.5v P.b', load ? 'U.a0 P.w R.p1' : 'U.a0 P.w']);
    engine.configure(data, library);
    return data;
  }
  const adc = () => engine.runners.get('U')!.adc.channelValues[0];
  const data = set(25);
  expect(adc()).toBeCloseTo(1.25, 3);
  expect(passiveResistance(data, library, { A: { instanceId: 'P', pinId: 'b' }, COM: { instanceId: 'P', pinId: 'w' } })).toBeCloseTo(7500);
  engine.advance(20);
  set(50, true);
  expect(adc()).toBeCloseTo(5 / 3, 3);
  set(100);
  expect(adc()).toBeCloseTo(5, 5);
  set(0);
  expect(adc()).toBeCloseTo(0, 5);
});

it('reads a momentary button against the internal Uno pull-up and on an unpowered ohmmeter', () => {
  function read(closed: boolean) {
    const data = circuit([['U', 'arduino-uno'], ['S', 'button', { closed }]], ['U.d2 S.p1', 'U.gnd1 S.p2']);
    const result = solveCircuitDC(data, library, { arduinoPins: { U: { cycles: 0, simTimeMs: 0, pins: {
      d2: { mode: 'input-pullup', high: true, duty: 1 },
    } } } });
    return [result.arduinoDigitalInputs.U.d2, passiveResistance(data, library, {
      A: { instanceId: 'S', pinId: 'p1' }, COM: { instanceId: 'S', pinId: 'p2' },
    })];
  }
  expect(read(false)).toEqual([true, Infinity]);
  expect(read(true)).toEqual([false, 0.01]);
});

it('lights the loaded A–G and decimal point branches of a common-cathode display', () => {
  const parts: Parameters<typeof circuit>[0] = [['U', 'arduino-uno'], ['D', 'display']];
  const segments = ['U.5v D.a D.b D.c D.dp'];
  const connected = solveCircuitDC(circuit(parts, [...segments, 'U.gnd1 D.com']), library).components;
  expect(connected.D.segmentMask).toBe(0x87);
  expect(connected.D.statusText).toBe('7. · 36.3 mA');
  expect(connected.U.currentA).toBeCloseTo(4 * 3 / 331, 6);
  expect(connected.D.pinCurrents!.com).toBeCloseTo(connected.U.currentA, 6);
  const floating = solveCircuitDC(circuit(parts, segments), library).components;
  expect(floating.D.segmentMask).toBe(0);
  expect(floating.U.currentA).toBeCloseTo(0, 6);
});

it('lights independently dimmed segments even below the average forward voltage', () => {
  const data = circuit([['U', 'arduino-uno'], ['D', 'display']], ['U.d9 D.b', 'U.d10 D.c', 'U.gnd1 D.com']);
  const { D, U } = solveCircuitDC(data, library, { arduinoPins: { U: { cycles: 16000, simTimeMs: 1, pins: {
    d9: { mode: 'pwm', duty: 0.1, high: false }, d10: { mode: 'pwm', duty: 0.25, high: false },
  } } } }).components;
  const onCurrent = (5 - 2) / (25 + 330 + 1);
  expect(D.segmentMask).toBe(0x06);
  expect(D.pinCurrents!.b).toBeCloseTo(-0.1 * onCurrent, 7);
  expect(D.pinCurrents!.c).toBeCloseTo(-0.25 * onCurrent, 7);
  expect(D.currentA).toBeCloseTo(U.currentA, 7);
  expect(D.powerW).toBeCloseTo(0.35 * onCurrent * (5 - 25 * onCurrent), 7);
});

it('reverses a loaded H-bridge using logic pins, brakes, coasts and limits on a real VM rail', () => {
  const drive = (en: boolean, a: boolean, b: boolean, currentLimitMa = 1000) => {
    const data = circuit([['P', 'bench-supply', { setVoltageV: 6, currentLimitMa }], ['H', 'motor-driver'],
      ['U', 'arduino-uno'], ['M', 'dc-motor']], [
      'P.pos H.vm', 'P.neg H.gnd U.gnd1', 'H.out1 M.pos', 'H.out2 M.neg',
      ...[en, a, b].map((high, index) => `${high ? 'U.3v3' : 'U.gnd3'} H.${['en', 'in1', 'in2'][index]}`),
    ]);
    const result = solveCircuitDC(data, library);
    expect(result.converged).toBe(true);
    return result.components;
  };
  const forward = drive(true, true, false);
  expect(forward.M.currentA).toBeCloseTo(6 / 15.51, 5);
  expect(forward.P.currentA).toBeCloseTo(forward.M.currentA, 4);
  expect(forward.U.currentA).toBeLessThan(0.001);
  expect(drive(true, false, true).M.motorRpm).toBe(-forward.M.motorRpm!);
  expect(drive(true, true, true).H.statusText).toContain('Brake');
  expect(drive(false, true, false).M.motorRpm).toBe(0);
  expect(drive(true, true, false, 200).M.currentA).toBeCloseTo(0.2, 4);
});

it('switches an isolated 9 V load between NC and NO with a 5 V relay input', () => {
  const data = circuit([['U', 'arduino-uno'], ['K', 'relay'], ['B', 'battery'], ['R', 'resistor'], ['M', 'dc-motor']],
    ['U.5v K.vcc', 'U.gnd3 K.gnd', 'U.d4 K.in', 'B.pos K.com', 'K.no M.pos', 'K.nc R.p1', 'B.neg M.neg R.p2']);
  const load = (high: boolean) => solveCircuitDC(data, library, { arduinoPins: { U: {
    simTimeMs: 1, cycles: 16000, pins: { d4: { mode: 'output', high, duty: Number(high) } },
  } } });
  const off = load(false), on = load(true);
  expect(off.components.R.currentA).toBeCloseTo(9 / 220.05, 7);
  expect(off.components.M.motorRpm).toBe(0);
  expect(on.components.U.currentA).toBeCloseTo(5 / 70, 3);
  expect(on.components.M.currentA).toBeCloseTo(9 / 15.05, 6);
  expect(on.components.R.currentA).toBeCloseTo(0, 6);
  expect(sampleVoltage(on, 'K::com', 'U::gnd2')).toBeNull();
  expect(passiveResistance(data, library, { A: { instanceId: 'K', pinId: 'com' }, COM: { instanceId: 'K', pinId: 'nc' } })).toBeCloseTo(0.05);
});

it('moves a stock servo through full travel only with valid power and a shared pulse reference', () => {
  const parts: Parameters<typeof circuit>[0] = [['U', 'arduino-uno'], ['S', 'servo'], ['B', 'bench-supply']];
  function angle(servoPulseUs: number, common = true) {
    const data = circuit(parts, ['U.d10 S.sig', 'B.pos S.vcc', common ? 'B.neg S.gnd U.gnd3' : 'B.neg S.gnd']);
    return solveCircuitDC(data, library, { arduinoPins: { U: { simTimeMs: 88, cycles: 1408000, pins: {
      d10: { mode: 'output', high: false, duty: 0, servoPulseUs },
    } } } }).components.S.servoJoints![0]?.angleDeg;
  }
  expect(angle(544)).toBe(0);
  expect(angle(1472)).toBe(90);
  expect(angle(2400)).toBe(180);
  expect(angle(1472, false)).toBeUndefined();
  parts[2][2] = { setVoltageV: 3.3 };
  expect(angle(1472)).toBeUndefined();
});

it('routes the two ESP32 ground pins without sourcing rails or running AVR firmware', () => {
  const board = ComponentDefinitionSchema.parse(library['builtin-esp32']);
  expect(isArduinoComponent(board)).toBe(false);
  expect(new Set(schematicDefinition(board).pins.map((p) => p.id)).size).toBe(30);
  const data = circuit([['E', 'esp32'], ['U', 'arduino-uno'], ['R', 'resistor']],
    ['U.gnd1 E.gnd1', 'E.gnd2 R.p2', 'R.p1 U.5v E.gpio21']);
  const { components } = solveCircuitDC(data, library);
  expect(components.R.currentA).toBeCloseTo(5 / 220, 6);
  expect(components.E).toMatchObject({ simulated: false, pinVoltages: { gpio21: 5, '3v3': 0 } });
  expect(checkElectricalRules(data, library)).toContainEqual(expect.objectContaining({
    code: 'limit-exceeded', target: { instanceId: 'E', pinId: 'gpio21' },
  }));
});
