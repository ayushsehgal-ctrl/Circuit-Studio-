import type { Vec2 } from '../types/circuit';
import type { Board } from './board';
import { drillShape, mm, padCore, plotCoordinates, viaPad } from './geometry';

export type DrillType = 'PTH' | 'NPTH';

export function drillCounts({ layout, pads }: Board) {
  const counts = { PTH: layout.vias.length, NPTH: 0 };
  for (const pad of pads) if (pad.drill) counts[pad.layer === 'hole' ? 'NPTH' : 'PTH']++;
  return counts;
}

/** Metric Excellon, explicit decimal coordinates. G85 travels between the
 * centres of the two rounded ends, not the full length of the finished slot. */
export function exportDrill(board: Board, type: DrillType) {
  const plated = type === 'PTH';
  const pads = board.pads.filter((p) => p.layer === (plated ? 'both' : 'hole'));
  const holes = plated ? [...pads, ...board.layout.vias.map(viaPad)] : pads;
  if (!holes.length) throw new Error(`This layout has no ${type} drills.`);
  const origin = plotCoordinates(board.layout.outline);
  function position(p: Vec2) {
    const { x, y } = origin(p);
    return `X${x.toFixed(6)}Y${y.toFixed(6)}`;
  }

  const tools = new Map<number, string[]>();
  for (const hole of holes) {
    const diameter = mm(hole.drill);
    if (!tools.has(diameter)) tools.set(diameter, []);
    const [a, b] = padCore(drillShape(hole));
    tools.get(diameter)!.push(b ? `${position(a)}G85${position(b)}` : position(a));
  }
  const diameters = [...tools.keys()].sort((a, b) => a - b);
  const tool = (i: number) => `T${String(i + 1).padStart(2, '0')}`;
  return [
    'M48', ';Circuit Studio - metric, absolute, decimal', `;TYPE=${plated ? 'PLATED' : 'NON_PLATED'}`,
    `; #@! TF.FileFunction,${plated ? 'Plated' : 'NonPlated'},1,2,${type}`, 'METRIC', 'G90',
    ...diameters.map((d, i) => `${tool(i)}C${d.toFixed(6)}`), '%', 'G05',
    ...diameters.flatMap((d, i) => [tool(i), ...tools.get(d)!]), 'M30', '',
  ].join('\r\n');
}
