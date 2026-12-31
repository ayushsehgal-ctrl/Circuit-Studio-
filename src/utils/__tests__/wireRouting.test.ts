import { describe, expect, it } from 'vitest';
import { BUILTIN_COMPONENTS } from '../../data/builtinComponents';
import type { CircuitData, ComponentDefinition } from '../../types/circuit';
import { findPin, getPinWorld2D } from '../geometry';
import { getInstanceObstacle, routeCircuitWires } from '../wireRouting';

function makeLibrary(): Record<string, ComponentDefinition> {
  const map: Record<string, ComponentDefinition> = {};
  for (const c of BUILTIN_COMPONENTS) {
    map[c.id] = c;
  }
  return map;
}

describe('wireRouting', () => {
  it('starts and ends every routed wire on the exact 2D pin coordinates', () => {
    const library = makeLibrary();
    const circuit: CircuitData = {
      instances: [
        {
          id: 'u1',
          componentId: 'builtin-arduino-uno',
          label: 'U1',
          position: { x: -45, y: 0, z: 0 },
          rotationDeg: 0,
        },
        {
          id: 'r1',
          componentId: 'builtin-resistor',
          label: 'R1',
          position: { x: 20, y: -35, z: 0 },
          rotationDeg: 0,
        },
        {
          id: 'd1',
          componentId: 'builtin-led',
          label: 'D1',
          position: { x: 55, y: -35, z: 0 },
          rotationDeg: 0,
        },
      ],
      wires: [
        {
          id: 'w1',
          from: { instanceId: 'u1', pinId: 'd13' },
          to: { instanceId: 'r1', pinId: 'p1' },
          color: '#f59e0b',
        },
        {
          id: 'w2',
          from: { instanceId: 'r1', pinId: 'p2' },
          to: { instanceId: 'd1', pinId: 'anode' },
          color: '#f59e0b',
        },
        {
          id: 'w3',
          from: { instanceId: 'd1', pinId: 'cathode' },
          to: { instanceId: 'u1', pinId: 'gnd1' },
          color: '#64748b',
        },
      ],
    };

    const routed = routeCircuitWires(circuit.instances, circuit.wires, library);

    for (const wire of circuit.wires) {
      const rw = routed[wire.id];
      expect(rw).toBeDefined();
      expect(rw.points.length).toBeGreaterThanOrEqual(2);

      const fromInst = circuit.instances.find((i) => i.id === wire.from.instanceId)!;
      const toInst = circuit.instances.find((i) => i.id === wire.to.instanceId)!;
      const p1 = getPinWorld2D(fromInst, findPin(library[fromInst.componentId], wire.from.pinId)!);
      const p2 = getPinWorld2D(toInst, findPin(library[toInst.componentId], wire.to.pinId)!);

      expect(rw.points[0].x).toBeCloseTo(p1.x, 4);
      expect(rw.points[0].y).toBeCloseTo(p1.y, 4);
      expect(rw.points[rw.points.length - 1].x).toBeCloseTo(p2.x, 4);
      expect(rw.points[rw.points.length - 1].y).toBeCloseTo(p2.y, 4);
    }
  });

  it('routes around an intermediate obstacle component instead of cutting through its body', () => {
    const library = makeLibrary();
    const circuit: CircuitData = {
      instances: [
        {
          id: 'r1',
          componentId: 'builtin-resistor',
          label: 'R1',
          position: { x: -40, y: 0, z: 0 },
          rotationDeg: 0,
        },
        {
          id: 'blocker',
          componentId: 'builtin-arduino-uno',
          label: 'U1',
          position: { x: 0, y: 0, z: 0 },
          rotationDeg: 0,
        },
        {
          id: 'r2',
          componentId: 'builtin-resistor',
          label: 'R2',
          position: { x: 60, y: 0, z: 0 },
          rotationDeg: 0,
        },
      ],
      wires: [
        {
          id: 'w-around',
          from: { instanceId: 'r1', pinId: 'p2' },
          to: { instanceId: 'r2', pinId: 'p1' },
          color: '#38bdf8',
        },
      ],
    };

    const routed = routeCircuitWires(circuit.instances, circuit.wires, library);
    const pts = routed['w-around'].points;
    const blockerBox = getInstanceObstacle(
      circuit.instances[1],
      library['builtin-arduino-uno'],
      0
    );

    // Every interior vertex must lie outside the blocker's body
    for (let i = 1; i < pts.length - 1; i++) {
      const inside =
        pts[i].x > blockerBox.minX &&
        pts[i].x < blockerBox.maxX &&
        pts[i].y > blockerBox.minY &&
        pts[i].y < blockerBox.maxY;
      expect(inside).toBe(false);
    }
  });
});
