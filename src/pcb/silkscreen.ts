import type { Vec2 } from '../types/circuit';
import { corners, placePoint, type Board } from './board';
import { bounds, coreDistance, edges, inside, maskOpening, padCore } from './geometry';
import type { Layer } from './model';

export const silkWidth = 0.15;

// Single-line reference lettering, in pairs of (x,y) on a 4 × 6 grid.
// A space lifts the pen. No system font or text rendering is needed in CAM.
const glyphs: Record<string, string> = {
  A: '062046 1434', B: '06003041423303 3344453606', C: '4130100105163645', D: '06003041453606',
  E: '40000646 0333', F: '060040 0333', G: '41301001051636454323', H: '0006 0343 4046',
  I: '0040 2026 0646', J: '104045361605', K: '0006 4004 1346', L: '000646', M: '0600234046',
  N: '06004640', O: '103041453616050110', P: '06003041423303', Q: '103041453616050110 2446',
  R: '06003041423303 2346', S: '413010010213334445361605', T: '0040 2026', U: '000516364540',
  V: '002640', W: '0006234640', X: '0046 4006', Y: '002340 2326', Z: '00400646',
  0: '103041453616050110 0541', 1: '022026 0646', 2: '01103041420646', 3: '004023334445361605',
  4: '3036 300444', 5: '400003334445361605', 6: '30100105163645443303', 7: '004016',
  8: '13334241301001021304051636454433', 9: '164541301001021343',
  '-': '0343', _: '0646', '.': '2526', '/': '0640', '+': '2125 0343', '?': '01103041422324 2526',
};

/** Generate outlines and mirrored back-side references. Omit an entire label
 * if neither side of the footprint has room, rather than printing half a word. */
export function silkLines(board: Board, layer: Layer, maskMargin: number) {
  const { outline, cutouts, vias } = board.layout;
  const lines: [Vec2, Vec2][] = [];
  const keepouts: { core: Vec2[]; radius: number; box: ReturnType<typeof bounds> }[] = [];
  function reserve(core: Vec2[], radius: number) {
    const r = radius + 0.15 + silkWidth / 2;
    keepouts.push({ core, radius: r, box: bounds(core, r) });
  }
  for (const loop of [outline, ...cutouts]) for (const [a, b] of edges(loop)) reserve([a, b], 0);
  for (const pad of board.pads) {
    if (maskOpening(pad, layer) || pad.drill) reserve(padCore(pad), pad.radius + maskMargin);
  }
  for (const via of vias) reserve([via], via.diameter / 2 + maskMargin);
  function fits(core: Vec2[]) {
    const b = bounds(core);
    return inside(core[0], outline) && !cutouts.some((c) => inside(core[0], c))
      && !keepouts.some(({ box, core: obstacle, radius }) => box.left <= b.right && box.right >= b.left
        && box.top <= b.bottom && box.bottom >= b.top && coreDistance(obstacle, core) < radius);
  }
  const parts = board.parts.filter((part) => part.side === layer);
  for (const part of parts) {
    const first = lines.length;
    for (const [a, b] of edges(corners(part.box).map((p) => placePoint(p, part)))) {
      if (fits([a, b])) lines.push([a, b]);
    }
    for (let i = first; i < lines.length; i++) reserve(lines[i], silkWidth / 2);
  }
  for (const part of parts) {
    const { left, right, top, bottom } = part.box;
    const text = part.label.toUpperCase();
    const width = text.length * 1.1 - 0.3;
    if (width <= 0) continue;
    const x = (left + right - width) / 2;
    for (const y of [top - 1.75, bottom + 0.55]) {
      const move = (u: number, v: number) => placePoint({ x: x + u, y: y + v }, part);
      const area = [move(0, 0), move(width, 0), move(width, 1.2), move(0, 1.2)];
      if (!fits(area)) continue;
      reserve(area, silkWidth / 2);
      for (const [i, ch] of [...text].entries()) {
        if (ch === ' ') continue;
        for (const path of (glyphs[ch] ?? glyphs['?']).split(' ')) {
          const point = (j: number) => move(i * 1.1 + Number(path[j]) * 0.2, Number(path[j + 1]) * 0.2);
          for (let j = 2; j < path.length; j += 2) lines.push([point(j - 2), point(j)]);
        }
      }
      break;
    }
  }
  return lines;
}
