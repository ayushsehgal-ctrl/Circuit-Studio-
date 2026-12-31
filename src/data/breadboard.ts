import type { ComponentDefinition, PinDefinition } from '../types/circuit';

export const BOARD_PITCH = 2.54;
export const BOARD_COLUMNS = 17;
export const BOARD_ROWS = [
  ['tp', 'Top +', -8.5], ['tn', 'Top −', -7.5],
  ['a', 'A', -5.5], ['b', 'B', -4.5], ['c', 'C', -3.5], ['d', 'D', -2.5], ['e', 'E', -1.5],
  ['f', 'F', 1.5], ['g', 'G', 2.5], ['h', 'H', 3.5], ['i', 'I', 4.5], ['j', 'J', 5.5],
  ['bn', 'Bottom −', 7.5], ['bp', 'Bottom +', 8.5],
] as const;

/** A–E and F–J are separate columns. Each power rail runs horizontally, isolated from the other three. */
export function contactStrip(pinId: string) {
  if (/^[a-e]\d+$/.test(pinId)) return `A–E ${pinId.slice(1)}`;
  if (/^[f-j]\d+$/.test(pinId)) return `F–J ${pinId.slice(1)}`;
  return BOARD_ROWS.find(([id]) => id === pinId.slice(0, 2))?.[1] ?? pinId;
}

export function columnX(index: number) {
  return (index - (BOARD_COLUMNS - 1) / 2) * BOARD_PITCH;
}

const pins = BOARD_ROWS.flatMap(([row, name, offset]) =>
  Array.from({ length: BOARD_COLUMNS }, (_, i): PinDefinition => {
    const x = columnX(i);
    const y = offset * BOARD_PITCH;
    return {
      id: `${row}${i + 1}`, name: `${name}${row.length === 2 ? ' ' : ''}${i + 1}`,
      type: 'passive', position2D: { x, y }, position3D: { x, y: 4, z: y },
    };
  })
);

export const BREADBOARD: ComponentDefinition = {
  schemaVersion: '1.0.0', id: 'builtin-breadboard', name: 'Mini breadboard', category: 'passive',
  description: 'Click a socket to wire it. A–E and F–J connect vertically by number. Each red or blue rail is a separate horizontal strip.',
  pins, dimensions: { width: 52, height: 4, depth: 52 }, electricalLimits: {},
  symbol2D: { kind: 'builtin', builtinType: 'breadboard' },
  model3D: {
    kind: 'builtin', builtinType: 'breadboard', scale: 1,
    rotation: { x: 0, y: 0, z: 0 }, offset: { x: 0, y: 0, z: 0 },
  },
  isBuiltin: true,
};
