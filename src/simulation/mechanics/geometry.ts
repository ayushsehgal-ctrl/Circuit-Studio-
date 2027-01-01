import { Box3, Matrix4, Mesh, Quaternion, Vector3, type Object3D } from 'three';
import type { Model3DDefinition } from '../../types/circuit';
import { disposeObject3D, parseModelFromBytes, servoHinges } from '../../utils/modelLoader';

/** All vectors here use the component's rest axes and millimetres. A moving
 * body's origin is its pivot, even when its centre of mass is elsewhere. */
export interface BodyBox {
  center: Vector3;
  half: Vector3;
  rotation: Quaternion;
}

export interface RigShape {
  base?: BodyBox;
  links: { parent: number; pivot: Vector3; axis: Vector3; box?: BodyBox }[];
  tip: { link: number; offset: Vector3 };
}

/** The stock horn points along -X at 0°, rotating about the downward Y axis. */
export const HORN: RigShape = {
  base: { center: new Vector3(3, 10, 0), half: new Vector3(11.5, 10, 6.4), rotation: new Quaternion() },
  links: [{
    parent: -1, pivot: new Vector3(8, 24, 0), axis: new Vector3(0, -1, 0),
    box: { center: new Vector3(-5, 1, 0), half: new Vector3(5, 0.8, 1.5), rotation: new Quaternion() },
  }],
  tip: { link: 0, offset: new Vector3(-10, 1, 0) },
};

function frame(pivot: Vector3, rotation: Quaternion) {
  return { rotation, inverse: new Matrix4().makeRotationFromQuaternion(rotation).setPosition(pivot).invert(), bounds: new Box3() };
}

function bodyBox({ bounds, rotation }: ReturnType<typeof frame>): BodyBox | undefined {
  if (bounds.isEmpty()) return;
  const center = bounds.getCenter(new Vector3()).applyQuaternion(rotation);
  const half = bounds.getSize(new Vector3()).multiplyScalar(0.5);
  // Thin surface meshes still need finite volume to collide.
  half.max(new Vector3(0.25, 0.25, 0.25));
  return { center, half, rotation };
}

/** Parse once per enabled model in the simulation worker, even in 2D. Keep
 * just the boxes and hinge frames; never store runtime bodies in the project. */
export async function measureRig(model: Model3DDefinition, bytes: Uint8Array): Promise<RigShape> {
  const { object } = await parseModelFromBytes('glb', bytes);
  try {
    const { rotation, offset, scale } = model;
    const rad = Math.PI / 180;
    object.position.copy(offset);
    object.rotation.set(rotation.x * rad, rotation.y * rad, rotation.z * rad);
    object.scale.setScalar(scale);
    object.updateMatrixWorld(true);
    const hinges = servoHinges(object, model.servoRig!);
    const indices = new Map(hinges.map(({ part }, index) => [part, index]));
    const owner = (part: Object3D | null): number => {
      while (part && !indices.has(part)) part = part.parent;
      return part ? indices.get(part)! : -1;
    };
    const base = frame(new Vector3(), object.quaternion);
    const frames = hinges.map(({ part }) => frame(part.getWorldPosition(new Vector3()), part.getWorldQuaternion(new Quaternion())));
    const transform = new Matrix4();
    const box = new Box3();
    // A mesh belongs to the nearest driven ancestor, never to every upstream
    // link. Intermediate translated/rotated groups and JSON order don't matter.
    object.traverse((part) => {
      if (!(part instanceof Mesh)) return;
      const target = frames[owner(part)] ?? base;
      if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
      transform.multiplyMatrices(target.inverse, part.matrixWorld);
      target.bounds.union(box.copy(part.geometry.boundingBox).applyMatrix4(transform));
    });
    const links = hinges.map(({ part, axis }, i) => ({
      parent: owner(part.parent), pivot: part.getWorldPosition(new Vector3()),
      axis: axis.applyQuaternion(frames[i].rotation).normalize(), box: bodyBox(frames[i]),
    }));
    const contact = object.getObjectByName('Contact');
    const link = contact && owner(contact) >= 0 ? owner(contact) : links.length - 1;
    const tipOffset = contact && owner(contact) === link
      ? contact.getWorldPosition(new Vector3()).sub(links[link].pivot)
      : links[link].box?.center.clone() ?? new Vector3();
    return { base: bodyBox(base), links, tip: { link, offset: tipOffset } };
  } finally {
    disposeObject3D(object);
  }
}
