import type { CircuitData, ComponentDefinition, ComponentInstance, DrawingMode, PinDefinition, PinType, Vec2, Vec3 } from '../types/circuit';
import type { IssueTarget } from '../simulation/electricalRules';
import { classifyComponent } from '../simulation/netlist';
import { getInstanceObstacle, type RoutedWire } from './wireRouting';
import { findPin, getPinWorld2D, getPinWorld3D, snapToGrid } from './geometry';

export const PIN_COLORS: Record<PinType, string> = {
  power: '#dc2626', ground: '#71717a', digital: '#3b82f6', analog: '#8b5cf6',
  pwm: '#059669', communication: '#d97706', passive: '#a1a1aa',
};

export function svgToDataUri(svg: string) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Slow the indicator by 40× in both views so the four blades remain legible at 3000 RPM. */
export function motorIndicatorDeg(turns = 0) {
  return (turns % 40) * (360 / 40);
}

export interface IssueLocation extends Vec3 {
  span: number;
}

/** Resolve the same target in either drawing or on the 3D workbench. A routed
 * wire has a 2D number badge; in 3D follow it to its physical terminal. */
export function locateIssue(target: IssueTarget, circuit: CircuitData,
  library: Record<string, ComponentDefinition>, drawingRoutes?: Record<string, RoutedWire>): IssueLocation | null {
  if ('wireId' in target) {
    const badge = drawingRoutes?.[target.wireId]?.labelPos;
    if (badge) return { ...badge, z: 0, span: 72 };
    const wire = circuit.wires.find((w) => w.id === target.wireId);
    if (!wire) return null;
    const endpoint = [wire.from, wire.to].find(({ instanceId, pinId }) => {
      const part = circuit.instances.find((p) => p.id === instanceId);
      return part && findPin(library[part.componentId], pinId);
    });
    return locateIssue(endpoint ?? wire.from, circuit, library, drawingRoutes)
      ?? locateIssue(wire.to, circuit, library, drawingRoutes);
  }
  const part = circuit.instances.find((p) => p.id === target.instanceId);
  if (!part) return null;
  const def = library[part.componentId];
  const pin = 'pinId' in target && findPin(def, target.pinId);
  if (pin) {
    if (drawingRoutes) return { ...getPinWorld2D(part, pin), z: 0, span: 60 };
    const point = getPinWorld3D(part, pin);
    return { x: point.x, y: point.z, z: point.y, span: 60 };
  }
  const size = def?.dimensions;
  return { ...part.position, z: part.position.z + (size?.height ?? 0) / 2,
    span: size ? Math.max(64, 22 + Math.hypot(size.width, size.depth)) : 64 };
}

/** A view projection only. The circuit, saved definitions and physical / 3D coordinates stay authoritative. */
export function schematicDefinition(def: ComponentDefinition): ComponentDefinition {
  const kind = classifyComponent(def);
  if (kind === 'breadboard') return def;
  if (kind === 'potentiometer') return {
    ...def, dimensions: { ...def.dimensions, width: 28, depth: 22 },
    pins: def.pins.map((pin) => ({ ...pin, position2D: pin.id === 'w'
      ? { x: 0, y: -10 } : { x: pin.id === 'a' ? -12.5 : 12.5, y: 0 } })),
  };
  if (kind === 'transistor') return {
    ...def, dimensions: { ...def.dimensions, width: 25, depth: 20 },
    pins: def.pins.map((pin) => ({ ...pin, position2D: pin.id === 'base'
      ? { x: -12.5, y: 0 } : { x: 10, y: pin.id === 'collector' ? -7.5 : 7.5 } })),
  };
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
