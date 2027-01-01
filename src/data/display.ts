/** Standard A–G bit order, with the decimal point on bit 7. Positions in mm. */
export const SEGMENTS = [
  { id: 'a', x: -1, y: -8, vertical: false },
  { id: 'b', x: 3, y: -4, vertical: true },
  { id: 'c', x: 3, y: 4, vertical: true },
  { id: 'd', x: -1, y: 8, vertical: false },
  { id: 'e', x: -5, y: 4, vertical: true },
  { id: 'f', x: -5, y: -4, vertical: true },
  { id: 'g', x: -1, y: 0, vertical: false },
  { id: 'dp', x: 6.5, y: 8, vertical: false },
];

const DIGITS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];

export function displayText(mask: number) {
  if (!mask) return 'Blank';
  const digit = DIGITS.indexOf(mask & 0x7f);
  if (digit >= 0) return `${digit}${mask & 128 ? '.' : ''}`;
  return SEGMENTS.filter((_, i) => mask & (1 << i)).map((s) => s.id.toUpperCase()).join(' ');
}
