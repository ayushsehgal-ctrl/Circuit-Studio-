import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import type { ComponentInstance, PhysicsSettings } from '../../types/circuit';
import type { ComponentSimResult } from '../dcSolver';
import type { BodyBox } from './geometry';

export const MM = 0.001;
export const RAD = Math.PI / 180;
export const STEP_MS = 2;
export const STALL_MS = 150;

export interface Mechanism {
  bodies: RAPIER.RigidBody[];
  update: (settings: Required<PhysicsSettings>) => void;
  sample?: (sim: ComponentSimResult, ms: number) => void;
  drive: (sim: ComponentSimResult) => void;
  measure: (sim: ComponentSimResult) => void;
  publish: (sim: ComponentSimResult) => void;
}

export function attachBox(world: RAPIER.World, body: RAPIER.RigidBody, { center, half, rotation }: BodyBox) {
  const box = RAPIER.ColliderDesc.cuboid(half.x * MM, half.y * MM, half.z * MM)
    .setTranslation(center.x * MM, center.y * MM, center.z * MM).setRotation(rotation);
  // Approximate hollow plastic at 400 kg/m³. Clamp tiny accessories to 1 g.
  if (body.isDynamic()) box.setMass(Math.max(0.001, 400 * 8 * half.x * half.y * half.z * MM ** 3));
  return world.createCollider(box.setFriction(1).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Multiply), body);
}

/** Moving an instance is a placement edit, not a force. Carry the entire
 * assembly to the new frame without changing the pose or spinning it up. */
export function place(base: RAPIER.RigidBody, bodies: RAPIER.RigidBody[], inst: ComponentInstance) {
  const { x, y, z } = inst.position;
  const origin = new Vector3(x, z, y).multiplyScalar(MM);
  const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -inst.rotationDeg * RAD);
  const old = base.translation();
  const delta = yaw.clone().multiply(new Quaternion().copy(base.rotation()).invert()).normalize();
  for (const body of bodies) {
    const position = new Vector3().copy(body.translation()).sub(old).applyQuaternion(delta).add(origin);
    body.setTranslation(position, true);
    body.setRotation(new Quaternion().copy(body.rotation()).premultiply(delta), true);
    body.setAngvel(new Vector3().copy(body.angvel()).applyQuaternion(delta), true);
    body.setLinvel(new Vector3().copy(body.linvel()).applyQuaternion(delta), true);
  }
  base.setTranslation(origin, true);
  base.setRotation(yaw, true);
}

export function touching(world: RAPIER.World, collider?: RAPIER.Collider) {
  if (!collider) return false;
  let contact = false;
  world.contactPairsWith(collider, (other) => {
    world.contactPair(collider, other, (manifold) => {
      for (let i = 0; i < manifold.numContacts(); i++) {
        if (manifold.contactImpulse(i) > 0 || manifold.contactDist(i) <= 0) contact = true;
      }
    });
  });
  return contact;
}
