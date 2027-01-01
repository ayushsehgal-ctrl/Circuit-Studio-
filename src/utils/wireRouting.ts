import type {
  ComponentDefinition,
  ComponentInstance,
  Vec2,
  Wire,
} from '../types/circuit';
import { findPin, getPinWorld2D } from './geometry';

export interface ObstacleBox {
  instanceId: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface RoutedWire {
  wireId: string;
  points: Vec2[];
  svgPath: string;
  labelPos: Vec2;
}

/**
 * Returns the arc-length midpoint of a polyline (used for placing W1/W2 badges).
 */
export function getPolylineMidpoint(points: Vec2[]): Vec2 {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return { ...points[0] };

  let totalLen = 0;
  const segLens: number[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const len = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
    segLens.push(len);
    totalLen += len;
  }

  if (totalLen < 0.001) {
    return {
      x: (points[0].x + points[points.length - 1].x) / 2,
      y: (points[0].y + points[points.length - 1].y) / 2,
    };
  }

  const target = totalLen * 0.5;
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    const len = segLens[i];
    if (acc + len >= target && len > 0.0001) {
      const t = (target - acc) / len;
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * t,
        y: points[i].y + (points[i + 1].y - points[i].y) * t,
      };
    }
    acc += len;
  }
  return { ...points[Math.floor(points.length / 2)] };
}

const GRID_STEP = 2.5;
const OBSTACLE_PAD = 3.0;
const STUB_LEN = 5.0;

function snapGrid(v: number): number {
  return Math.round(v / GRID_STEP) * GRID_STEP;
}

function toGrid(v: number): number {
  return Math.round(v / GRID_STEP);
}

function fromGrid(g: number): number {
  return g * GRID_STEP;
}

/**
 * Computes the axis-aligned world-space bounding box of a component instance (with padding).
 */
export function getInstanceObstacle(
  inst: ComponentInstance,
  def: ComponentDefinition,
  pad = OBSTACLE_PAD
): ObstacleBox {
  const rad = (inst.rotationDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  const halfW = (def.dimensions.width * c + def.dimensions.depth * s) / 2;
  const halfH = (def.dimensions.width * s + def.dimensions.depth * c) / 2;
  return {
    instanceId: inst.id,
    minX: inst.position.x - halfW - pad,
    maxX: inst.position.x + halfW + pad,
    minY: inst.position.y - halfH - pad,
    maxY: inst.position.y + halfH + pad,
  };
}

/**
 * Computes the outward exit direction for a pin relative to its component body,
 * returning a clean exit point just outside the component's padded bounding box.
 */
function getPinExitPoint(
  inst: ComponentInstance,
  def: ComponentDefinition,
  worldPin: Vec2
): Vec2 {
  if (def.model3D.builtinType === 'breadboard') {
    return { x: snapGrid(worldPin.x), y: snapGrid(worldPin.y) };
  }
  const box = getInstanceObstacle(inst, def, OBSTACLE_PAD);
  const dxLeft = Math.abs(worldPin.x - box.minX);
  const dxRight = Math.abs(box.maxX - worldPin.x);
  const dyTop = Math.abs(worldPin.y - box.minY);
  const dyBottom = Math.abs(box.maxY - worldPin.y);
  const minDist = Math.min(dxLeft, dxRight, dyTop, dyBottom);

  if (minDist === dyTop) {
    return { x: snapGrid(worldPin.x), y: snapGrid(box.minY - STUB_LEN) };
  }
  if (minDist === dyBottom) {
    return { x: snapGrid(worldPin.x), y: snapGrid(box.maxY + STUB_LEN) };
  }
  if (minDist === dxLeft) {
    return { x: snapGrid(box.minX - STUB_LEN), y: snapGrid(worldPin.y) };
  }
  return { x: snapGrid(box.maxX + STUB_LEN), y: snapGrid(worldPin.y) };
}

function pointInsideBox(x: number, y: number, box: ObstacleBox): boolean {
  return x > box.minX && x < box.maxX && y > box.minY && y < box.maxY;
}

/** When a lane turns back along the pin stub, meet it at the turn instead
 * of snapping onto a neighboring jumper and immediately doubling back. */
function retracesStub(pin: Vec2, exit: Vec2, next: Vec2): boolean {
  if (Math.abs(exit.y - pin.y) >= Math.abs(exit.x - pin.x)) {
    return next.x === exit.x && (next.y - exit.y) * (next.y - pin.y) < 0;
  }
  return next.y === exit.y && (next.x - exit.x) * (next.x - pin.x) < 0;
}

function edgeKey(ax: number, ay: number, bx: number, by: number): string {
  if (ax < bx || (ax === bx && ay < by)) {
    return `${ax},${ay}-${bx},${by}`;
  }
  return `${bx},${by}-${ax},${ay}`;
}

interface HeapNode {
  key: number;
  gx: number;
  gy: number;
  dir: number; // 0=none, 1=H, 2=V
  g: number;
  f: number;
}

class MinHeap {
  private data: HeapNode[] = [];

  get size(): number {
    return this.data.length;
  }

  push(node: HeapNode): void {
    this.data.push(node);
    let i = this.data.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.data[p].f <= this.data[i].f) break;
      [this.data[p], this.data[i]] = [this.data[i], this.data[p]];
      i = p;
    }
  }

  pop(): HeapNode | undefined {
    if (this.data.length === 0) return undefined;
    const top = this.data[0];
    const last = this.data.pop()!;
    if (this.data.length > 0) {
      this.data[0] = last;
      let i = 0;
      const n = this.data.length;
      while (true) {
        let smallest = i;
        const l = (i << 1) + 1;
        const r = l + 1;
        if (l < n && this.data[l].f < this.data[smallest].f) smallest = l;
        if (r < n && this.data[r].f < this.data[smallest].f) smallest = r;
        if (smallest === i) break;
        [this.data[i], this.data[smallest]] = [this.data[smallest], this.data[i]];
        i = smallest;
      }
    }
    return top;
  }
}

/**
 * Simplifies an orthogonal polyline by removing collinear intermediate vertices
 * and consecutive duplicate points.
 */
function simplifyOrthogonal(pts: Vec2[]): Vec2[] {
  if (pts.length <= 2) return pts;
  const dedup: Vec2[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = dedup[dedup.length - 1];
    if (Math.hypot(pts[i].x - prev.x, pts[i].y - prev.y) > 0.01) {
      dedup.push(pts[i]);
    }
  }
  if (dedup.length <= 2) return dedup;

  const out: Vec2[] = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = out[out.length - 1];
    const b = dedup[i];
    const c = dedup[i + 1];
    const sameX = Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - c.x) < 0.01;
    const sameY = Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - c.y) < 0.01;
    if (!sameX && !sameY) {
      out.push(b);
    }
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

/**
 * Converts a polyline to an SVG path string with subtle rounded corners.
 */
export function pointsToRoundedSvgPath(points: Vec2[], cornerRadius = 1.6): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }

  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    const r = Math.min(cornerRadius, len1 * 0.45, len2 * 0.45);
    if (r < 0.15) {
      d += ` L ${curr.x.toFixed(2)} ${curr.y.toFixed(2)}`;
    } else {
      const p1x = curr.x + (v1x / len1) * r;
      const p1y = curr.y + (v1y / len1) * r;
      const p2x = curr.x + (v2x / len2) * r;
      const p2y = curr.y + (v2y / len2) * r;
      d += ` L ${p1x.toFixed(2)} ${p1y.toFixed(2)} Q ${curr.x.toFixed(2)} ${curr.y.toFixed(2)} ${p2x.toFixed(2)} ${p2y.toFixed(2)}`;
    }
  }
  const last = points[points.length - 1];
  d += ` L ${last.x.toFixed(2)} ${last.y.toFixed(2)}`;
  return d;
}

const DIRS = [
  { dx: 1, dy: 0, dir: 1 },
  { dx: -1, dy: 0, dir: 1 },
  { dx: 0, dy: 1, dir: 2 },
  { dx: 0, dy: -1, dir: 2 },
];

/**
 * Routes all wires in a circuit orthogonally around component bounding boxes.
 * - Every wire starts and ends at the EXACT world 2D pin coordinates.
 * - Grid edges used by earlier wires incur a congestion penalty so parallel wires
 *   separate into distinct lanes instead of overlapping.
 * - Crossing an existing wire is allowed at a modest penalty so crossings are minimal.
 */
export function routeCircuitWires(
  instances: ComponentInstance[],
  wires: Wire[],
  library: Record<string, ComponentDefinition>
): Record<string, RoutedWire> {
  const result: Record<string, RoutedWire> = {};
  if (wires.length === 0) return result;

  const instanceMap = new Map<string, ComponentInstance>();
  const obstacles: ObstacleBox[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const inst of instances) {
    instanceMap.set(inst.id, inst);
    const def = library[inst.componentId];
    if (!def) continue;
    const box = getInstanceObstacle(inst, def, OBSTACLE_PAD);
    // Jumpers lie on top of a breadboard, including between two of its sockets.
    if (def.model3D.builtinType !== 'breadboard') obstacles.push(box);
    minX = Math.min(minX, box.minX);
    maxX = Math.max(maxX, box.maxX);
    minY = Math.min(minY, box.minY);
    maxY = Math.max(maxY, box.maxY);
  }

  if (!Number.isFinite(minX)) {
    return result;
  }

  // Search bounds with generous margin around the circuit
  const margin = 30;
  const gMinX = toGrid(minX - margin);
  const gMaxX = toGrid(maxX + margin);
  const gMinY = toGrid(minY - margin);
  const gMaxY = toGrid(maxY + margin);
  const gWidth = gMaxX - gMinX + 1;
  const gHeight = gMaxY - gMinY + 1;

  // Precompute blocked grid cells (inside any component's padded box)
  const blocked = new Uint8Array(gWidth * gHeight);
  for (let gy = gMinY; gy <= gMaxY; gy++) {
    const wy = fromGrid(gy);
    const rowOffset = (gy - gMinY) * gWidth;
    for (let gx = gMinX; gx <= gMaxX; gx++) {
      const wx = fromGrid(gx);
      for (let i = 0; i < obstacles.length; i++) {
        if (pointInsideBox(wx, wy, obstacles[i])) {
          blocked[rowOffset + (gx - gMinX)] = 1;
          break;
        }
      }
    }
  }

  // Track used edges and nodes across wires so parallel wires separate into distinct lanes
  const usedEdges = new Map<string, number>();
  const usedNodes = new Map<number, number>();

  // Route shorter wires first so local connections stay tight and longer buses route cleanly outside
  const wireTasks = wires
    .map((wire) => {
      const fromInst = instanceMap.get(wire.from.instanceId);
      const toInst = instanceMap.get(wire.to.instanceId);
      if (!fromInst || !toInst) return null;
      const fromDef = library[fromInst.componentId];
      const toDef = library[toInst.componentId];
      if (!fromDef || !toDef) return null;
      const fromPin = findPin(fromDef, wire.from.pinId);
      const toPin = findPin(toDef, wire.to.pinId);
      if (!fromPin || !toPin) return null;

      const p1 = getPinWorld2D(fromInst, fromPin);
      const p2 = getPinWorld2D(toInst, toPin);
      const exit1 = getPinExitPoint(fromInst, fromDef, p1);
      const exit2 = getPinExitPoint(toInst, toDef, p2);
      const dist = Math.abs(p1.x - p2.x) + Math.abs(p1.y - p2.y);

      return { wire, p1, p2, exit1, exit2, dist };
    })
    .filter((t): t is NonNullable<typeof t> => t !== null)
    .sort((a, b) => a.dist - b.dist);

  for (const task of wireTasks) {
    const { wire, p1, p2, exit1, exit2 } = task;
    const sx = Math.max(gMinX, Math.min(gMaxX, toGrid(exit1.x)));
    const sy = Math.max(gMinY, Math.min(gMaxY, toGrid(exit1.y)));
    const ex = Math.max(gMinX, Math.min(gMaxX, toGrid(exit2.x)));
    const ey = Math.max(gMinY, Math.min(gMaxY, toGrid(exit2.y)));

    const startIdx = (sy - gMinY) * gWidth + (sx - gMinX);
    const endIdx = (ey - gMinY) * gWidth + (ex - gMinX);

    // State space: idx * 3 + dir (0=start, 1=H, 2=V)
    const stateCount = gWidth * gHeight * 3;
    const gScore = new Float32Array(stateCount);
    gScore.fill(Infinity);
    const cameFrom = new Int32Array(stateCount);
    cameFrom.fill(-1);

    const startState = startIdx * 3;
    gScore[startState] = 0;

    const open = new MinHeap();
    open.push({
      key: startState,
      gx: sx,
      gy: sy,
      dir: 0,
      g: 0,
      f: Math.abs(ex - sx) + Math.abs(ey - sy),
    });

    let foundState = -1;
    let iterations = 0;
    const maxIterations = Math.min(24000, gWidth * gHeight * 4);

    while (open.size > 0 && iterations++ < maxIterations) {
      const curr = open.pop()!;
      if (curr.g > gScore[curr.key]) continue;

      const currIdx = Math.floor(curr.key / 3);
      if (currIdx === endIdx) {
        foundState = curr.key;
        break;
      }

      for (let d = 0; d < 4; d++) {
        const nx = curr.gx + DIRS[d].dx;
        const ny = curr.gy + DIRS[d].dy;
        if (nx < gMinX || nx > gMaxX || ny < gMinY || ny > gMaxY) continue;

        const nIdx = (ny - gMinY) * gWidth + (nx - gMinX);
        const isEndpoint = nIdx === startIdx || nIdx === endIdx;
        // Allow stepping through blocked cell only with huge penalty as last resort
        const isBlocked = !isEndpoint && blocked[nIdx] === 1;
        if (isBlocked) continue;

        const nDir = DIRS[d].dir;
        const turnPenalty = curr.dir !== 0 && curr.dir !== nDir ? 1.8 : 0;
        const eKey = edgeKey(curr.gx, curr.gy, nx, ny);
        const edgeUse = usedEdges.get(eKey) ?? 0;
        const nodeUse = !isEndpoint ? (usedNodes.get(nIdx) ?? 0) : 0;

        // Heavy penalty for overlapping an existing segment; small penalty for perpendicular crossing
        const overlapPenalty = edgeUse * 22;
        const crossingPenalty = nodeUse > 0 && edgeUse === 0 ? nodeUse * 2.2 : 0;

        const stepCost = 1 + turnPenalty + overlapPenalty + crossingPenalty;
        // Keep heap costs at gScore's precision. Otherwise a rounded-down
        // turn cost can discard a valid path as stale and stack jumper wires.
        const tentativeG = Math.fround(curr.g + stepCost);
        const nState = nIdx * 3 + nDir;

        if (tentativeG < gScore[nState]) {
          gScore[nState] = tentativeG;
          cameFrom[nState] = curr.key;
          const h = Math.abs(ex - nx) + Math.abs(ey - ny);
          open.push({
            key: nState,
            gx: nx,
            gy: ny,
            dir: nDir,
            g: tentativeG,
            f: tentativeG + h,
          });
        }
      }
    }

    const routedGridPts: Vec2[] = [];
    if (foundState !== -1) {
      const rev: Array<{ gx: number; gy: number; idx: number }> = [];
      let st = foundState;
      while (st !== -1) {
        const idx = Math.floor(st / 3);
        const gx = (idx % gWidth) + gMinX;
        const gy = Math.floor(idx / gWidth) + gMinY;
        rev.push({ gx, gy, idx });
        st = cameFrom[st];
      }
      rev.reverse();

      for (let i = 0; i < rev.length; i++) {
        const pt = rev[i];
        routedGridPts.push({ x: fromGrid(pt.gx), y: fromGrid(pt.gy) });
        usedNodes.set(pt.idx, (usedNodes.get(pt.idx) ?? 0) + 1);
        if (i > 0) {
          const prev = rev[i - 1];
          const ek = edgeKey(prev.gx, prev.gy, pt.gx, pt.gy);
          usedEdges.set(ek, (usedEdges.get(ek) ?? 0) + 1);
        }
      }
    } else {
      // Clean orthogonal fallback if completely enclosed
      const midX = snapGrid((exit1.x + exit2.x) / 2);
      routedGridPts.push(
        exit1,
        { x: midX, y: exit1.y },
        { x: midX, y: exit2.y },
        exit2
      );
    }

    while (routedGridPts.length > 1 && retracesStub(p1, exit1, routedGridPts[1])) routedGridPts.shift();
    while (routedGridPts.length > 1 && retracesStub(p2, exit2, routedGridPts.at(-2)!)) routedGridPts.pop();

    // Build exact pin-to-pin orthogonal path:
    // p1 -> orthogonal elbow into routedGridPts[0] -> ... -> routedGridPts[last] -> orthogonal elbow into p2
    const fullPts: Vec2[] = [p1];
    const firstGrid = routedGridPts[0];
    if (firstGrid) {
      if (Math.abs(p1.x - firstGrid.x) > 0.01 && Math.abs(p1.y - firstGrid.y) > 0.01) {
        // Prefer stepping along the primary exit axis first
        if (Math.abs(exit1.y - p1.y) >= Math.abs(exit1.x - p1.x)) {
          fullPts.push({ x: p1.x, y: firstGrid.y });
        } else {
          fullPts.push({ x: firstGrid.x, y: p1.y });
        }
      }
      fullPts.push(...routedGridPts);
      const lastGrid = routedGridPts[routedGridPts.length - 1];
      if (Math.abs(p2.x - lastGrid.x) > 0.01 && Math.abs(p2.y - lastGrid.y) > 0.01) {
        if (Math.abs(exit2.y - p2.y) >= Math.abs(exit2.x - p2.x)) {
          fullPts.push({ x: p2.x, y: lastGrid.y });
        } else {
          fullPts.push({ x: lastGrid.x, y: p2.y });
        }
      }
    }
    fullPts.push(p2);

    const simplified = simplifyOrthogonal(fullPts);
    result[wire.id] = {
      wireId: wire.id,
      points: simplified,
      svgPath: pointsToRoundedSvgPath(simplified, 1.5),
      labelPos: getPolylineMidpoint(simplified),
    };
  }

  return result;
}

/**
 * Computes the world-space 2D bounding box of the entire circuit (components + routed wires).
 */
export function getCircuitBounds2D(
  instances: ComponentInstance[],
  library: Record<string, ComponentDefinition>,
  routedWires?: Record<string, RoutedWire>
): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const inst of instances) {
    const def = library[inst.componentId];
    if (!def) continue;
    const box = getInstanceObstacle(inst, def, 6);
    minX = Math.min(minX, box.minX);
    maxX = Math.max(maxX, box.maxX);
    minY = Math.min(minY, box.minY - 4); // room for top label
    maxY = Math.max(maxY, box.maxY + 6); // room for bottom sim badge
  }

  if (routedWires) {
    for (const rw of Object.values(routedWires)) {
      for (const pt of rw.points) {
        minX = Math.min(minX, pt.x - 4);
        maxX = Math.max(maxX, pt.x + 4);
        minY = Math.min(minY, pt.y - 4);
        maxY = Math.max(maxY, pt.y + 4);
      }
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: -90, minY: -65, maxX: 90, maxY: 65 };
  }
  return { minX, minY, maxX, maxY };
}
