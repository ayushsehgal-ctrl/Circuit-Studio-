import { beforeEach, describe, expect, it } from 'vitest';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { createMemoryPersistence } from '../../storage/persistence';
import type { CircuitData } from '../../types/circuit';
import {
  auditCircuitWiring,
  formatPinEndpoint,
  formatWireEndpoints,
} from '../../utils/wiringRules';
import { setPersistenceBackend, useCircuitStore } from '../useCircuitStore';

describe('Wiring limits and endpoint labels', () => {
  beforeEach(() => {
    setPersistenceBackend(createMemoryPersistence());
    useCircuitStore.getState().restoreBuiltinLibrary();
    useCircuitStore.getState().newProject();
  });

  it('blocks wires from a pin to itself via addWire and handlePinClick with a short message', () => {
    const res = useCircuitStore.getState().addInstance('builtin-resistor', { x: 0, y: 0, z: 0 })!;
    const pin = { instanceId: res.id, pinId: 'p1' };

    const viaAddWire = useCircuitStore.getState().addWire(pin, pin);
    expect(viaAddWire).toBeNull();
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(0);
    expect(useCircuitStore.getState().status?.type).toBe('warning');
    expect(useCircuitStore.getState().status?.text).toContain('itself');

    // Same rule through click-to-wire (used by 2D and 3D views)
    useCircuitStore.getState().handlePinClick(pin);
    useCircuitStore.getState().handlePinClick(pin);
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(0);
    expect(useCircuitStore.getState().pendingWireStart).toBeNull();
    expect(useCircuitStore.getState().status?.type).toBe('warning');
    expect(useCircuitStore.getState().status?.text).toContain('itself');
  });

  it('blocks duplicate wires between the same two pins in either direction', () => {
    const r1 = useCircuitStore.getState().addInstance('builtin-resistor', { x: 0, y: 0, z: 0 })!;
    const d1 = useCircuitStore.getState().addInstance('builtin-led', { x: 30, y: 0, z: 0 })!;

    const pA = { instanceId: r1.id, pinId: 'p2' };
    const pB = { instanceId: d1.id, pinId: 'anode' };

    const first = useCircuitStore.getState().addWire(pA, pB);
    expect(first).not.toBeNull();
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(1);

    // Same direction duplicate
    const dupForward = useCircuitStore.getState().addWire(pA, pB);
    expect(dupForward).toBeNull();
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(1);
    expect(useCircuitStore.getState().status?.type).toBe('warning');
    expect(useCircuitStore.getState().status?.text).toMatch(/already exists/i);

    // Reversed direction duplicate via handlePinClick
    useCircuitStore.getState().handlePinClick(pB);
    useCircuitStore.getState().handlePinClick(pA);
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(1);
    expect(useCircuitStore.getState().status?.type).toBe('warning');
    expect(useCircuitStore.getState().status?.text).toMatch(/already exists/i);
  });

  it('limits Arduino header pins to 1 wire (both as source and as target)', () => {
    const uno = useCircuitStore.getState().addInstance('builtin-arduino-uno', { x: 0, y: 0, z: 0 })!;
    const r1 = useCircuitStore.getState().addInstance('builtin-resistor', { x: 50, y: -10, z: 0 })!;
    const r2 = useCircuitStore.getState().addInstance('builtin-resistor', { x: 50, y: 10, z: 0 })!;

    const d13 = { instanceId: uno.id, pinId: 'd13' };
    const gnd = { instanceId: uno.id, pinId: 'gnd1' };

    // 1st wire on D13 succeeds
    expect(useCircuitStore.getState().addWire(d13, { instanceId: r1.id, pinId: 'p1' })).not.toBeNull();

    // 2nd wire starting from D13 is blocked
    const secondFromD13 = useCircuitStore
      .getState()
      .addWire(d13, { instanceId: r2.id, pinId: 'p1' });
    expect(secondFromD13).toBeNull();
    expect(useCircuitStore.getState().status?.type).toBe('warning');
    expect(useCircuitStore.getState().status?.text).toContain('U1 D13');
    expect(useCircuitStore.getState().status?.text).toContain('1 wire max');

    // 1st wire into GND succeeds, 2nd wire into GND (target side) is blocked
    expect(useCircuitStore.getState().addWire({ instanceId: r1.id, pinId: 'p2' }, gnd)).not.toBeNull();
    const secondToGnd = useCircuitStore
      .getState()
      .addWire({ instanceId: r2.id, pinId: 'p2' }, gnd);
    expect(secondToGnd).toBeNull();
    expect(useCircuitStore.getState().status?.type).toBe('warning');
    expect(useCircuitStore.getState().status?.text).toContain('U1 GND');
    expect(useCircuitStore.getState().status?.text).toContain('1 wire max');
  });

  it('allows up to 4 wires on non-Arduino component pins and blocks the 5th', () => {
    const bat = useCircuitStore.getState().addInstance('builtin-battery', { x: 0, y: 0, z: 0 })!;
    const resistors = Array.from({ length: 5 }, (_, idx) =>
      useCircuitStore.getState().addInstance('builtin-resistor', { x: 40, y: idx * 15, z: 0 })!
    );

    const batPos = { instanceId: bat.id, pinId: 'pos' };

    for (let i = 0; i < 4; i += 1) {
      const w = useCircuitStore
        .getState()
        .addWire(batPos, { instanceId: resistors[i].id, pinId: 'p1' });
      expect(w).not.toBeNull();
    }
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(4);

    // 5th wire from BAT1 + is blocked
    const fifth = useCircuitStore
      .getState()
      .addWire(batPos, { instanceId: resistors[4].id, pinId: 'p1' });
    expect(fifth).toBeNull();
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(4);
    expect(useCircuitStore.getState().status?.type).toBe('warning');
    expect(useCircuitStore.getState().status?.text).toContain('BAT1 +');
    expect(useCircuitStore.getState().status?.text).toContain('4 wires max');

    // Also blocked when the full pin is the target (`to`)
    const fifthReversed = useCircuitStore
      .getState()
      .addWire({ instanceId: resistors[4].id, pinId: 'p1' }, batPos);
    expect(fifthReversed).toBeNull();
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(4);
  });

  it('opens older over-limit .csp projects unchanged and warns without deleting wires', async () => {
    const legacyCircuit: CircuitData = {
      instances: [
        {
          id: 'inst-uno-old',
          componentId: 'builtin-arduino-uno',
          label: 'U1',
          position: { x: 0, y: 0, z: 0 },
          rotationDeg: 0,
        },
        {
          id: 'inst-led-a',
          componentId: 'builtin-led',
          label: 'D1',
          position: { x: 40, y: -10, z: 0 },
          rotationDeg: 0,
        },
        {
          id: 'inst-led-b',
          componentId: 'builtin-led',
          label: 'D2',
          position: { x: 40, y: 10, z: 0 },
          rotationDeg: 0,
        },
        {
          id: 'inst-led-c',
          componentId: 'builtin-led',
          label: 'D3',
          position: { x: 40, y: 30, z: 0 },
          rotationDeg: 0,
        },
      ],
      wires: [
        {
          id: 'legacy-w1',
          from: { instanceId: 'inst-led-a', pinId: 'cathode' },
          to: { instanceId: 'inst-uno-old', pinId: 'gnd1' },
          color: '#64748b',
        },
        {
          id: 'legacy-w2',
          from: { instanceId: 'inst-led-b', pinId: 'cathode' },
          to: { instanceId: 'inst-uno-old', pinId: 'gnd1' },
          color: '#64748b',
        },
      ],
    };

    const bytes = await exportProjectToCsp({
      projectName: 'Legacy Over-Limit Project',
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

    const after = useCircuitStore.getState();
    // Wires must be preserved unchanged
    expect(after.circuit.wires).toHaveLength(2);
    expect(after.circuit.wires.map((w) => w.id)).toEqual(['legacy-w1', 'legacy-w2']);
    // Warning status must be shown
    expect(after.status?.type).toBe('warning');
    expect(after.status?.text).toContain('U1 GND');
    expect(after.status?.text).toContain('2/1');

    // Adding a 3rd wire to the already-over-limit Arduino pin is still blocked
    const blocked = useCircuitStore.getState().addWire(
      { instanceId: 'inst-led-c', pinId: 'cathode' },
      { instanceId: 'inst-uno-old', pinId: 'gnd1' }
    );
    expect(blocked).toBeNull();
    expect(useCircuitStore.getState().circuit.wires).toHaveLength(2);
  });

  it('keeps the built-in starter demo within all wiring limits', () => {
    useCircuitStore.getState().loadStarterDemo();
    const state = useCircuitStore.getState();
    const audit = auditCircuitWiring(state.circuit, state.library);
    expect(audit.hasWarnings).toBe(false);
    expect(audit.overLimitPins).toHaveLength(0);
    expect(audit.duplicateWireIds).toHaveLength(0);
    expect(audit.selfWireIds).toHaveLength(0);
  });

  it('formats wire endpoints with human-readable names like "BAT1 − → D1 cathode"', () => {
    const bat = useCircuitStore.getState().addInstance('builtin-battery', { x: 0, y: 0, z: 0 })!;
    const led = useCircuitStore.getState().addInstance('builtin-led', { x: 40, y: 0, z: 0 })!;
    const uno = useCircuitStore.getState().addInstance('builtin-arduino-uno', { x: -60, y: 0, z: 0 })!;

    const wire = useCircuitStore.getState().addWire(
      { instanceId: bat.id, pinId: 'neg' },
      { instanceId: led.id, pinId: 'cathode' }
    )!;

    const state = useCircuitStore.getState();
    expect(formatWireEndpoints(wire, state.circuit, state.library)).toBe(
      'BAT1 − → D1 cathode'
    );
    expect(
      formatPinEndpoint({ instanceId: uno.id, pinId: 'd13' }, state.circuit, state.library)
    ).toBe('U1 D13');
    expect(
      formatPinEndpoint({ instanceId: led.id, pinId: 'anode' }, state.circuit, state.library)
    ).toBe('D1 anode');
  });
});
