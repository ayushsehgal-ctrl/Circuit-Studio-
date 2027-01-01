import type { ExportProjectInput } from '../formats/csp';
import { CircuitDataSchema } from '../schemas/validation';
import { partValue } from './bom';
import { definitionKey, sameAsset } from './fragments';

export type Change = 'added' | 'removed' | 'changed';
type Marks = Map<string, Change>;
export interface VersionMarks {
  parts: Marks;
  wires: Marks;
  placements: Marks;
  copper: Marks;
}

// Both sides go through the same schemas before comparison, so object field
// order, omitted optional fields and archive-local file paths aren't edits.
const different = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);

function compareItems<T>(left: T[], right: T[], key: (item: T) => string, changed: (a: T, b: T) => boolean = different) {
  const first = new Map(left.map((item) => [key(item), item]));
  const second = new Map(right.map((item) => [key(item), item]));
  const marks: Marks = new Map();
  for (const [id, item] of first) {
    const next = second.get(id);
    if (!next) marks.set(id, 'removed');
    else if (changed(item, next)) marks.set(id, 'changed');
  }
  for (const id of second.keys()) if (!first.has(id)) marks.set(id, 'added');
  return marks;
}

function changedDefinitions(left: ExportProjectInput, right: ExportProjectInput) {
  const changed = new Set<string>();
  const models = new Map<string, boolean>();
  for (const [id, before] of Object.entries(left.library)) {
    const after = right.library[id];
    if (!after || definitionKey(before) !== definitionKey(after)) {
      changed.add(id);
      continue;
    }
    const assetId = before.model3D.assetId;
    if (!assetId) continue;
    if (!models.has(assetId)) {
      const a = left.assets[assetId], b = right.assets[assetId];
      models.set(assetId, !a || !b || !sameAsset(a, b));
    }
    if (models.get(assetId)) changed.add(id);
  }
  return changed;
}

/** Match electrical, mechanical and copper objects by stable ID, not array index
 * or mutable reference designator. Summaries also cover non-visual changes. */
export function compareProjects(left: ExportProjectInput, right: ExportProjectInput) {
  const a = CircuitDataSchema.parse(left.circuit), b = CircuitDataSchema.parse(right.circuit);
  const definitions = changedDefinitions(left, right);
  const byId = (v: { id: string }) => v.id;
  const marks: VersionMarks = {
    parts: compareItems(a.instances, b.instances, byId, (p, q) =>
      definitions.has(p.componentId) || different(p, q)),
    wires: compareItems(a.wires, b.wires, byId),
    placements: compareItems(a.pcb?.placements ?? [], b.pcb?.placements ?? [], (p) => p.instanceId),
    copper: new Map([
      ...compareItems(a.pcb?.tracks ?? [], b.pcb?.tracks ?? [], byId),
      ...compareItems(a.pcb?.vias ?? [], b.pcb?.vias ?? [], byId),
    ]),
  };
  const details: Record<Change, string[]> = { added: [], removed: [], changed: [] };
  const oldParts = new Map(a.instances.map((p) => [p.id, p]));
  const parts = new Map([...a.instances, ...b.instances].map((p) => [p.id, p]));
  const wires = new Map([...a.wires, ...b.wires].map((w) => [w.id, w]));
  for (const [id, change] of marks.parts) {
    const p = oldParts.get(id), q = parts.get(id)!;
    if (!p || change !== 'changed') { details[change].push(q.label); continue; }
    const reason: string[] = [];
    if (p.componentId !== q.componentId || definitions.has(p.componentId)) reason.push('definition');
    if (different(p.position, q.position)) reason.push('moved');
    if (p.rotationDeg !== q.rotationDeg) reason.push('rotated');
    if (p.groupId !== q.groupId) reason.push('group');
    const u = p.properties, v = q.properties;
    if (u?.sketchCode !== v?.sketchCode || u?.sketchFileName !== v?.sketchFileName
      || different(u?.sketchFiles, v?.sketchFiles) || u?.boardFqbn !== v?.boardFqbn) reason.push('sketch');
    if (u?.firmwareHex !== v?.firmwareHex || u?.firmwareFileName !== v?.firmwareFileName) reason.push('firmware');
    const oldValue = partValue(left.library[p.componentId], p), newValue = partValue(right.library[q.componentId], q);
    if (oldValue && newValue && oldValue !== newValue) reason.push(`${oldValue} → ${newValue}`);
    if (!reason.length && different(u, v)) reason.push('properties');
    const label = p.label === q.label ? q.label : `${p.label} → ${q.label}`;
    details.changed.push(reason.length ? `${label} (${reason.join(', ')})` : label);
  }
  for (const [id, change] of marks.wires) details[change].push(wires.get(id)?.label || 'wire');
  for (const [id, change] of marks.placements) details[change].push(`${parts.get(id)?.label ?? id} placement`);
  const vias = new Set([...(a.pcb?.vias ?? []), ...(b.pcb?.vias ?? [])].map(byId));
  for (const change of ['added', 'removed', 'changed'] as const) {
    let via = 0, track = 0;
    for (const [id, kind] of marks.copper) if (kind === change) {
      if (vias.has(id)) via++; else track++;
    }
    if (track) details[change].push(`${track} track${track === 1 ? '' : 's'}`);
    if (via) details[change].push(`${via} via${via === 1 ? '' : 's'}`);
  }
  if (!!a.pcb !== !!b.pcb) details[b.pcb ? 'added' : 'removed'].push('PCB layout');
  if (a.pcb && b.pcb) {
    if (different(a.pcb.outline, b.pcb.outline) || different(a.pcb.cutouts, b.pcb.cutouts)
      || a.pcb.thickness !== b.pcb.thickness) details.changed.push('board profile');
    if (different(a.pcb.rules, b.pcb.rules)) details.changed.push('design rules');
    if (different(a.pcb.importNotes, b.pcb.importNotes)) details.changed.push('import notes');
  }
  if (different(a.bom, b.bom)) details.changed.push('BOM prices or currency');
  if (different(a.netLabels ?? [], b.netLabels ?? [])) details.changed.push('net labels');
  if (different(a.buses ?? [], b.buses ?? [])) details.changed.push('buses');
  if (left.projectName !== right.projectName) details.changed.push(`name: ${left.projectName} → ${right.projectName}`);
  return { marks, details };
}
