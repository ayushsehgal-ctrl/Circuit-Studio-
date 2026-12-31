import type { ComponentDefinition, ComponentInstance, DrawingMode, PinDefinition, Vec2 } from '../types/circuit';
import { classifyComponent } from '../simulation/netlist';
import { getInstanceObstacle } from './wireRouting';
import { snapToGrid } from './geometry';

/** A view projection only. The circuit, saved definitions and physical / 3D coordinates stay authoritative. */
export function schematicDefinition(def: ComponentDefinition): ComponentDefinition {
  const kind = classifyComponent(def);
  if (kind === 'breadboard') return def;
  if (kind !== 'unsupported' && kind !== 'arduino-uno' && def.pins.length === 2) {
    const firstPin = kind === 'led' ? 'anode' : kind === 'battery' || kind === 'dc-motor' ? 'pos' : 'p1';
    const start = def.pins.find((pin) => pin.id === firstPin) ?? def.pins[0];
    return {
      ...def,
      dimensions: { ...def.dimensions, width: 25, depth: 15 },
      pins: def.pins.map((pin) => ({ ...pin, position2D: { x: pin === start ? -12.5 : 12.5, y: 0 } })),
    };
  }

  // Modules use labelled connector pins, including imported parts without a built-in symbol.
  const rightSide = (pin: PinDefinition, index: number) => kind === 'arduino-uno'
    ? /^(d\d+|gnd[12])$/.test(pin.id) : index >= Math.ceil(def.pins.length / 2);
  const left = def.pins.filter((pin, i) => !rightSide(pin, i));
  const right = def.pins.filter(rightSide);
  const height = Math.max(20, (Math.max(left.length, right.length) + 1) * 5);
  const side = (pins: PinDefinition[], x: number) => pins.map((pin, i) => ({
    ...pin, position2D: { x, y: (i + 1) * 5 - height / 2 },
  }));
  return {
    ...def,
    dimensions: { ...def.dimensions, width: 60, depth: height },
    pins: [...side(left, -30), ...side(right, 30)],
  };
}

export function drawingLibrary(library: Record<string, ComponentDefinition>, mode: DrawingMode) {
  if (mode === 'breadboard') return library;
  return Object.fromEntries(Object.entries(library).map(([id, def]) => [id, schematicDefinition(def)]));
}

/** Place new parts/copies near the original without covering an existing part in either drawing. */
export function placementOffset(existing: ComponentInstance[], incoming: ComponentInstance[], library: Record<string, ComponentDefinition>): Vec2 {
  const schematic = drawingLibrary(library, 'schematic');
  function bounds(inst: ComponentInstance) {
    const physical = getInstanceObstacle(inst, library[inst.componentId], 5);
    const symbol = getInstanceObstacle(inst, schematic[inst.componentId], 5);
    return {
      minX: Math.min(physical.minX, symbol.minX), minY: Math.min(physical.minY, symbol.minY),
      maxX: Math.max(physical.maxX, symbol.maxX), maxY: Math.max(physical.maxY, symbol.maxY),
    };
  }
  const obstacles = existing.filter((i) => library[i.componentId]).map(bounds);
  const parts = incoming.map(bounds);
  const minX = Math.min(...parts.map((p) => p.minX));
  const minY = Math.min(...parts.map((p) => p.minY));
  const maxX = Math.max(...parts.map((p) => p.maxX));
  const maxY = Math.max(...parts.map((p) => p.maxY));
  const candidates = [{ x: 0, y: 0 }];
  for (const box of obstacles) {
    const x = snapToGrid((box.minX + box.maxX - minX - maxX) / 2);
    const y = snapToGrid((box.minY + box.maxY - minY - maxY) / 2);
    candidates.push(
      { x: snapToGrid(box.maxX - minX + 2.5), y }, { x, y: snapToGrid(box.maxY - minY + 2.5) },
      { x: snapToGrid(box.minX - maxX - 2.5), y }, { x, y: snapToGrid(box.minY - maxY - 2.5) },
    );
  }
  return candidates.sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))
    .find(({ x, y }) => obstacles.every((box) => box.maxX <= minX + x || box.minX >= maxX + x
      || box.maxY <= minY + y || box.minY >= maxY + y))!;
}
