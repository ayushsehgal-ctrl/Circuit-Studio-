import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import type { PhysicsSettings } from '../../types/circuit';
import { MOTOR_NOMINAL_RPM, motorFreeRpm } from '../dcSolver';
import { MM, STALL_MS, STEP_MS, touching, type Mechanism } from './bodies';

const INERTIA = 2e-6; // kg·m² including the reflected rotor load
const RPM = 2 * Math.PI / 60; // rad/s per RPM
const NOMINAL = MOTOR_NOMINAL_RPM * RPM;

/** Balanced rotor on a fixed bearing. The small cross on the shaft is a
 * slowed display indicator, not a pair of high-speed collision surfaces. */
export function makeMotor(world: RAPIER.World, base: RAPIER.RigidBody): Mechanism {
  const axis = new Vector3(0, 0, 1);
  const bearing = new Vector3(0, 12, -16.5).multiplyScalar(MM);
  const cylinder = (length: number, radius: number) => RAPIER.ColliderDesc.cylinder(length * MM / 2, radius * MM)
    .setRotation(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2));
  world.createCollider(cylinder(24, 12).setTranslation(0, 12 * MM, 0).setFriction(1), base);
  const shaft = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false)
    .setTranslation(bearing.x, bearing.y, bearing.z)
    .setAdditionalMassProperties(0.02, new Vector3(), new Vector3().setScalar(INERTIA), new Quaternion()));
  const collider = world.createCollider(cylinder(10, 1.6).setMass(0)
    .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Multiply), shaft);
  shaft.recomputeMassPropertiesFromColliders(); // the first impulse precedes world.step()
  world.createImpulseJoint(RAPIER.JointData.revolute(bearing, new Vector3(), axis), base, shaft, true).setContactsEnabled(false);
  let settings: Required<PhysicsSettings>;
  let speed = 0, turns = 0, demand = 0, torqueMNm = 0, heldMs = 0;
  const direction = new Vector3(), impulse = new Vector3();
  return {
    bodies: [shaft],
    update(next) {
      settings = next;
      collider.setFriction(next.friction);
    },
    sample(sim, ms) {
      // Integrate every electrical substep so PWM can't alias to the last
      // high/low level at the end of each mechanical interval.
      demand += motorFreeRpm(sim.voltageV, sim.currentA) * RPM * ms / STEP_MS;
    },
    drive() {
      direction.copy(axis).applyQuaternion(base.rotation());
      const { torqueMNm: limit, loadMNm, friction } = settings;
      // Linear torque-speed law with a hard torque limit. Split a very stiff
      // drive to keep it stable, and let static resistance hold at zero
      // without ever turning the rotor backwards under its own load.
      const gain = STEP_MS * 1e-6 / INERTIA; // rad/s per mN·m
      const steps = Math.max(1, Math.ceil(limit * gain / NOMINAL));
      const drag = (loadMNm + friction) * gain / steps;
      let next = speed;
      for (let i = 0; i < steps; i++) {
        torqueMNm = demand ? limit * Math.max(-1, Math.min(1, (demand - next) / NOMINAL)) : 0;
        next += torqueMNm * gain / steps;
        next = Math.sign(next) * Math.max(0, Math.abs(next) - drag);
      }
      shaft.applyTorqueImpulse(impulse.copy(direction).multiplyScalar((next - speed) * INERTIA), true);
    },
    measure() {
      speed = direction.dot(shaft.angvel());
      turns += speed / RPM * STEP_MS / 60_000;
      heldMs = Math.abs(demand) > RPM && Math.abs(speed) < RPM ? heldMs + STEP_MS : 0;
      demand = 0;
    },
    publish(sim) {
      const stalled = heldMs >= STALL_MS;
      const contact = touching(world, collider);
      sim.motion = { joints: [{ angleDeg: (turns % 1) * 360, torqueMNm, contact, stalled }] };
      sim.motorRpm = Math.round(speed / RPM) || 0;
      sim.motorTurns = turns;
      sim.statusText = `${sim.motorRpm} RPM${stalled ? ' · Stalled' : contact ? ' · Contact' : ''} · ${Math.abs(sim.voltageV).toFixed(2)}V · ${(Math.abs(sim.currentA) * 1000).toFixed(0)} mA`;
    },
  };
}
