import type { Vec2 } from '../types/circuit';
import { UnionFind } from '../simulation/netlist';
import { netId, type Board, type BoardPad } from './board';
import { bounds, coreDistance, distance, drillShape, edges, EPS, inside, midpoint, padCore, segmentDistance } from './geometry';
import type { Pad } from './model';

export type BoardTarget = { kind: 'part' | 'pad' | 'track' | 'via' | 'net'; id: string };
export interface Violation {
  code: 'short' | 'clearance' | 'edge' | 'width' | 'drill' | 'ring' | 'unrouted' | 'orphan' | 'isolated' | 'footprint' | 'outline';
  message: string;
  at?: Vec2;
  target?: BoardTarget;
}
export interface Airwire { from: BoardPad; to: BoardPad; netId: string }
export interface Report { count: number; issues: Violation[]; airwires: Airwire[] }

interface Feature {
  target: BoardTarget;
  key: string;
  label: string;
  net?: string;
  at: Vec2;
  core: Vec2[];
  radius: number;
  drill: number;
  slotCore?: Vec2[];
  layer: Pad['layer'];
}

// Prim's algorithm on the *remaining copper islands*. One airwire disappears
// for each physical join, regardless of the order in which pins were routed.
function airwires(pads: BoardPad[], physical: UnionFind) {
  const result: Airwire[] = [];
  if (pads.length < 2) return result;
  const groups = new Map<string, BoardPad[]>();
  for (const pad of pads) {
    const id = physical.find(`pad:${pad.id}`);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(pad);
  }
  if (groups.size < 2) return result;
  const costs = new Map<string, { length: number; from: BoardPad; to: BoardPad }>();
  let added = groups.keys().next().value!;
  while (groups.size > 1) {
    const source = groups.get(added)!;
    groups.delete(added);
    let min = Infinity;
    for (const [key, others] of groups) {
      let best = costs.get(key);
      for (const from of source) for (const to of others) {
        const length = (from.x - to.x) ** 2 + (from.y - to.y) ** 2;
        if (!best || length < best.length) best = { length, from, to };
      }
      costs.set(key, best!);
      if (best!.length < min) { min = best!.length; added = key; }
    }
    const { from, to } = costs.get(added)!;
    result.push({ from, to, netId: from.netId });
  }
  return result;
}

export function checkBoard(board: Board): Report {
  const { layout, pads, nets } = board;
  const { rules, outline, cutouts } = layout;
  const report: Report = { count: 0, issues: [], airwires: [] };
  function add(code: Violation['code'], message: string, at?: Vec2, target?: BoardTarget) {
    if (++report.count <= 500) report.issues.push({ code, message, at, target });
  }
  for (const label of board.missing) add('footprint', `${label} has no matching pad or schematic pin.`);

  const perimeter = [outline, ...cutouts].flatMap((loop, index) => edges(loop).map(([a, b]) => ({
    a, b, index, ...bounds([a, b]),
  }))).sort((a, b) => a.left - b.left);
  for (const [i, edge] of perimeter.entries()) {
    if (distance(edge.a, edge.b) < EPS) add('outline', 'Zero-length board edge.', edge.a);
    for (let j = i + 1; j < perimeter.length && perimeter[j].left <= edge.right; j++) {
      const e = perimeter[j];
      if (e.index === edge.index && (e.a === edge.b || e.b === edge.a)) continue;
      if (segmentDistance(edge.a, edge.b, e.a, e.b) < EPS) add('outline', 'Board edges intersect.', e.a);
    }
  }
  for (const loop of cutouts) {
    if (!inside(loop[0], outline) || cutouts.some((c) => c !== loop && inside(loop[0], c))) {
      add('outline', 'Cutout must be inside the board and outside other cutouts.', loop[0]);
    }
  }

  const features: Feature[] = [];
  function plated(ring: number, label: string, at: Vec2, target: BoardTarget) {
    if (ring + EPS < rules.minRing) {
      add('ring', `${label}: annular ring below ${rules.minRing} mm.`, at, target);
    }
  }
  for (const pad of pads) {
    const target: BoardTarget = { kind: 'pad', id: pad.id };
    const hole = drillShape(pad);
    if (pad.layer === 'both') {
      const ring = Math.min(pad.width - hole.width, pad.height - hole.height) / 2;
      plated(ring, pad.label, pad, target);
    }
    features.push({ target, key: `pad:${pad.id}`, label: pad.label, net: pad.layer === 'hole' ? undefined : pad.netId,
      slotCore: pad.slot && padCore(hole),
      at: pad, core: padCore(pad), radius: pad.radius, drill: pad.drill, layer: pad.layer });
  }
  for (const t of layout.tracks) {
    const target: BoardTarget = { kind: 'track', id: t.id };
    const net = netId(board, t.net);
    const label = `${nets.get(net ?? '')?.name ?? 'Unassigned'} track (${t.layer})`;
    const at = midpoint(t.start, t.end);
    if (t.width + EPS < rules.minWidth) add('width', `${label}: ${t.width} mm < ${rules.minWidth} mm.`, at, target);
    features.push({ target, key: `track:${t.id}`, label, net, at, core: [t.start, t.end],
      radius: t.width / 2, drill: 0, layer: t.layer });
  }
  for (const v of layout.vias) {
    const target: BoardTarget = { kind: 'via', id: v.id };
    const net = netId(board, v.net);
    const label = `${nets.get(net ?? '')?.name ?? 'Unassigned'} via`;
    plated((v.diameter - v.drill) / 2, label, v, target);
    features.push({ target, key: `via:${v.id}`, label, net, at: v, core: [v],
      radius: v.diameter / 2, drill: v.drill, layer: 'both' });
  }

  const physical = new UnionFind();
  const sorted = features.map((f) => ({ ...f, ...bounds(f.core, Math.max(f.radius, f.drill / 2)) }))
    .sort((a, b) => a.left - b.left);
  for (const [i, a] of sorted.entries()) {
    const { at, target } = a;
    if (target.kind !== 'pad' && (!a.net || !nets.has(a.net))) {
      add('orphan', `${a.label}: schematic connection removed.`, at, target);
    }
    if (a.drill && a.drill + EPS < rules.minDrill) {
      add('drill', `${a.label}: ${a.drill} mm drill < ${rules.minDrill} mm.`, at, target);
    }
    const gap = rules.edgeClearance;
    if (!inside(at, outline) || cutouts.some((loop) => inside(at, loop))
      || perimeter.some((edge) => edge.left <= a.right + gap && edge.right >= a.left - gap
        && edge.top <= a.bottom + gap && edge.bottom >= a.top - gap
        && coreDistance(a.core, [edge.a, edge.b]) - a.radius < gap - EPS)) {
      add('edge', `${a.label}: outside board or within ${gap} mm of an edge.`, at, target);
    }
    // Sweep by X. Only actual copper on a shared layer can connect or short;
    // plated holes bridge the layers, mechanical holes are keepouts on both.
    for (let j = i + 1; j < sorted.length && sorted[j].left <= a.right + rules.clearance; j++) {
      const b = sorted[j];
      if (b.top > a.bottom + rules.clearance || b.bottom < a.top - rules.clearance) continue;
      if ((a.layer === 'F.Cu' && b.layer === 'B.Cu') || (a.layer === 'B.Cu' && b.layer === 'F.Cu')) continue;
      if (a.drill && b.drill && coreDistance(a.slotCore ?? [at], b.slotCore ?? [b.at]) + EPS < (a.drill + b.drill) / 2 + rules.clearance) {
        add('drill', `${a.label} and ${b.label}: drills overlap or are too close.`, at, target);
      }
      const separation = coreDistance(a.core, b.core) - a.radius - b.radius;
      if (separation + EPS >= rules.clearance) continue;
      if (a.net && a.net === b.net) {
        if (separation <= EPS) physical.union(a.key, b.key);
      } else if (separation <= EPS && a.layer !== 'hole' && b.layer !== 'hole') {
        add('short', `Short: ${a.label} touches ${b.label}.`, at, target);
      } else {
        add('clearance', `${a.label} and ${b.label}: clearance below ${rules.clearance} mm.`, at, target);
      }
    }
  }

  const connected = new Set(pads.map((pad) => physical.find(`pad:${pad.id}`)));
  for (const f of features) {
    const root = physical.find(f.key);
    if (!connected.has(root) && f.net && nets.has(f.net)) {
      add('isolated', `${f.label}: disconnected copper island.`, f.at, f.target);
      connected.add(root);
    }
  }
  for (const net of nets.values()) {
    for (const link of airwires(net.pads, physical)) {
      report.airwires.push(link);
      add('unrouted', `${net.name}: ${link.from.label} → ${link.to.label} is open.`,
        midpoint(link.from, link.to), { kind: 'net', id: net.id });
    }
  }
  return report;
}
