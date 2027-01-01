import type { CircuitData, ComponentDefinition, ComponentInstance, Vec2 } from '../types/circuit';
import { normalizeAngle, rotate2D } from './geometry';
import { getInstanceObstacle } from './wireRouting';

export interface Selection {
  selectedInstanceIds: string[];
  selectedWireIds: string[];
}

/** The last selected part is also the inspector and serial monitor target. */
export function selection(selectedInstanceIds: string[] = [], selectedWireIds: string[] = []) {
  return {
    selectedInstanceIds, selectedWireIds,
    selectedInstanceId: selectedInstanceIds.at(-1) ?? null,
    selectedWireId: selectedInstanceIds.length ? null : selectedWireIds.at(-1) ?? null,
  };
}

export function withGroups(circuit: CircuitData, ids: string[]) {
  const parts = new Set(ids);
  const groups = new Set(circuit.instances.filter((i) => parts.has(i.id) && i.groupId).map((i) => i.groupId));
  if (!groups.size) return [...parts];
  return [...circuit.instances.filter((i) => groups.has(i.groupId) && !parts.has(i.id)).map((i) => i.id), ...parts];
}

/** Keep the targeted part last for pin/IDE inspection while selecting its entire group. */
export function selectionForTarget(circuit: CircuitData, target: { instanceId: string } | { wireId: string }) {
  if ('wireId' in target) {
    return circuit.wires.some((w) => w.id === target.wireId) ? selection([], [target.wireId]) : selection();
  }
  return circuit.instances.some((i) => i.id === target.instanceId)
    ? selection(withGroups(circuit, [target.instanceId])) : selection();
}

export function retainedSelection(circuit: CircuitData, current: Selection) {
  const parts = new Set(circuit.instances.map((i) => i.id));
  const wires = new Set(circuit.wires.map((w) => w.id));
  return selection(withGroups(circuit, current.selectedInstanceIds.filter((id) => parts.has(id))),
    current.selectedWireIds.filter((id) => wires.has(id)));
}

export function removeItems(circuit: CircuitData, selected: Selection): CircuitData {
  const parts = new Set(selected.selectedInstanceIds);
  const wires = new Set(selected.selectedWireIds);
  const instances = circuit.instances.filter((i) => !parts.has(i.id));
  const counts = new Map<string, number>();
  for (const { groupId } of instances) if (groupId) counts.set(groupId, (counts.get(groupId) ?? 0) + 1);
  const remaining = circuit.wires.filter((w) => {
    if (parts.has(w.from.instanceId) || parts.has(w.to.instanceId)) wires.add(w.id);
    return !wires.has(w.id);
  });
  return {
    ...circuit,
    ...(circuit.pcb && parts.size > 0 && { pcb: {
      ...circuit.pcb, placements: circuit.pcb.placements.filter((p) => !parts.has(p.instanceId)),
    } }),
    instances: instances.map((i) => i.groupId && counts.get(i.groupId) === 1 ? { ...i, groupId: undefined } : i),
    wires: remaining,
    netLabels: circuit.netLabels?.filter(({ target }) =>
      'wireId' in target ? !wires.has(target.wireId) : !parts.has(target.instanceId)),
  };
}

export type Arrangement = 'left' | 'center-x' | 'right' | 'top' | 'center-y' | 'bottom' | 'distribute-x' | 'distribute-y';

export function selectionUnits(parts: ComponentInstance[], ids: string[]) {
  const selected = new Set(ids);
  const units = new Map<string, ComponentInstance[]>();
  for (const part of parts) {
    if (!selected.has(part.id)) continue;
    const id = part.groupId ? `group:${part.groupId}` : `part:${part.id}`;
    const members = units.get(id) ?? [];
    members.push(part);
    units.set(id, members);
  }
  return [...units.values()];
}

/** Transform parts and any saved waypoints on internal wires in the same edit. */
export function transformParts(circuit: CircuitData, ids: string[], transform: (pt: Vec2) => Vec2, rotation = 0): CircuitData {
  const selected = new Set(ids);
  return {
    ...circuit,
    instances: circuit.instances.map((i) => !selected.has(i.id) ? i : {
      ...i, position: { ...i.position, ...transform(i.position) },
      rotationDeg: rotation ? normalizeAngle(i.rotationDeg + rotation) : i.rotationDeg,
    }),
    wires: circuit.wires.map((w) => w.waypoints && selected.has(w.from.instanceId) && selected.has(w.to.instanceId)
      ? { ...w, waypoints: w.waypoints.map(transform) } : w),
  };
}

export function rotateParts(circuit: CircuitData, ids: string[], degrees: number) {
  const selected = new Set(ids);
  const parts = circuit.instances.filter((i) => selected.has(i.id));
  const middle = (axis: 'x' | 'y') => {
    const values = parts.map((p) => p.position[axis]);
    return (Math.min(...values) + Math.max(...values)) / 2;
  };
  const x = middle('x');
  const y = middle('y');
  return transformParts(circuit, ids, (p) => {
    const offset = rotate2D({ x: p.x - x, y: p.y - y }, degrees);
    return { x: x + offset.x, y: y + offset.y };
  }, degrees);
}

export function arrangeParts(circuit: CircuitData, ids: string[], library: Record<string, ComponentDefinition>, mode: Arrangement) {
  const horizontal = ['left', 'center-x', 'right', 'distribute-x'].includes(mode);
  const axis = horizontal ? 'x' : 'y';
  const distribute = mode.startsWith('distribute');
  const units = selectionUnits(circuit.instances, ids);
  if (units.length < (distribute ? 3 : 2) || units.some((u) => u.some((p) => !library[p.componentId]))) return circuit;
  const spans = units.map((members) => {
    const boxes = members.map((p) => getInstanceObstacle(p, library[p.componentId], 0));
    const min = Math.min(...boxes.map((b) => horizontal ? b.minX : b.minY));
    const max = Math.max(...boxes.map((b) => horizontal ? b.maxX : b.maxY));
    return { members, min, max, center: (min + max) / 2 };
  }).sort((a, b) => a.center - b.center);
  const min = Math.min(...spans.map((s) => s.min));
  const max = Math.max(...spans.map((s) => s.max));
  const spacing = (spans.at(-1)!.center - spans[0].center) / (spans.length - 1);
  const deltas = new Map<string, number>();
  spans.forEach((span, index) => {
    const delta = distribute ? spans[0].center + spacing * index - span.center
      : mode === 'left' || mode === 'top' ? min - span.min
      : mode === 'right' || mode === 'bottom' ? max - span.max : (min + max) / 2 - span.center;
    if (Math.abs(delta) > 1e-8) for (const p of span.members) deltas.set(p.id, delta);
  });
  if (!deltas.size) return circuit;
  return {
    ...circuit,
    instances: circuit.instances.map((p) => deltas.has(p.id)
      ? { ...p, position: { ...p.position, [axis]: p.position[axis] + deltas.get(p.id)! } } : p),
    wires: circuit.wires.map((w) => {
      const d = deltas.get(w.from.instanceId);
      return w.waypoints && d && d === deltas.get(w.to.instanceId)
        ? { ...w, waypoints: w.waypoints.map((pt) => ({ ...pt, [axis]: pt[axis] + d })) } : w;
    }),
  };
}
