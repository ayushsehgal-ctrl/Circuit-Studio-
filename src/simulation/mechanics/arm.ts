import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import type { PhysicsSettings, ServoRig } from '../../types/circuit';
import { clampServoAngle } from '../servo';
import { attachBox, MM, RAD, STALL_MS, STEP_MS, touching, type Mechanism } from './bodies';
import { HORN, type RigShape } from './geometry';
import { makeString } from './string';

const SPEED = 7; // rad/s, about 0.15 s per 60°
const GAIN = 0.05; // N·m per rad/s of velocity error
const clamp = (value: number, bound: number) => Math.max(-bound, Math.min(bound, value));

export function makeArm(world: RAPIER.World, base: RAPIER.RigidBody, shape: RigShape, rig: ServoRig): Mechanism {
  if (shape.base) attachBox(world, base, shape.base);
  const zero = new Vector3();
  const bodies = shape.links.map(() => world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false)));
  const order = new Set<number>();
  // Both body frames use the component's rest axes. Bake the authored rest
  // rotations into the axes and boxes, not into the joints' zero angles.
  function visit(index: number) {
    if (index < 0 || order.has(index)) return;
    visit(shape.links[index].parent);
    order.add(index);
  }
  const hinges = shape.links.map(({ parent, pivot, axis, box }, i) => {
    visit(i);
    const fixed = bodies[parent] ?? base;
    const body = bodies[i];
    const collider = box && attachBox(world, body, box);
    // Some GLBs have a driven spacer node with no geometry of its own.
    if (!collider) body.setAdditionalMassProperties(0.001, zero, new Vector3().setScalar(1e-8), new Quaternion(), true);
    const anchor = pivot.clone().sub(shape.links[parent]?.pivot ?? zero).multiplyScalar(MM);
    const hinge = world.createImpulseJoint(RAPIER.JointData.revolute(anchor, zero, axis), fixed, body, true) as RAPIER.RevoluteImpulseJoint;
    const joint = rig.joints[i];
    hinge.setLimits(joint.minDeg * RAD, joint.maxDeg * RAD);
    hinge.setContactsEnabled(false); // adjacent pieces overlap at the bearing
    hinge.configureMotorModel(RAPIER.MotorModel.ForceBased);
    return { fixed, body, collider, joint, axis, hinge, anchor, angleDeg: joint.minDeg, speed: 0, torqueMNm: 0,
      heldDeg: joint.minDeg, heldMs: 0 };
  });
  let settings: Required<PhysicsSettings>;
  const relative = new Quaternion(), rotation = new Quaternion(), direction = new Vector3(), velocity = new Vector3();
  function projectStops() {
    for (const i of order) {
      const { body, fixed, axis, angleDeg, anchor } = hinges[i];
      fixed.rotation(rotation);
      body.setTranslation(direction.copy(anchor).applyQuaternion(rotation).add(fixed.translation()), true);
      body.setRotation(rotation.multiply(relative.setFromAxisAngle(axis, angleDeg * RAD)), true);
    }
  }
  projectStops();
  // An optional repeatable collision test without moving any wired parts.
  // Give the stop its own body so even the first hinge can collide with it.
  const restTip = shape.links[shape.tip.link].pivot.clone().add(shape.tip.offset);
  const tip = bodies[shape.tip.link];
  const point = shape.tip.offset.clone().multiplyScalar(MM);
  const string = makeString(base, tip, restTip, point);
  const stop = { center: restTip.clone().add(new Vector3(0, 31, 0)), size: new Vector3(44, 16, 32) };
  const block = shape !== HORN ? world.createRigidBody(RAPIER.RigidBodyDesc.fixed()) : undefined;
  if (block) {
    attachBox(world, block, { center: stop.center, half: stop.size.clone().multiplyScalar(0.5), rotation: new Quaternion() });
    bodies.push(block);
  }
  return {
    bodies,
    update(next) {
      if (settings?.stringEnabled && !next.stringEnabled) string.apply(0);
      settings = next;
      block?.setEnabled(next.testStop);
      for (const { body, collider } of hinges) {
        body.setGravityScale(next.gravity ? 1 : 0, true);
        collider?.setFriction(next.friction);
        body.setAngularDamping(20 * next.friction);
        body.setLinearDamping(4 * next.friction);
      }
      const mass = next.payloadG / 1000 + (hinges[shape.tip.link].collider ? 0 : 0.001);
      // Payload is a point load with a small finite inertia, not a second contact surface.
      tip.setAdditionalMassProperties(mass, point, new Vector3().setScalar(mass * 1e-5), new Quaternion(), true);
    },
    drive(sim) {
      if (settings.stringEnabled) string.apply(settings.stringLengthMm);
      hinges.forEach((h, i) => {
        const target = sim.servoJoints?.[i];
        h.speed = target ? clamp(32 * (target.angleDeg - h.angleDeg) * RAD, SPEED) : 0;
        h.hinge.configureMotorVelocity(h.speed, target ? GAIN : 0);
        h.hinge.setMotorMaxForce(target ? settings.torqueMNm / 1000 : 0);
      });
    },
    measure(sim) {
      let outside = false;
      hinges.forEach((h, i) => {
        const target = sim.servoJoints?.[i];
        h.fixed.rotation(rotation);
        direction.copy(h.axis).applyQuaternion(rotation);
        relative.copy(rotation).invert();
        h.body.rotation(rotation);
        relative.multiply(rotation);
        // Project just the twist about the hinge. Choose the equivalent angle
        // nearest the middle of the legal arc (including the 180° endpoint).
        const twist = 2 * Math.atan2(h.axis.dot(relative), relative.w) / RAD;
        const mid = (h.joint.minDeg + h.joint.maxDeg) / 2;
        const angle = twist + 360 * Math.round((mid - twist) / 360);
        h.angleDeg = clampServoAngle(h.joint, angle);
        if (Math.abs(angle - h.angleDeg) > 0.01) outside = true;
        const speed = velocity.copy(h.body.angvel()).sub(h.fixed.angvel()).dot(direction);
        h.torqueMNm = target ? clamp(1000 * GAIN * (h.speed - speed), settings.torqueMNm) : 0;
        // Demand alone isn't a stall. Allow acceleration, ignore a clipped
        // command at its normal stop and require sustained lack of progress.
        if (!target || Math.abs(target.angleDeg - h.angleDeg) < 3 || Math.abs(h.angleDeg - h.heldDeg) > 0.5) {
          h.heldDeg = h.angleDeg;
          h.heldMs = 0;
        } else h.heldMs += STEP_MS;
      });
      // An iterative contact solver can creep through a second hinge's stop
      // when an upstream motor presses hard. Keep the proxies on the same
      // legal arc as the GLB, preserving Rapier's velocities and reactions.
      if (outside) projectStops();
    },
    publish(sim) {
      const joints = hinges.map((h, i) => ({ angleDeg: h.angleDeg, torqueMNm: sim.servoJoints?.[i] ? h.torqueMNm : 0,
        stalled: !!sim.servoJoints?.[i] && h.heldMs >= STALL_MS, contact: touching(world, h.collider) }));
      sim.motion = { joints, ...(block && settings.testStop && { stop }) };
      if (settings.stringEnabled) sim.motion.string = string.read(settings.stringLengthMm);
      if (sim.servoJoints?.some(Boolean)) {
        const suffix = joints.some((j) => j.stalled) ? ' · Stalled' : joints.some((j) => j.contact) ? ' · Contact' : '';
        sim.statusText = joints.map((j) => `${Math.round(j.angleDeg)}°`).join(' / ') + suffix;
      }
    },
  };
}
