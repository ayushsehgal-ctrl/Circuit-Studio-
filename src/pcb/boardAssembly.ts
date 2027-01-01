import {
  BoxGeometry, type BufferGeometry, CanvasTexture, CylinderGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, SRGBColorSpace,
} from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { Board } from './board';
import { boardGeometry } from './boardSolid';
import { bounds, distance, maskOpening, midpoint, padPolygon, plotCoordinates, viaPad } from './geometry';
import type { PlotSettings } from './gerber';
import type { Layer, Pad } from './model';
import { silkLines, silkWidth } from './silkscreen';

const radians = Math.PI / 180;
const laminate = '#bf9957';

/** Artwork is baked into two embedded PNGs so overlapping tracks don't
 * z-fight and a trace ending at a drill never covers the opening. Both UVs
 * and the artwork use top-view coordinates, including on the back. */
function surface(board: Board, side: Layer, settings: PlotSettings) {
  const { layout, pads } = board;
  const { left, top, width, height } = bounds(layout.outline);
  const scale = Math.min(64, 3072 / Math.max(width, height));
  const canvas = new OffscreenCanvas(Math.ceil(width * scale), Math.ceil(height * scale));
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Unable to draw the board texture.');
  ctx.fillStyle = '#08634e';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(canvas.width / width, canvas.height / height);
  ctx.translate(-left, -top);
  ctx.lineCap = 'round';

  const flash = (pad: Pad, color: string, margin = 0) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const p of padPolygon(pad, margin)) ctx.lineTo(p.x, p.y);
    ctx.fill();
  };

  const vias = layout.vias.map(viaPad);
  if (settings.maskMargin) {
    for (const p of pads) if (maskOpening(p, side)) flash(p, laminate, settings.maskMargin);
    if (!settings.tentVias) for (const p of vias) flash(p, laminate, settings.maskMargin);
  }
  const trace = '#319875', metal = '#f5c269';
  ctx.strokeStyle = trace;
  for (const t of layout.tracks) {
    if (t.layer !== side) continue;
    ctx.beginPath();
    ctx.lineWidth = t.width;
    ctx.moveTo(t.start.x, t.start.y);
    ctx.lineTo(t.end.x, t.end.y);
    ctx.stroke();
  }
  for (const p of vias) flash(p, settings.tentVias ? trace : metal);
  for (const p of pads) {
    if (p.layer === 'both' || p.layer === side) flash(p, maskOpening(p, side) ? metal : trace);
  }
  if (settings.silkscreen) {
    ctx.strokeStyle = '#f7f7e9';
    ctx.lineWidth = silkWidth;
    ctx.beginPath();
    for (const [a, b] of silkLines(board, side, settings.maskMargin)) {
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
  }
  const map = new CanvasTexture(canvas);
  map.flipY = false;
  map.colorSpace = SRGBColorSpace;
  return new MeshStandardMaterial({ name: side, map, roughness: 0.53 });
}

function finish(name: string, color: string, metalness = 0) {
  return new MeshStandardMaterial({ name, color, metalness, roughness: 0.48 });
}

/** Footprint-based approximations, in local coordinates. A 180° turn about
 * local Y puts the package underneath and reflects its pin positions in X. */
export function placedComponents(board: Board) {
  const result = new Group();
  result.name = 'Components';
  const { thickness } = board.layout;
  const origin = plotCoordinates(board.layout.outline);
  const cube = new BoxGeometry();
  const cylinder = new CylinderGeometry(0.5, 0.5, 1, 24).rotateX(Math.PI / 2);
  const lens = new SphereGeometry(0.5, 24, 12);
  const plastic = finish('Moulding', '#242731'), tin = finish('Tin', '#d6dfe8', 0.4);
  const contact = finish('Header contact', '#f2bd58', 0.45), ceramic = finish('Ceramic', '#c69562');
  const red = finish('LED lens', '#ed3834'), blue = finish('Radial case', '#274975');
  for (const part of board.parts) {
    const { footprint, side, box } = part;
    const pads = footprint.pads.filter((p) => p.layer !== 'hole');
    if (!pads.length || (pads.length === 1 && !pads[0].drill)) continue;
    const back = side === 'B.Cu';
    const group = new Group();
    group.name = part.label;
    group.userData = { instanceId: part.instanceId, value: part.name, footprint: footprint.name, side };
    const anchor = origin(part);
    group.position.set(anchor.x, anchor.y, back ? 0 : thickness);
    group.rotation.set(0, back ? Math.PI : 0, -part.rotation * radians, 'ZYX');
    result.add(group);
    function add(material: MeshStandardMaterial, x: number, y: number, z: number,
      w: number, d: number, h: number, shape: BufferGeometry = cube) {
      const mesh = new Mesh(shape, material);
      mesh.position.set(x, -y, z);
      mesh.scale.set(w, d, h);
      group.add(mesh);
      return mesh;
    }

    const [a, b] = pads;
    if (pads.length === 2 && !a.drill && !b.drill && distance(a, b) > 0) {
      const center = midpoint(a, b), length = distance(a, b);
      const angle = -Math.atan2(b.y - a.y, b.x - a.x);
      const depth = Math.min(length * 0.63, Math.max(a.width, a.height));
      const height = Math.min(1.2, depth * 0.56);
      add(/^C\d/i.test(part.label) ? ceramic : plastic, center.x, center.y, height / 2 + 0.025,
        length * 0.85, depth, height).rotation.z = angle;
      for (const p of pads) add(tin, p.x, p.y, height / 2 + 0.02, length * 0.18, depth, height + 0.04).rotation.z = angle;
    } else if (pads.length === 2 && a.drill && b.drill && /^(LED|Axial|Radial) ·/.test(footprint.name)) {
      const { x, y } = midpoint(a, b);
      const axial = footprint.name.startsWith('Axial');
      const top = axial ? 1.6 : 0.7;
      for (const p of pads) {
        const wire = Math.min(0.55, p.drill * 0.75);
        add(tin, p.x, p.y, (top - thickness - 1) / 2, wire, wire, top + thickness + 1, cylinder);
      }
      if (axial) {
        add(tin, x, y, top, 0.5, 0.5, distance(a, b), cylinder).rotation.y = Math.PI / 2;
        add(ceramic, x, y, top, 2.5, 2.5, 6.3, cylinder).rotation.y = Math.PI / 2;
      } else if (footprint.name.startsWith('LED')) {
        add(red, x, y, 3.2, 5, 5, 5, cylinder);
        add(red, x, y, 5.7, 5, 5, 5, lens);
      } else {
        add(blue, x, y, 6.7, 8, 8, 12, cylinder);
        add(tin, x, y, 12.72, 7.1, 7.1, 0.04, cylinder);
      }
    } else if (pads.every((p) => p.drill)) {
      // Signal headers represent plug-in boards and off-board modules.
      for (const p of pads) {
        const post = Math.min(0.64, p.drill * 0.65);
        const base = Math.min(2.53, Math.max(p.width, p.height) * 1.4);
        add(plastic, p.x, p.y, 1.25, base, base, 2.5);
        add(contact, p.x, p.y, (7.5 - thickness) / 2, post, post, 9.5 + thickness);
      }
    } else {
      add(plastic, (box.left + box.right) / 2, (box.top + box.bottom) / 2, 0.85,
        Math.max(0.2, box.width - 1.4) * 0.75, Math.max(0.2, box.height - 1.4) * 0.75, 1.5);
      for (const p of pads) add(tin, p.x, p.y, 0.12, p.width * 0.8, p.height * 0.8, 0.24).rotation.z = -p.rotation * radians;
    }
  }
  return result;
}

export interface AssemblyJob { board: Board; components: boolean; settings: PlotSettings }

export async function exportBoardGlb({ board, components, settings }: AssemblyJob) {
  const assembly = new Group();
  assembly.name = 'PCB assembly';
  const blank = new Mesh(boardGeometry(board), [
    surface(board, 'F.Cu', settings), surface(board, 'B.Cu', settings),
    finish('FR-4', laminate), finish('Plated barrels', '#c67c42', 0.45),
  ]);
  blank.name = 'PCB';
  assembly.add(blank);
  if (components) assembly.add(placedComponents(board));
  // STL and CAM use millimetres and Z up. glTF specifies metres and Y up.
  assembly.scale.setScalar(0.001);
  assembly.rotation.x = -Math.PI / 2;
  const glb = await new GLTFExporter().parseAsync(assembly, { binary: true });
  if (!(glb instanceof ArrayBuffer)) throw new Error('Failed to generate a binary glTF model.');
  return new Uint8Array(glb);
}
