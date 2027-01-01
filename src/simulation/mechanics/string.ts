import type { RigidBody } from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { MM } from './bodies';

const STIFFNESS = 30; // N/m
const DAMPING = 0.35; // N·s/m along the taut string

/** A massless, pull-only tether. Its bench anchor is directly below the tip
 * in the unbent model, so moving or rotating the part moves the fixture too. */
export function makeString(base: RigidBody, body: RigidBody, restTip: Vector3, offset: Vector3) {
  const anchor = new Vector3(), tip = new Vector3(), direction = new Vector3();
  let tensionN = 0;
  function sample(lengthMm: number) {
    anchor.copy(restTip).multiplyScalar(MM).applyQuaternion(base.rotation()).add(base.translation());
    anchor.y = 0;
    tip.copy(offset).applyQuaternion(body.rotation()).add(body.translation());
    const extension = tip.distanceTo(anchor) - lengthMm * MM;
    direction.subVectors(anchor, tip).normalize();
    tensionN = extension <= 0 ? 0 : Math.max(0,
      STIFFNESS * extension - DAMPING * direction.dot(body.velocityAtPoint(tip)));
    return extension;
  }
  return {
    apply(lengthMm: number) {
      // User-applied forces persist in Rapier. A slack or detached string
      // must release both the previous force and its moment at once.
      body.resetForces(true);
      body.resetTorques(true);
      if (!lengthMm) return;
      sample(lengthMm);
      if (tensionN > 0) body.addForceAtPoint(direction.multiplyScalar(tensionN), tip, true);
    },
    read(lengthMm: number) {
      const extension = sample(lengthMm);
      const inverse = new Quaternion().copy(base.rotation()).invert();
      const origin = base.translation();
      const local = (point: Vector3) => point.clone().sub(origin).applyQuaternion(inverse).divideScalar(MM);
      return { anchor: local(anchor), tip: local(tip), tensionN, slackMm: Math.max(0, -extension / MM) };
    },
  };
}
