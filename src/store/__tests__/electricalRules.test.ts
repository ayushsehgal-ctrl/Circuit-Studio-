import { beforeEach, describe, expect, it } from 'vitest';
import { solveCircuitDC } from '../../simulation/dcSolver';
import { checkElectricalRules } from '../../simulation/electricalRules';
import type { PinRef } from '../../types/circuit';
import { drawingLibrary, locateIssue } from '../../utils/drawing';
import { routeCircuitWires } from '../../utils/wireRouting';
import { focusedIssue, useCircuitStore } from '../useCircuitStore';

const state = useCircuitStore.getState;
const add = (kind: string) => state().addInstance(`builtin-${kind}`)!.id;
const pin = (instanceId: string, pinId: string) => ({ instanceId, pinId });
const connect = (a: string, from: string, b: string, to: string) => state().addWire(pin(a, from), pin(b, to))!;
const check = () => checkElectricalRules(state().circuit, state().library);
const codes = () => check().map((i) => i.code);
const simulatedShort = () => solveCircuitDC(state().circuit, state().library).warnings.some((w) => w.code === 'short-circuit');

describe('Electrical rule checks', () => {
  beforeEach(() => {
    state().restoreBuiltinLibrary();
    state().newProject();
  });

  it('resolves breadboard strips, labels on wires and pins, and independent bus lanes like the simulator', () => {
    const bb = add('breadboard');
    const u = add('arduino-uno');
    const r = add('resistor');
    const power = connect(u, 'ioref', bb, 'a1');
    connect(bb, 'e1', r, 'p1');
    connect(u, 'gnd3', bb, 'f1');
    state().updateBus(null, { name: 'PWR', width: 2 });
    state().setNetLabel({ wireId: power.id }, 'PWR[1]');
    state().setNetLabel(pin(bb, 'j1'), 'PWR[0]');
    state().setNetLabel(pin(r, 'p2'), 'PWR[0]');
    expect(check()).toEqual([]);
    expect(simulatedShort()).toBe(false);
    connect(bb, 'b1', bb, 'g1');
    expect(check()).toEqual(expect.arrayContaining([
      expect.objectContaining({ severity: 'error', code: 'short-circuit', target: pin(u, 'ioref') }),
      expect.objectContaining({ severity: 'error', code: 'bus-short', target: pin(bb, 'j1') }),
      expect.objectContaining({ severity: 'warning', code: 'bypassed', target: { instanceId: r } }),
    ]));
    expect(simulatedShort()).toBe(true);
    state().undo();
    expect(check()).toEqual([]);
    state().setNetLabel(pin(r, 'p2'), 'PWR[1]');
    expect(codes()).toContain('dangling-net');
    state().setNetLabel(pin(bb, 'j1'), 'PWR[1]');
    expect(codes()).toContain('short-circuit');
    expect(simulatedShort()).toBe(true);
  });

  it('detects a short through a closed switch and distinguishes floating, series and conflicting sources', () => {
    const a = add('battery');
    const b = add('battery');
    const s = add('switch');
    state().updateInstanceProperties(b, { voltageV: 5 });
    connect(a, 'neg', b, 'pos');
    expect(codes()).not.toContain('short-circuit');
    connect(a, 'pos', s, 'p1');
    connect(b, 'neg', s, 'p2');
    expect(check()).toEqual([]);
    state().toggleSwitch(s);
    expect(codes()).toContain('supply-conflict');
    state().deleteInstance(b);
    connect(a, 'neg', s, 'p2');
    expect(codes()).toEqual(['short-circuit']);
    state().toggleSwitch(s);
    expect(check()).toEqual([]);
    const c = add('battery');
    connect(a, 'neg', c, 'neg');
    connect(a, 'pos', c, 'pos');
    expect(check()).toEqual([]);
    expect(simulatedShort()).toBe(false);
    state().updateInstanceProperties(c, { voltageV: 3 });
    expect(codes()).toEqual(['supply-conflict']);
    expect(simulatedShort()).toBe(true);
  });

  it('reports unconnected parts, open pins and missing returns without counting unused sockets or GPIOs', () => {
    const bb = add('breadboard');
    expect(check()).toEqual([]);
    const led = add('led');
    expect(codes()).toEqual(['unconnected-part']);
    const u = add('arduino-uno');
    connect(u, '5v', led, 'anode');
    expect(codes().sort()).toEqual(['missing-ground', 'unconnected-pin']);
    const w = connect(led, 'cathode', bb, 'a5');
    expect(check()).toContainEqual(expect.objectContaining({ code: 'dangling-net', target: { wireId: w.id } }));
    connect(bb, 'b5', u, 'gnd2');
    expect(codes()).toEqual(['led-resistor']);
    state().swapPartWireDirection(led);
    expect(codes()).toEqual(['reverse-bias']);
    state().swapPartWireDirection(led);
    state().insertPartInWire(add('resistor'), w.id);
    expect(check()).toEqual([]);
  });

  it('checks direct voltage and power ratings and flags a passive island once', () => {
    const r = add('resistor');
    const m = add('dc-motor');
    connect(r, 'p1', m, 'pos');
    connect(r, 'p2', m, 'neg');
    expect(codes()).toEqual(['no-source']);
    const battery = add('battery');
    connect(battery, 'pos', r, 'p1');
    connect(battery, 'neg', r, 'p2');
    expect(check().map((i) => [i.code, i.severity, i.target])).toEqual([
      ['limit-exceeded', 'error', { instanceId: m }], ['limit-exceeded', 'warning', { instanceId: r }],
    ]);
    state().updateInstanceProperties(battery, { voltageV: 5 });
    expect(check()).toEqual([]);
  });

  it('finds invalid legacy wiring and detached labels without mutating the project', () => {
    const u = add('arduino-uno');
    const r = add('resistor');
    const w = connect(u, 'd3', r, 'p1');
    const wire = (id: string, from: PinRef, to: PinRef) => ({ id, from, to, color: 'red' });
    const circuit = { ...state().circuit, wires: [w,
      wire('copy', w.to, w.from), wire('self', w.to, w.to), wire('broken', w.to, pin(u, 'no-pin')),
    ], netLabels: [
      { target: { wireId: 'missing' }, name: 'X' }, { target: { wireId: w.id }, name: 'LEFT' },
      { target: w.from, name: 'RIGHT' },
    ] };
    const before = structuredClone(circuit);
    const problems = checkElectricalRules(circuit, state().library);
    expect(problems.filter((i) => i.severity === 'error').map((i) => [i.code, i.target])).toEqual([
      ['duplicate-wire', { wireId: 'copy' }], ['self-wire', { wireId: 'self' }], ['invalid-wire', { wireId: 'broken' }],
      ['pin-limit', w.from], ['orphan-label', { wireId: 'missing' }],
    ]);
    expect(problems.find((i) => i.code === 'net-alias')?.message).toMatch(/LEFT.*RIGHT/);
    expect(circuit).toEqual(before);
    expect(state().simulationRunning).toBe(false);
  });

  it('jumps to the actual rotated pin in each projection without editing, and clears stale jumps', () => {
    const u = add('arduino-uno');
    const r = add('resistor');
    state().moveInstance(r, { x: 120, y: -20, z: 5 });
    state().rotateInstance(r, 90);
    connect(u, 'd2', r, 'p1');
    const problem = check().find((i) => i.code === 'unconnected-pin')!;
    expect(problem.target).toEqual(pin(r, 'p2'));
    state().openArduinoIde(u);
    state().setInspectorOpen(false);
    state().handlePinClick(pin(u, 'd4'));
    const { past, editRevision, circuit, library, fitViewNonce } = state();
    state().jumpToIssue(problem);
    expect(state()).toMatchObject({ inspectorTab: 'checks', inspectorOpen: true, selectedInstanceId: r,
      pendingWireStart: null, netEditorPin: problem.target, arduinoIdeInstanceId: null, fitViewNonce: fitViewNonce + 1 });
    state().setDrawingMode('schematic');
    expect(focusedIssue(state())).toBe(problem);
    expect(locateIssue(problem.target, circuit, library, {})).toMatchObject({ x: 120, y: -9 });
    expect(locateIssue(problem.target, circuit, drawingLibrary(library, 'schematic'), {})).toMatchObject({ x: 120, y: -7.5 });
    expect(locateIssue(problem.target, circuit, library)).toMatchObject({ x: 120, y: -9, z: 7.5 });
    state().jumpToIssue(problem);
    expect(state().fitViewNonce).toBe(fitViewNonce + 2);
    expect(state().circuit).toBe(circuit);
    expect(state().editRevision).toBe(editRevision);
    expect(state().past).toBe(past);
    connect(r, 'p2', u, 'gnd1');
    expect(check()).toEqual([]);
    expect(focusedIssue(state())).toBeNull();
    state().undo();
    expect(focusedIssue(state())).toBeNull();
    state().jumpToIssue(check()[0]);
    state().newProject();
    expect(state().issueFocus).toBeNull();
  });

  it('selects wire problems at their routed badge and can delete a broken imported wire', () => {
    const r = add('resistor');
    const bb = add('breadboard');
    const wire = connect(r, 'p2', bb, 'a1');
    const { circuit, library } = state();
    const problem = check().find((i) => i.code === 'dangling-net')!;
    state().jumpToIssue(problem);
    expect(state().selectedWireIds).toEqual([wire.id]);
    const routes = routeCircuitWires(circuit.instances, circuit.wires, library);
    expect(locateIssue(problem.target, circuit, library, routes)).toMatchObject(routes[wire.id].labelPos);
    state().loadProject({ ...state(), components: [], assets: [], circuit: { ...circuit,
      wires: [{ ...wire, from: pin('lost-part', 'p1') }],
    } });
    const broken = check()[0];
    expect(broken.code).toBe('invalid-wire');
    state().jumpToIssue(broken);
    expect(locateIssue(broken.target, state().circuit, library, {})).toEqual(locateIssue(wire.to, circuit, library, {}));
    state().deleteSelection();
    expect(codes()).not.toContain('invalid-wire');
    expect(state().circuit.instances).toHaveLength(2);
  });
});
