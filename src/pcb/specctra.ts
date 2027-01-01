import type { PinRef, Vec2 } from '../types/circuit';
import { netId, type Board } from './board';
import { edges, EPS, mm, padPolygon } from './geometry';
import { layers, PcbLayoutSchema, type Layer, type Pad, type Track, type Via } from './model';
import { viaSize } from './route';
import { atom, child, children, MAX_BOARD_BYTES, numeric, parseSexpr, type Sexpr } from './sexpr';

// DSN distances are in the stated unit; SES distances are in resolution ticks.
// Both look down on the board with +Y up. Keep CAD text out of router syntax.
const um = (n: number) => mm(n * 1000);
const coord = (p: Vec2) => `${um(p.x)} ${um(-p.y)}`;
const viaName = (v: Pick<Via, 'diameter' | 'drill'>) => `CSV${Math.round(v.diameter * 1e6)}D${Math.round(v.drill * 1e6)}`;

/** Include a layout revision in every net token. A renamed .dsn is fine, but
 * a session for a different board, pad grouping or placement cannot be applied. */
function routingNets(board: Board) {
  const { outline, cutouts, rules, tracks, vias } = board.layout;
  const revision = JSON.stringify([
    [outline, ...cutouts].map((loop) => loop.map(coord)),
    [rules.clearance, rules.edgeClearance, rules.minWidth, rules.minDrill, rules.minRing],
    board.pads.map((p) => [p.id, p.netId, p.required, coord(p), p.rotation, p.width, p.height, p.radius, p.layer, p.drill, p.slot]),
    tracks.map((t) => [netId(board, t.net), t.layer, coord(t.start), coord(t.end), t.width]),
    vias.map((v) => [netId(board, v.net), coord(v), viaName(v)]),
  ]);
  let hash = 2166136261;
  for (let i = 0; i < revision.length; i++) hash = Math.imul(hash ^ revision.charCodeAt(i), 16777619);
  const prefix = `CS${(hash >>> 0).toString(16)}N`;
  return [...board.nets.values()].map((net, i) => ({ net, name: `${prefix}${i + 1}` }));
}

function padShapes(pad: Pad) {
  const { width, height, radius, rotation, layer } = pad;
  const sides = layer === 'both' || layer === 'hole' ? layers : [layer];
  const shape = (side: Layer) => {
    if (width === height && width === 2 * radius) return `circle ${side} ${um(width)}`;
    if (!radius && rotation % 90 === 0) {
      const [x, y] = (rotation % 180 ? [height, width] : [width, height]).map((n) => um(n / 2));
      return `rect ${side} ${-x} ${-y} ${x} ${y}`;
    }
    const points = padPolygon({ ...pad, x: 0, y: 0 });
    return `polygon ${side} 0 ${points.map(coord).join(' ')}`;
  };
  return sides.map((side) => `(shape (${shape(side)}))`).join(' ');
}

export function exportDsn(board: Board, width = board.layout.rules.minWidth) {
  const { layout, parts, pads } = board;
  const { rules, outline, cutouts } = layout;
  if (board.missing.length) throw new Error('Fix the missing PCB pads before routing.');
  const networks = routingNets(board);
  if (!networks.some(({ net }) => net.pads.length > 1)) throw new Error('Connect at least two pads in the schematic before routing.');
  const byNet = new Map(networks.map(({ name, net }) => [net.id, name]));
  function alias(ref: PinRef) {
    const name = byNet.get(netId(board, ref) ?? '');
    if (!name) throw new Error('Remove orphan tracks or vias before routing.');
    return name;
  }
  const placement: string[] = [], images: string[] = [];
  const pins = new Map<string, string>();
  const stacks = new Map<string, string>();
  let offset = 0;
  for (const [i, part] of parts.entries()) {
    if (!part.footprint.pads.length) continue;
    const image = `C${i + 1}`, id = `P${i + 1}`;
    // World-space pad rotations and layers are already reflected for B.Cu.
    placement.push(`(component ${image} (place ${id} ${coord(part)} front 0))`);
    const terms = part.footprint.pads.map((_, j) => {
      const p = pads[offset++];
      const shape = padShapes(p);
      if (!stacks.has(shape)) stacks.set(shape, `S${stacks.size + 1}`);
      pins.set(p.id, `${id}-${j + 1}`);
      return `(pin ${stacks.get(shape)} ${j + 1} ${coord({ x: p.x - part.x, y: p.y - part.y })})`;
    });
    images.push(`(image ${image} ${terms.join(' ')})`);
  }
  const stack = viaSize(layout);
  const viaStacks = new Map([stack, ...layout.vias].map((v) => [viaName(v), v.diameter]));
  const wires = layout.tracks.map((t) => `(wire (path ${t.layer} ${um(t.width)} ${coord(t.start)} ${coord(t.end)}) (net ${alias(t.net)}) (type protect))`);
  const vias = layout.vias.map((v) => `(via ${viaName(v)} ${coord(v)} (net ${alias(v.net)}) (type protect))`);
  // Reserve a few microns for polygon approximation and SES rounding.
  const rule = `(rule (width ${Math.ceil(um(Math.max(rules.minWidth, width)))}) (clearance ${Math.ceil(um(rules.clearance)) + 3}))`;
  // Freerouting treats cutouts as normal copper keepouts. The extra band
  // around each edge enforces the larger edge rule without widening all nets.
  const border = Math.ceil(2 * um(rules.edgeClearance - rules.clearance));
  const bands = border > 0 ? [outline, ...cutouts].flatMap(edges).map(([a, b], i) =>
    `    (keepout Edge${i} (path signal ${border} ${coord(a)} ${coord(b)}))`) : [];
  const dsn = [
    '(pcb CircuitStudio.dsn',
    '  (parser (string_quote ") (space_in_quoted_tokens on) (host_cad CircuitStudio))',
    '  (resolution um 10) (unit um)',
    '  (structure',
    ...layers.map((side, i) => `    (layer ${side} (type signal) (property (index ${i})))`),
    `    (boundary (path pcb 0 ${[...outline, outline[0]].map(coord).join(' ')}))`,
    ...cutouts.map((loop, i) => `    (keepout Hole${i} (polygon signal 0 ${loop.map(coord).join(' ')}))`),
    ...bands,
    `    (via ${viaName(stack)}) ${rule})`,
    '  (placement', ...placement, '  )',
    '  (library', ...images,
    ...[...stacks].map(([shape, name]) => `(padstack ${name} ${shape} (attach off))`),
    ...[...viaStacks].map(([name, size]) => `(padstack ${name} (shape (circle F.Cu ${um(size)})) (shape (circle B.Cu ${um(size)})) (attach off))`),
    '  )',
    '  (network',
    ...networks.map(({ name, net }) => `    (net ${name} (pins ${net.pads.map((p) => pins.get(p.id)).join(' ')}))`),
    `    (class DEFAULT ${networks.map((n) => n.name).join(' ')} (circuit (use_via ${viaName(stack)})) ${rule}))`,
    '  (wiring', ...wires, ...vias, '  )', ')', '',
  ].join('\n');
  if (dsn.length > MAX_BOARD_BYTES) throw new Error('Router input exceeds 16 MB.');
  return dsn;
}

function sessionScale(routes: Sexpr) {
  const res = child(routes, 'resolution');
  const units = new Map([['um', 0.001], ['mm', 1], ['mil', 0.0254], ['inch', 25.4], ['nm', 0.000001]]);
  const unit = units.get(atom(res));
  const scale = numeric(res, 2);
  if (!unit || scale <= 0) throw new Error('Unsupported router resolution.');
  return unit / scale;
}

/** A session contains copper, never authoritative changes to the placement or
 * schematic. Keep protected, manually drawn geometry (including original IDs). */
export function importSes(board: Board, text: string) {
  const routes = child(parseSexpr(text, 'session'), 'routes');
  const scale = sessionScale(routes);
  const { layout } = board;
  const nets = new Map(routingNets(board).map(({ name, net }) => [name, net]));
  const sizes = new Map([viaSize(layout), ...layout.vias].map((v) => [viaName(v), { drill: v.drill, diameter: v.diameter }]));
  const tracks = layout.tracks.slice(), vias = layout.vias.slice();
  const ids = new Set([...tracks, ...vias].map((f) => f.id));
  let serial = 0;
  function nextId() {
    while (ids.has(`ses-${++serial}`)) { /* advance past previously imported copper */ }
    return `ses-${serial}`;
  }
  const ticks = (p: Vec2) => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)}`;
  const trackKey = (t: Track) => `${netId(board, t.net)}:${t.layer}:${Math.round(t.width * 1e4)}:${[ticks(t.start), ticks(t.end)].sort()}`;
  const viaKey = (v: Via) => `${netId(board, v.net)}:${viaName(v)}:${ticks(v)}`;
  const seen = new Set([...tracks.map(trackKey), ...vias.map(viaKey)]);
  const point = (node: Sexpr, i: number) => ({ x: mm(numeric(node, i) * scale), y: mm(-numeric(node, i + 1) * scale) });
  for (const group of children(child(routes, 'network_out'), 'net')) {
    const mapped = nets.get(atom(group));
    if (!mapped) throw new Error('Session does not match this PCB. Export a fresh DSN after layout or wiring changes.');
    const net = mapped.pads[0].ref;
    for (const wire of children(group, 'wire')) {
      const path = child(wire, 'path');
      const layer = atom(path);
      if ((layer !== 'F.Cu' && layer !== 'B.Cu') || path.length < 7 || path.length % 2 === 0) {
        throw new Error('Expected an F.Cu or B.Cu wire path.');
      }
      const width = mm(numeric(path, 2) * scale);
      let start = point(path, 3);
      for (let i = 5; i < path.length; i += 2) {
        const end = point(path, i);
        if (Math.hypot(end.x - start.x, end.y - start.y) < EPS) continue;
        const track: Track = { id: nextId(), net, start, end, layer, width };
        const key = trackKey(track);
        if (!seen.has(key)) tracks.push(track);
        seen.add(key);
        if (tracks.length > 30000) throw new Error('Session exceeds the 30,000 track limit.');
        start = end;
      }
    }
    for (const hole of children(group, 'via')) {
      const size = sizes.get(atom(hole));
      if (!size) throw new Error('Unknown via padstack in router session.');
      const via = { id: nextId(), net, ...point(hole, 2), ...size };
      const key = viaKey(via);
      if (!seen.has(key)) vias.push(via);
      seen.add(key);
      if (vias.length > 5000) throw new Error('Session exceeds the 5,000 via limit.');
    }
  }
  if (tracks.length === layout.tracks.length && vias.length === layout.vias.length) {
    throw new Error('Router returned no new copper. Check placement and clearances.');
  }
  const result = PcbLayoutSchema.safeParse({ ...layout, tracks, vias });
  if (!result.success) throw new Error(`Invalid router geometry: ${result.error.issues[0].message}`);
  return result.data;
}
