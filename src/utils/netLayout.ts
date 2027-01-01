import type { CircuitData, ComponentDefinition, NetLabel, Vec2 } from '../types/circuit';
import { getPinWorld2D } from './geometry';
import { busTap } from './nets';
import { getCircuitBounds2D, getInstanceObstacle, type RoutedWire } from './wireRouting';

interface Tag extends NetLabel {
  at: Vec2;
  x: number;
  y: number;
  width: number;
  bus?: string;
}

/** Derive all leaders and bus spines from actual pads and routed paths, never saved coordinates. */
export function layoutNets(circuit: CircuitData, library: Record<string, ComponentDefinition>,
  wires: Record<string, RoutedWire>, schematic: boolean) {
  const bounds = getCircuitBounds2D(circuit.instances, library, wires);
  const tags: Tag[] = [];
  const spines: { name: string; left: number; right: number; y: number; taps: Tag[] }[] = [];
  if (!circuit.netLabels?.length) return { bounds, tags, spines };

  const parts = new Map(circuit.instances.map((p) => [p.id, p]));
  // Reserve short horizontal rows for the tags so adjacent header pins stay legible.
  const rows = new Map<number, { left: number; right: number }[]>();
  for (const label of circuit.netLabels) {
    const { target, name } = label;
    const width = name.length * 1.66 + 3.6;
    let at: Vec2;
    let x: number;
    let y: number;
    if ('wireId' in target) {
      const wire = wires[target.wireId];
      if (!wire) continue;
      at = wire.labelPos;
      x = at.x;
      y = at.y - 5.5;
    } else {
      const part = parts.get(target.instanceId);
      const def = part && library[part.componentId];
      const pin = def?.pins.find((p) => p.id === target.pinId);
      if (!part || !def || !pin) continue;
      at = getPinWorld2D(part, pin);
      const box = getInstanceObstacle(part, def, 0);
      const side = at.x < part.position.x ? -1 : 1;
      const vertical = Math.abs(at.y - part.position.y) * def.dimensions.width
        > Math.abs(at.x - part.position.x) * def.dimensions.depth;
      x = vertical ? at.x : (side < 0 ? box.minX : box.maxX) + side * (width / 2 + 3.2);
      const clearance = def.category === 'microcontroller' && !schematic ? 14 : 4;
      y = !vertical ? at.y : at.y < part.position.y ? box.minY - clearance : box.maxY + clearance;
    }
    const left = x - width / 2;
    const right = x + width / 2;
    const step = y > at.y ? 1 : -1;
    let row = Math.round(y / 5);
    while (rows.get(row)?.some((r) => left < r.right + 1 && right > r.left - 1)) row += step;
    const occupied = rows.get(row) ?? [];
    occupied.push({ left, right });
    rows.set(row, occupied);
    y = row * 5;
    tags.push({ ...label, at, x, y, width, bus: busTap(name)?.bus });
    bounds.minX = Math.min(bounds.minX, left);
    bounds.maxX = Math.max(bounds.maxX, right);
    bounds.minY = Math.min(bounds.minY, y - 3);
    bounds.maxY = Math.max(bounds.maxY, y + 3);
  }
  if (schematic) {
    for (const bus of circuit.buses ?? []) {
      const taps = tags.filter((t) => t.bus === bus.name);
      if (!taps.length) continue;
      const name = `${bus.name}[${bus.width - 1}:0]`;
      const left = Math.min(...taps.map((t) => t.x)) - 5;
      const right = Math.max(Math.max(...taps.map((t) => t.x)) + 6, left + name.length * 2);
      const y = bounds.minY - 7;
      spines.push({ name, left, right, y, taps });
      bounds.minX = Math.min(bounds.minX, left);
      bounds.maxX = Math.max(bounds.maxX, right);
      bounds.minY = y - 5;
    }
  }
  return { bounds, tags, spines };
}

export type NetLayout = ReturnType<typeof layoutNets>;
