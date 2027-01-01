import type { PinRef, Vec2 } from '../types/circuit';
import { generateId } from '../utils/fragments';
import { distance, EPS, mm } from './geometry';
import { otherLayer, type Layer, type PcbLayout, type Track, type Via } from './model';

export interface Route {
  net: PinRef;
  cursor: Vec2;
  layer: Layer;
  tracks: Track[];
  vias: Via[];
}
export type Bend = '45°' | '90°' | 'Free';

export function bendPoints(a: Vec2, b: Vec2, bend: Bend, invert: boolean): Vec2[] {
  const dx = b.x - a.x, dy = b.y - a.y;
  const x = Math.abs(dx), y = Math.abs(dy);
  if (bend === 'Free' || Math.min(x, y) < EPS || (bend === '45°' && Math.abs(x - y) < EPS)) return [a, b];
  const diagonal = bend === '45°' ? Math.min(x, y) : 0;
  const hx = x >= y ? dx - Math.sign(dx) * diagonal : 0;
  const hy = x >= y ? 0 : dy - Math.sign(dy) * diagonal;
  return [a, { x: mm(invert ? b.x - hx : a.x + hx), y: mm(invert ? b.y - hy : a.y + hy) }, b];
}

export function viaSize(layout: PcbLayout) {
  const drill = Math.max(0.4, layout.rules.minDrill);
  return { drill, diameter: mm(drill + Math.max(0.4, 2 * layout.rules.minRing)) };
}

/** A partially drawn route is local to the tool. Only a finished route enters
 * the project, so Esc discards corners and layer changes together. */
export function extendRoute(route: Route, path: Vec2[], width: number, via?: ReturnType<typeof viaSize>): Route {
  const tracks = [...route.tracks], vias = [...route.vias];
  const { net, layer } = route;
  let cursor = route.cursor;
  for (const p of path) {
    if (distance(cursor, p) < EPS) continue;
    const end = { x: mm(p.x), y: mm(p.y) };
    tracks.push({ id: generateId('track'), net, layer, start: { x: cursor.x, y: cursor.y }, end, width });
    cursor = end;
  }
  if (via) vias.push({ id: generateId('via'), net, x: cursor.x, y: cursor.y, ...via });
  return { net, layer: via ? otherLayer(layer) : layer, cursor, tracks, vias };
}
