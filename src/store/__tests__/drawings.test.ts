import { beforeEach, describe, expect, it } from 'vitest';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { solveCircuitDC } from '../../simulation/dcSolver';
import { buildNetlist } from '../../simulation/netlist';
import { drawingLibrary } from '../../utils/drawing';
import { getPinWorld2D } from '../../utils/geometry';
import { routeCircuitWires } from '../../utils/wireRouting';
import { useCircuitStore } from '../useCircuitStore';

const state = useCircuitStore.getState;

describe('Breadboard and schematic', () => {
  beforeEach(() => {
    state().restoreBuiltinLibrary();
    state().newProject();
    state().setDrawingMode('breadboard');
  });

  it('completes a wire in another drawing, routing to the correct rotated pads without changing the physical pins', () => {
    const uno = state().addInstance('builtin-arduino-uno')!;
    const led = state().addInstance('builtin-led')!;
    state().rotateInstance(led.id, 90);
    state().handlePinClick({ instanceId: uno.id, pinId: 'd13' });
    const before = state();
    state().setDrawingMode('schematic');
    expect(state().circuit).toBe(before.circuit);
    expect(state().editRevision).toBe(before.editRevision);
    state().handlePinClick({ instanceId: led.id, pinId: 'anode' });
    const { circuit, library } = state();
    const [wire] = circuit.wires;
    const ends = (mode: 'breadboard' | 'schematic') => {
      const defs = drawingLibrary(library, mode);
      const route = routeCircuitWires(circuit.instances, circuit.wires, defs)[wire.id];
      for (const [ref, point] of [[wire.from, route.points[0]], [wire.to, route.points.at(-1)]] as const) {
        const part = circuit.instances.find((i) => i.id === ref.instanceId)!;
        const pin = defs[part.componentId].pins.find((p) => p.id === ref.pinId)!;
        expect(point).toEqual(getPinWorld2D(part, pin));
      }
      return route.points.at(-1);
    };
    expect(ends('schematic')!.y - ends('breadboard')!.y).toBeCloseTo(-12.5 + 1.27);
    state().setDrawingMode('breadboard');
    state().undo();
    expect(state().circuit.wires).toHaveLength(0);
  });

  it('isolates the center gap, adjacent columns, all four rails and separate boards', () => {
    const a = state().addInstance('builtin-breadboard')!;
    const b = state().addInstance('builtin-breadboard')!;
    const { root } = buildNetlist(state().circuit, state().library);
    const net = (pinId: string, instanceId = a.id) => root({ instanceId, pinId });
    expect(net('a1')).toEqual(net('e1'));
    expect(net('j1')).toEqual(net('f1'));
    expect(net('tp1')).toEqual(net('tp17'));
    expect(new Set(['a1', 'a2', 'f1', 'tp1', 'tn1', 'bp1', 'bn1'].map((p) => net(p))).size).toBe(7);
    expect(net('tp1', b.id)).not.toEqual(net('tp1'));
  });

  it('simulates a 9 V loop through tie strips after archive round trip and enforces one jumper per socket', async () => {
    const board = state().addInstance('builtin-breadboard')!;
    const supply = state().addInstance('builtin-battery')!;
    const resistor = state().addInstance('builtin-resistor')!;
    const connect = (instanceId: string, pinId: string, hole: string) =>
      state().addWire({ instanceId, pinId }, { instanceId: board.id, pinId: hole });
    connect(supply.id, 'pos', 'a1');
    expect(connect(resistor.id, 'p1', 'a1')).toBeNull();
    connect(resistor.id, 'p1', 'e1');
    connect(supply.id, 'neg', 'bn1');
    connect(resistor.id, 'p2', 'bn17');
    const { circuit, components } = await importProjectFromCsp(await exportProjectToCsp(state()));
    const result = solveCircuitDC(circuit, Object.fromEntries(components.map((d) => [d.id, d])));
    expect(result.components[board.id].pinVoltages.b1).toBeCloseTo(9);
    expect(result.components[resistor.id].currentA).toBeCloseTo(9 / 220);
    expect(result.warnings.some((w) => w.code === 'not-simulated')).toBe(false);
  });
});
