import { CircuitDataSchema, ComponentDefinitionSchema, MAX_PARTS, MAX_ZIP_ENTRIES } from '../schemas/validation';
import type { CircuitData, ComponentDefinition, NetLabel, PinDefinition, PinRef, Vec2 } from '../types/circuit';
import { generateId } from '../utils/fragments';
import { MAX_NET_LABELS } from '../utils/nets';
import { placePad } from './board';
import { bounds, distance, EPS, mm, padCore } from './geometry';
import { arcPoints, readProfile, xy } from './kicadProfile';
import { emptyLayout, otherLayer, type Footprint, type Layer, type Pad, type PcbLayout, type Placement } from './model';
import { atom, child, children, numeric, parseSexpr, type Sexpr } from './sexpr';

export interface KicadProject {
  circuit: CircuitData & { pcb: PcbLayout };
  components: ComponentDefinition[];
  netCount: number;
}

function unique(used: Set<string>, base: string, limit: number) {
  let name = base.slice(0, limit);
  for (let i = 2; used.has(name); i++) {
    const suffix = `_${i}`;
    name = base.slice(0, limit - suffix.length) + suffix;
  }
  used.add(name);
  return name;
}

function field(fp: Sexpr, key: string) {
  const match = (n: Sexpr) => atom(n).toLowerCase() === key;
  const prop = children(fp, 'property').find(match) ?? children(fp, 'fp_text').find(match);
  return prop && atom(prop, 2).trim();
}

/** Project labels give every imported terminal the same connectivity in the
 * schematic, rules engine and PCB. Sanitize on display, never on lookup. */
function netTable(root: Sexpr, notes: Set<string>) {
  const byCode = new Map<string, string>();
  const aliases = new Map<string, string>();
  const used = new Set<string>();
  const anchors = new Map<string, PinRef>();
  const netLabels: NetLabel[] = [];
  function name(n: Sexpr) {
    const code = atom(n);
    if (!code || code === '0') return '';
    const inline = atom(n, 2);
    if (/^\d+$/.test(code) && inline) {
      if (byCode.has(code) && byCode.get(code) !== inline) throw new Error(`Conflicting names for KiCad net ${code}.`);
      byCode.set(code, inline);
    }
    return byCode.get(code) || inline || (/^\d+$/.test(code) ? `Net-${code}` : code);
  }
  for (const n of children(root, 'net')) name(n);
  function attach(node: Sexpr, target: PinRef) {
    const raw = name(child(node, 'net'));
    if (!raw) return;
    if (netLabels.length >= MAX_NET_LABELS) throw new Error('Too many connected KiCad pads (maximum 10,000).');
    if (!aliases.has(raw)) {
      const label = unique(used, raw.replace(/[^a-zA-Z0-9_+./#-]/g, '_'), 40);
      if (label !== raw) notes.add('Some net names were adapted to unique schematic labels.');
      aliases.set(raw, label);
      anchors.set(raw, target);
    }
    netLabels.push({ name: aliases.get(raw)!, target });
  }
  function anchor(node: Sexpr): PinRef {
    const raw = name(child(node, 'net'));
    const pin = anchors.get(raw);
    if (pin) return pin;
    // Retain unassigned artwork as orphan copper, never bind it to a nearby pad.
    notes.add('Copper without a matching pad is marked unassigned in DRC.');
    return { instanceId: 'kicad-unassigned', pinId: raw.slice(0, 64) || 'NC' };
  }
  return { attach, anchor, netLabels, anchors };
}

function readPad(node: Sexpr, pinId: string, placement: Placement, notes: Set<string>): Pad | null {
  const at = child(node, 'at'), size = child(node, 'size'), layers = child(node, 'layers');
  const type = atom(node, 2), shape = atom(node, 3);
  const back = placement.side === 'B.Cu';
  const local = (side: Layer) => back ? otherLayer(side) : side;
  const side = layers.includes('F.Cu') ? 'F.Cu' : layers.includes('B.Cu') ? 'B.Cu' : null;
  const hole = type === 'np_thru_hole';
  const plated = type === 'thru_hole';
  if (!hole && !plated && !side) {
    notes.add('Pads without front or back copper were skipped.');
    return null;
  }
  const drillNode = child(node, 'drill');
  const oval = atom(drillNode) === 'oval';
  const dx = hole || plated ? numeric(drillNode, oval ? 2 : 1) : 0;
  const dy = oval ? numeric(drillNode, 3) : dx;
  const drill = Math.min(dx, dy);
  const width = hole ? dx : numeric(size), height = hole ? dy : numeric(size, 2);
  let radius = 0;
  if (hole || shape === 'circle' || shape === 'oval') radius = Math.min(width, height) / 2;
  else if (shape === 'roundrect') radius = Math.min(width, height) * numeric(child(node, 'roundrect_rratio'), 1, 0.25);
  else if (shape === 'custom') {
    if (atom(child(child(node, 'options'), 'anchor')) !== 'rect') radius = Math.min(width, height) / 2;
    notes.add('Custom pads retain only their anchor shape; pad primitives were skipped.');
  } else if (shape !== 'rect') notes.add('Unsupported pad shapes were approximated by rectangles.');
  if (child(drillNode, 'offset').length || child(node, 'chamfer').length || child(node, 'padstack').length
    || child(node, 'rect_delta').length) notes.add('Drill offsets, chamfers and per-layer pad geometry were simplified.');
  const frontMask = layers.includes('*.Mask') || layers.includes('F.Mask');
  const backMask = layers.includes('*.Mask') || layers.includes('B.Mask');
  // KiCad stores already-reflected local coordinates and absolute pad angles.
  // Undo that reflection here. placePad() then handles future flips normally.
  return {
    pinId, x: numeric(at) * (back ? -1 : 1) || 0, y: numeric(at, 2),
    rotation: ((-numeric(at, 3, 0) - placement.rotation) * (back ? -1 : 1)) % 360 || 0,
    width, height, radius, drill,
    ...(oval && dx !== dy && { slot: { axis: dx > dy ? 'x' : 'y', length: Math.max(dx, dy) } }),
    layer: hole ? 'hole' : plated ? 'both' : local(side!),
    mask: frontMask && backMask ? 'both' : frontMask ? local('F.Cu') : backMask ? local('B.Cu') : 'none',
    paste: layers.includes('*.Paste') || layers.includes(`${side?.[0]}.Paste`),
  };
}

// A .kicad_pcb describes physical lands, not electrical behaviour. Supply a
// general-purpose pin block without guessing a driver, polarity or power rail.
function connector(id: string, name: string, footprint: Footprint, pins: PinDefinition[]): ComponentDefinition {
  const left = Math.ceil(pins.length / 2);
  const depth = Math.max(15, (left + 1) * 5);
  for (const [i, pin] of pins.entries()) {
    const x = i < left ? -12 : 12, y = (i % left + 1) * 5 - depth / 2;
    pin.position2D = { x, y };
    pin.position3D = { x, y: 2, z: y };
  }
  const parsed = ComponentDefinitionSchema.safeParse({
    id, name, footprint, pins, schemaVersion: '1.0.0', category: 'custom',
    description: `KiCad · ${footprint.name}`, dimensions: { width: 24, height: 2, depth },
    electricalLimits: {}, symbol2D: { kind: 'builtin' },
    model3D: { kind: 'builtin', scale: 1, offset: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
  });
  if (!parsed.success) throw new Error(`Invalid footprint ${footprint.name}: ${parsed.error.issues[0].message}`);
  return parsed.data;
}

function readCopper(root: Sexpr, layout: PcbLayout, nets: ReturnType<typeof netTable>, notes: Set<string>) {
  const defaultDrill = numeric(child(child(root, 'setup'), 'via_drill'), 1, 0);
  for (const node of root) {
    if (!Array.isArray(node)) continue;
    if (node[0] === 'segment' || node[0] === 'arc') {
      const layer = atom(child(node, 'layer'));
      if (layer !== 'F.Cu' && layer !== 'B.Cu') {
        notes.add('Only front and back copper layers were imported.');
        continue;
      }
      const points = node[0] === 'arc' ? arcPoints(node) : [xy(child(node, 'start')), xy(child(node, 'end'))];
      const net = nets.anchor(node), width = numeric(child(node, 'width'));
      for (let i = 1; i < points.length; i++) {
        const start = points[i - 1], end = points[i];
        if (distance(start, end) < EPS) continue;
        if (layout.tracks.length >= 30000) throw new Error('KiCad board exceeds the 30,000 track limit.');
        layout.tracks.push({ id: `seg${layout.tracks.length + 1}`, net, start, end, width, layer });
      }
    } else if (node[0] === 'via') {
      const layers = child(node, 'layers');
      if (node.includes('blind') || node.includes('micro') || (layers.length && !(layers.includes('F.Cu') && layers.includes('B.Cu')))) {
        notes.add('Blind, buried and micro vias were skipped.');
        continue;
      }
      if (layout.vias.length >= 5000) throw new Error('KiCad board exceeds the 5,000 via limit.');
      const drill = numeric(child(node, 'drill'), 1, defaultDrill);
      if (!drill) notes.add('Missing via drills were set to 0.4 mm.');
      layout.vias.push({ id: `via${layout.vias.length + 1}`, net: nets.anchor(node), ...xy(child(node, 'at')),
        diameter: numeric(child(node, 'size')), drill: drill || 0.4 });
    }
  }
}

/** Translate the drawing sheet to a common top-left board origin. Local pads
 * and the independent, generated schematic positions do not move. */
function normalize(layout: PcbLayout, extent: Vec2[], notes: Set<string>) {
  if (!layout.outline.length) {
    for (const t of layout.tracks) extent.push(t.start, t.end);
    extent.push(...layout.vias);
    if (!extent.length) throw new Error('No board edges, pads or copper in this KiCad file.');
    const b = bounds(extent, 5);
    layout.outline = [{ x: b.left, y: b.top }, { x: b.right, y: b.top }, { x: b.right, y: b.bottom }, { x: b.left, y: b.bottom }];
    notes.add('No Edge.Cuts found. A rectangular board was fitted around the layout.');
  }
  const { left, top } = bounds(layout.outline);
  const shift = <T extends Vec2>(p: T): T => ({ ...p, x: mm(p.x - left), y: mm(p.y - top) });
  layout.outline = layout.outline.map(shift);
  layout.cutouts = layout.cutouts.map((loop) => loop.map(shift));
  layout.placements = layout.placements.map(shift);
  layout.tracks = layout.tracks.map((t) => ({ ...t, start: shift(t.start), end: shift(t.end) }));
  layout.vias = layout.vias.map(shift);
}

export function importKicad(text: string): KicadProject {
  const root = parseSexpr(text, 'kicad_pcb');
  const notes = new Set<string>();
  const fps = [...children(root, 'footprint'), ...children(root, 'module')];
  if (fps.length > MAX_PARTS) throw new Error(`Maximum of ${MAX_PARTS} footprints exceeded.`);
  if (child(root, 'layers').some((layer) => Array.isArray(layer) && /^In\d+\.Cu$/.test(atom(layer)))) {
    notes.add('Only front and back copper layers were imported.');
  }
  if (child(root, 'zone').length || fps.some((fp) => child(fp, 'zone').length)) {
    notes.add('Copper pours, filled zones and keepout areas were skipped.');
  }
  const layout = emptyLayout();
  const { outline, cutouts } = readProfile(root, fps, notes);
  layout.outline = outline ?? [];
  layout.cutouts = cutouts;
  layout.thickness = numeric(child(child(root, 'general'), 'thickness'), 1, layout.thickness);
  const setup = child(root, 'setup');
  for (const [setting, key] of [['trace_min', 'minWidth'], ['trace_clearance', 'clearance'], ['via_min_drill', 'minDrill']] as const) {
    const value = numeric(child(setup, setting), 1, 0);
    if (value > 0) layout.rules[key] = value;
  }
  const nets = netTable(root, notes);
  const project: KicadProject = {
    circuit: { instances: [], wires: [], nextWireNumber: 1, netLabels: nets.netLabels, pcb: layout }, components: [], netCount: 0,
  };
  const definitions = new Map<string, ComponentDefinition>();
  const labels = new Set<string>();
  const extent: Vec2[] = [];
  const prefix = generateId('kicad');
  let padCount = 0;
  for (const fp of fps) {
    const pads = children(fp, 'pad');
    if (!pads.length) {
      notes.add('Graphic footprints without pads were skipped.');
      continue;
    }
    const i = project.circuit.instances.length + 1, instanceId = `k${i}`;
    const label = unique(labels, field(fp, 'reference') || `U${i}`, 64);
    const fpName = (atom(fp).trim() || label).slice(0, 180);
    const name = (field(fp, 'value') || fpName.split(':').at(-1) || label).slice(0, 120);
    const at = child(fp, 'at');
    const placement: Placement = { instanceId, ...xy(at), rotation: -numeric(at, 3, 0) % 360 || 0,
      side: atom(child(fp, 'layer')) === 'B.Cu' ? 'B.Cu' : 'F.Cu' };
    const footprint: Footprint = { name: fpName, pads: [] };
    const pins: PinDefinition[] = [];
    const used = new Set<string>();
    for (const node of pads) {
      const number = atom(node).trim() || `M${used.size + 1}`;
      const pinId = unique(used, number.replace(/:/g, '_'), 64);
      const pad = readPad(node, pinId, placement, notes);
      if (!pad) continue;
      if (footprint.pads.length >= 256) throw new Error(`${label} exceeds the 256 pad limit.`);
      if (++padCount > 30000) throw new Error('Too many pads in KiCad board.');
      footprint.pads.push(pad);
      if (!layout.outline.length) {
        const world = placePad(pad, placement), b = bounds(padCore(world), world.radius);
        extent.push({ x: b.left, y: b.top }, { x: b.right, y: b.bottom });
      }
      if (pad.layer === 'hole') continue;
      const fn = atom(child(node, 'pinfunction'));
      pins.push({ id: pinId, name: (fn && fn !== number ? `${pinId} ${fn}` : pinId).slice(0, 64),
        type: 'passive', position2D: { x: 0, y: 0 }, position3D: { x: 0, y: 0, z: 0 } });
      nets.attach(node, { instanceId, pinId });
    }
    if (!footprint.pads.length) continue;
    const key = JSON.stringify([name, footprint, pins.map((p) => p.name)]);
    let def = definitions.get(key);
    if (!def) {
      if (definitions.size >= MAX_ZIP_ENTRIES - 3) throw new Error('Too many unique component definitions for a .csp project.');
      def = connector(`${prefix}-${definitions.size}`, name, footprint, pins);
      definitions.set(key, def);
      project.components.push(def);
    }
    layout.placements.push(placement);
    project.circuit.instances.push({ id: instanceId, componentId: def.id, label, position: { x: 0, y: 0, z: 0 }, rotationDeg: 0 });
  }

  readCopper(root, layout, nets, notes);
  normalize(layout, extent, notes);
  if (notes.size) layout.importNotes = [...notes];
  project.netCount = nets.anchors.size;
  // Leave enough room for signal tags on both sides of the generated symbols.
  const instances = project.circuit.instances;
  const longest = nets.netLabels.reduce((n, l) => Math.max(n, l.name.length), 0);
  const pitch = Math.max(100, 80 + 3.5 * longest);
  const columns = Math.max(1, Math.ceil(Math.sqrt(instances.length * 0.6)));
  const heights = new Map(project.components.map((def) => [def.id, def.dimensions.depth]));
  let y = 0;
  for (let i = 0; i < instances.length; i += columns) {
    const row = instances.slice(i, i + columns);
    const height = Math.max(20, ...row.map((inst) => heights.get(inst.componentId)!));
    row.forEach((part, j) => { part.position = { x: pitch * j, y: y + height / 2, z: 0 }; });
    y += height + 25;
  }
  const result = CircuitDataSchema.safeParse(project.circuit);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`Invalid KiCad board (${issue.path.join('.')}): ${issue.message}`);
  }
  return project;
}
