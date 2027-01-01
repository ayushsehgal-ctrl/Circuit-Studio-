import { beforeEach, describe, expect, it } from 'vitest';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { buildNetlist } from '../../simulation/netlist';
import { createMemoryPersistence } from '../../storage/persistence';
import type { AssetBinary, ComponentDefinition } from '../../types/circuit';
import { getPersistenceBackend, setPersistenceBackend, useCircuitStore } from '../useCircuitStore';

const state = useCircuitStore.getState;
const pin = (instanceId: string, pinId: string) => ({ instanceId, pinId });

describe('Reusable circuit blocks', () => {
  beforeEach(async () => {
    setPersistenceBackend(createMemoryPersistence());
    state().clearLibrary();
    state().restoreBuiltinLibrary();
    state().newProject();
    await state().hydrateFromStorage();
  });

  it('saves only the selection, survives a restart and inserts independent editable groups', async () => {
    state().loadStarterDemo();
    const { instances: [uno, led] } = state().circuit;
    state().updateArduinoSketch(uno.id, { sketchFiles: [{ name: 'pins.h', text: '#define LED 13' }] });
    state().addInstance('builtin-resistor');
    state().updateBus(null, { name: 'DIG', width: 16 });
    state().setNetLabel({ wireId: 'wire-1' }, 'DIG[13]');
    state().selectItems([uno.id, led.id]);
    const before = state().editRevision;
    await state().saveBlock(' Blink ');
    expect(state().editRevision).toBe(before);
    await expect(state().saveBlock('blink')).rejects.toThrow(/already in use/);
    state().newProject();
    state().clearLibrary();
    useCircuitStore.setState({ blocks: [] });
    await state().hydrateFromStorage();
    expect(state().blocks).toEqual([{ id: 'blink', name: 'Blink', parts: 2, wires: 2 }]);
    await state().insertBlock('blink');
    await state().insertBlock('blink');
    const { circuit, library } = state();
    const [a, b, c, d] = circuit.instances;
    expect(a.groupId).toBeTruthy();
    expect(a.groupId).toBe(b.groupId);
    expect(c.groupId).toBe(d.groupId);
    expect(a.groupId).not.toBe(c.groupId);
    expect(state().selectedInstanceIds).toEqual([c.id, d.id]);
    expect(c.properties?.sketchFiles?.[0].text).toBe('#define LED 13');
    expect(circuit.wires.map((w) => w.label)).toEqual(['W1', 'W2', 'W3', 'W4']);
    expect(circuit.netLabels?.map((n) => n.name)).toEqual(['DIG[13]', 'DIG_2[13]']);
    const { root } = buildNetlist(circuit, library);
    expect(root(pin(c.id, 'd13'))).toBe(root(pin(d.id, 'anode')));
    expect(root(pin(c.id, 'd13'))).not.toBe(root(pin(a.id, 'd13')));
    expect(Object.keys(library)).toHaveLength(2);
    expect(state().simulationRunning).toBe(false);
    await state().deleteBlock('blink');
    expect(await getPersistenceBackend().getBlock('blink')).toBeUndefined();
    state().undo();
    expect(state().circuit.instances).toHaveLength(2);
    state().redo();
    expect((await importProjectFromCsp(await exportProjectToCsp(state()))).circuit).toEqual(circuit);
  });

  it('imports a project as a block and keeps conflicting local and bundled models intact', async () => {
    const model: AssetBinary = {
      id: 'shared', fileName: 'display.gltf', mimeType: 'model/gltf+json',
      data: new TextEncoder().encode('{"asset":{"version":"2.0"}}'),
      companionFiles: { 'geometry.bin': Uint8Array.of(1, 2, 3) },
    };
    const display: ComponentDefinition = {
      ...state().library['builtin-led'], id: 'display', name: 'Panel', category: 'custom', isBuiltin: false,
      symbol2D: { kind: 'svg', svgContent: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h3"/></svg>' },
      model3D: { kind: 'mesh', format: 'gltf', assetId: model.id, fileName: model.fileName,
        scale: 1, rotation: { x: 0, y: 0, z: 0 }, offset: { x: 0, y: 0, z: 0 } },
    };
    state().registerComponent(display, model);
    state().setProjectName('Signal panel');
    state().addInstance(display.id);
    const bytes = await exportProjectToCsp(state());
    state().newProject();
    state().registerComponent({ ...display, name: 'Local' }, { ...model, companionFiles: { 'geometry.bin': Uint8Array.of(9) } });
    state().addInstance(display.id);
    const session = state().projectSession;
    await state().saveBlock('', bytes);
    expect(state().projectSession).toBe(session);
    expect(state().circuit.instances).toHaveLength(1);
    await state().insertBlock('signal panel');
    const saved = await importProjectFromCsp(await exportProjectToCsp(state()));
    expect(saved.components.map((d) => d.name)).toEqual(['Local', 'Panel']);
    expect(saved.assets.map((a) => Array.from(a.companionFiles!['geometry.bin']))).toEqual([[9], [1, 2, 3]]);
    expect(saved.circuit.instances[0].componentId).toBe('display');
    expect(saved.circuit.instances[1].componentId).not.toBe('display');
  });

  it('rejects empty or corrupt blocks and drops a pending placement when the project changes', async () => {
    await expect(state().saveBlock('Empty')).rejects.toThrow(/Select/);
    await expect(state().saveBlock('Bad', Uint8Array.of(1, 2))).rejects.toThrow();
    expect(state().blocks).toHaveLength(0);
    state().addInstance('builtin-led');
    await state().saveBlock('light');
    const pending = state().insertBlock('light');
    state().newProject();
    await pending;
    expect(state().circuit.instances).toHaveLength(0);
    expect(state().past).toHaveLength(0);
  });
});
