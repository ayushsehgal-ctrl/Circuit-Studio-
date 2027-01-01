import type { CircuitData, ComponentDefinition, PinRef, Vec2 } from '../types/circuit';
import { buildNetlist, classifyComponent, pinKey } from '../simulation/netlist';
import { bounds, mm, padCore, transform, type Bounds } from './geometry';
import { emptyLayout, otherLayer, type Footprint, type Pad, type PcbLayout, type Placement } from './model';

type Library = Record<string, ComponentDefinition>;
export interface BoardPart extends Placement {
  label: string;
  name: string;
  footprint: Footprint;
  box: Bounds;
}
export interface BoardPad extends Pad {
  id: string;
  label: string;
  ref: PinRef;
  netId: string;
  required: boolean;
}
export interface BoardNet {
  id: string;
  name: string;
  pads: BoardPad[];
}
export interface Board {
  layout: PcbLayout;
  parts: BoardPart[];
  pads: BoardPad[];
  nets: Map<string, BoardNet>;
  netByPin: Map<string, string>;
  missing: string[];
}

export function netId(board: Board, ref: PinRef) {
  return board.netByPin.get(pinKey(ref.instanceId, ref.pinId));
}

function through(pinId: string, x: number, y: number, square: boolean, drill = 1): Pad {
  return { pinId, x: mm(x), y: mm(y), rotation: 0, layer: 'both',
    width: 1.8, height: 1.8, drill, radius: square ? 0 : 0.9 };
}

export function headerFootprint(def: ComponentDefinition, pitch = 2.54, drill = 1): Footprint {
  return {
    name: `1 × ${def.pins.length} · ${pitch} mm`,
    pads: def.pins.map((p, i) => through(p.id, (i - (def.pins.length - 1) / 2) * pitch, 0, i === 0, drill)),
  };
}

/** Modules without a physical land pattern use a labelled off-board connector.
 * Breadboard sockets contribute electrical connections, never 238 PCB holes. */
export function footprintFor(def: ComponentDefinition): Footprint {
  if (def.footprint) return def.footprint;
  const kind = classifyComponent(def);
  if (kind === 'arduino-uno') {
    const top = ['scl', 'sda', 'aref', 'gnd3', ...Array.from({ length: 14 }, (_, i) => `d${13 - i}`)];
    const bottom = ['ioref', 'reset', '3v3', '5v', 'gnd1', 'gnd2', 'vin', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5'];
    return { name: 'Uno R3 · signal headers', pads: def.pins.map(({ id }, i) => {
      const t = top.indexOf(id), b = bottom.indexOf(id);
      // Digital 7–8 gap: 4.064 mm. Power to analog header gap: 5.08 mm.
      const x = t >= 0 ? t * 2.54 + (t >= 10 ? 1.524 : 0) : 11.684 + b * 2.54 + (b >= 7 ? 2.54 : 0);
      return through(id, x - 22.352, t >= 0 ? -24.13 : 24.13, i === 0);
    }) };
  }
  if (kind === 'esp32') return {
    name: 'DevKit · 2 × 15 · 25.4 mm',
    pads: def.pins.map(({ id }, i) => through(id, (7 - i % 15) * 2.54, i < 15 ? -12.7 : 12.7, i === 0)),
  };
  if (kind === 'led') return { ...headerFootprint(def, 2.54, 0.8), name: 'LED · 2.54 mm' };
  if (kind === 'resistor' || kind === 'diode') return { ...headerFootprint(def, 10.16, 0.9), name: 'Axial · 10.16 mm' };
  if (kind === 'capacitor') return { ...headerFootprint(def, 5.08, 0.8), name: 'Radial · 5.08 mm' };
  return headerFootprint(def);
}

export function footprintBounds(fp: Footprint) {
  const corners: Vec2[] = [];
  for (const pad of fp.pads) {
    const b = bounds(padCore(pad), pad.radius);
    corners.push({ x: b.left, y: b.top }, { x: b.right, y: b.bottom });
  }
  return bounds(corners.length ? corners : [{ x: 0, y: 0 }], 0.7);
}

export function placePoint(p: Vec2, place: Placement) {
  return transform({ x: place.side === 'B.Cu' ? -p.x : p.x, y: p.y }, place, place.rotation);
}

export function placePad(pad: Pad, place: Placement): Pad {
  const flip = place.side === 'B.Cu';
  return {
    ...pad, ...placePoint(pad, place), rotation: place.rotation + (flip ? -pad.rotation : pad.rotation),
    layer: flip && pad.layer !== 'both' && pad.layer !== 'hole' ? otherLayer(pad.layer) : pad.layer,
    mask: flip && (pad.mask === 'F.Cu' || pad.mask === 'B.Cu') ? otherLayer(pad.mask) : pad.mask,
  };
}

export function corners(b: Bounds) {
  return [{ x: b.left, y: b.top }, { x: b.right, y: b.top },
    { x: b.right, y: b.bottom }, { x: b.left, y: b.bottom }];
}

/** Derive an initial layout without marking legacy projects dirty. After the
 * first edit, existing placements are fixed and new parts fill free space. */
export function syncLayout(circuit: CircuitData, library: Library): PcbLayout {
  const saved = circuit.pcb;
  const previous = new Map(saved?.placements.map((p) => [p.instanceId, p]));
  const placements: Placement[] = [];
  const occupied: Bounds[] = [];
  const fresh: { id: string; box: Bounds }[] = [];
  for (const { id, componentId } of circuit.instances) {
    const def = library[componentId];
    if (!def || classifyComponent(def) === 'breadboard' || (!def.pins.length && !def.footprint)) continue;
    const p = previous.get(id);
    const box = footprintBounds(p?.footprint ?? footprintFor(def));
    if (!p) fresh.push({ id, box });
    else {
      placements.push(p);
      occupied.push(bounds(corners(box).map((v) => placePoint(v, p))));
    }
  }
  if (saved && !fresh.length && placements.length === previous.size) return saved;
  if (!saved && !fresh.length) return emptyLayout();
  const area = fresh.reduce((a, { box }) => a + (box.width + 9) * (box.height + 9), 0);
  const width = saved ? bounds(saved.outline).right : Math.max(50, Math.sqrt(area * 1.65),
    ...fresh.map(({ box }) => box.width + 14));
  const gap = 5;
  let x = gap, y = gap, row = 0;
  for (const { id, box } of fresh) {
    for (;;) {
      if (x > gap && x + box.width + gap > width) {
        x = gap;
        y += row + gap;
        row = 0;
      }
      const hit = occupied.find((b) => x < b.right + gap && x + box.width + gap > b.left
        && y < b.bottom + gap && y + box.height + gap > b.top);
      if (!hit) break;
      x = hit.right + gap;
      row = Math.max(row, hit.bottom - y);
    }
    placements.push({ instanceId: id, x: mm(x - box.left), y: mm(y - box.top), rotation: 0, side: 'F.Cu' });
    x += box.width + gap;
    row = Math.max(row, box.height);
  }
  if (saved) return { ...saved, placements };
  const height = Math.max(30, Math.ceil((y + row + gap) / 5) * 5);
  const w = Math.ceil(width / 5) * 5;
  const extent = bounds(fresh.flatMap(({ box }, i) => corners(box).map((p) => placePoint(p, placements[i]))));
  for (const p of placements) {
    p.x = mm(p.x + (w - extent.width) / 2 - extent.left);
    p.y = mm(p.y + (height - extent.height) / 2 - extent.top);
  }
  return { ...emptyLayout(w, height), placements };
}

export function resolveBoard(circuit: CircuitData, library: Library, layout = syncLayout(circuit, library)): Board {
  const graph = buildNetlist(circuit, library);
  const names = new Map<string, string>();
  const named = new Set(graph.namedPins.values());
  for (const [name, key] of graph.namedPins) names.set(graph.uf.find(key), name);
  const instances = new Map(circuit.instances.map((p) => [p.id, p]));
  const board: Board = { layout, parts: [], pads: [], nets: new Map(), netByPin: new Map(), missing: [] };
  for (const p of layout.placements) {
    const inst = instances.get(p.instanceId);
    if (!inst) continue;
    const def = library[inst.componentId];
    if (!def) continue;
    const footprint = p.footprint ?? footprintFor(def);
    board.parts.push({ ...p, footprint, name: def.name, label: inst.label, box: footprintBounds(footprint) });
    const pins = new Map(def.pins.map((pin) => [pin.id, pin]));
    for (const local of footprint.pads) {
      const ref = { instanceId: inst.id, pinId: local.pinId };
      const id = pinKey(inst.id, local.pinId);
      const pin = pins.get(local.pinId);
      const root = graph.root(ref);
      const label = `${inst.label}.${pin?.name ?? local.pinId}`;
      const isHole = local.layer === 'hole';
      // Internally tied, unused header pins aren't extra routing obligations.
      const required = !isHole && (graph.wiredPins.has(id) || named.has(id));
      const pad = { ...placePad(local, p), ref, id, netId: root, required, label };
      board.pads.push(pad);
      if (isHole) continue;
      if (!pin) {
        board.missing.push(label);
        continue;
      }
      pins.delete(local.pinId);
      board.netByPin.set(id, root);
      if (required) {
        const net = board.nets.get(root) ?? { id: root, name: names.get(root) ?? label, pads: [] };
        net.pads.push(pad);
        board.nets.set(root, net);
      }
    }
    for (const pin of pins.values()) board.missing.push(`${inst.label}.${pin.name}`);
  }
  for (const inst of circuit.instances) if (!library[inst.componentId]) board.missing.push(inst.label);
  return board;
}
