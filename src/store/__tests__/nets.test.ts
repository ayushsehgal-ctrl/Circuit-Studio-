import { beforeEach, describe, expect, it } from 'vitest';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { CircuitDataSchema } from '../../schemas/validation';
import { solveCircuitDC } from '../../simulation/dcSolver';
import { buildNetlist } from '../../simulation/netlist';
import { createMemoryPersistence } from '../../storage/persistence';
import { setPersistenceBackend, useCircuitStore } from '../useCircuitStore';

const state = useCircuitStore.getState;
const pin = (instanceId: string, pinId: string) => ({ instanceId, pinId });

describe('Named nets and indexed buses', () => {
  beforeEach(() => {
    setPersistenceBackend(createMemoryPersistence());
    state().restoreBuiltinLibrary();
    state().newProject();
  });

  it('carries current over matching pin and wire labels and keeps stable wire numbering', () => {
    const supply = state().addInstance('builtin-battery')!.id;
    const resistor = state().addInstance('builtin-resistor')!.id;
    const board = state().addInstance('builtin-breadboard')!.id;
    const jumper = state().addWire(pin(supply, 'pos'), pin(board, 'a1'))!;
    state().setNetLabel({ wireId: jumper.id }, '+9V');
    state().setNetLabel(pin(resistor, 'p1'), '+9V');
    state().setNetLabel(pin(resistor, 'p2'), 'RET');
    state().setNetLabel(pin(supply, 'neg'), 'ret');
    const current = () => solveCircuitDC(state().circuit, state().library).components[resistor].currentA;
    expect(current()).toBeCloseTo(0, 5);
    state().setNetLabel(pin(supply, 'neg'), ' RET ');
    expect(current()).toBeCloseTo(9 / 220, 5);
    state().reconnectWireEnd(jumper.id, 'to', pin(board, 'b4'));
    expect(current()).toBeCloseTo(9 / 220, 5);
    expect(state().circuit.wires[0].label).toBe('W1');
    state().deleteInstance(board);
    expect(state().circuit.netLabels?.length).toBe(3);
    expect(state().circuit.nextWireNumber).toBe(2);
    expect(current()).toBeCloseTo(0, 5);
    state().undo();
    expect(current()).toBeCloseTo(9 / 220, 5);
  });

  it('keeps lanes independent across rename, archive and autosave; undoes bus removal as one edit', async () => {
    const uno = state().addInstance('builtin-arduino-uno')!.id;
    const led = state().addInstance('builtin-led')!.id;
    const high = pin(uno, '5v');
    const low = pin(uno, 'gnd1');
    const a = pin(led, 'anode');
    const b = pin(led, 'cathode');
    expect(state().updateBus(null, { name: 'DATA', width: 4 })).toBeNull();
    for (const target of [high, a]) expect(state().setNetLabel(target, 'DATA[3]')).toBeNull();
    for (const target of [low, b]) expect(state().setNetLabel(target, 'DATA[0]')).toBeNull();
    expect(state().updateBus('DATA', { name: 'PORT', width: 2 })).toMatch(/DATA\[3\]/);
    expect(state().updateBus('DATA', { name: 'PORT', width: 4 })).toBeNull();
    const { circuit } = await importProjectFromCsp(await exportProjectToCsp(state()));
    expect(circuit.netLabels?.map((l) => l.name)).toEqual(['PORT[3]', 'PORT[3]', 'PORT[0]', 'PORT[0]']);
    const nets = buildNetlist(circuit, state().library);
    expect(nets.root(high)).toEqual(nets.root(a));
    expect(nets.root(low)).toEqual(nets.root(b));
    expect(nets.root(a)).not.toEqual(nets.root(b));
    expect(solveCircuitDC(circuit, state().library).components[led].ledLit).toBe(true);
    await state().saveAutosaveNow();
    state().newProject();
    await state().hydrateFromStorage();
    await state().restoreAutosave();
    expect(state().circuit.netLabels).toEqual(circuit.netLabels);
    state().updateBus('PORT', null);
    expect(state().circuit.netLabels).toEqual([]);
    state().undo();
    expect(state().circuit.buses).toEqual([{ name: 'PORT', width: 4 }]);
    expect(state().circuit.netLabels).toHaveLength(4);
    state().redo();
    expect(state().circuit.buses).toEqual([]);
  });

  it('rejects broken bus references, duplicate labels and invalid edits without a history entry', () => {
    const target = pin(state().addInstance('builtin-resistor')!.id, 'p1');
    const before = state().editRevision;
    expect(state().setNetLabel(target, 'X[1]')).toMatch(/Create/);
    expect(state().updateBus(null, { name: 'X', width: 0 })).toMatch(/width/);
    expect(state().editRevision).toBe(before);
    const circuit = { ...state().circuit, buses: [{ name: 'X', width: 2 }] };
    for (const names of [['X[2]'], ['X[01]'], ['X'], ['A', 'B']]) {
      expect(CircuitDataSchema.safeParse({ ...circuit, netLabels: names.map((name) => ({ name, target })) }).success).toBe(false);
    }
  });
});
