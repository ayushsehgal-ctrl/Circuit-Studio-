import { z } from 'zod';
import { FootprintSchema, PcbLayoutSchema } from '../pcb/model';
import { ranges } from '../simulation/mechanics/settings';
import { MAX_BUSES, MAX_BUS_WIDTH, MAX_NET_LABELS, NAME_PATTERN, netMetadataError } from '../utils/nets';
import { MAX_FQBN_LENGTH } from '../../shared/arduinoBoard.mjs';
import { MAX_SKETCH_FILE_BYTES, MAX_SKETCH_FILES, sketchFilesError } from '../../shared/arduinoSketch.mjs';

export { MAX_SKETCH_FILE_BYTES };

export const MAX_MODEL_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_COMPANION_FILE_BYTES = 15 * 1024 * 1024; // 15 MB per .bin / texture
export const MAX_MODEL_BUNDLE_BYTES = 40 * 1024 * 1024; // 40 MB combined .gltf + companions
export const MAX_CSC_FILE_BYTES = 30 * 1024 * 1024; // 30 MB
export const MAX_CSP_FILE_BYTES = 60 * 1024 * 1024; // 60 MB
export const MAX_UNCOMPRESSED_ZIP_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_ZIP_ENTRIES = 500;

export const ALLOWED_MODEL_EXTENSIONS = ['glb', 'gltf', 'obj', 'stl'] as const;
export const ALLOWED_COMPANION_EXTENSIONS = [
  'bin',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'ktx2',
] as const;

const DISALLOWED_EXTENSIONS = new Set([
  'js',
  'mjs',
  'cjs',
  'ts',
  'tsx',
  'jsx',
  'html',
  'htm',
  'xhtml',
  'php',
  'py',
  'rb',
  'sh',
  'bash',
  'bat',
  'cmd',
  'ps1',
  'vbs',
  'exe',
  'dll',
  'so',
  'dylib',
  'msi',
  'wasm',
  'jar',
]);

export const PinTypeSchema = z.enum([
  'power',
  'ground',
  'digital',
  'analog',
  'passive',
  'pwm',
  'communication',
]);

export const ComponentCategorySchema = z.enum([
  'microcontroller',
  'passive',
  'actuator',
  'sensor',
  'indicator',
  'power',
  'control',
  'custom',
]);

export const BuiltinComponentTypeSchema = z.enum([
  'breadboard',
  'arduino-uno',
  'esp32',
  'servo',
  'relay',
  'motor-driver',
  'display',
  'button',
  'potentiometer',
  'temperature-sensor',
  'light-sensor',
  'distance-sensor',
  'led',
  'resistor',
  'capacitor',
  'diode',
  'transistor',
  'signal-generator',
  'bench-supply',
  'dc-motor',
  'battery',
  'switch',
]);

export const ModelFormatSchema = z.enum(['glb', 'gltf', 'obj', 'stl']);

export const Vec2Schema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

export const Vec3Schema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  z: z.number().finite(),
});

export const PinDefinitionSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(64),
  type: PinTypeSchema,
  description: z.string().max(300).optional(),
  position2D: Vec2Schema,
  position3D: Vec3Schema,
});

export const ComponentDimensionsSchema = z.object({
  width: z.number().finite().positive().max(2000),
  height: z.number().finite().positive().max(2000),
  depth: z.number().finite().positive().max(2000),
});

export const ElectricalLimitsSchema = z.object({
  maxVoltageV: z.number().finite().nonnegative().optional(),
  maxCurrentMa: z.number().finite().nonnegative().optional(),
  powerRatingMw: z.number().finite().nonnegative().optional(),
  resistanceOhm: z.number().finite().nonnegative().optional(),
  notes: z.string().max(500).optional(),
});

export const Symbol2DDefinitionSchema = z.object({
  kind: z.enum(['builtin', 'svg']),
  builtinType: BuiltinComponentTypeSchema.optional(),
  fileName: z.string().max(255).optional(),
  svgContent: z.string().max(500_000).optional(),
});

export const ServoRigSchema = z.object({
  powerPin: PinDefinitionSchema.shape.id,
  groundPin: PinDefinitionSchema.shape.id,
  joints: z.array(z.object({
    node: z.string().trim().min(1).max(128),
    servoPin: PinDefinitionSchema.shape.id,
    axis: Vec3Schema.refine(({ x, y, z }) => Math.abs(Math.hypot(x, y, z) - 1) < 0.001,
      'Use a unit vector for the local hinge axis.'),
    minDeg: z.number().min(0),
    maxDeg: z.number().max(180),
  }).refine((joint) => joint.minDeg < joint.maxDeg, 'The lower stop must precede the upper stop.'))
    .min(1).max(16),
});

export const Model3DDefinitionSchema = z.object({
  kind: z.enum(['builtin', 'mesh']),
  builtinType: BuiltinComponentTypeSchema.optional(),
  format: ModelFormatSchema.optional(),
  fileName: z.string().max(255).optional(),
  companionFiles: z.record(z.string().min(1).max(255), z.string().min(1).max(255)).optional(),
  assetId: z.string().max(128).optional(),
  servoRig: ServoRigSchema.optional(),
  scale: z.number().finite().positive().max(10000),
  rotation: Vec3Schema,
  offset: Vec3Schema,
});

export const ComponentDefinitionSchema = z.object({
  schemaVersion: z.literal('1.0.0'),
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  category: ComponentCategorySchema,
  description: z.string().max(1000).optional(),
  manufacturer: z.string().max(120).optional(),
  partNumber: z.string().max(120).optional(),
  datasheetUrl: z.string().max(2048).refine((value) => {
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  }, 'Enter an HTTPS datasheet link.').optional(),
  dimensions: ComponentDimensionsSchema,
  electricalLimits: ElectricalLimitsSchema,
  pins: z.array(PinDefinitionSchema).max(256),
  symbol2D: Symbol2DDefinitionSchema,
  model3D: Model3DDefinitionSchema,
  footprint: FootprintSchema.optional(),
  isBuiltin: z.boolean().optional(),
}).superRefine(({ model3D, symbol2D, pins }, ctx) => {
  const rig = model3D.servoRig;
  if (!rig) return;
  const report = (message: string) => ctx.addIssue({ code: 'custom', path: ['model3D', 'servoRig'], message });
  if (model3D.kind !== 'mesh' || model3D.format !== 'glb' || model3D.builtinType || symbol2D.builtinType) {
    report('Servo joints require a custom GLB model.');
  }
  const types = new Map(pins.map((p) => [p.id, p.type]));
  if (types.size !== pins.length || types.get(rig.powerPin) !== 'power' || types.get(rig.groundPin) !== 'ground') {
    report('Use unique pin IDs and identify the power and ground pins.');
  }
  const nodes = new Set<string>();
  for (const { node, servoPin } of rig.joints) {
    if (nodes.has(node)) report(`Duplicate hinge node: ${node}.`);
    nodes.add(node);
    if (types.get(servoPin) !== 'pwm' && types.get(servoPin) !== 'digital') {
      report(`Joint ${node} needs a digital or PWM signal pin: ${servoPin}.`);
    }
  }
});

export const MAX_HEX_FILE_BYTES = 512 * 1024; // 512 KB max Intel HEX text

const bounded = ({ min, max }: { min: number; max: number }) => z.number().min(min).max(max).optional();

export const ComponentInstancePropertiesSchema = z.object({
  physics: z.object({
    enabled: z.boolean(), gravity: z.boolean().optional(), friction: bounded(ranges.friction),
    torqueMNm: bounded(ranges.torqueMNm), loadMNm: bounded(ranges.loadMNm), payloadG: bounded(ranges.payloadG),
    testStop: z.boolean().optional(), stringEnabled: z.boolean().optional(), stringLengthMm: bounded(ranges.stringLengthMm),
  }).optional(),
  voltageV: z.number().finite().positive().max(1000).optional(),
  resistanceOhm: z.number().finite().positive().max(1e9).optional(),
  wiperPercent: z.number().min(0).max(100).optional(),
  temperatureC: z.number().min(-40).max(125).optional(),
  illuminanceLux: z.number().min(0).max(100000).optional(),
  distanceCm: z.number().min(2).max(300).optional(),
  capacitanceUf: z.number().min(0.001).max(1e6).optional(),
  forwardVoltageV: z.number().min(0.05).max(5).optional(),
  seriesResistanceOhm: z.number().min(0).max(1e6).optional(),
  polarity: z.enum(['npn', 'pnp']).optional(),
  gain: z.number().min(1).max(1000).optional(),
  outputEnabled: z.boolean().optional(),
  setVoltageV: z.number().min(0).max(30).optional(),
  currentLimitMa: z.number().min(1).max(5000).optional(),
  waveform: z.enum(['sine', 'square', 'triangle']).optional(),
  frequencyHz: z.number().min(0.1).max(1000).optional(),
  amplitudeV: z.number().min(0).max(10).optional(),
  offsetV: z.number().min(-10).max(10).optional(),
  dutyPercent: z.number().min(1).max(99).optional(),
  closed: z.boolean().optional(),
  firmwareHex: z.string().max(MAX_HEX_FILE_BYTES).optional(),
  firmwareFileName: z.string().min(1).max(255).optional(),
  sketchCode: z.string().max(MAX_SKETCH_FILE_BYTES).optional(),
  sketchFileName: z.string().min(1).max(255).optional(),
  sketchFiles: z.array(z.object({ name: z.string(), text: z.string() }))
    .max(MAX_SKETCH_FILES - 1).optional(),
  boardFqbn: z.string().min(1).max(MAX_FQBN_LENGTH).optional(),
}).superRefine((props, ctx) => {
  // Older single-file projects may have arbitrary display names.
  if (!props.sketchFiles?.length) return;
  if (!props.sketchFileName || props.sketchCode === undefined) {
    ctx.addIssue({ code: 'custom', path: ['sketchFiles'], message: 'Missing main .ino file.' });
    return;
  }
  const error = sketchFilesError([
    { name: props.sketchFileName, text: props.sketchCode },
    ...props.sketchFiles,
  ]);
  if (error) ctx.addIssue({ code: 'custom', path: ['sketchFiles'], message: error });
});

export const ComponentInstanceSchema = z.object({
  id: z.string().min(1).max(128),
  componentId: z.string().min(1).max(128),
  label: z.string().min(1).max(64),
  groupId: z.string().min(1).max(128).optional(),
  position: Vec3Schema,
  rotationDeg: z.number().finite(),
  properties: ComponentInstancePropertiesSchema.optional(),
});

export const PinRefSchema = z.object({
  instanceId: z.string().min(1).max(128),
  pinId: z.string().min(1).max(64),
});

export const WireSchema = z.object({
  id: z.string().min(1).max(128),
  label: z.string().min(1).max(32).optional(),
  from: PinRefSchema,
  to: PinRefSchema,
  color: z.string().min(1).max(32),
  waypoints: z.array(Vec2Schema).max(64).optional(),
});

export const MAX_PARTS = 2000;
export const MAX_WIRES = 5000;

export const BomPricingSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  prices: z.array(z.object({
    componentId: z.string().min(1).max(128), value: z.string().max(120), footprint: z.string().max(180),
    units: z.number().int().min(0).max(9_999_999_999),
  })).max(MAX_PARTS),
});

export const CircuitDataSchema = z.object({
  instances: z.array(ComponentInstanceSchema).max(MAX_PARTS),
  wires: z.array(WireSchema).max(MAX_WIRES),
  pcb: PcbLayoutSchema.optional(),
  bom: BomPricingSchema.optional(),
  netLabels: z.array(z.object({
    target: z.union([PinRefSchema, z.object({ wireId: z.string().min(1).max(128) })]),
    name: z.string().min(1).max(44),
  })).max(MAX_NET_LABELS).optional(),
  buses: z.array(z.object({
    name: z.string().regex(NAME_PATTERN),
    width: z.number().int().min(2).max(MAX_BUS_WIDTH),
  })).max(MAX_BUSES).optional(),
  nextWireNumber: z.number().int().positive().max(1_000_000).optional(),
}).superRefine((circuit, ctx) => {
  const error = netMetadataError(circuit);
  if (error) ctx.addIssue({ code: 'custom', path: ['netLabels'], message: error });
});

export const ProjectIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/);

export const ProjectManifestSchema = z.object({
  format: z.literal('circuit-studio-project'),
  schemaVersion: z.literal('1.0.0'),
  projectId: ProjectIdSchema.optional(),
  name: z.string().min(1).max(120),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  appVersion: z.string().min(1).max(32),
  componentIds: z.array(z.string().min(1).max(128)),
  assetFiles: z.array(z.string().min(1).max(255)),
});

export interface PathValidationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Validates a ZIP entry path against path traversal, absolute paths,
 * Windows drive letters, null bytes, and executable/script extensions.
 */
export function validateZipPath(entryPath: string): PathValidationResult {
  if (!entryPath || entryPath.trim().length === 0) {
    return { valid: false, reason: 'Empty path inside ZIP archive.' };
  }
  if (entryPath.includes('\0')) {
    return { valid: false, reason: `Path contains null byte: "${entryPath}"` };
  }
  for (let i = 0; i < entryPath.length; i++) {
    const code = entryPath.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return { valid: false, reason: `Path contains control characters: "${entryPath}"` };
    }
  }
  if (entryPath.startsWith('/') || entryPath.startsWith('\\')) {
    return { valid: false, reason: `Absolute path is not allowed: "${entryPath}"` };
  }
  if (/^[a-zA-Z]:/.test(entryPath)) {
    return { valid: false, reason: `Drive-letter path is not allowed: "${entryPath}"` };
  }
  const normalized = entryPath.replace(/\\/g, '/');
  const segments = normalized.split('/');
  for (const seg of segments) {
    if (seg === '..') {
      return { valid: false, reason: `Path traversal ("..") is not allowed: "${entryPath}"` };
    }
  }
  // Ignore directory entries for extension checks
  if (!normalized.endsWith('/')) {
    const fileName = segments[segments.length - 1] ?? '';
    const dotIdx = fileName.lastIndexOf('.');
    if (dotIdx >= 0) {
      const ext = fileName.slice(dotIdx + 1).toLowerCase();
      if (DISALLOWED_EXTENSIONS.has(ext)) {
        return {
          valid: false,
          reason: `Executable or script file ".${ext}" is forbidden: "${entryPath}"`,
        };
      }
    }
  }
  return { valid: true };
}

/**
 * Checks raw SVG markup for forbidden active content (scripts, event handlers,
 * javascript: URIs, foreignObject) and returns a sanitized copy or throws.
 */
export function validateAndSanitizeSvg(rawSvg: string): string {
  const trimmed = rawSvg.trim();
  if (!trimmed.toLowerCase().includes('<svg')) {
    throw new Error('Invalid 2D symbol: SVG markup must contain an <svg> root element.');
  }

  // Reject outright if active script patterns are embedded
  if (/<script\b/i.test(trimmed)) {
    throw new Error('Unsafe 2D symbol: <script> tags are not allowed in SVG files.');
  }
  if (/<foreignObject\b/i.test(trimmed)) {
    throw new Error('Unsafe 2D symbol: <foreignObject> elements are not allowed in SVG files.');
  }
  if (/\son[a-z]+\s*=/i.test(trimmed)) {
    throw new Error('Unsafe 2D symbol: inline event handlers (on*) are not allowed in SVG files.');
  }
  if (/javascript\s*:/i.test(trimmed)) {
    throw new Error('Unsafe 2D symbol: javascript: URIs are not allowed in SVG files.');
  }
  if (/data\s*:\s*text\/html/i.test(trimmed)) {
    throw new Error('Unsafe 2D symbol: data:text/html URIs are not allowed in SVG files.');
  }

  // Strip any <iframe>, <object>, <embed> defensively
  return trimmed
    .replace(/<(iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(iframe|object|embed)\b[^>]*\/?>/gi, '');
}

export function getFileExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  if (idx < 0) return '';
  return fileName.slice(idx + 1).toLowerCase();
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
