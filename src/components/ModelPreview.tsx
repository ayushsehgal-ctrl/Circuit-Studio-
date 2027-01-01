import { useLayoutEffect, useRef, useState } from 'react';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { Grid, Html, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { Model3DDefinition, PinDefinition, Vec3 } from '../types/circuit';
import type { importServoModel } from '../formats/servoModel';

export type ServoPreview = ReturnType<typeof importServoModel>;
type StageProps = {
  object: THREE.Group;
  transform: Pick<Model3DDefinition, 'scale' | 'rotation' | 'offset'>;
  pins: PinDefinition[];
  binding?: ServoPreview;
  boardFace?: 'front' | 'back';
  pose: ({ angleDeg: number } | null)[];
  onPlacePin?: (point: Vec3) => void;
};

function Stage({ object, transform, binding, pose, pins, onPlacePin, fit, boardFace }: StageProps & { fit: number }) {
  const { size, invalidate } = useThree();
  const controls = useRef<OrbitControlsImpl>(null);
  const group = useRef<THREE.Group>(null);
  const [hovered, setHovered] = useState<string>();
  const { rotation, scale, offset } = transform;

  useLayoutEffect(() => {
    binding?.applyPose(pose);
    invalidate();
  }, [binding, pose, invalidate]);

  // Fit after applying the same transform as CustomMesh3D. Keep the camera
  // stationary while posing a joint or adding pins, until Fit is requested.
  useLayoutEffect(() => {
    const camera = controls.current?.object;
    if (!group.current || !controls.current || !(camera instanceof THREE.PerspectiveCamera)) return;
    const box = new THREE.Box3().setFromObject(group.current);
    const extent = box.getSize(new THREE.Vector3());
    if (binding && !fit) box.max.y = Math.max(box.max.y, box.min.y + extent.x * 0.72);
    const center = box.getCenter(new THREE.Vector3());
    box.getSize(extent);
    const span = Math.max(1, extent.x, extent.y, extent.z);
    const aspect = size.width / Math.max(1, size.height);
    const height = Math.max((extent.x + extent.z * 0.25) / aspect, boardFace
      ? extent.y * 0.6 + extent.z * 0.8 + extent.x * 0.15
      : extent.y + extent.z * 0.45 + extent.x * 0.1);
    const distance = 0.57 * height / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) + extent.z / 2;
    camera.near = span / 1000;
    camera.far = span * 100;
    camera.position.copy(center).addScaledVector(new THREE.Vector3(0.24, boardFace ? 1.35 : 0.54, 1).normalize(), distance);
    camera.updateProjectionMatrix();
    controls.current.target.copy(center);
    controls.current.update();
    invalidate();
  }, [binding, object, size, rotation, scale, offset, fit, boardFace, invalidate]);

  function pick(e: ThreeEvent<MouseEvent>) {
    if (!onPlacePin || e.delta > 3) return;
    e.stopPropagation();
    const [x, y, z] = e.point.toArray().map((v) => Number(v.toFixed(1)));
    onPlacePin({ x, y, z });
  }

  return <>
    <color attach="background" args={['#0b1120']} />
    <ambientLight intensity={1.1} />
    <directionalLight position={[60, 90, 60]} intensity={1.6} />
    <directionalLight position={[-50, 40, -60]} intensity={0.7} />
    <OrbitControls ref={controls} makeDefault />
    {!boardFace && <Grid args={[400, 400]} cellSize={5} sectionSize={20} fadeDistance={260} cellColor="#1e293b" sectionColor="#334155" />}
    <group ref={group} rotation-z={boardFace === 'back' ? Math.PI : 0}>
      <group scale={scale} position={[offset.x, offset.y, offset.z]} onClick={pick}
        rotation={[rotation.x, rotation.y, rotation.z].map(THREE.MathUtils.degToRad) as [number, number, number]}>
        <primitive object={object} />
      </group>
      {pins.map(({ id, name, position3D: p }) => (
        <mesh key={id} position={[p.x, p.y, p.z]} onPointerOver={() => setHovered(id)} onPointerOut={() => setHovered(undefined)}>
          <sphereGeometry args={[1.4, 14, 14]} />
          <meshStandardMaterial color="#facc15" emissive="#f59e0b" emissiveIntensity={0.55} />
          {hovered === id && <Html center position={[0, 5, 0]} style={{ pointerEvents: 'none' }}>
            <span className="label-3d">{name}</span>
          </Html>}
        </mesh>
      ))}
    </group>
  </>;
}

export function ModelPreview(props: StageProps) {
  const [fit, setFit] = useState(0);
  return <>
    <Canvas frameloop="demand" camera={{ position: [45, 38, 52], fov: 42 }}>
      <Stage {...props} fit={fit} />
    </Canvas>
    <button className="btn small secondary" onClick={() => setFit((n) => n + 1)}>Fit preview</button>
  </>;
}
