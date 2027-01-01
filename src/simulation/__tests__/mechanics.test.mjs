import { readFile } from 'node:fs/promises';
import { Vector3 } from 'three';
import { expect, it } from 'vitest';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { CircuitDataSchema } from '../../schemas/validation';
import { STAGE3_DEMO_HEX } from '../avrSampleHex';
import { AvrWorkerClient } from '../avrWorkerClient';
import { CircuitEngine } from '../circuitEngine';
import { solveCircuitDC } from '../dcSolver';
import { measureRig } from '../mechanics/geometry';
import { physicsSettings } from '../mechanics/settings';
import { MechanicalWorld } from '../mechanics/world';
import { circuit as wired, library as builtins } from './testCircuit';

const sample = (name) => readFile(new URL(`../../../samples/ServoFinger/${name}`, import.meta.url));

async function fingerProject() {
  const { circuit, components, assets } = await importProjectFromCsp(await sample('ServoFinger.csp'));
  const finger = circuit.instances.find((i) => i.id === 'finger');
  const library = Object.fromEntries(components.map((def) => [def.id, def]));
  return { circuit, finger, library, assets: Object.fromEntries(assets.map((asset) => [asset.id, asset])) };
}

it('opens older projects in ideal mode and round-trips bounded settings per instance', async () => {
  const { circuit, finger, library, assets } = await fingerProject();
  expect(physicsSettings(library[finger.componentId], finger.properties?.physics).enabled).toBe(false);
  const settings = { enabled: true, gravity: false, friction: 0.2, torqueMNm: 80, payloadG: 30,
    stringEnabled: true, stringLengthMm: 56, testStop: true };
  finger.properties = { physics: settings };
  const zip = await exportProjectToCsp({ projectName: 'Load test', circuit, library, assets });
  const restored = await importProjectFromCsp(zip);
  expect(restored.circuit.instances.find((i) => i.id === 'finger').properties.physics).toEqual(settings);
  expect(restored.circuit.instances.find((i) => i.id === 'uno').properties.physics).toBeUndefined();
  for (const invalid of [{ friction: -1 }, { payloadG: Infinity }, { torqueMNm: 0 }, { stringLengthMm: -10 }]) {
    finger.properties.physics = { ...settings, ...invalid };
    expect(CircuitDataSchema.safeParse(circuit).success).toBe(false);
  }
});

it('matches the actual finger pivots and keeps each rest box local to one link', async () => {
  const { model3D } = JSON.parse(await sample('component.json'));
  const bytes = await sample('model.glb');
  const { base, links, tip } = await measureRig(model3D, bytes);
  expect(links.map((l) => l.parent)).toEqual([-1, 0, 1]);
  expect(links.map((l) => l.pivot.toArray())).toEqual([[-33, 16, 0], [9, 16, 0], [41, 16, 0]]);
  expect(base.half.x).toBeCloseTo(22);
  expect(links[0].box.half.x).toBeCloseTo(26.53);
  expect(tip).toEqual({ link: 2, offset: new Vector3(26, 0, 0) });
  model3D.rotation.y = 90;
  model3D.offset.x = 10;
  model3D.scale /= 2;
  model3D.servoRig.joints.reverse();
  const rotated = await measureRig(model3D, bytes);
  expect(rotated.links.map((l) => l.parent)).toEqual([1, 2, -1]);
  expect(rotated.links[0].pivot.distanceTo(new Vector3(10, 8, -20.5))).toBeLessThan(1e-5);
  expect(rotated.links[2].axis.x).toBeCloseTo(1);
  expect(rotated.tip.link).toBe(0);
  expect(rotated.tip.offset.z).toBeCloseTo(-13);
});

async function bench({ onTestFinished }, settings = {}) {
  const { circuit, finger, library, assets } = await fingerProject();
  const world = await MechanicalWorld.create();
  onTestFinished(() => world.free());
  finger.properties = { physics: { enabled: true, ...settings } };
  const model = library[finger.componentId].model3D;
  await world.configure(circuit, library, new Map([[finger.componentId, assets[model.assetId].data]]));
  const edit = async (props) => {
    Object.assign(finger.properties.physics, props);
    await world.configure(circuit, library);
  };
  const move = (angles, ms) => {
    const pins = Object.fromEntries(angles.map((deg, i) => [`d${9 + i}`, {
      mode: 'output', duty: 0, high: false, servoPulseUs: 544 + 1856 * deg / 180,
    }]));
    const result = solveCircuitDC(circuit, library, { arduinoPins: { uno: { pins } } });
    world.advance(result, ms);
    world.publish(result);
    return result.components.finger;
  };
  return { finger, edit, move, circuit, library };
}

it('moves over simulated time, holds with a valid drive, then drops under gravity when pulses stop', async (ctx) => {
  const { move, edit, finger } = await bench(ctx);
  const position = (ms, command = [45, 0, 0]) => move(command, ms).motion.joints[0].angleDeg;
  expect(position(0)).toBe(0);
  const moving = position(50);
  expect(moving).toBeGreaterThan(5);
  expect(moving).toBeLessThan(40);
  const held = position(500);
  expect(held).toBeGreaterThan(42);
  expect(held).toBeLessThanOrEqual(45.5);
  finger.position.x += 12;
  finger.rotationDeg = 90;
  await edit({ gravity: false });
  expect(position(0)).toBeCloseTo(held);
  const weightless = position(300);
  expect(position(300, [])).toBeCloseTo(weightless, 0);
  await edit({ gravity: true });
  expect(position(400, [])).toBeLessThan(1);
});

it('hits another placed part, reports real contact, then resumes after it is moved', async (ctx) => {
  const { move, edit, circuit, library } = await bench(ctx);
  library['builtin-battery'] = builtins['builtin-battery'];
  const obstacle = { componentId: 'builtin-battery', id: 'block', label: 'B1',
    position: { x: 108, y: 0, z: 34 }, rotationDeg: 0 };
  circuit.instances.push(obstacle);
  await edit({});
  const command = [45, 0, 0];
  const jam = move(command, 500).motion.joints;
  expect(jam[2].contact).toBe(true);
  expect(jam[0].angleDeg).toBeLessThan(12);
  expect(jam[0].stalled).toBe(true);
  obstacle.position.y += 80;
  await edit({});
  const released = move(command, 500).motion.joints;
  expect(released[0].angleDeg).toBeGreaterThan(42);
  expect(released.every((j) => !j.contact && !j.stalled)).toBe(true);
});

it('resists motion with bearing friction and can block the open finger with the test stop', async (ctx) => {
  const loose = await bench(ctx, { friction: 0 });
  const tight = await bench(ctx, { friction: 2 });
  const release = ({ move }) => {
    move([45, 0, 0], 450);
    return move([], 70).motion.joints[0].angleDeg;
  };
  expect(release(tight)).toBeGreaterThan(release(loose) + 2);
  loose.move([0, 0, 0], 400);
  await loose.edit({ testStop: true });
  const blocked = loose.move([45, 0, 0], 600).motion;
  expect(blocked.stop).toBeDefined();
  expect(blocked.joints[2].contact).toBe(true);
  expect(blocked.joints[0].stalled).toBe(true);
  await loose.edit({ testStop: false });
  expect(loose.move([45, 0, 0], 600).motion.joints[0].angleDeg).toBeGreaterThan(42);
});

it('stalls under a real load, recovers when torque is raised and distinguishes clipped stops', async (ctx) => {
  const { move, edit } = await bench(ctx, { torqueMNm: 3, payloadG: 25 });
  expect(move([45, 0, 0], 60).motion.joints[0].stalled).toBe(false);
  const blocked = move([45, 0, 0], 260);
  expect(blocked.motion.joints[0]).toMatchObject({ stalled: true, torqueMNm: 3 });
  expect(blocked.motion.joints[0].angleDeg).toBeLessThan(1);
  expect(blocked.statusText).toMatch(/Stalled/);
  await edit({ torqueMNm: 120, payloadG: 0 });
  const curled = move([90, 110, 80], 900);
  expect(curled.servoJoints.map((j) => j.commandDeg)).toEqual([90, 110, 80]);
  for (const [i, limit] of [75, 100, 60].entries()) {
    const joint = curled.motion.joints[i];
    expect(joint.stalled).toBe(false);
    expect(joint.angleDeg).toBeGreaterThan(limit - 2);
    expect(joint.angleDeg).toBeLessThanOrEqual(limit);
  }
});

it('only pulls a taut string and releases its moment when detached, including after a placement edit', async (ctx) => {
  const { move, edit, finger } = await bench(ctx, { stringEnabled: true, stringLengthMm: 40, torqueMNm: 40 });
  const slack = move([0, 0, 0], 80).motion.string;
  expect(slack.slackMm).toBeCloseTo(24, 1);
  expect(slack.tensionN).toBe(0);
  finger.rotationDeg = -90;
  finger.position.y = 80;
  await edit({});
  const command = [45, 0, 0];
  const loaded = move(command, 700).motion;
  expect(loaded.string.anchor.x).toBeCloseTo(67);
  expect(loaded.string.anchor.y).toBeCloseTo(0);
  expect(loaded.string.slackMm).toBe(0);
  expect(loaded.string.tensionN).toBeGreaterThan(0.1);
  expect(loaded.joints[0].angleDeg).toBeLessThan(35);
  expect(loaded.joints[0].stalled).toBe(true);
  await edit({ stringEnabled: false });
  const free = move(command, 550).motion;
  expect(free.string).toBeUndefined();
  expect(free.joints[0].angleDeg).toBeGreaterThan(42);
  expect(free.joints[0].stalled).toBe(false);
});

it('turns the stock horn through 180° about its vertical axis and lets a tether resist it', async ({ onTestFinished }) => {
  const physics = { enabled: true, stringEnabled: true, stringLengthMm: 27 };
  const data = wired([['U', 'arduino-uno'], ['S', 'servo', { physics }]], ['U.5v S.vcc', 'U.gnd1 S.gnd', 'U.d9 S.sig']);
  data.instances[1].position.x = 80;
  const world = await MechanicalWorld.create();
  onTestFinished(() => world.free());
  await world.configure(data, builtins);
  function move(servoPulseUs, ms) {
    const d9 = { mode: 'output', high: false, duty: 0, servoPulseUs };
    const result = solveCircuitDC(data, builtins, { arduinoPins: { U: { pins: { d9 } } } });
    world.advance(result, ms);
    world.publish(result);
    return result.components.S.motion;
  }
  const start = move(2400, 0);
  expect(start.string.slackMm).toBeCloseTo(2);
  const half = move(1472, 500);
  expect(half.joints[0].angleDeg).toBeCloseTo(90, 0);
  expect(half.string.tip.z).toBeCloseTo(-10, 1);
  expect(half.string.tip.y).toBeCloseTo(25, 1);
  expect(half.string.tensionN).toBeGreaterThan(0);
  expect(move(2400, 500).joints[0].angleDeg).toBeCloseTo(180, 0);
  expect(move(544, 720).joints[0].angleDeg).toBeCloseTo(0, 0);
  physics.torqueMNm = 0.1;
  await world.configure(data, builtins);
  const held = move(2400, 850).joints[0];
  expect(held.angleDeg).toBeLessThan(90);
  expect(held.stalled).toBe(true);
});

it('accelerates, stalls under shaft load, reverses and coasts when disconnected', async ({ onTestFinished }) => {
  const physics = { enabled: true, torqueMNm: 12, friction: 0.5 };
  const data = wired([['B', 'battery', { voltageV: 6 }], ['M', 'dc-motor', { physics }]], ['B.pos M.pos', 'B.neg M.neg']);
  data.instances[1].position.x = 80;
  data.instances[1].rotationDeg = 90;
  const world = await MechanicalWorld.create();
  onTestFinished(() => world.free());
  const spin = (ms) => {
    const result = solveCircuitDC(data, builtins);
    world.advance(result, ms);
    world.publish(result);
    return result.components.M;
  };
  await world.configure(data, builtins);
  expect(spin(1).motorRpm).toBe(0);
  const start = spin(1);
  expect(start.motorRpm).toBeGreaterThan(0);
  expect(start.motorRpm).toBeLessThan(200);
  expect(start.motion.joints[0].torqueMNm).toBeCloseTo(12);
  const running = spin(500);
  expect(running.motorRpm).toBeGreaterThan(2800);
  expect(running.motorRpm).toBeLessThan(3000);
  expect(running.motorTurns).toBeGreaterThan(20);
  physics.loadMNm = 15;
  await world.configure(data, builtins);
  expect(spin(70).motion.joints[0].stalled).toBe(false);
  const stopped = spin(350);
  expect(stopped.motorRpm).toBe(0);
  expect(stopped.motion.joints[0]).toMatchObject({ stalled: true, torqueMNm: 12 });
  expect(stopped.currentA).toBeCloseTo(0.4);
  expect(spin(100).motorTurns).toBeCloseTo(stopped.motorTurns);
  physics.loadMNm = 5.5;
  for (const { target } of data.netLabels) if (target.instanceId === 'M') target.pinId = target.pinId === 'pos' ? 'neg' : 'pos';
  await world.configure(data, builtins);
  const reversed = spin(500);
  expect(reversed.motorRpm).toBeCloseTo(-1500, -1);
  expect(reversed.motorTurns).toBeLessThan(stopped.motorTurns);
  expect(reversed.motion.joints[0].stalled).toBe(false);
  data.netLabels = [];
  physics.loadMNm = 0;
  await world.configure(data, builtins);
  const coast = spin(80);
  expect(coast.motion.joints[0].torqueMNm).toBe(0);
  expect(coast.motorRpm).toBeGreaterThan(reversed.motorRpm);
  expect(coast.motorRpm).toBeLessThan(-1000);
  expect(spin(900).motorRpm).toBe(0);
});

it('averages sub-millisecond drive pulses instead of sampling just their low edge', async ({ onTestFinished }) => {
  const data = wired([['B', 'battery', { voltageV: 6 }], ['M', 'dc-motor', { physics: { enabled: true, friction: 0 } }]],
    ['B.pos M.pos', 'B.neg M.neg']);
  data.instances[1].position.x = 80;
  const world = await MechanicalWorld.create();
  onTestFinished(() => world.free());
  await world.configure(data, builtins);
  const high = solveCircuitDC(data, builtins);
  const low = solveCircuitDC({ ...data, netLabels: [] }, builtins);
  for (let i = 0; i < 250; i++) {
    world.advance(high, 0.5);
    world.advance(low, 1.5);
  }
  world.publish(low);
  expect(low.components.M.motorRpm).toBeCloseTo(750, -1);
});

it('integrates the Uno PWM waveform through the H-bridge while retaining its measured duty', async ({ onTestFinished }) => {
  const data = wired([['U', 'arduino-uno'], ['B', 'battery', { voltageV: 6 }], ['H', 'motor-driver'],
    ['M', 'dc-motor', { physics: { enabled: true, friction: 0 } }]], [
    'B.pos H.vm', 'B.neg U.gnd1 H.gnd H.in2', 'U.5v H.in1', 'U.d9 H.en', 'H.out1 M.pos', 'H.out2 M.neg',
  ]);
  data.instances.forEach((part, i) => { part.position.x = 80 * i; });
  const engine = new CircuitEngine();
  onTestFinished(() => engine.releaseMechanics());
  engine.load('U', STAGE3_DEMO_HEX);
  const start = await engine.configureRun(data, builtins);
  expect(start.result.components.M.motorRpm).toBe(0);
  const low = engine.advance(200).frame;
  expect(low.snapshots.U.pins.d9.duty).toBeCloseTo(0.1, 1);
  expect(low.result.components.M.motorRpm).toBeGreaterThan(245);
  expect(low.result.components.M.motorRpm).toBeLessThan(340);
  engine.advance(100);
  const half = engine.advance(165).frame;
  expect(half.snapshots.U.pins.d9.duty).toBeCloseTo(0.5, 1);
  expect(half.result.components.M.motorRpm).toBeGreaterThan(1320);
  expect(half.result.components.M.motorRpm).toBeLessThan(1550);
  expect(half.result.components.M.motorTurns).toBeGreaterThan(low.result.components.M.motorTurns);
  expect(half.result.timeMs).toBeCloseTo(half.snapshots.U.simTimeMs, 7);
});

it('follows real Uno commands, keeps the pose through debugger steps and edits, then restores ideal mode', async ({ onTestFinished }) => {
  const { circuit, library, finger, assets } = await fingerProject();
  const engine = new CircuitEngine();
  onTestFinished(() => engine.releaseMechanics());
  const uno = circuit.instances.find((i) => i.id === 'uno');
  engine.load('uno', uno.properties.firmwareHex, { sites: [], globals: [] });
  const model = library[finger.componentId].model3D;
  const models = new Map([[finger.componentId, assets[model.assetId].data]]);
  finger.properties = { physics: { enabled: true } };
  const fresh = await engine.configureRun(circuit, library, models);
  expect(fresh.result.components.finger.motion.joints[0].angleDeg).toBe(0);
  const entry = engine.advance(50);
  expect(entry.paused.reason).toBe('entry');
  expect(entry.frame.result.timeMs).toBe(entry.paused.cycles / 16_000);
  const debug = engine.target.debugger;
  debug.resume('continue');
  engine.advance(80);
  engine.runners.get('uno').queueSerialRx('1');
  const { snapshots, result } = engine.advance(80).frame;
  expect(result.timeMs).toBeCloseTo(snapshots.uno.simTimeMs, 7);
  expect(snapshots.uno.pins.d9.mode).toBe('pwm');
  expect(result.components.finger.servoJoints[0].angleDeg).toBe(45);
  const pose = result.components.finger.motion.joints[0].angleDeg;
  expect(pose).toBeGreaterThan(1);
  expect(pose).toBeLessThan(40);
  debug.resume('instruction');
  const { frame, paused } = engine.advance(250);
  expect(paused.reason).toBe('step');
  expect(frame.result.timeMs).toBeCloseTo(paused.cycles / 16_000, 7);
  expect(frame.result.components.finger.motion.joints[0].angleDeg).toBeCloseTo(pose);
  finger.properties.physics.friction = 1;
  const edited = await engine.configureRun(structuredClone(circuit), structuredClone(library));
  expect(edited.result.timeMs).toBe(frame.result.timeMs);
  expect(edited.result.components.finger.motion.joints[0].angleDeg).toBeCloseTo(pose);
  finger.properties.physics.enabled = false;
  const ideal = await engine.configureRun(circuit, library);
  expect(ideal.result.components.finger.motion).toBeUndefined();
  expect(ideal.result.components.finger.servoJoints[0].angleDeg).toBe(45);
  finger.properties.physics.enabled = true;
  const enabled = await engine.configureRun(circuit, library, models);
  expect(enabled.result.components.finger.motion.joints[0].angleDeg).toBe(0);
  debug.resume('continue');
  expect(engine.advance(0.25).frame.result.components.finger.motion.joints[0].angleDeg).toBe(0);
  expect(engine.advance(12).frame.result.components.finger.motion.joints[0].angleDeg).toBeGreaterThan(0);
});

it('sends one GLB per active rig revision and keeps independent poses for instances sharing it', async ({ onTestFinished }) => {
  const { circuit, library, finger, assets } = await fingerProject();
  const client = new AvrWorkerClient({ onError: (message) => { throw new Error(message); } });
  const engine = new CircuitEngine();
  onTestFinished(() => engine.releaseMechanics());
  let packet;
  client.send = (cmd) => { packet = structuredClone(cmd); };
  const sync = async () => {
    client.configure(circuit, library, assets, 1);
    return engine.configureRun(packet.circuit, packet.library, packet.models);
  };
  await sync();
  expect(packet.models).toBeUndefined();
  expect(packet.circuit.instances.find((i) => i.id === 'uno').properties.firmwareHex).toBeUndefined();
  finger.properties = { physics: { enabled: true, stringEnabled: true } };
  const second = structuredClone(finger);
  second.id = 'other';
  second.position.y = 200;
  second.properties.physics.stringLengthMm = 10;
  circuit.instances.push(second);
  const first = await sync();
  expect(packet.models.size).toBe(1);
  expect(first.result.components.other.motion.string.tensionN).toBeGreaterThan(0);
  expect(first.result.components.finger.motion.string.tensionN).toBe(0);
  finger.properties.physics.enabled = false;
  const edited = await sync();
  expect(packet.models).toBeUndefined();
  expect(edited.result.components.finger.motion).toBeUndefined();
  expect(edited.result.components.other.motion.string.tensionN).toBeGreaterThan(0);
  const asset = assets[library[finger.componentId].model3D.assetId];
  asset.data = asset.data.slice();
  await sync();
  expect(packet.models.size).toBe(1);
  second.properties.physics.enabled = false;
  await sync();
  expect(packet.models).toBeUndefined();
  second.properties.physics.enabled = true;
  await sync();
  expect(packet.models.size).toBe(1);
});
