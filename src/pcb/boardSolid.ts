import { BufferGeometry, Float32BufferAttribute, Mesh, ShapeUtils, Vector2 } from 'three';
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js';
import type { Vec2 } from '../types/circuit';
import type { Board } from './board';
import { bounds, drillShape, padPolygon, plotCoordinates } from './geometry';

const invalidProfile = 'Cannot form a solid PCB. Check for intersecting edges, overlapping drills or holes outside the board.';

/** A face with N vertices and H holes must have N + 2H - 2 triangles.
 * Earcut can discard a vertex when its horizontal bridge falls along an
 * existing edge. Retry with a sheared sweep direction, keeping the original
 * millimetre vertices for both the caps and the walls. */
function triangulate(loops: Vector2[][], points: Vector2[]) {
  const area = loops.reduce((sum, loop) => sum + ShapeUtils.area(loop), 0);
  if (!(area > 0)) throw new Error(invalidProfile);
  for (const slope of [0, 0.25, -0.5]) {
    const [outer, ...holes] = slope ? loops.map((loop) => loop.map(({ x, y }) => new Vector2(x, y + slope * x))) : loops;
    const triangles = ShapeUtils.triangulateShape(outer, holes);
    if (triangles.length !== points.length + 2 * holes.length - 2) continue;
    let total = 0;
    for (const [i, j, k] of triangles) {
      const a = points[i], b = points[j], c = points[k];
      const size = ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
      if (size <= 0) { total = -1; break; }
      total += size;
    }
    if (Math.abs(total - area) <= area * 1e-7) return triangles;
  }
  throw new Error(invalidProfile);
}

/** One drilled solid, Z up in mm. Separate normal/UV seams at the edges,
 * with material groups for the front, back, routed edges and plated walls. */
export function boardGeometry({ layout, pads }: Board) {
  const { outline, cutouts, thickness, vias } = layout;
  const { width, height } = bounds(outline);
  const project = plotCoordinates(outline);
  const loops: Vector2[][] = [];
  let count = 0;
  function add(loop: Vec2[]) {
    const curve = loop.map(project).map(({ x, y }) => new Vector2(Math.fround(x), Math.fround(y)));
    if (curve.length < 3 || curve.some((p, i) => p.equals(curve[(i + 1) % curve.length]))) throw new Error(invalidProfile);
    if (ShapeUtils.isClockWise(curve) !== (loops.length > 0)) curve.reverse();
    if ((count += curve.length) > 120000) throw new Error('Too many edge and drill vertices for a 3D export.');
    loops.push(curve);
  }
  add(outline);
  for (const loop of cutouts) add(loop);
  for (const pad of pads) if (pad.layer === 'hole') add(padPolygon(drillShape(pad)));
  const plated = loops.length;
  for (const pad of pads) if (pad.layer === 'both') add(padPolygon(drillShape(pad)));
  for (const via of vias) add(padPolygon(drillShape(via)));

  const points = loops.flat();
  const face = triangulate(loops, points);
  const geometry = new BufferGeometry();
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  let start = 0;
  function group(material: number) {
    if (indices.length > start) geometry.addGroup(start, indices.length - start, material);
    start = indices.length;
  }
  for (const z of [thickness, 0]) for (const p of points) {
    positions.push(p.x, p.y, z);
    uv.push(p.x / width, 1 - p.y / height);
  }
  for (const [a, b, c] of face) indices.push(a, b, c);
  group(0);
  for (const [a, b, c] of face) indices.push(c + count, b + count, a + count);
  group(1);
  for (const [i, loop] of loops.entries()) {
    if (i === plated) group(2);
    for (const [j, a] of loop.entries()) {
      const b = loop[(j + 1) % loop.length];
      const n = positions.length / 3;
      positions.push(a.x, a.y, 0, b.x, b.y, 0, b.x, b.y, thickness, a.x, a.y, thickness);
      uv.push(0, 0, 1, 0, 1, 1, 0, 1);
      indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
    }
  }
  group(plated < loops.length ? 3 : 2);
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function exportBoardStl(board: Board) {
  const view = new STLExporter().parse(new Mesh(boardGeometry(board)), { binary: true });
  return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
}
