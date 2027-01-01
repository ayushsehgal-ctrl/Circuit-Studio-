import type { Vec2 } from '../types/circuit';
import { rotate2D } from '../utils/geometry';
import type { Layer, Pad, Via } from './model';

export const EPS = 1e-6;
export const mm = (value: number) => Math.round(value * 1e6) / 1e6;
export const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);
export const midpoint = (a: Vec2, b: Vec2) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export function transform(local: Vec2, center: Vec2, rotation: number) {
  const p = rotate2D(local, rotation);
  return { x: mm(center.x + p.x), y: mm(center.y + p.y) };
}

export function bounds(points: Vec2[], margin = 0) {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const { x, y } of points) {
    left = Math.min(left, x - margin);
    right = Math.max(right, x + margin);
    top = Math.min(top, y - margin);
    bottom = Math.max(bottom, y + margin);
  }
  return { left, right, top, bottom, width: right - left, height: bottom - top };
}
export type Bounds = ReturnType<typeof bounds>;

/** Plot all layers as seen from above with +Y up. Drills and copper use the
 * same datum, even on a translated board with a non-rectangular profile. */
export function plotCoordinates(outline: Vec2[]) {
  const { left, bottom } = bounds(outline);
  return (p: Vec2): Vec2 => ({ x: mm(p.x - left), y: mm(bottom - p.y) });
}

export function viaPad(v: Via): Pad {
  return { pinId: v.id, x: v.x, y: v.y, rotation: 0, layer: 'both', drill: v.drill,
    width: v.diameter, height: v.diameter, radius: v.diameter / 2 };
}

export function maskOpening(pad: Pad, side: Layer) {
  const mask = pad.mask ?? (pad.layer === 'hole' ? 'both' : pad.layer);
  return mask === 'both' || mask === side;
}

export function nearestPoint(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const x = b.x - a.x, y = b.y - a.y;
  const len = x * x + y * y;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / len)) : 0;
  return { x: a.x + t * x, y: a.y + t * y };
}

function cross(a: Vec2, b: Vec2, p: Vec2) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

export function segmentDistance(a: Vec2, b: Vec2, c: Vec2, d: Vec2) {
  if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return 0;
  return Math.min(distance(a, nearestPoint(a, c, d)), distance(b, nearestPoint(b, c, d)),
    distance(c, nearestPoint(c, a, b)), distance(d, nearestPoint(d, a, b)));
}

export function inside(p: Vec2, polygon: Vec2[]) {
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) result = !result;
  }
  return result;
}

export function edges(points: Vec2[]) {
  return points.map((a, i) => [a, points[(i + 1) % points.length]] as const);
}

export function drillShape(p: Vec2 & Pick<Pad, 'drill' | 'slot'> & { rotation?: number }): Pad {
  return {
    pinId: 'drill', x: p.x, y: p.y, drill: p.drill, layer: 'hole', rotation: p.rotation ?? 0,
    width: p.slot?.axis === 'x' ? p.slot.length : p.drill,
    height: p.slot?.axis === 'y' ? p.slot.length : p.drill, radius: p.drill / 2,
  };
}

// Minkowski cores: a circle is a point, a capsule a segment, and a
// round-rectangle a smaller rectangle swept by its corner radius.
export function padCore(pad: Pad): Vec2[] {
  const x = pad.width / 2 - pad.radius, y = pad.height / 2 - pad.radius;
  if (x < EPS && y < EPS) return [{ x: pad.x, y: pad.y }];
  const corners = x < EPS || y < EPS ? [{ x: -x, y: -y }, { x, y }]
    : [{ x: -x, y: -y }, { x, y: -y }, { x, y }, { x: -x, y }];
  return corners.map((p) => transform(p, pad, pad.rotation));
}

export function coreDistance(a: Vec2[], b: Vec2[]) {
  if ((a.length > 2 && inside(b[0], a)) || (b.length > 2 && inside(a[0], b))) return 0;
  let gap = Infinity;
  for (let i = 0; i < (a.length > 2 ? a.length : 1); i++) {
    for (let j = 0; j < (b.length > 2 ? b.length : 1); j++) {
      gap = Math.min(gap, segmentDistance(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length]));
      if (!gap) return 0;
    }
  }
  return gap;
}

/** Outline for formats without a native rotated rounded-rectangle aperture. */
export function padPolygon(pad: Pad, margin = 0) {
  const rx = pad.width / 2 - pad.radius, ry = pad.height / 2 - pad.radius;
  const r = pad.radius + margin;
  const count = r ? Math.max(5, Math.ceil(Math.PI / (4 * Math.acos(1 - Math.min(1, 0.002 / r))))) : 0;
  const result: Vec2[] = [];
  for (let i = 0; i < 4; i++) {
    for (let n = 0; n <= count; n++) {
      const angle = (i + n / (count || 1)) * Math.PI / 2;
      const p = transform({
        x: (i === 0 || i === 3 ? rx : -rx) + r * Math.cos(angle),
        y: (i < 2 ? ry : -ry) + r * Math.sin(angle),
      }, pad, pad.rotation);
      if (!result.length || distance(result.at(-1)!, p) > EPS) result.push(p);
    }
  }
  if (distance(result[0], result.at(-1)!) < EPS) result.pop();
  return result;
}
