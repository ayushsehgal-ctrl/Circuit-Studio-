import { beforeEach, describe, expect, it } from 'vitest';
import { setPersistenceBackend, useCircuitStore } from '../useCircuitStore';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { createMemoryPersistence } from '../../storage/persistence';
import type { AssetBinary, ComponentDefinition } from '../../types/circuit';
import { getPinWorld2D, getPinWorld3D } from '../../utils/geometry';

describe('Shared 2D/3D circuit store', () => {
  beforeEach(() => {
    setPersistenceBackend(createMemoryPersistence());
    useCircuitStore.getState().restoreBuiltinLibrary();
    useCircuitStore.getState().newProject();
  });

  it('adds, moves, rotates, wires, and deletes components in a single shared model', () => {
    const store = useCircuitStore.getState();

    const uno = store.addInstance('builtin-arduino-uno', { x: 0, y: 0, z: 0 });
    const led = store.addInstance('builtin-led', { x: 50, y: 0, z: 0 });
    expect(uno).not.toBeNull();
    expect(led).not.toBeNull();

    // Move and rotate
    useCircuitStore.getState().moveInstance(led!.id, { x: 60, y: 10 });
    useCircuitStore.getState().rotateInstance(led!.id, 90);

    const updatedLed = useCircuitStore
      .getState()
      .circuit.instances.find((i) => i.id === led!.id)!;
    expect(updatedLed.position.x).toBe(60);
    expect(updatedLed.position.y).toBe(10);
    expect(updatedLed.rotationDeg).toBe(90);

    // Wire via pin clicks (same path used by 2D and 3D views)
    useCircuitStore
      .getState()
      .handlePinClick({ instanceId: uno!.id, pinId: 'd13' });
    useCircuitStore
      .getState()
      .handlePinClick({ instanceId: led!.id, pinId: 'anode' });
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(1);

    // Deleting a component removes attached wires
    useCircuitStore.getState().deleteInstance(led!.id);
    expect(useCircuitStore.getState().circuit.instances).toHaveLength(1);
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(0);
  });

  it('keeps 2D and 3D pin world coordinates aligned across rotations', () => {
    const uno = useCircuitStore
      .getState()
      .addInstance('builtin-arduino-uno', { x: 10, y: 20, z: 0 })!;
    useCircuitStore.getState().setInstanceRotation(uno.id, 90);

    const inst = useCircuitStore
      .getState()
      .circuit.instances.find((i) => i.id === uno.id)!;
    const def = useCircuitStore.getState().library[uno.componentId];
    const pin = def.pins.find((p) => p.id === 'd13')!;

    const p2 = getPinWorld2D(inst, pin);
    const p3 = getPinWorld3D(inst, pin);

    // 2D (x, y) must match 3D ground-plane (x, z)
    expect(p2.x).toBeCloseTo(p3.x, 5);
    expect(p2.y).toBeCloseTo(p3.z, 5);
  });

  it('restores a saved .csp project even after clearing the entire library', async () => {
    const store = useCircuitStore.getState();
    const uno = store.addInstance('builtin-arduino-uno', { x: -10, y: 5, z: 0 })!;
    const res = store.addInstance('builtin-resistor', { x: 35, y: 5, z: 0 })!;
    store.addWire(
      { instanceId: uno.id, pinId: 'd13' },
      { instanceId: res.id, pinId: 'p1' },
      '#f59e0b'
    );

    const snap = useCircuitStore.getState();
    const bytes = await exportProjectToCsp({
      projectName: 'Empty Library Recovery',
      circuit: snap.circuit,
      library: snap.library,
      assets: snap.assets,
    });

    // Wipe everything (empty library + blank circuit)
    useCircuitStore.getState().clearLibrary();
    useCircuitStore.getState().newProject();
    expect(Object.keys(useCircuitStore.getState().library)).toHaveLength(0);
    expect(useCircuitStore.getState().circuit.instances).toHaveLength(0);

    // Reload from .csp
    const imported = await importProjectFromCsp(bytes);
    useCircuitStore.getState().loadProject({
      projectName: imported.manifest.name,
      createdAt: imported.manifest.createdAt,
      circuit: imported.circuit,
      components: imported.components,
      assets: imported.assets,
      replaceLibrary: true,
    });

    const after = useCircuitStore.getState();
    expect(after.projectName).toBe('Empty Library Recovery');
    expect(after.circuit.instances).toHaveLength(2);
    expect(after.circuit.wires).toHaveLength(1);
    expect(after.library['builtin-arduino-uno']).toBeDefined();
    expect(after.library['builtin-resistor']).toBeDefined();
  });

  it('supports undo and redo for add, move (including drag transactions), rotate, wire, and delete', () => {
    const uno = useCircuitStore.getState().addInstance('builtin-arduino-uno', { x: 0, y: 0, z: 0 })!;
    const led = useCircuitStore.getState().addInstance('builtin-led', { x: 40, y: 0, z: 0 })!;

    // Drag transaction collapses multiple move steps into a single undo entry
    useCircuitStore.getState().beginTransaction();
    useCircuitStore.getState().moveInstance(led.id, { x: 45, y: 5 }, true, false);
    useCircuitStore.getState().moveInstance(led.id, { x: 60, y: 15 }, true, false);
    useCircuitStore.getState().commitTransaction();

    // Rotate
    useCircuitStore.getState().rotateInstance(led.id, 90);

    // Wire
    useCircuitStore.getState().addWire(
      { instanceId: uno.id, pinId: 'd13' },
      { instanceId: led.id, pinId: 'anode' },
      '#ef4444'
    );

    // Delete
    useCircuitStore.getState().deleteInstance(led.id);
    expect(useCircuitStore.getState().circuit.instances).toHaveLength(1);
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(0);

    // Undo delete -> restores LED and its wire
    useCircuitStore.getState().undo();
    expect(useCircuitStore.getState().circuit.instances).toHaveLength(2);
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(1);

    // Undo wire
    useCircuitStore.getState().undo();
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(0);

    // Undo rotate
    useCircuitStore.getState().undo();
    expect(
      useCircuitStore.getState().circuit.instances.find((i) => i.id === led.id)!.rotationDeg
    ).toBe(0);

    // Undo drag transaction in a single step -> back to (40, 0)
    useCircuitStore.getState().undo();
    const afterUndoMove = useCircuitStore
      .getState()
      .circuit.instances.find((i) => i.id === led.id)!;
    expect(afterUndoMove.position.x).toBe(40);
    expect(afterUndoMove.position.y).toBe(0);

    // Redo move + rotate + wire
    useCircuitStore.getState().redo();
    useCircuitStore.getState().redo();
    useCircuitStore.getState().redo();
    const redoneLed = useCircuitStore
      .getState()
      .circuit.instances.find((i) => i.id === led.id)!;
    expect(redoneLed.position.x).toBe(60);
    expect(redoneLed.rotationDeg).toBe(90);
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(1);
  });

  it('persists custom components and autosaved projects across simulated reloads', async () => {
    const backend = createMemoryPersistence();
    setPersistenceBackend(backend);

    const customAsset: AssetBinary = {
      id: 'asset-persisted-1',
      fileName: 'part.obj',
      mimeType: 'text/plain',
      data: new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'),
    };
    const customDef: ComponentDefinition = {
      schemaVersion: '1.0.0',
      id: 'custom-persisted-1',
      name: 'Persisted Relay',
      category: 'custom',
      dimensions: { width: 18, height: 12, depth: 14 },
      electricalLimits: { maxVoltageV: 5 },
      pins: [
        {
          id: 'p1',
          name: 'IN',
          type: 'digital',
          position2D: { x: -6, y: 0 },
          position3D: { x: -6, y: 2, z: 0 },
        },
      ],
      symbol2D: {
        kind: 'svg',
        fileName: 'symbol.svg',
        svgContent: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-9 -7 18 14"><rect x="-8" y="-6" width="16" height="12"/></svg>',
      },
      model3D: {
        kind: 'mesh',
        format: 'obj',
        fileName: 'model.obj',
        assetId: customAsset.id,
        scale: 1,
        rotation: { x: 0, y: 0, z: 0 },
        offset: { x: 0, y: 0, z: 0 },
      },
      isBuiltin: false,
    };

    // Register custom part, place it, rename project, and autosave
    useCircuitStore.getState().registerComponent(customDef, customAsset);
    useCircuitStore.getState().setProjectName('Autosaved Relay Circuit');
    useCircuitStore.getState().addInstance(customDef.id, { x: 15, y: -10, z: 0 });
    await useCircuitStore.getState().saveAutosaveNow();

    // Simulate a full page reload: clear runtime library & project state, then hydrate
    useCircuitStore.getState().clearLibrary();
    useCircuitStore.getState().restoreBuiltinLibrary();
    useCircuitStore.getState().newProject();
    expect(useCircuitStore.getState().library[customDef.id]).toBeUndefined();

    await useCircuitStore.getState().hydrateFromStorage();
    expect(useCircuitStore.getState().library[customDef.id]).toBeDefined();
    expect(useCircuitStore.getState().assets[customAsset.id]).toBeDefined();
    expect(useCircuitStore.getState().pendingAutosave?.projectName).toBe(
      'Autosaved Relay Circuit'
    );

    // Accept restore prompt
    await useCircuitStore.getState().restoreAutosave();
    expect(useCircuitStore.getState().projectName).toBe('Autosaved Relay Circuit');
    expect(useCircuitStore.getState().circuit.instances).toHaveLength(1);
    expect(useCircuitStore.getState().pendingAutosave).toBeNull();
  });
});
