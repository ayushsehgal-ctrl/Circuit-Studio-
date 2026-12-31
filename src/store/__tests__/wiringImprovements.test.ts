import { beforeEach, describe, expect, it } from 'vitest';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { createMemoryPersistence } from '../../storage/persistence';
import type { CircuitData } from '../../types/circuit';
import { formatWireEndpoints, getWireDisplayLabel } from '../../utils/wiringRules';
import { setPersistenceBackend, useCircuitStore } from '../useCircuitStore';

describe('Wire numbering, insert-in-wire, direction swap, and wire-end reconnection', () => {
  beforeEach(() => {
    setPersistenceBackend(createMemoryPersistence());
    useCircuitStore.getState().restoreBuiltinLibrary();
    useCircuitStore.getState().newProject();
  });

  it('assigns stable wire numbers (W1, W2, ...) that survive deletes and undo/redo', () => {
    const uno = useCircuitStore.getState().addInstance('builtin-arduino-uno', { x: 0, y: 0, z: 0 })!;
    const r1 = useCircuitStore.getState().addInstance('builtin-resistor', { x: 50, y: -10, z: 0 })!;
    const led = useCircuitStore.getState().addInstance('builtin-led', { x: 80, y: 0, z: 0 })!;

    const w1 = useCircuitStore.getState().addWire(
      { instanceId: uno.id, pinId: 'd13' },
      { instanceId: r1.id, pinId: 'p1' }
    )!;
    const w2 = useCircuitStore.getState().addWire(
      { instanceId: r1.id, pinId: 'p2' },
      { instanceId: led.id, pinId: 'anode' }
    )!;

    expect(w1.label).toBe('W1');
    expect(w2.label).toBe('W2');

    // Deleting W1 must NOT renumber W2, and the next wire must be W3
    useCircuitStore.getState().deleteWire(w1.id);
    expect(useCircuitStore.getState().circuit.wires.map((w) => w.label)).toEqual(['W2']);

    const w3 = useCircuitStore.getState().addWire(
      { instanceId: led.id, pinId: 'cathode' },
      { instanceId: uno.id, pinId: 'gnd1' }
    )!;
    expect(w3.label).toBe('W3');
    expect(useCircuitStore.getState().circuit.wires.map((w) => w.label)).toEqual(['W2', 'W3']);

    // Undo adding W3, undo deleting W1 -> W1 and W2 are back with original labels
    useCircuitStore.getState().undo();
    useCircuitStore.getState().undo();
    expect(useCircuitStore.getState().circuit.wires.map((w) => w.label)).toEqual(['W1', 'W2']);

    // Redo deleting W1 and adding W3
    useCircuitStore.getState().redo();
    useCircuitStore.getState().redo();
    expect(useCircuitStore.getState().circuit.wires.map((w) => w.label)).toEqual(['W2', 'W3']);
  });

  it('keeps .csp files backward-compatible when wire labels are absent and preserves them on round-trip', async () => {
    const legacyCircuit: CircuitData = {
      instances: [
        {
          id: 'inst-uno',
          componentId: 'builtin-arduino-uno',
          label: 'U1',
          position: { x: 0, y: 0, z: 0 },
          rotationDeg: 0,
        },
        {
          id: 'inst-led',
          componentId: 'builtin-led',
          label: 'D1',
          position: { x: 50, y: 0, z: 0 },
          rotationDeg: 0,
        },
      ],
      wires: [
        {
          id: 'legacy-wire-a',
          from: { instanceId: 'inst-uno', pinId: 'd13' },
          to: { instanceId: 'inst-led', pinId: 'anode' },
          color: '#3b82f6',
        },
        {
          id: 'legacy-wire-b',
          from: { instanceId: 'inst-led', pinId: 'cathode' },
          to: { instanceId: 'inst-uno', pinId: 'gnd1' },
          color: '#6b7280',
        },
      ],
    };

    const bytes = await exportProjectToCsp({
      projectName: 'Legacy No Wire Labels',
      circuit: legacyCircuit,
      library: useCircuitStore.getState().library,
      assets: {},
    });

    const imported = await importProjectFromCsp(bytes);
    useCircuitStore.getState().loadProject({
      projectName: imported.manifest.name,
      createdAt: imported.manifest.createdAt,
      circuit: imported.circuit,
      components: imported.components,
      assets: imported.assets,
    });

    const loaded = useCircuitStore.getState().circuit;
    expect(loaded.wires.map((w) => w.label)).toEqual(['W1', 'W2']);
    expect(loaded.nextWireNumber).toBe(3);

    // Delete W1, save again, reload -> W2 must stay W2 and nextWireNumber stays 3
    useCircuitStore.getState().deleteWire('legacy-wire-a');
    const savedAgain = await exportProjectToCsp({
      projectName: 'Round Trip Labels',
      circuit: useCircuitStore.getState().circuit,
      library: useCircuitStore.getState().library,
      assets: {},
    });
    const reimported = await importProjectFromCsp(savedAgain);
    useCircuitStore.getState().loadProject({
      projectName: reimported.manifest.name,
      createdAt: reimported.manifest.createdAt,
      circuit: reimported.circuit,
      components: reimported.components,
      assets: reimported.assets,
    });
    expect(useCircuitStore.getState().circuit.wires.map((w) => w.label)).toEqual(['W2']);
    expect(useCircuitStore.getState().circuit.nextWireNumber).toBe(3);
  });

  it('inserts a two-pin part into a wire, supports swapping direction, and supports undo/redo', () => {
    useCircuitStore.getState().loadStarterDemo();
    // Starter demo has W1: U1 D13 -> D1 anode, W2: D1 cathode -> U1 GND
    const res = useCircuitStore.getState().addInstance('builtin-resistor', { x: 25, y: -15, z: 0 })!;
    const w1Id = useCircuitStore.getState().circuit.wires[0].id;

    const inserted = useCircuitStore.getState().insertPartInWire(res.id, w1Id, false);
    expect(inserted).not.toBeNull();

    let state = useCircuitStore.getState();
    expect(state.circuit.wires).toHaveLength(3);
    expect(getWireDisplayLabel(inserted!.firstWire)).toBe('W1');
    expect(getWireDisplayLabel(inserted!.secondWire)).toBe('W3');
    expect(formatWireEndpoints(inserted!.firstWire, state.circuit, state.library)).toBe(
      'U1 D13 → R1 Lead 1'
    );
    expect(formatWireEndpoints(inserted!.secondWire, state.circuit, state.library)).toBe(
      'R1 Lead 2 → D1 anode'
    );

    // Swap direction on R1 -> U1 D13 -> R1 Lead 2 and R1 Lead 1 -> D1 anode
    const swapped = useCircuitStore.getState().swapPartWireDirection(res.id);
    expect(swapped).toBe(true);
    state = useCircuitStore.getState();
    const firstAfterSwap = state.circuit.wires.find((w) => w.label === 'W1')!;
    const secondAfterSwap = state.circuit.wires.find((w) => w.label === 'W3')!;
    expect(formatWireEndpoints(firstAfterSwap, state.circuit, state.library)).toBe(
      'U1 D13 → R1 Lead 2'
    );
    expect(formatWireEndpoints(secondAfterSwap, state.circuit, state.library)).toBe(
      'R1 Lead 1 → D1 anode'
    );

    // Undo swap -> back to R1 Lead 1 then R1 Lead 2
    useCircuitStore.getState().undo();
    state = useCircuitStore.getState();
    expect(
      formatWireEndpoints(state.circuit.wires.find((w) => w.label === 'W1')!, state.circuit, state.library)
    ).toBe('U1 D13 → R1 Lead 1');

    // Undo insert -> back to single W1: U1 D13 -> D1 anode
    useCircuitStore.getState().undo();
    state = useCircuitStore.getState();
    expect(state.circuit.wires).toHaveLength(2);
    expect(
      formatWireEndpoints(state.circuit.wires[0], state.circuit, state.library)
    ).toBe('U1 D13 → D1 anode');

    // Redo insert + swap
    useCircuitStore.getState().redo();
    useCircuitStore.getState().redo();
    state = useCircuitStore.getState();
    expect(state.circuit.wires).toHaveLength(3);
    expect(
      formatWireEndpoints(state.circuit.wires.find((w) => w.label === 'W1')!, state.circuit, state.library)
    ).toBe('U1 D13 → R1 Lead 2');
  });

  it('rejects inserting non-two-pin parts or violating pin limits when inserting in a wire', () => {
    useCircuitStore.getState().loadStarterDemo();
    const unoId = useCircuitStore.getState().circuit.instances[0].id;
    const w1Id = useCircuitStore.getState().circuit.wires[0].id;

    // Arduino Uno has 31 pins -> cannot insert in wire
    expect(useCircuitStore.getState().insertPartInWire(unoId, w1Id)).toBeNull();
    expect(useCircuitStore.getState().status?.type).toBe('warning');

    // LED D1 is already connected to W1 -> cannot insert into its own wire
    const ledId = useCircuitStore.getState().circuit.instances[1].id;
    expect(useCircuitStore.getState().insertPartInWire(ledId, w1Id)).toBeNull();

    // Fill resistor p1 to its 4-wire limit -> inserting R1 into W1 must be blocked
    const r1 = useCircuitStore.getState().addInstance('builtin-resistor', { x: 25, y: 20, z: 0 })!;
    const helpers = Array.from({ length: 4 }, (_, idx) =>
      useCircuitStore.getState().addInstance('builtin-resistor', { x: 60, y: 20 + idx * 10, z: 0 })!
    );
    for (const h of helpers) {
      expect(
        useCircuitStore.getState().addWire(
          { instanceId: r1.id, pinId: 'p1' },
          { instanceId: h.id, pinId: 'p1' }
        )
      ).not.toBeNull();
    }

    const blocked = useCircuitStore.getState().insertPartInWire(r1.id, w1Id, false);
    expect(blocked).toBeNull();
    expect(useCircuitStore.getState().status?.type).toBe('warning');
    expect(useCircuitStore.getState().status?.text).toContain('4 wires max');
  });

  it('reconnects a wire end to a valid pin, obeys pin limits, keeps wire number, and supports undo/redo', () => {
    useCircuitStore.getState().loadStarterDemo();
    const unoId = useCircuitStore.getState().circuit.instances[0].id;
    const ledId = useCircuitStore.getState().circuit.instances[1].id;
    const w1Id = useCircuitStore.getState().circuit.wires[0].id;

    // Move W1 `from` end from U1 D13 to U1 D12
    const ok = useCircuitStore
      .getState()
      .reconnectWireEnd(w1Id, 'from', { instanceId: unoId, pinId: 'd12' });
    expect(ok).toBe(true);

    let state = useCircuitStore.getState();
    const w1 = state.circuit.wires.find((w) => w.id === w1Id)!;
    expect(w1.label).toBe('W1');
    expect(formatWireEndpoints(w1, state.circuit, state.library)).toBe('U1 D12 → D1 anode');

    // Cannot move W1 `from` end onto U1 GND (gnd1 already has W2 -> Arduino 1-wire limit)
    const blockedLimit = useCircuitStore
      .getState()
      .reconnectWireEnd(w1Id, 'from', { instanceId: unoId, pinId: 'gnd1' });
    expect(blockedLimit).toBe(false);
    expect(useCircuitStore.getState().status?.type).toBe('warning');
    expect(useCircuitStore.getState().status?.text).toContain('1 wire max');

    // Cannot move W1 `from` end onto D1 anode (self-wire)
    const blockedSelf = useCircuitStore
      .getState()
      .reconnectWireEnd(w1Id, 'from', { instanceId: ledId, pinId: 'anode' });
    expect(blockedSelf).toBe(false);
    expect(useCircuitStore.getState().status?.text).toContain('itself');

    // Undo reconnect -> back to U1 D13 -> D1 anode
    useCircuitStore.getState().undo();
    state = useCircuitStore.getState();
    expect(
      formatWireEndpoints(state.circuit.wires.find((w) => w.id === w1Id)!, state.circuit, state.library)
    ).toBe('U1 D13 → D1 anode');

    // Redo reconnect -> back to U1 D12 -> D1 anode
    useCircuitStore.getState().redo();
    state = useCircuitStore.getState();
    expect(
      formatWireEndpoints(state.circuit.wires.find((w) => w.id === w1Id)!, state.circuit, state.library)
    ).toBe('U1 D12 → D1 anode');
  });
});
