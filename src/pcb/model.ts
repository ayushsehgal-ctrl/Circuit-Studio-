import { z } from 'zod';

// Board coordinates are millimetres, seen from the top, +Y down. A trace
// refers to a schematic terminal, never a transient union-find root or label.
const coord = z.number().min(-10000).max(10000);
const point = z.object({ x: coord, y: coord });
const size = z.number().min(0.001).max(1000);
const angle = z.number().min(-3600).max(3600);
const id = z.string().min(1).max(128);
const pinId = z.string().min(1).max(64);
const pin = z.object({ instanceId: id, pinId });
const layer = z.enum(['F.Cu', 'B.Cu']);
export type Layer = z.infer<typeof layer>;
export const layers: Layer[] = ['F.Cu', 'B.Cu'];
export const layerColor = { 'F.Cu': '#ff765f', 'B.Cu': '#65a6ff' };
export const otherLayer = (side: Layer): Layer => side === 'F.Cu' ? 'B.Cu' : 'F.Cu';

// A rounded rectangle also represents an oval, circle or square. The same
// dimensions and corner radius drive DRC, rendering, routing and fabrication.
const pad = point.extend({
  pinId, rotation: angle, width: size, height: size,
  radius: z.number().min(0).max(500), drill: z.number().min(0).max(1000),
  layer: z.enum(['F.Cu', 'B.Cu', 'both', 'hole']),
  // The cutter moves along the pad-local axis. Length includes both round ends.
  slot: z.object({ length: size, axis: z.enum(['x', 'y']) }).optional(),
  mask: z.enum(['F.Cu', 'B.Cu', 'both', 'none']).optional(),
  paste: z.boolean().optional(),
}).refine((p) => p.radius <= Math.min(p.width, p.height) / 2 + 1e-7
  && (!p.slot || (p.drill > 0 && p.slot.length >= p.drill))
  && (p.layer === 'both' || p.layer === 'hole' ? p.drill >= 0.001 : p.drill === 0), 'Invalid pad shape or drill.');

export const FootprintSchema = z.object({
  name: z.string().min(1).max(180),
  pads: z.array(pad).max(256),
}).refine((fp) => new Set(fp.pads.map((p) => p.pinId)).size === fp.pads.length, 'Duplicate footprint pin.');

const placement = point.extend({
  instanceId: id, rotation: angle, side: layer,
  footprint: FootprintSchema.optional(),
});

const track = z.object({
  id, net: pin, start: point, end: point, layer, width: size,
});
const via = point.extend({ id, net: pin, diameter: size, drill: size });

const rules = z.object({
  clearance: size, edgeClearance: size, minWidth: size, minDrill: size, minRing: size,
});
const loop = z.array(point).min(3).max(4096);
export const PcbLayoutSchema = z.object({
  outline: loop, cutouts: z.array(loop).max(256), thickness: z.number().min(0.1).max(20), rules,
  placements: z.array(placement).max(2000), tracks: z.array(track).max(30000), vias: z.array(via).max(5000),
  importNotes: z.array(z.string().max(500)).max(40).optional(),
}).superRefine((pcb, ctx) => {
  const objects = [...pcb.tracks, ...pcb.vias];
  if (new Set(objects.map((t) => t.id)).size !== objects.length
    || new Set(pcb.placements.map((p) => p.instanceId)).size !== pcb.placements.length) {
    ctx.addIssue({ code: 'custom', message: 'Duplicate board object.' });
  }
  if (pcb.cutouts.reduce((n, c) => n + c.length, pcb.outline.length) > 8192) {
    ctx.addIssue({ code: 'custom', message: 'Too many board edge vertices.' });
  }
});

export type PcbLayout = z.infer<typeof PcbLayoutSchema>;
export type Footprint = z.infer<typeof FootprintSchema>;
export type Pad = z.infer<typeof pad>;
export type Placement = z.infer<typeof placement>;
export type Track = z.infer<typeof track>;
export type Via = z.infer<typeof via>;
export type DesignRules = z.infer<typeof rules>;

export const defaultRules: DesignRules = {
  clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, minDrill: 0.3, minRing: 0.15,
};

export function rectangle(width: number, height: number) {
  return [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }];
}

export function emptyLayout(width = 80, height = 50): PcbLayout {
  return {
    outline: rectangle(width, height), cutouts: [], thickness: 1.6, rules: { ...defaultRules },
    placements: [], tracks: [], vias: [],
  };
}
