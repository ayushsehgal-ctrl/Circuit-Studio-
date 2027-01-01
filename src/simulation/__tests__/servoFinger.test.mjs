import { readFile } from 'node:fs/promises';
import { portBConfig } from 'avr8js';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BUILTIN_COMPONENTS } from '../../data/builtinComponents';
import { exportComponentToCsc, importComponentFromCsc } from '../../formats/csc';
import { importProjectFromCsp } from '../../formats/csp';
import { ComponentDefinitionSchema } from '../../schemas/validation';
import { bindServoRig, disposeObject3D, parseModelFromBytes } from '../../utils/modelLoader';
import { routeCircuitWires } from '../../utils/wireRouting';
import { ARDUINO_UNO_FREQ_HZ, AvrRunner } from '../avrRunner';
import { BLINK_SAMPLE_HEX } from '../avrSampleHex';
import { solveCircuitDC } from '../dcSolver';
import { checkElectricalRules } from '../electricalRules';

const sample = (name) => readFile(new URL(`../../../samples/ServoFinger/${name}`, import.meta.url));

describe('Three-joint servo finger', () => {
  it('measures complete pulses across snapshots and expires an interrupted signal', () => {
    const runner = new AvrRunner(BLINK_SAMPLE_HEX);
    const { cpu } = runner;
    // Drive D9 directly on the emulated port to control the exact edge times.
    cpu.writeData(portBConfig.DDR, 2);
    function edge(us, high) {
      cpu.cycles = us * ARDUINO_UNO_FREQ_HZ / 1e6;
      cpu.writeData(portBConfig.PORT, high ? 2 : 0);
    }
    const pulse = () => runner.captureSnapshot().pins.d9.servoPulseUs;
    edge(0, true);
    edge(1500, false);
    expect(pulse()).toBeUndefined(); // A single high time is not a servo signal.
    edge(20000, true);
    edge(21000, true);
    expect(pulse()).toBeUndefined();
    edge(21472, false);
    expect(pulse()).toBe(1472);
    edge(40000, true);
    edge(40500, true);
    expect(pulse()).toBe(1472);
    edge(40853, false);
    expect(pulse()).toBe(853);
    edge(100000, false);
    expect(pulse()).toBeUndefined();
    edge(102000, true);
    edge(103000, false);
    edge(104000, true);
    edge(105000, false);
    expect(pulse()).toBeUndefined(); // 500 Hz, similar high time, wrong period.
  });

  it('drives the real GLB hierarchy from the project firmware, clips travel and returns to rest', async () => {
    const { circuit, components, assets } = await importProjectFromCsp(await sample('ServoFinger.csp'));
    const library = Object.fromEntries(components.map((c) => [c.id, c]));
    expect(checkElectricalRules(circuit, library)).toEqual([]);
    const model = library['servo-finger'].model3D;
    const { object } = await parseModelFromBytes(model.format, assets[0].data);
    object.scale.setScalar(model.scale);
    const apply = bindServoRig(object, model.servoRig);
    const point = (name) => object.getObjectByName(name).getWorldPosition(new Vector3());
    const runner = new AvrRunner(circuit.instances.find((i) => i.id === 'uno').properties.firmwareHex);
    const step = () => runner.stepCycles(ARDUINO_UNO_FREQ_HZ * 0.08);
    function pose(command) {
      runner.queueSerialRx(command);
      step();
      const result = solveCircuitDC(circuit, library, { arduinoPins: { uno: runner.captureSnapshot() } });
      expect(result.warnings).toEqual([]);
      const { servoJoints } = result.components.finger;
      apply(servoJoints);
      return servoJoints;
    }
    try {
      step();
      const rest = point('Contact');
      const base = point('Knuckle');
      const middle = point('Middle');
      const tip = point('Tip');
      expect(rest.distanceTo(base)).toBeCloseTo(100);
      pose('1');
      expect(point('Knuckle')).toEqual(base);
      expect(point('Contact').y - base.y).toBeCloseTo(70.71);
      pose('2');
      expect(point('Middle')).toEqual(middle);
      expect(point('Contact').y - middle.y).toBeCloseTo(56.02);
      pose('3');
      expect(point('Tip')).toEqual(tip);
      expect(point('Contact').y - tip.y).toBeCloseTo(19.92);
      const curl = pose('c');
      expect(curl.map((j) => [j.source, j.commandDeg, j.angleDeg])).toEqual([
        ['D9', 90, 75], ['D10', 110, 100], ['D11', 80, 60],
      ]);
      const curled = point('Contact');
      expect(curled.x).toBeLessThan(base.x);
      apply(curl);
      expect(point('Contact')).toEqual(curled); // No accumulated rotation across repeated frames.
      runner.reset();
      expect(runner.captureSnapshot().pins.d9.servoPulseUs).toBeUndefined();
      apply();
      expect(point('Contact')).toEqual(rest);
    } finally {
      disposeObject3D(object);
    }
  });

  it('keeps the five jumpers visible on distinct routes around the Uno', async () => {
    const { circuit, components } = await importProjectFromCsp(await sample('ServoFinger.csp'));
    const library = Object.fromEntries(components.map((c) => [c.id, c]));
    const routes = Object.values(routeCircuitWires(circuit.instances, circuit.wires, library));
    expect(routes).toHaveLength(5);
    // D9 and D10 used to run on top of each other for 25 mm. Crossing a
    // different wire is fine; sharing a length of track hides the jumper.
    const segments = [];
    for (const { points, wireId } of routes) {
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        for (const [id, c, d] of segments) {
          if (id === wireId) continue;
          const dx = Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) - Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x));
          const dy = Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) - Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y));
          if (dx >= 0 && dy >= 0) expect(dx + dy, `${id} overlaps ${wireId}`).toBe(0);
        }
        segments.push([wireId, a, b]);
      }
    }
  });

  it('follows rewiring and named nets, requiring power and one output per signal', async () => {
    const { circuit, components } = await importProjectFromCsp(await sample('ServoFinger.csp'));
    const library = Object.fromEntries(components.map((c) => [c.id, c]));
    const drive = { mode: 'pwm', duty: 0.05, high: false, servoPulseUs: 1008 };
    const uno = { cycles: 0, simTimeMs: 0, pins: { d9: drive, d11: { ...drive, servoPulseUs: 853 } } };
    const angles = () => solveCircuitDC(circuit, library, { arduinoPins: { uno } })
      .components.finger.servoJoints.map((j) => j?.angleDeg);
    const wire = (pin) => circuit.wires.find((w) => w.to.pinId === pin);
    expect(angles()).toEqual([45, undefined, 30]);
    const first = wire('s1');
    const third = wire('s3');
    [first.from, third.from] = [third.from, first.from];
    expect(angles()).toEqual([30, undefined, 45]);
    circuit.wires = circuit.wires.filter((w) => w !== first);
    expect(angles()).toEqual([undefined, undefined, 45]);
    circuit.netLabels = [first.from, first.to].map((target) => ({ name: 'JOINT', target }));
    expect(angles()).toEqual([30, undefined, 45]);
    circuit.netLabels.push({ name: 'JOINT', target: third.to });
    expect(angles()).toEqual([undefined, undefined, undefined]);
    circuit.netLabels.pop();
    wire('vcc').from.pinId = '3v3';
    expect(angles()).toEqual([undefined, undefined, undefined]);
    expect(checkElectricalRules(circuit, library)).toContainEqual(expect.objectContaining({
      code: 'limit-exceeded', target: { instanceId: 'finger', pinId: 'vcc' },
    }));
    wire('vcc').from.pinId = '5v';
    circuit.wires = circuit.wires.filter((w) => w.to.pinId !== 'gnd');
    expect(angles()).toEqual([undefined, undefined, undefined]);
  });

  it('requires a shared return even when the finger has its own 5 V supply', async () => {
    const { circuit, components } = await importProjectFromCsp(await sample('ServoFinger.csp'));
    const library = Object.fromEntries([...BUILTIN_COMPONENTS, ...components].map((c) => [c.id, c]));
    const properties = { voltageV: 5 };
    circuit.instances.push({ id: 'pack', componentId: 'builtin-battery', label: 'B1', properties,
      position: { x: 0, y: 75, z: 0 }, rotationDeg: 0 });
    const supply = circuit.wires.find((w) => w.to.pinId === 'vcc');
    const ground = circuit.wires.find((w) => w.to.pinId === 'gnd');
    supply.from = { instanceId: 'pack', pinId: 'pos' };
    ground.from = { instanceId: 'pack', pinId: 'neg' };
    const d9 = { mode: 'output', duty: 0, high: false, servoPulseUs: 1008 };
    const solve = () => solveCircuitDC(circuit, library, { arduinoPins: { uno: { pins: { d9 } } } });
    expect(solve().components.finger).toMatchObject({ voltageV: 5, servoJoints: [null, null, null] });
    circuit.wires.push({ id: 'return', from: { instanceId: 'uno', pinId: 'gnd2' }, to: ground.from });
    expect(solve().components.finger.servoJoints[0].angleDeg).toBe(45);
    properties.voltageV = 9;
    const result = solve();
    expect(result.components.finger.servoJoints).toEqual([null, null, null]);
    expect(result.warnings).toContainEqual(expect.objectContaining({ code: 'limit-exceeded', instanceId: 'finger' }));
  });

  it('round-trips the component rig and rejects ambiguous, missing or invalid hinges', async () => {
    const { component, asset } = await importComponentFromCsc(await sample('ServoFinger.csc'));
    const saved = await importComponentFromCsc(await exportComponentToCsc(component, asset));
    const rig = saved.component.model3D.servoRig;
    expect(rig).toEqual(JSON.parse(await sample('component.json')).model3D.servoRig);
    const joint = rig.joints[0];
    for (const changes of [
      { node: 'Middle' }, { servoPin: 'gnd' }, { maxDeg: joint.minDeg }, { axis: { x: 0, y: 0, z: 0 } },
    ]) {
      rig.joints[0] = { ...joint, ...changes };
      expect(ComponentDefinitionSchema.safeParse(saved.component).success).toBe(false);
    }
    rig.joints[0] = { ...joint, node: 'Missing' };
    const { object } = await parseModelFromBytes('glb', saved.asset.data);
    expect(() => bindServoRig(object, rig)).toThrow(/Missing/);
    disposeObject3D(object);
  });
});
