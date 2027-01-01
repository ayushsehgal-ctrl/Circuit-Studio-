import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import type { CircuitData, ComponentDefinition } from '../../types/circuit';
import type { SimulationResult } from '../dcSolver';
import { servoRigFor } from '../servo';
import { makeArm } from './arm';
import { attachBox, place, STEP_MS, type Mechanism } from './bodies';
import { HORN, measureRig, type RigShape } from './geometry';
import { makeMotor } from './motor';
import { physicsSettings, supportsPhysics } from './settings';

let ready: Promise<void>;

interface Mount {
  key: string;
  position?: string;
  base: RAPIER.RigidBody;
  shape?: RigShape;
  mechanism?: Mechanism;
}

/** One shared workbench per simulation run, in SI units. Static electronics
 * are obstacles, never loose bodies that can move their pins or wires. */
export class MechanicalWorld {
  readonly stepMs = STEP_MS;
  private world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  private shapes = new Map<string, RigShape>();
  private mounts = new Map<string, Mount>();
  private moving = new Map<string, Mechanism>();
  private elapsedMs = 0;

  static async create() {
    await (ready ??= RAPIER.init());
    return new MechanicalWorld();
  }

  private constructor() {
    this.world.timestep = STEP_MS / 1000;
    this.world.lengthUnit = 0.04;
    this.world.integrationParameters.contact_natural_frequency = 180;
    this.world.numSolverIterations = 8;
    // Transfer contact forces back through light, high-torque links before
    // integrating their positions; too few passes let a blocked chain creep.
    this.world.numInternalPgsIterations = 14;
    const floor = new RAPIER.HalfSpace({ x: 0, y: 1, z: 0 });
    this.world.createCollider(new RAPIER.ColliderDesc(floor).setFriction(1));
  }

  free() {
    this.world.free();
  }

  private remove(id: string, mount: Mount) {
    for (const body of mount.mechanism?.bodies ?? []) this.world.removeRigidBody(body);
    this.world.removeRigidBody(mount.base);
    this.mounts.delete(id);
    this.moving.delete(id);
  }

  async configure(circuit: CircuitData, library: Record<string, ComponentDefinition>, models?: Map<string, Uint8Array>) {
    const shapes = new Map<string, RigShape>();
    const present = new Set<string>();
    for (const inst of circuit.instances) {
      const { id, componentId } = inst;
      const def = library[componentId];
      if (!def) continue;
      present.add(id);
      const active = inst.properties?.physics?.enabled && supportsPhysics(def);
      const rig = active && servoRigFor(def);
      let shape: RigShape | undefined;
      if (rig) {
        shape = HORN;
        if (def.model3D.servoRig) {
          const bytes = models?.get(componentId);
          shape = shapes.get(componentId) ?? (bytes ? await measureRig(def.model3D, bytes) : this.shapes.get(componentId));
          if (!shape) throw new Error(`Missing 3D model for ${inst.label}.`);
          shapes.set(componentId, shape);
        }
      }
      const { width, height, depth } = def.dimensions;
      const key = JSON.stringify([componentId, active, width, height, depth]);
      let mount = this.mounts.get(id);
      if (mount && (mount.key !== key || mount.shape !== shape)) {
        this.remove(id, mount);
        mount = undefined;
      }
      if (!mount) {
        const base = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
        mount = { base, key, shape };
        if (rig && shape) mount.mechanism = makeArm(this.world, base, shape, rig);
        else if (active && def.model3D.builtinType === 'dc-motor') mount.mechanism = makeMotor(this.world, base);
        else {
          attachBox(this.world, base, { center: new Vector3(0, height / 2, 0),
            half: new Vector3(width, height, depth).multiplyScalar(0.5), rotation: new Quaternion() });
        }
        this.mounts.set(id, mount);
        if (mount.mechanism) this.moving.set(id, mount.mechanism);
      }
      const position = JSON.stringify([inst.position, inst.rotationDeg]);
      if (mount.position !== position) {
        place(mount.base, mount.mechanism?.bodies ?? [], inst);
        mount.position = position;
      }
      mount.mechanism?.update(physicsSettings(def, inst.properties?.physics));
    }
    this.shapes = shapes;
    for (const [id, mount] of this.mounts) if (!present.has(id)) this.remove(id, mount);
  }

  /** The electrical solver may take much shorter steps for PWM, capacitors
   * or debugging. Carry fractional time rather than varying the Rapier dt. */
  advance(result: SimulationResult, stepMs: number) {
    while (stepMs > 0) {
      const slice = Math.min(STEP_MS - this.elapsedMs, stepMs);
      for (const [id, part] of this.moving) part.sample?.(result.components[id], slice);
      stepMs -= slice;
      this.elapsedMs += slice;
      if (this.elapsedMs < STEP_MS - 1e-9) break;
      this.elapsedMs = 0;
      for (const [id, part] of this.moving) part.drive(result.components[id]);
      this.world.step();
      for (const [id, part] of this.moving) part.measure(result.components[id]);
    }
  }

  publish(result: SimulationResult) {
    for (const [id, part] of this.moving) part.publish(result.components[id]);
  }
}
