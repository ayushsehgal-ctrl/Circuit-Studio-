import { resolveBoard } from '../pcb/board';
import type { CircuitData, ComponentDefinition, DrawingMode } from '../types/circuit';
import { drawingLibrary } from './drawing';
import { layoutNets } from './netLayout';
import { routeCircuitWires } from './wireRouting';

export type SheetMode = DrawingMode | 'pcb';
export const sheetNames = { breadboard: 'Breadboard', schematic: 'Schematic', pcb: 'PCB layout' };
export interface DrawingSource {
  circuit: CircuitData;
  library: Record<string, ComponentDefinition>;
}

/** Only send definitions in use. Sketches, firmware and mesh binaries do not belong in drawings. */
export function drawingSource(circuit: CircuitData, library: DrawingSource['library']): DrawingSource {
  const ids = new Set(circuit.instances.map((p) => p.componentId));
  const instances = circuit.instances.map((part) => {
    if (!part.properties) return part;
    const properties = { ...part.properties };
    delete properties.firmwareHex;
    delete properties.sketchCode;
    delete properties.sketchFiles;
    return { ...part, properties };
  });
  return { circuit: { ...circuit, instances }, library: Object.fromEntries([...ids].map((id) => [id, library[id]])) };
}

export function prepareSheet({ circuit, library }: DrawingSource, mode: SheetMode) {
  const missing = circuit.instances.find((i) => !library[i.componentId]);
  if (missing) throw new Error(`Restore the component definition for ${missing.label} to draw this project.`);
  if (mode === 'pcb') return { mode, board: resolveBoard(circuit, library) } as const;
  const parts = drawingLibrary(library, mode);
  const routes = routeCircuitWires(circuit.instances, circuit.wires, parts);
  const nets = layoutNets(circuit, parts, routes, mode === 'schematic');
  const counts = new Map<string, number>();
  for (const wire of circuit.wires) {
    for (const end of [wire.from, wire.to]) {
      const key = `${end.instanceId}:${end.pinId}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return { mode, circuit, parts, routes, counts, nets } as const;
}

export type DrawingSheet = ReturnType<typeof prepareSheet>;
