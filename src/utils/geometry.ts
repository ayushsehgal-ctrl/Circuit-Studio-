import type {
  ComponentDefinition,
  ComponentInstance,
  PinDefinition,
  Vec2,
  Vec3,
} from '../types/circuit';

const DEG_TO_RAD = Math.PI / 180;

/**
 * Rotates a 2D point clockwise by `angleDeg` around the origin.
 */
export function rotate2D(pt: Vec2, angleDeg: number): Vec2 {
  const rad = angleDeg * DEG_TO_RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return {
    x: pt.x * cos - pt.y * sin,
    y: pt.x * sin + pt.y * cos,
  };
}

/**
 * Computes the world-space 2D position (in mm) of a pin on a component instance.
 */
export function getPinWorld2D(
  instance: ComponentInstance,
  pin: PinDefinition
): Vec2 {
  const rotated = rotate2D(pin.position2D, instance.rotationDeg);
  return {
    x: instance.position.x + rotated.x,
    y: instance.position.y + rotated.y,
  };
}

/**
 * Computes the world-space 3D position (in mm, Three.js Y-up) of a pin on a component instance.
 * Mapping:
 *   2D (x, y) -> 3D (x, z)
 *   2D clockwise rotationDeg -> 3D rotation around +Y by -rotationDeg
 */
export function getPinWorld3D(
  instance: ComponentInstance,
  pin: PinDefinition
): Vec3 {
  const rotatedPlanar = rotate2D(
    { x: pin.position3D.x, y: pin.position3D.z },
    instance.rotationDeg
  );
  return {
    x: instance.position.x + rotatedPlanar.x,
    y: instance.position.z + pin.position3D.y,
    z: instance.position.y + rotatedPlanar.y,
  };
}

/**
 * Looks up a pin by ID on a component definition.
 */
export function findPin(
  def: ComponentDefinition | undefined,
  pinId: string
): PinDefinition | undefined {
  return def?.pins.find((p) => p.id === pinId);
}

/**
 * Snaps a value in mm to the given grid spacing (default 2.5mm).
 */
export function snapToGrid(value: number, gridSize = 2.5): number {
  return Math.round(value / gridSize) * gridSize;
}

/**
 * Normalizes an angle in degrees into [0, 360).
 */
export function normalizeAngle(deg: number): number {
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod;
}

/**
 * Generates a clean default 2D SVG symbol for a custom component.
 */
export function generateDefaultSymbolSvg(
  name: string,
  width: number,
  depth: number
): string {
  const w = Math.max(10, Math.round(width));
  const d = Math.max(10, Math.round(depth));
  const hw = w / 2;
  const hd = d / 2;
  // Fit the label inside the part. Truncate before escaping so an XML entity
  // or a multi-unit character at the cutoff cannot break the entire symbol.
  const chars = Array.from(name.trim().replace(/\s+/g, ' '));
  const label = chars.length > 18 ? `${chars.slice(0, 17).join('')}…` : chars.join('');
  const maxSize = Math.min(6, d * 0.32);
  const available = w - 4;
  const split = label.lastIndexOf(' ', Math.ceil(label.length / 2));
  const lines = split > 0 && label.length * maxSize * 0.6 > available
    ? [label.slice(0, split), label.slice(split + 1)] : [label];
  const lengths = lines.map((line) => Array.from(line).length);
  const fontSize = Math.min(maxSize, available / (Math.max(1, ...lengths) * 0.6));
  const text = lines.map((line, i) => {
    const y = fontSize * (0.35 + (i - (lines.length - 1) / 2) * 1.2);
    const escaped = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    // SVG images can round individual glyph advances at small font sizes.
    const length = lengths[i] * fontSize * 0.6;
    return `<text x="0" y="${y}" textLength="${length}" lengthAdjust="spacingAndGlyphs">${escaped}</text>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-hw} ${-hd} ${w} ${d}" width="${w}" height="${d}">
  <rect x="${-hw + 0.6}" y="${-hd + 0.6}" width="${w - 1.2}" height="${d - 1.2}" rx="2" fill="#1e293b" stroke="#38bdf8" stroke-width="1"/>
  <g text-anchor="middle" font-family="monospace" font-size="${fontSize}" fill="#e2e8f0">${text}</g>
</svg>`;
}
