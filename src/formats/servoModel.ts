import { ComponentDefinitionSchema, ServoRigSchema, validateAndSanitizeSvg } from '../schemas/validation';
import type { ComponentDefinition, PinDefinition, ServoRig, Vec3 } from '../types/circuit';
import { generateId } from '../utils/fragments';
import { generateDefaultSymbolSvg } from '../utils/geometry';
import { bindServoRig, type ParsedModelResult } from '../utils/modelLoader';

export const MAX_RIG_JSON_BYTES = 1024 * 1024;

function validationError(issues: { path: PropertyKey[]; message: string }[]) {
  return new Error(issues.slice(0, 3).map((i) => `${i.path.join('.') || 'JSON'}: ${i.message}`).join('; '));
}

/** A standalone servoRig needs only the GLB and the pin IDs. Put a stationary
 * header on the base; a full component.json can provide exact connector pads. */
function withConnector(rig: ServoRig, name: string, size: Vec3): ComponentDefinition {
  // Most GLB exporters use metres. Also accept meshes already authored in mm.
  const longest = Math.max(size.x, size.y, size.z);
  const scale = longest <= 2 ? 1000 : 1;
  const signals = [...new Set(rig.joints.map((joint) => joint.servoPin))];
  const ids = [...signals, rig.groundPin, rig.powerPin];
  const width = Math.max(12, size.x * scale);
  const height = Math.max(4, size.y * scale);
  const depth = Math.max(ids.length * 5, size.z * scale);
  const pins = ids.map((id, i): PinDefinition => {
    const x = -width / 2 + 2, z = (i - (ids.length - 1) / 2) * 5;
    return {
      id, name: id, type: i < signals.length ? 'pwm' : i === signals.length ? 'ground' : 'power',
      position2D: { x, y: z }, position3D: { x, y: 2, z },
    };
  });
  return {
    schemaVersion: '1.0.0', id: 'preview', name, category: 'actuator', pins,
    dimensions: { width, height, depth }, electricalLimits: { maxVoltageV: 6, notes: '4.5–6 V, common ground.' },
    symbol2D: { kind: 'svg' }, model3D: {
      kind: 'mesh', format: 'glb', scale, rotation: { x: 0, y: 0, z: 0 }, offset: { x: 0, y: 0, z: 0 }, servoRig: rig,
    },
  };
}

/** Both JSON formats pass the same component validation as archived rigs.
 * The chosen bytes are authoritative: never reuse another part's asset ID. */
export function importServoModel(model: ParsedModelResult, name: string, json: string, svg?: string) {
  if (model.format !== 'glb') throw new Error('Joint JSON requires a multipart .glb model.');
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('Invalid joint JSON. Select a servo rig or component.json.');
  }
  if (!raw || typeof raw !== 'object' || !('model3D' in raw)) {
    const parsed = ServoRigSchema.safeParse(raw);
    if (!parsed.success) throw validationError(parsed.error.issues);
    raw = withConnector(parsed.data, name, model.size);
  }
  const parsed = ComponentDefinitionSchema.safeParse(raw);
  if (!parsed.success) throw validationError(parsed.error.issues);
  const { model3D, symbol2D, dimensions, ...metadata } = parsed.data;
  const rig = model3D.servoRig;
  if (!rig) throw new Error('Missing model3D.servoRig in component.json.');
  const id = generateId('custom');
  const markup = svg ?? symbol2D.svgContent;
  const component: ComponentDefinition = {
    ...metadata, dimensions, id, isBuiltin: false,
    symbol2D: {
      kind: 'svg', fileName: 'symbol.svg',
      svgContent: markup === undefined ? generateDefaultSymbolSvg(metadata.name, dimensions.width, dimensions.depth)
        : validateAndSanitizeSvg(markup),
    },
    model3D: {
      kind: 'mesh', format: 'glb', fileName: 'model.glb', assetId: `asset-${id}`, servoRig: rig,
      scale: model3D.scale, rotation: model3D.rotation, offset: model3D.offset,
    },
  };
  // Validate the actual hinge names before enabling Add. A preview pose must
  // never become the rest transform when the user switches JSON files.
  const preview = model.object.clone(true);
  return { component, rig, preview, applyPose: bindServoRig(preview, rig), autoSymbol: markup === undefined };
}
