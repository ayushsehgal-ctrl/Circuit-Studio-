import { describe, expect, it } from 'vitest';
import { BUILTIN_COMPONENTS } from '../../data/builtinComponents';
import type { CircuitData, ComponentDefinition } from '../../types/circuit';
import {
  LED_FORWARD_VOLTAGE_V,
  LED_ON_RESISTANCE_OHM,
  solveCircuitDC,
} from '../dcSolver';

function makeLibrary(extra: ComponentDefinition[] = []): Record<string, ComponentDefinition> {
  const lib: Record<string, ComponentDefinition> = {};
  for (const c of [...BUILTIN_COMPONENTS, ...extra]) {
    lib[c.id] = c;
  }
  return lib;
}

describe('DC Circuit Solver (MNA)', () => {
  it('matches hand calculation for a series resistor circuit (9V + 100Ω + 200Ω)', () => {
    const circuit: CircuitData = {
      instances: [
        {
          id: 'b1',
          componentId: 'builtin-battery',
          label: 'BAT1',
          position: { x: 0, y: 0, z: 0 },
          rotationDeg: 0,
          properties: { voltageV: 9 },
        },
        {
          id: 'r1',
          componentId: 'builtin-resistor',
          label: 'R1',
          position: { x: 30, y: 0, z: 0 },
          rotationDeg: 0,
          properties: { resistanceOhm: 100 },
        },
        {
          id: 'r2',
          componentId: 'builtin-resistor',
          label: 'R2',
          position: { x: 60, y: 0, z: 0 },
          rotationDeg: 0,
          properties: { resistanceOhm: 200 },
        },
      ],
      wires: [
        { id: 'w1', from: { instanceId: 'b1', pinId: 'pos' }, to: { instanceId: 'r1', pinId: 'p1' }, color: '#ef4444' },
        { id: 'w2', from: { instanceId: 'r1', pinId: 'p2' }, to: { instanceId: 'r2', pinId: 'p1' }, color: '#f59e0b' },
        { id: 'w3', from: { instanceId: 'r2', pinId: 'p2' }, to: { instanceId: 'b1', pinId: 'neg' }, color: '#64748b' },
      ],
    };

    const res = solveCircuitDC(circuit, makeLibrary());
    expect(res.converged).toBe(true);
    expect(res.valid).toBe(true);

    // Hand calculation: R_total = 300Ω, I = 9 / 300 = 0.03 A (30 mA)
    // V_R1 = 3 V, V_R2 = 6 V, V_mid = 6 V
    expect(res.components['b1'].currentA).toBeCloseTo(0.03, 5);
    expect(res.components['r1'].currentA).toBeCloseTo(0.03, 5);
    expect(res.components['r2'].currentA).toBeCloseTo(0.03, 5);
    expect(res.components['r1'].voltageV).toBeCloseTo(3.0, 5);
    expect(res.components['r2'].voltageV).toBeCloseTo(6.0, 5);
    expect(res.components['r2'].pinVoltages['p1']).toBeCloseTo(6.0, 5);
  });

  it('matches hand calculation for a parallel resistor circuit (9V + 100Ω || 200Ω)', () => {
    const circuit: CircuitData = {
      instances: [
        {
          id: 'b1',
          componentId: 'builtin-battery',
          label: 'BAT1',
          position: { x: 0, y: 0, z: 0 },
          rotationDeg: 0,
          properties: { voltageV: 9 },
        },
        {
          id: 'r1',
          componentId: 'builtin-resistor',
          label: 'R1',
          position: { x: 30, y: 0, z: 0 },
          rotationDeg: 0,
          properties: { resistanceOhm: 100 },
        },
        {
          id: 'r2',
          componentId: 'builtin-resistor',
          label: 'R2',
          position: { x: 60, y: 0, z: 0 },
          rotationDeg: 0,
          properties: { resistanceOhm: 200 },
        },
      ],
      wires: [
        { id: 'w1', from: { instanceId: 'b1', pinId: 'pos' }, to: { instanceId: 'r1', pinId: 'p1' }, color: '#ef4444' },
        { id: 'w2', from: { instanceId: 'b1', pinId: 'pos' }, to: { instanceId: 'r2', pinId: 'p1' }, color: '#ef4444' },
        { id: 'w3', from: { instanceId: 'r1', pinId: 'p2' }, to: { instanceId: 'b1', pinId: 'neg' }, color: '#64748b' },
        { id: 'w4', from: { instanceId: 'r2', pinId: 'p2' }, to: { instanceId: 'b1', pinId: 'neg' }, color: '#64748b' },
      ],
    };

    const res = solveCircuitDC(circuit, makeLibrary());
    expect(res.converged).toBe(true);

    // Hand calculation: I1 = 9/100 = 0.09 A, I2 = 9/200 = 0.045 A, I_total = 0.135 A
    expect(res.components['r1'].currentA).toBeCloseTo(0.09, 5);
    expect(res.components['r2'].currentA).toBeCloseTo(0.045, 5);
    expect(res.components['b1'].currentA).toBeCloseTo(0.135, 5);
  });

  it('matches hand calculation for an LED with current-limiting resistor on Arduino 5V/GND', () => {
    const circuit: CircuitData = {
      instances: [
        {
          id: 'u1',
          componentId: 'builtin-arduino-uno',
          label: 'U1',
          position: { x: 0, y: 0, z: 0 },
          rotationDeg: 0,
        },
        {
          id: 'r1',
          componentId: 'builtin-resistor',
          label: 'R1',
          position: { x: 40, y: 0, z: 0 },
          rotationDeg: 0,
          properties: { resistanceOhm: 220 },
        },
        {
          id: 'd1',
          componentId: 'builtin-led',
          label: 'D1',
          position: { x: 70, y: 0, z: 0 },
          rotationDeg: 0,
        },
      ],
      wires: [
        { id: 'w1', from: { instanceId: 'u1', pinId: '5v' }, to: { instanceId: 'r1', pinId: 'p1' }, color: '#ef4444' },
        { id: 'w2', from: { instanceId: 'r1', pinId: 'p2' }, to: { instanceId: 'd1', pinId: 'anode' }, color: '#f59e0b' },
        { id: 'w3', from: { instanceId: 'd1', pinId: 'cathode' }, to: { instanceId: 'u1', pinId: 'gnd1' }, color: '#64748b' },
      ],
    };

    const res = solveCircuitDC(circuit, makeLibrary());
    expect(res.converged).toBe(true);
    expect(res.valid).toBe(true);

    // Hand calculation: I = (5.0 - Vf) / (220 + R_on) = (5 - 2) / 221 ≈ 0.0135747 A (13.57 mA)
    const expectedI = (5.0 - LED_FORWARD_VOLTAGE_V) / (220 + LED_ON_RESISTANCE_OHM);
    expect(res.components['d1'].currentA).toBeCloseTo(expectedI, 5);
    expect(res.components['r1'].currentA).toBeCloseTo(expectedI, 5);
    expect(res.components['d1'].ledLit).toBe(true);
    expect(res.components['d1'].limitExceeded).toBe(false);
  });

  it('controls LED via Battery + Switch (open vs closed) + Resistor + LED', () => {
    const makeSwitchedCircuit = (closed: boolean): CircuitData => ({
      instances: [
        {
          id: 'b1',
          componentId: 'builtin-battery',
          label: 'BAT1',
          position: { x: 0, y: 0, z: 0 },
          rotationDeg: 0,
          properties: { voltageV: 9 },
        },
        {
          id: 'sw1',
          componentId: 'builtin-switch',
          label: 'SW1',
          position: { x: 30, y: 0, z: 0 },
          rotationDeg: 0,
          properties: { closed },
        },
        {
          id: 'r1',
          componentId: 'builtin-resistor',
          label: 'R1',
          position: { x: 60, y: 0, z: 0 },
          rotationDeg: 0,
          properties: { resistanceOhm: 470 },
        },
        {
          id: 'd1',
          componentId: 'builtin-led',
          label: 'D1',
          position: { x: 90, y: 0, z: 0 },
          rotationDeg: 0,
        },
      ],
      wires: [
        { id: 'w1', from: { instanceId: 'b1', pinId: 'pos' }, to: { instanceId: 'sw1', pinId: 'p1' }, color: '#ef4444' },
        { id: 'w2', from: { instanceId: 'sw1', pinId: 'p2' }, to: { instanceId: 'r1', pinId: 'p1' }, color: '#f59e0b' },
        { id: 'w3', from: { instanceId: 'r1', pinId: 'p2' }, to: { instanceId: 'd1', pinId: 'anode' }, color: '#f59e0b' },
        { id: 'w4', from: { instanceId: 'd1', pinId: 'cathode' }, to: { instanceId: 'b1', pinId: 'neg' }, color: '#64748b' },
      ],
    });

    // Open switch -> 0 current, LED off, open-circuit notice
    const openRes = solveCircuitDC(makeSwitchedCircuit(false), makeLibrary());
    expect(openRes.components['d1'].ledLit).toBe(false);
    expect(openRes.components['d1'].currentA).toBeCloseTo(0, 5);
    expect(openRes.warnings.some((w) => w.code === 'open-circuit')).toBe(true);

    // Closed switch -> I ≈ (9 - 2) / (470 + 1 + 0.01) ≈ 14.86 mA, LED on
    const closedRes = solveCircuitDC(makeSwitchedCircuit(true), makeLibrary());
    expect(closedRes.components['d1'].ledLit).toBe(true);
    expect(closedRes.components['d1'].currentA).toBeCloseTo(7 / 471.01, 4);
    expect(closedRes.components['d1'].limitExceeded).toBe(false);
  });

  it('detects direct short circuits and low-resistance shorted switches', () => {
    // Direct wire from battery + to -
    const directShort: CircuitData = {
      instances: [
        {
          id: 'b1',
          componentId: 'builtin-battery',
          label: 'BAT1',
          position: { x: 0, y: 0, z: 0 },
          rotationDeg: 0,
          properties: { voltageV: 9 },
        },
      ],
      wires: [
        { id: 'w1', from: { instanceId: 'b1', pinId: 'pos' }, to: { instanceId: 'b1', pinId: 'neg' }, color: '#ef4444' },
      ],
    };

    const res1 = solveCircuitDC(directShort, makeLibrary());
    expect(res1.valid).toBe(false);
    expect(res1.warnings.some((w) => w.code === 'short-circuit')).toBe(true);

    // Short through closed switch
    const switchShort: CircuitData = {
      instances: [
        {
          id: 'b1',
          componentId: 'builtin-battery',
          label: 'BAT1',
          position: { x: 0, y: 0, z: 0 },
          rotationDeg: 0,
          properties: { voltageV: 9 },
        },
        {
          id: 'sw1',
          componentId: 'builtin-switch',
          label: 'SW1',
          position: { x: 30, y: 0, z: 0 },
          rotationDeg: 0,
          properties: { closed: true },
        },
      ],
      wires: [
        { id: 'w1', from: { instanceId: 'b1', pinId: 'pos' }, to: { instanceId: 'sw1', pinId: 'p1' }, color: '#ef4444' },
        { id: 'w2', from: { instanceId: 'sw1', pinId: 'p2' }, to: { instanceId: 'b1', pinId: 'neg' }, color: '#64748b' },
      ],
    };
    const res2 = solveCircuitDC(switchShort, makeLibrary());
    expect(res2.valid).toBe(false);
    expect(res2.warnings.some((w) => w.code === 'short-circuit')).toBe(true);
  });

  it('flags missing ground, exceeded LED current limits, DC motor RPM, and unsupported custom parts', () => {
    // 1. Missing ground (no battery or Arduino)
    const noGroundCircuit: CircuitData = {
      instances: [
        { id: 'r1', componentId: 'builtin-resistor', label: 'R1', position: { x: 0, y: 0, z: 0 }, rotationDeg: 0 },
        { id: 'd1', componentId: 'builtin-led', label: 'D1', position: { x: 30, y: 0, z: 0 }, rotationDeg: 0 },
      ],
      wires: [
        { id: 'w1', from: { instanceId: 'r1', pinId: 'p2' }, to: { instanceId: 'd1', pinId: 'anode' }, color: '#f59e0b' },
      ],
    };
    const noGndRes = solveCircuitDC(noGroundCircuit, makeLibrary());
    expect(noGndRes.hasGroundReference).toBe(false);
    expect(noGndRes.warnings.some((w) => w.code === 'missing-ground')).toBe(true);

    // 2. LED directly across 9V battery -> overcurrent limit exceeded
    const blownLedCircuit: CircuitData = {
      instances: [
        { id: 'b1', componentId: 'builtin-battery', label: 'BAT1', position: { x: 0, y: 0, z: 0 }, rotationDeg: 0, properties: { voltageV: 9 } },
        { id: 'd1', componentId: 'builtin-led', label: 'D1', position: { x: 30, y: 0, z: 0 }, rotationDeg: 0 },
      ],
      wires: [
        { id: 'w1', from: { instanceId: 'b1', pinId: 'pos' }, to: { instanceId: 'd1', pinId: 'anode' }, color: '#ef4444' },
        { id: 'w2', from: { instanceId: 'd1', pinId: 'cathode' }, to: { instanceId: 'b1', pinId: 'neg' }, color: '#64748b' },
      ],
    };
    const blownRes = solveCircuitDC(blownLedCircuit, makeLibrary());
    expect(blownRes.components['d1'].limitExceeded).toBe(true);
    expect(blownRes.warnings.some((w) => w.code === 'limit-exceeded')).toBe(true);

    // 3. DC motor on Arduino 5V/GND + custom unsupported component
    const customPart: ComponentDefinition = {
      schemaVersion: '1.0.0',
      id: 'custom-sensor-x',
      name: 'Mystery Sensor',
      category: 'sensor',
      dimensions: { width: 20, height: 10, depth: 20 },
      electricalLimits: { maxVoltageV: 5 },
      pins: [
        { id: 'p1', name: 'VCC', type: 'power', position2D: { x: -5, y: 0 }, position3D: { x: -5, y: 2, z: 0 } },
      ],
      symbol2D: { kind: 'svg', svgContent: '<svg viewBox="-10 -10 20 20"><rect x="-9" y="-9" width="18" height="18"/></svg>' },
      model3D: { kind: 'mesh', format: 'obj', scale: 1, rotation: { x: 0, y: 0, z: 0 }, offset: { x: 0, y: 0, z: 0 } },
    };

    const motorAndCustom: CircuitData = {
      instances: [
        { id: 'u1', componentId: 'builtin-arduino-uno', label: 'U1', position: { x: 0, y: 0, z: 0 }, rotationDeg: 0 },
        { id: 'm1', componentId: 'builtin-dc-motor', label: 'M1', position: { x: 50, y: 0, z: 0 }, rotationDeg: 0 },
        { id: 'c1', componentId: 'custom-sensor-x', label: 'C1', position: { x: 90, y: 0, z: 0 }, rotationDeg: 0 },
      ],
      wires: [
        { id: 'w1', from: { instanceId: 'u1', pinId: '5v' }, to: { instanceId: 'm1', pinId: 'pos' }, color: '#ef4444' },
        { id: 'w2', from: { instanceId: 'm1', pinId: 'neg' }, to: { instanceId: 'u1', pinId: 'gnd1' }, color: '#64748b' },
      ],
    };
    const mcRes = solveCircuitDC(motorAndCustom, makeLibrary([customPart]));
    expect(mcRes.components['m1'].currentA).toBeCloseTo(5 / 15, 4);
    expect(mcRes.components['m1'].motorRpm).toBe(2500);
    expect(mcRes.components['c1'].simulated).toBe(false);
    expect(mcRes.components['c1'].statusText).toBe('Not simulated');
    expect(mcRes.warnings.some((w) => w.code === 'not-simulated' && w.instanceId === 'c1')).toBe(true);
  });

  it('gives an electrically isolated battery subcircuit its own 0V reference alongside an Arduino', () => {
    const circuit: CircuitData = {
      instances: [
        { id: 'u1', componentId: 'builtin-arduino-uno', label: 'U1', position: { x: 0, y: 0, z: 0 }, rotationDeg: 0 },
        { id: 'm1', componentId: 'builtin-dc-motor', label: 'M1', position: { x: 50, y: 0, z: 0 }, rotationDeg: 0 },
        { id: 'bat1', componentId: 'builtin-battery', label: 'BAT1', position: { x: 0, y: 80, z: 0 }, rotationDeg: 0, properties: { voltageV: 9 } },
        { id: 'sw1', componentId: 'builtin-switch', label: 'SW1', position: { x: 30, y: 80, z: 0 }, rotationDeg: 0, properties: { closed: false } },
        { id: 'r1', componentId: 'builtin-resistor', label: 'R1', position: { x: 60, y: 80, z: 0 }, rotationDeg: 0, properties: { resistanceOhm: 470 } },
        { id: 'd1', componentId: 'builtin-led', label: 'D1', position: { x: 90, y: 80, z: 0 }, rotationDeg: 0 },
      ],
      wires: [
        { id: 'w1', from: { instanceId: 'u1', pinId: '5v' }, to: { instanceId: 'm1', pinId: 'pos' }, color: '#ef4444' },
        { id: 'w2', from: { instanceId: 'm1', pinId: 'neg' }, to: { instanceId: 'u1', pinId: 'gnd1' }, color: '#64748b' },
        { id: 'w3', from: { instanceId: 'bat1', pinId: 'pos' }, to: { instanceId: 'sw1', pinId: 'p1' }, color: '#ef4444' },
        { id: 'w4', from: { instanceId: 'sw1', pinId: 'p2' }, to: { instanceId: 'r1', pinId: 'p1' }, color: '#f59e0b' },
        { id: 'w5', from: { instanceId: 'r1', pinId: 'p2' }, to: { instanceId: 'd1', pinId: 'anode' }, color: '#38bdf8' },
        { id: 'w6', from: { instanceId: 'd1', pinId: 'cathode' }, to: { instanceId: 'bat1', pinId: 'neg' }, color: '#64748b' },
      ],
    };

    const resOpen = solveCircuitDC(circuit, makeLibrary());
    expect(resOpen.components['bat1'].pinVoltages['pos']).toBeCloseTo(9.0, 2);
    expect(resOpen.components['bat1'].pinVoltages['neg']).toBeCloseTo(0.0, 2);
    expect(resOpen.components['sw1'].pinVoltages['p1']).toBeCloseTo(9.0, 2);
    expect(resOpen.components['sw1'].voltageV).toBeGreaterThan(8.0);
    expect(resOpen.components['d1'].ledLit).toBe(false);
    expect(resOpen.components['m1'].motorRpm).toBe(2500);

    // Close the switch and verify node voltages are referenced cleanly to 0V..9V
    circuit.instances[3].properties = { closed: true };
    const resClosed = solveCircuitDC(circuit, makeLibrary());
    expect(resClosed.components['sw1'].pinVoltages['p1']).toBeCloseTo(9.0, 2);
    expect(resClosed.components['sw1'].pinVoltages['p2']).toBeCloseTo(9.0, 2);
    expect(resClosed.components['d1'].ledLit).toBe(true);
  });
});
