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
  const safeName = name
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .slice(0, 18);
  const w = Math.max(10, Math.round(width));
  const d = Math.max(10, Math.round(depth));
  const hw = w / 2;
  const hd = d / 2;
  const fontSize = Math.max(3, Math.min(6, Math.min(w, d) * 0.22));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-hw} ${-hd} ${w} ${d}" width="${w}" height="${d}">
  <rect x="${-hw + 0.6}" y="${-hd + 0.6}" width="${w - 1.2}" height="${d - 1.2}" rx="2" fill="#1e293b" stroke="#38bdf8" stroke-width="1"/>
  <text x="0" y="${fontSize * 0.35}" text-anchor="middle" font-family="sans-serif" font-size="${fontSize}" fill="#e2e8f0">${safeName}</text>
</svg>`;
}
