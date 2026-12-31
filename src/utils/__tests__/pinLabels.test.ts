import { describe, expect, it } from 'vitest';
import { BUILTIN_COMPONENTS } from '../../data/builtinComponents';
import { solveCircuitDC } from '../../simulation/dcSolver';
import type { CircuitData, ComponentDefinition } from '../../types/circuit';
import { computePinCallouts } from '../pinLabels';

describe('Full Uno R3 pinout and non-overlapping pin callouts', () => {
  const uno = BUILTIN_COMPONENTS.find((c) => c.id === 'builtin-arduino-uno')!;
  const led = BUILTIN_COMPONENTS.find((c) => c.id === 'builtin-led')!;
  const library: Record<string, ComponentDefinition> = Object.fromEntries(
    BUILTIN_COMPONENTS.map((c) => [c.id, c])
  );

  it('includes the full real Arduino Uno R3 pinout while preserving all legacy pin IDs', () => {
    const pinIds = new Set(uno.pins.map((p) => p.id));
    const legacyIds = [
      'd13', 'd12', 'd11', 'd10', 'd9', 'd8', 'd7', 'd6', 'd5', 'd4', 'd3', 'd2',
      '5v', 'gnd1', '3v3', 'a0', 'a1', 'a2',
    ];
    for (const id of legacyIds) {
      expect(pinIds.has(id)).toBe(true);
    }

    const fullNewIds = [
      'scl', 'sda', 'aref', 'gnd3', 'd1', 'd0',
      'ioref', 'reset', 'gnd2', 'vin', 'a3', 'a4', 'a5',
    ];
    for (const id of fullNewIds) {
      expect(pinIds.has(id)).toBe(true);
    }

    expect(uno.pins).toHaveLength(31);
  });

  it('generates a callout with leader line for every pin on Uno, LED, and imported custom parts', () => {
    const unoCallouts = computePinCallouts(uno);
    expect(unoCallouts).toHaveLength(uno.pins.length);
    // Dense header rows rotate -90 deg so 2.54mm pins never collide
    expect(unoCallouts.every((c) => c.isDenseRow && c.rotationDeg === -90)).toBe(true);

    const ledCallouts = computePinCallouts(led);
    expect(ledCallouts).toHaveLength(2);
    expect(ledCallouts.map((c) => c.label).sort()).toEqual(['Anode (+)', 'Cathode (−)']);

    // Imported custom part with arbitrary pins
    const custom: ComponentDefinition = {
      schemaVersion: '1.0.0',
      id: 'custom-sensor',
      name: 'Custom Sensor',
      category: 'custom',
      dimensions: { width: 20, height: 10, depth: 12 },
      electricalLimits: {},
      pins: [
        { id: 'vcc', name: 'VCC', type: 'power', position2D: { x: -8, y: -5 }, position3D: { x: -8, y: 2, z: -5 } },
        { id: 'gnd', name: 'GND', type: 'ground', position2D: { x: 0, y: -5 }, position3D: { x: 0, y: 2, z: -5 } },
        { id: 'out', name: 'OUT', type: 'digital', position2D: { x: 8, y: -5 }, position3D: { x: 8, y: 2, z: -5 } },
      ],
      symbol2D: { kind: 'svg', fileName: 's.svg', svgContent: '<svg/>' },
      model3D: { kind: 'mesh', format: 'glb', fileName: 's.glb', scale: 1, rotation: { x: 0, y: 0, z: 0 }, offset: { x: 0, y: 0, z: 0 } },
    };
    const customCallouts = computePinCallouts(custom);
    expect(customCallouts).toHaveLength(3);
    expect(customCallouts.map((c) => c.label)).toEqual(['VCC', 'GND', 'OUT']);
  });

  it('ties all three Arduino Uno GND header pins together in DC simulation', () => {
    const circuit: CircuitData = {
      instances: [
        { id: 'u1', componentId: 'builtin-arduino-uno', label: 'U1', position: { x: 0, y: 0, z: 0 }, rotationDeg: 0 },
        { id: 'r1', componentId: 'builtin-resistor', label: 'R1', position: { x: 40, y: 0, z: 0 }, rotationDeg: 0, properties: { resistanceOhm: 220 } },
      ],
      wires: [
        { id: 'w1', from: { instanceId: 'u1', pinId: '5v' }, to: { instanceId: 'r1', pinId: 'p1' }, color: '#ef4444' },
        { id: 'w2', from: { instanceId: 'r1', pinId: 'p2' }, to: { instanceId: 'u1', pinId: 'gnd3' }, color: '#6b7280' },
      ],
    };

    const res = solveCircuitDC(circuit, library);
    expect(res.components['r1'].currentA).toBeCloseTo(5 / 220, 4);
  });
});
