import type { Vec2 } from '../types/circuit';
import { distance, EPS, inside, mm, transform } from './geometry';
import { atom, child, numeric, type Sexpr } from './sexpr';

export const xy = (node: Sexpr): Vec2 => ({ x: numeric(node), y: numeric(node, 2) });
const tau = Math.PI * 2;
const tolerance = 0.005; // Maximum chord error and endpoint join tolerance in mm.

function sweep(center: Vec2, start: Vec2, angle: number) {
  const r = distance(start, center);
  if (r < EPS || !Number.isFinite(r) || !angle || Math.abs(angle) > tau + EPS) throw new Error('Invalid KiCad arc.');
  const step = Math.min(Math.PI / 12, 2 * Math.acos(1 - Math.min(1, tolerance / r)));
  const count = Math.ceil(Math.abs(angle) / step);
  if (count > 4096) throw new Error('KiCad arc is too large.');
  const from = Math.atan2(start.y - center.y, start.x - center.x);
  const angles = Array.from({ length: count + 1 }, (_, i) => from + angle * i / count);
  // Include extrema exactly so a round board's bounding dimensions are exact.
  for (let q = -6; q <= 6; q++) {
    const a = q * Math.PI / 2, t = (a - from) / angle;
    if (t > EPS && t < 1 - EPS && Math.abs(t * count - Math.round(t * count)) > EPS) angles.push(a);
  }
  return angles.sort((a, b) => (a - b) * angle).map((a) => ({
    x: mm(center.x + r * Math.cos(a)), y: mm(center.y + r * Math.sin(a)),
  }));
}

/** KiCad 6+ uses start/mid/end. Older gr_arc records store the centre as
 * 'start', the first point as 'end' and a signed sweep in degrees. */
export function arcPoints(node: Sexpr) {
  const a = xy(child(node, 'start')), b = xy(child(node, 'end'));
  const mid = child(node, 'mid');
  if (!mid.length) return sweep(a, b, numeric(child(node, 'angle')) * Math.PI / 180);
  const m = xy(mid);
  const x = m.x - a.x, y = m.y - a.y, u = b.x - a.x, v = b.y - a.y;
  const det = 2 * (x * v - y * u);
  if (Math.abs(det) < 1e-12) throw new Error('Collinear points in a KiCad arc.');
  const r = x * x + y * y, s = u * u + v * v;
  const c = { x: a.x + (v * r - y * s) / det, y: a.y + (x * s - u * r) / det };
  const angle = Math.atan2(b.y - c.y, b.x - c.x) - Math.atan2(a.y - c.y, a.x - c.x);
  const points = sweep(c, a, angle * det > 0 ? angle : angle + Math.sign(det) * tau);
  points[0] = a;
  points[points.length - 1] = b;
  return points;
}

function graphic(node: Sexpr): Vec2[] {
  switch (atom(node, 0).slice(3)) {
    case 'line': return [xy(child(node, 'start')), xy(child(node, 'end'))];
    case 'arc': return arcPoints(node);
    case 'circle': return sweep(xy(child(node, 'center')), xy(child(node, 'end')), tau);
    case 'rect': {
      const a = xy(child(node, 'start')), b = xy(child(node, 'end'));
      return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a];
    }
    case 'poly': {
      const points: Vec2[] = [];
      for (const pt of child(node, 'pts')) {
        if (!Array.isArray(pt)) continue;
        if (pt[0] === 'xy') points.push(xy(pt));
        else if (pt[0] === 'arc') points.push(...arcPoints(pt));
        else throw new Error('Unsupported Edge.Cuts polygon.');
        if (points.length > 8192) throw new Error('Too many Edge.Cuts vertices.');
      }
      if (points.length < 3) throw new Error('Invalid Edge.Cuts polygon.');
      return [...points, points[0]];
    }
    default: throw new Error(`Unsupported Edge.Cuts shape: ${atom(node, 0)}.`);
  }
}

function area(loop: Vec2[]) {
  return Math.abs(loop.reduce((sum, a, i) => {
    const b = loop[(i + 1) % loop.length];
    return sum + a.x * b.y - a.y * b.x;
  }, 0)) / 2;
}

/** Assemble unordered and reversed Edge.Cuts primitives into closed paths,
 * including edge geometry embedded in a placed connector footprint. */
export function readProfile(root: Sexpr, footprints: Sexpr[], notes: Set<string>) {
  const paths: Vec2[][] = [];
  let vertices = 0;
  function collect(parent: Sexpr, map: (p: Vec2) => Vec2) {
    for (const node of parent) {
      if (!Array.isArray(node) || !/^(gr|fp)_/.test(atom(node, 0))) continue;
      const layer = atom(child(node, 'layer'));
      if (layer === 'F.Cu' || layer === 'B.Cu') notes.add('Copper graphics and text were skipped.');
      if (layer !== 'Edge.Cuts') continue;
      const path = graphic(node).map(map).filter((p, i, pts) => i === 0 || distance(p, pts[i - 1]) > EPS);
      if (path.length < 2) throw new Error('Zero-length KiCad board edge.');
      vertices += path.length - 1;
      if (vertices > 8192) throw new Error('Too many Edge.Cuts vertices.');
      paths.push(path);
    }
  }
  collect(root, (p) => p);
  for (const fp of footprints) {
    const at = child(fp, 'at');
    collect(fp, (p) => transform(p, xy(at), -numeric(at, 3, 0)));
  }
  const loops: Vec2[][] = [];
  while (paths.length) {
    const loop = paths.pop()!;
    while (distance(loop[0], loop.at(-1)!) > tolerance) {
      const end = loop.at(-1)!;
      let best = -1, gap = tolerance, reverse = false;
      for (const [i, path] of paths.entries()) {
        const a = distance(end, path[0]), b = distance(end, path.at(-1)!);
        if (Math.min(a, b) > gap) continue;
        best = i;
        gap = Math.min(a, b);
        reverse = b < a;
        if (gap < EPS) break;
      }
      if (best < 0) throw new Error(`Open Edge.Cuts contour near (${end.x}, ${end.y}) mm.`);
      const [next] = paths.splice(best, 1);
      if (reverse) next.reverse();
      loop.push(...next.slice(1));
    }
    loop.pop();
    if (loop.length < 3 || area(loop) < EPS) throw new Error('Invalid or empty board contour.');
    loops.push(loop);
  }
  loops.sort((a, b) => area(b) - area(a));
  const [outline, ...cutouts] = loops;
  if (cutouts.some((loop) => !inside(loop[0], outline))) throw new Error('Multiple separate boards in Edge.Cuts are not supported.');
  return { outline, cutouts };
}
