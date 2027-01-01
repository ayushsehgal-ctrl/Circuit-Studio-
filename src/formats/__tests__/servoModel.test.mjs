import { readFile } from 'node:fs/promises';
import { Vector3 } from 'three';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { bindServoRig, disposeObject3D, parseModelFromBytes } from '../../utils/modelLoader';
import { importServoModel } from '../servoModel';
import { exportComponentToCsc, importComponentFromCsc } from '../csc';
import { exportProjectToCsp, importProjectFromCsp } from '../csp';

const sample = (name, encoding) => readFile(new URL(`../../../samples/ServoFinger/${name}`, import.meta.url), encoding);
const data = new Uint8Array(await sample('model.glb'));
const definition = JSON.parse(await sample('component.json', 'utf8'));
const rig = definition.model3D.servoRig;
let model;
beforeAll(async () => { model = await parseModelFromBytes('glb', data); });
afterAll(() => disposeObject3D(model.object));

it('keeps the authored pads, dimensions and transforms through direct import, .csc and .csp', async () => {
  const svg = await sample('symbol.svg', 'utf8');
  const authored = structuredClone(definition);
  authored.model3D.rotation.y = -90;
  authored.model3D.offset.z = 3.25;
  const { component } = importServoModel(model, 'fallback', JSON.stringify(authored), svg);
  expect(component.id).not.toBe(authored.id);
  expect(component.model3D.assetId).not.toBe(authored.model3D.assetId);
  const asset = { id: component.model3D.assetId, fileName: 'model.glb', mimeType: 'model/gltf-binary', data };
  const saved = await importComponentFromCsc(await exportComponentToCsc(component, asset));
  const project = await importProjectFromCsp(await exportProjectToCsp({
    projectName: 'Rig round trip', library: { [component.id]: saved.component }, assets: { [asset.id]: saved.asset },
    circuit: { instances: [{ id: 'm', label: 'M', componentId: component.id, position: { x: 0, y: 0, z: 0 }, rotationDeg: 0 }], wires: [] },
  }));
  expect(project.components[0]).toMatchObject({
    name: authored.name, category: authored.category, dimensions: authored.dimensions, pins: authored.pins,
    electricalLimits: authored.electricalLimits, symbol2D: { svgContent: svg.trim() },
    model3D: { servoRig: rig, scale: 1000, rotation: authored.model3D.rotation, offset: authored.model3D.offset, assetId: asset.id },
  });
  expect(project.assets[0].data).toEqual(data);
});

it('builds one connector per independent signal and isolates preview motion from the original model', () => {
  const shared = structuredClone(rig);
  shared.joints[2].servoPin = 's1';
  const load = () => importServoModel(model, 'Test finger', JSON.stringify(shared));
  const { component, preview, applyPose } = load();
  expect(component.pins.map(({ id, type }) => [id, type])).toEqual([
    ['s1', 'pwm'], ['s2', 'pwm'], ['gnd', 'ground'], ['vcc', 'power'],
  ]);
  expect(component.dimensions.width).toBeCloseTo(134, 0);
  expect(component.symbol2D.svgContent).toContain('Test finger');
  const position = (obj) => obj.getObjectByName('Contact').getWorldPosition(new Vector3());
  const rest = position(model.object);
  applyPose([{ angleDeg: 75 }, { angleDeg: 100 }, { angleDeg: 60 }]);
  expect(position(preview)).not.toEqual(rest);
  expect(position(load().preview)).toEqual(rest);
  applyPose();
  expect(position(preview)).toEqual(rest);
});

it('rejects invalid joint files, mismatched meshes and ambiguous hinge names before placement', () => {
  const load = (raw, svg) => importServoModel(model, 'Finger', JSON.stringify(raw), svg);
  expect(() => importServoModel(model, 'Finger', '{')).toThrow(/Invalid joint JSON/);
  expect(() => importServoModel({ ...model, format: 'stl' }, 'Finger', '{}')).toThrow(/\.glb/);
  expect(() => load({ ...rig, powerPin: 's1' })).toThrow(/unique pin/);
  expect(() => load({ ...rig, joints: [{ ...rig.joints[0], node: 'Absent' }] })).toThrow(/Absent/);
  expect(() => load({ ...rig, joints: [{ ...rig.joints[0], minDeg: 100 }] })).toThrow(/lower stop/);
  expect(() => load({ ...definition, pins: definition.pins.slice(1) })).toThrow(/s3/);
  expect(() => load(rig, '<svg><script/></svg>')).toThrow(/Unsafe/);
  const duplicate = model.object.clone(true);
  duplicate.getObjectByName('Middle').userData.name = 'Knuckle'; // GLTFLoader renames collisions internally.
  expect(() => bindServoRig(duplicate, rig)).toThrow(/Multiple GLB nodes.*Knuckle/);
});
