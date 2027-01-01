import { ComponentDefinitionSchema, MAX_PARTS, MAX_WIRES } from '../schemas/validation';
import type { AssetBinary, CircuitData, CircuitFragment, ComponentDefinition, PinRef } from '../types/circuit';
import { placementOffset } from './drawing';
import { busTap, MAX_BUSES, MAX_NET_LABELS } from './nets';
import { selection, type Selection } from './selection';
import { allocateNextWireLabel } from './wiringRules';

interface Workspace {
  circuit: CircuitData;
  library: Record<string, ComponentDefinition>;
  assets: Record<string, AssetBinary>;
}

export function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function captureFragment({ circuit, library, assets }: Workspace, selected: Selection): CircuitFragment {
  const parts = new Set(selected.selectedInstanceIds);
  const wireIds = new Set(selected.selectedWireIds);
  // An explicitly copied wire needs both endpoint parts to be reusable in an empty project.
  for (const wire of circuit.wires) {
    if (wireIds.has(wire.id)) {
      parts.add(wire.from.instanceId);
      parts.add(wire.to.instanceId);
    }
  }
  const instances = circuit.instances.filter((i) => parts.has(i.id));
  if (!instances.length) throw new Error('Select parts or wires first.');
  const wires = circuit.wires.filter((w) => parts.has(w.from.instanceId) && parts.has(w.to.instanceId));
  const internal = new Set(wires.map((w) => w.id));
  const netLabels = circuit.netLabels?.filter(({ target }) => 'wireId' in target
    ? internal.has(target.wireId) : parts.has(target.instanceId));
  const usedBuses = new Set(netLabels?.map((l) => busTap(l.name)?.bus));
  const buses = circuit.buses?.filter((b) => usedBuses.has(b.name));
  const components = [...new Set(instances.map((i) => i.componentId))].map((id) => {
    if (!library[id]) throw new Error(`Restore missing component ${id} before copying.`);
    return library[id];
  });
  const models = new Set<AssetBinary>();
  for (const def of components) {
    if (def.model3D.kind !== 'mesh') continue;
    const asset = def.model3D.assetId && assets[def.model3D.assetId];
    if (!asset) throw new Error(`Missing 3D model for ${def.name}.`);
    models.add(asset);
  }
  // Definitions and assets are immutable library entries. Detached component properties can be edited independently.
  return { circuit: structuredClone({ instances, wires, netLabels, buses }), components, assets: [...models] };
}

function nextName(used: Set<string>, base: string, limit: number) {
  let result = base;
  let i = 2;
  while (used.has(result)) {
    const suffix = `_${i++}`;
    result = base.slice(0, limit - suffix.length) + suffix;
  }
  used.add(result);
  return result;
}

function partLabel(used: Set<string>, label: string) {
  const prefix = label.replace(/\d+$/, '');
  if (prefix === label || !used.has(label)) return nextName(used, label, 64);
  let index = 1;
  while (used.has(`${prefix}${index}`)) index++;
  return nextName(used, `${prefix}${index}`.slice(0, 64), 64);
}

export function sameAsset(a: AssetBinary, b: AssetBinary) {
  if (a === b) return true;
  const sameBytes = (x: Uint8Array, y?: Uint8Array) => x.length === y?.length && x.every((v, i) => v === y[i]);
  return sameBytes(a.data, b.data)
    && Object.keys(a.companionFiles ?? {}).length === Object.keys(b.companionFiles ?? {}).length
    && Object.entries(a.companionFiles ?? {}).every(([path, data]) => sameBytes(data, b.companionFiles?.[path]));
}

export function definitionKey(def: ComponentDefinition) {
  // Comparing after schema normalization ignores property order and archive-local model paths.
  const normalized = ComponentDefinitionSchema.parse(def);
  if (normalized.model3D.assetId) {
    delete normalized.model3D.fileName;
    delete normalized.model3D.companionFiles;
  }
  return JSON.stringify(normalized);
}

/** A foreign model with the same ID must never replace a model already in use. */
export function mergeLibrary(workspace: Workspace, fragment: Pick<CircuitFragment, 'components' | 'assets'>) {
  const library = { ...workspace.library };
  const assets = { ...workspace.assets };
  const modelIds = new Map<string, string>();
  const componentIds = new Map<string, string>();
  for (const model of fragment.assets) {
    const existing = assets[model.id];
    const id = existing && !sameAsset(existing, model) ? generateId('asset') : model.id;
    modelIds.set(model.id, id);
    if (!existing || id !== model.id) assets[id] = id === model.id ? model : { ...model, id };
  }
  for (const def of fragment.components) {
    const existing = library[def.id];
    const oldAsset = def.model3D.assetId;
    const assetId = oldAsset && modelIds.get(oldAsset);
    const conflict = existing && (oldAsset !== assetId || (existing !== def && definitionKey(existing) !== definitionKey(def)));
    const id = conflict ? generateId('part') : def.id;
    componentIds.set(def.id, id);
    if (!existing || conflict) {
      library[id] = { ...def, id, model3D: { ...def.model3D, assetId } };
    }
  }
  return { library, assets, componentIds };
}

export function placeFragment(workspace: Workspace, fragment: CircuitFragment, asGroup = false) {
  const { circuit } = workspace;
  const incoming = fragment.circuit;
  if (!incoming.instances.length) throw new Error('The selection contains no parts.');
  if (circuit.instances.length + incoming.instances.length > MAX_PARTS || circuit.wires.length + incoming.wires.length > MAX_WIRES
    || (circuit.buses?.length ?? 0) + (incoming.buses?.length ?? 0) > MAX_BUSES
    || (circuit.netLabels?.length ?? 0) + (incoming.netLabels?.length ?? 0) > MAX_NET_LABELS) {
    throw new Error('This would exceed the project size limits.');
  }
  const { library, assets, componentIds } = mergeLibrary(workspace, fragment);
  const partIds = new Map<string, string>();
  const wireIds = new Map<string, string>();
  const groups = new Map<string, string>();
  const labels = new Set(circuit.instances.map((i) => i.label));
  const group = asGroup && incoming.instances.length > 1 ? generateId('group') : undefined;
  const added = structuredClone(incoming);
  for (const part of added.instances) {
    const componentId = componentIds.get(part.componentId);
    if (!componentId || partIds.has(part.id)) throw new Error(`Invalid part ${part.label}.`);
    part.componentId = componentId;
    const id = generateId('inst');
    partIds.set(part.id, id);
    part.id = id;
    part.label = partLabel(labels, part.label);
    if (group) part.groupId = group;
    else if (part.groupId) {
      if (!groups.has(part.groupId)) groups.set(part.groupId, generateId('group'));
      part.groupId = groups.get(part.groupId);
    }
  }
  const offset = placementOffset(circuit.instances, added.instances, library);
  for (const part of added.instances) {
    part.position.x += offset.x;
    part.position.y += offset.y;
  }
  function remapPin(pin: PinRef) {
    const instanceId = partIds.get(pin.instanceId);
    if (!instanceId) throw new Error('The selection contains a disconnected endpoint.');
    return { instanceId, pinId: pin.pinId };
  }
  let nextWireNumber = allocateNextWireLabel(circuit).nextWireNumber - 1;
  if (nextWireNumber + added.wires.length > 1_000_000) throw new Error('Wire number limit reached.');
  for (const wire of added.wires) {
    const id = generateId('wire');
    wireIds.set(wire.id, id);
    wire.id = id;
    wire.label = `W${nextWireNumber++}`;
    wire.from = remapPin(wire.from);
    wire.to = remapPin(wire.to);
    wire.waypoints = wire.waypoints?.map(({ x, y }) => ({ x: x + offset.x, y: y + offset.y }));
  }
  // Allocate one independent name per original net/bus, retaining all ties *within* the copy.
  const used = new Set([...(circuit.buses ?? []), ...(circuit.netLabels ?? [])].map((l) => l.name));
  const names = new Map<string, string>();
  const unique = (name: string) => {
    if (!names.has(name)) names.set(name, nextName(used, name, 40));
    return names.get(name)!;
  };
  for (const bus of added.buses ?? []) bus.name = unique(bus.name);
  for (const label of added.netLabels ?? []) {
    const tap = busTap(label.name);
    label.name = tap ? `${unique(tap.bus)}[${tap.index}]` : unique(label.name);
    if ('wireId' in label.target) {
      const wireId = wireIds.get(label.target.wireId);
      if (!wireId) throw new Error('Missing wire for net label.');
      label.target = { wireId };
    } else label.target = remapPin(label.target);
  }
  return {
    library, assets,
    circuit: {
      ...circuit, nextWireNumber,
      instances: [...circuit.instances, ...added.instances],
      wires: [...circuit.wires, ...added.wires],
      ...(added.netLabels?.length && { netLabels: [...(circuit.netLabels ?? []), ...added.netLabels] }),
      ...(added.buses?.length && { buses: [...(circuit.buses ?? []), ...added.buses] }),
    },
    ...selection([...partIds.values()]),
  };
}
