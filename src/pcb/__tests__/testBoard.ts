import sample from '../../../samples/pcb/RC_Filter.kicad_pcb?raw';
import { resolveBoard } from '../board';
import { importKicad } from '../kicad';

export function testBoard(source = sample) {
  const { circuit, components } = importKicad(source);
  return resolveBoard(circuit, Object.fromEntries(components.map((c) => [c.id, c])));
}
