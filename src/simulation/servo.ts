import type { ComponentDefinition, ServoRig } from '../types/circuit';
import type { ComponentSimResult } from './dcSolver';

const HOBBY_SERVO: ServoRig = {
  powerPin: 'vcc', groundPin: 'gnd',
  joints: [{ node: 'Horn', servoPin: 'sig', axis: { x: 0, y: -1, z: 0 }, minDeg: 0, maxDeg: 180 }],
};

/** The stock horn and imported joint chains obey the same wiring and pulse rules. */
export function servoRigFor(def?: ComponentDefinition) {
  return def?.model3D.builtinType === 'servo' ? HOBBY_SERVO : def?.model3D.servoRig;
}

export interface ServoReading {
  source: string;
  pulseUs: number;
  commandDeg: number;
  angleDeg: number;
}

/** Prefer the actual hinge pose, even with the drive disconnected. */
export function servoPose(sim?: ComponentSimResult) {
  return sim?.motion?.joints ?? sim?.servoJoints;
}

/** Shared by static checks on known rails and the live DC measurement. */
export function servoSupplyIssue(volts: number, maxVolts = 6) {
  maxVolts = Math.min(6, maxVolts);
  if (volts >= 4.5 - 1e-6 && volts <= maxVolts + 1e-6) return null;
  return `Servo supply is ${Number(volts.toFixed(3))} V. Connect 4.5–${maxVolts} V with a common ground.`;
}

export function clampServoAngle(joint: ServoRig['joints'][number], commandDeg: number) {
  return Math.max(joint.minDeg, Math.min(joint.maxDeg, commandDeg));
}

export function readServo(source: string, pulseUs: number, joint: ServoRig['joints'][number]): ServoReading {
  // Servo.write uses 544–2400 µs by default. The hinge stops clip the
  // requested angle rather than rescaling the entire range of the servo.
  const commandDeg = Math.max(0, Math.min(180, Math.round((pulseUs - 544) * 180 / (2400 - 544))));
  const angleDeg = clampServoAngle(joint, commandDeg);
  return { source, pulseUs, commandDeg, angleDeg };
}
