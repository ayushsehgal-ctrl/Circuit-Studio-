import type { ComponentDefinition, PhysicsSettings, Vec3 } from '../../types/circuit';

export const ranges = {
  torqueMNm: { min: 0.1, max: 1000 },
  loadMNm: { min: 0, max: 1000 },
  friction: { min: 0, max: 2 },
  payloadG: { min: 0, max: 500 },
  stringLengthMm: { min: 1, max: 2000 },
};

export function supportsPhysics(def?: ComponentDefinition) {
  const model = def?.model3D;
  return !!model?.servoRig || model?.builtinType === 'servo' || model?.builtinType === 'dc-motor';
}

export function physicsSettings(def: ComponentDefinition, settings?: PhysicsSettings): Required<PhysicsSettings> {
  const kind = def.model3D.builtinType;
  return {
    enabled: false, gravity: true, friction: 0.35, torqueMNm: kind === 'dc-motor' ? 12 : 120,
    loadMNm: 0, payloadG: 0, testStop: false, stringEnabled: false, stringLengthMm: kind === 'servo' ? 27 : 40,
    ...settings,
  };
}

/** Plain values only: simulation frames cross a worker boundary. */
export interface JointMotion {
  angleDeg: number;
  torqueMNm: number;
  stalled: boolean;
  contact: boolean;
}

export interface Motion {
  joints: JointMotion[];
  string?: { anchor: Vec3; tip: Vec3; tensionN: number; slackMm: number };
  stop?: { center: Vec3; size: Vec3 };
}
