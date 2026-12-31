import { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { ComponentSimResult } from '../simulation/dcSolver';
import type { AssetBinary, BuiltinComponentType, Model3DDefinition } from '../types/circuit';
import { disposeObject3D, parseModelFromBytes } from '../utils/modelLoader';

const DEG_TO_RAD = Math.PI / 180;

function DcMotorMesh3D({ motorRpm }: { motorRpm: number }) {
  const rotorRef = useRef<THREE.Group | null>(null);

  useFrame((_, delta) => {
    if (!rotorRef.current || motorRpm === 0) return;
    // Scale angular speed so spin is visibly smooth and proportional to RPM & direction
    const visualRadPerSec = (motorRpm / 3000) * 14;
    rotorRef.current.rotation.z += visualRadPerSec * delta;
  });

  return (
    <group>
      {/* Cylindrical steel housing */}
      <mesh position={[0, 12, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[12, 12, 24, 28]} />
        <meshStandardMaterial color="#64748b" metalness={0.75} roughness={0.32} />
      </mesh>
      {/* Rear plastic endcap */}
      <mesh position={[0, 12, 12.2]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[11.2, 11.2, 2.5, 24]} />
        <meshStandardMaterial color="#1e293b" roughness={0.7} />
      </mesh>
      {/* Rotating drive shaft + indicator blade */}
      <group ref={rotorRef} position={[0, 12, -16.5]}>
        <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
          <cylinderGeometry args={[1.6, 1.6, 10, 16]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
        </mesh>
        <mesh position={[0, 0, -4.2]} castShadow>
          <boxGeometry args={[13, 2.2, 1.2]} />
          <meshStandardMaterial
            color={motorRpm !== 0 ? '#38bdf8' : '#94a3b8'}
            emissive={motorRpm !== 0 ? '#0284c7' : '#000000'}
            emissiveIntensity={motorRpm !== 0 ? 0.45 : 0}
            roughness={0.35}
          />
        </mesh>
        <mesh position={[0, 0, -4.2]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <boxGeometry args={[13, 2.2, 1.2]} />
          <meshStandardMaterial
            color={motorRpm !== 0 ? '#38bdf8' : '#94a3b8'}
            emissive={motorRpm !== 0 ? '#0284c7' : '#000000'}
            emissiveIntensity={motorRpm !== 0 ? 0.45 : 0}
            roughness={0.35}
          />
        </mesh>
      </group>
      {/* Copper terminals */}
      <mesh position={[-5, 8, 13.5]}>
        <boxGeometry args={[1.8, 4, 2.2]} />
        <meshStandardMaterial color="#d97706" metalness={0.8} roughness={0.3} />
      </mesh>
      <mesh position={[5, 8, 13.5]}>
        <boxGeometry args={[1.8, 4, 2.2]} />
        <meshStandardMaterial color="#d97706" metalness={0.8} roughness={0.3} />
      </mesh>
    </group>
  );
}

export function BuiltinMesh3D({
  type,
  simResult,
  switchClosed = false,
}: {
  type: BuiltinComponentType;
  simResult?: ComponentSimResult;
  switchClosed?: boolean;
}) {
  switch (type) {
    case 'arduino-uno':
      return (
        <group>
          {/* Teal PCB */}
          <mesh position={[0, 1.5, 0]} castShadow receiveShadow>
            <boxGeometry args={[68, 3, 53]} />
            <meshStandardMaterial color="#0d6e8a" roughness={0.55} metalness={0.15} />
          </mesh>
          {/* USB-B port */}
          <mesh position={[-28, 8, -12]} castShadow>
            <boxGeometry args={[16, 11, 12]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.3} metalness={0.85} />
          </mesh>
          {/* DC barrel jack */}
          <mesh position={[-27, 7, 15]} castShadow>
            <boxGeometry args={[14, 10, 9]} />
            <meshStandardMaterial color="#1e293b" roughness={0.6} metalness={0.1} />
          </mesh>
          {/* ATmega328P DIP IC */}
          <mesh position={[8, 4.5, 0]} castShadow>
            <boxGeometry args={[28, 3.5, 9]} />
            <meshStandardMaterial color="#0f172a" roughness={0.7} />
          </mesh>
          {/* Top digital pin header strip */}
          <mesh position={[7, 6.5, -23]} castShadow>
            <boxGeometry args={[42, 7.5, 3.5]} />
            <meshStandardMaterial color="#0f172a" roughness={0.6} />
          </mesh>
          {/* Bottom power/analog pin header strip */}
          <mesh position={[8, 6.5, 23]} castShadow>
            <boxGeometry args={[42, 7.5, 3.5]} />
            <meshStandardMaterial color="#0f172a" roughness={0.6} />
          </mesh>
          {/* Power ON green LED */}
          <mesh position={[-12, 3.5, -14]}>
            <boxGeometry args={[2.5, 1.2, 2.5]} />
            <meshStandardMaterial
              color="#22c55e"
              emissive={simResult ? '#22c55e' : '#052e16'}
              emissiveIntensity={simResult ? 1.8 : 0.2}
            />
          </mesh>
          {/* Reset button */}
          <mesh position={[-24, 4.5, -22]}>
            <cylinderGeometry args={[1.6, 1.6, 3, 12]} />
            <meshStandardMaterial color="#ef4444" roughness={0.4} />
          </mesh>
        </group>
      );

    case 'led': {
      const lit = Boolean(simResult?.ledLit);
      const brightness = simResult?.ledBrightness ?? 0;
      const emissiveIntensity = lit ? 1.0 + brightness * 2.5 : 0.12;
      const bodyColor = lit ? '#ff4d4d' : '#991b1b';

      return (
        <group>
          {/* Anode & cathode leads */}
          <mesh position={[-2.5, 3, 0]}>
            <cylinderGeometry args={[0.45, 0.45, 6, 8]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.25} />
          </mesh>
          <mesh position={[2.5, 3, 0]}>
            <cylinderGeometry args={[0.45, 0.45, 6, 8]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.25} />
          </mesh>
          {/* Base flange */}
          <mesh position={[0, 6.5, 0]} castShadow>
            <cylinderGeometry args={[4.5, 4.5, 1.5, 20]} />
            <meshStandardMaterial
              color={bodyColor}
              emissive={lit ? '#ff2a2a' : '#450a0a'}
              emissiveIntensity={emissiveIntensity * 0.6}
              roughness={0.2}
              transparent
              opacity={0.92}
            />
          </mesh>
          {/* Body cylinder */}
          <mesh position={[0, 9.5, 0]} castShadow>
            <cylinderGeometry args={[3.8, 3.8, 5, 20]} />
            <meshStandardMaterial
              color={bodyColor}
              emissive={lit ? '#ff3b3b' : '#450a0a'}
              emissiveIntensity={emissiveIntensity}
              roughness={0.16}
              transparent
              opacity={lit ? 0.96 : 0.78}
            />
          </mesh>
          {/* Dome */}
          <mesh position={[0, 12, 0]} castShadow>
            <sphereGeometry args={[3.8, 20, 16, 0, Math.PI * 2, 0, Math.PI / 2]} />
            <meshStandardMaterial
              color={bodyColor}
              emissive={lit ? '#ff5555' : '#450a0a'}
              emissiveIntensity={emissiveIntensity}
              roughness={0.12}
              transparent
              opacity={lit ? 0.98 : 0.78}
            />
          </mesh>
          {/* Live glow halo & point light when lit */}
          {lit && (
            <>
              <mesh position={[0, 11.5, 0]}>
                <sphereGeometry args={[6.2, 16, 16]} />
                <meshBasicMaterial
                  color="#ff4444"
                  transparent
                  opacity={0.18 + brightness * 0.25}
                  depthWrite={false}
                />
              </mesh>
              <pointLight
                position={[0, 14, 0]}
                color="#ff4d4d"
                intensity={15 + brightness * 35}
                distance={45}
              />
            </>
          )}
        </group>
      );
    }

    case 'resistor':
      return (
        <group>
          {/* Wire leads */}
          <mesh position={[0, 2.5, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.45, 0.45, 22, 10]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.25} />
          </mesh>
          <mesh position={[-11, 1.25, 0]}>
            <cylinderGeometry args={[0.45, 0.45, 2.5, 8]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.25} />
          </mesh>
          <mesh position={[11, 1.25, 0]}>
            <cylinderGeometry args={[0.45, 0.45, 2.5, 8]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.25} />
          </mesh>
          {/* Ceramic body */}
          <mesh position={[0, 2.5, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[2.2, 2.2, 12, 18]} />
            <meshStandardMaterial color="#d6b27c" roughness={0.6} />
          </mesh>
          {/* Color bands */}
          <mesh position={[-3.2, 2.5, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[2.26, 2.26, 1.1, 18]} />
            <meshStandardMaterial color="#dc2626" roughness={0.5} />
          </mesh>
          <mesh position={[-0.8, 2.5, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[2.26, 2.26, 1.1, 18]} />
            <meshStandardMaterial color="#dc2626" roughness={0.5} />
          </mesh>
          <mesh position={[1.6, 2.5, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[2.26, 2.26, 1.1, 18]} />
            <meshStandardMaterial color="#78350f" roughness={0.5} />
          </mesh>
          <mesh position={[4.0, 2.5, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[2.26, 2.26, 0.8, 18]} />
            <meshStandardMaterial color="#f59e0b" metalness={0.6} roughness={0.3} />
          </mesh>
        </group>
      );

    case 'dc-motor':
      return <DcMotorMesh3D motorRpm={simResult?.motorRpm ?? 0} />;

    case 'battery':
      return (
        <group>
          {/* Dark 9V battery body */}
          <mesh position={[0, 8, 3]} castShadow receiveShadow>
            <boxGeometry args={[26, 16, 30]} />
            <meshStandardMaterial color="#1e293b" roughness={0.55} metalness={0.2} />
          </mesh>
          {/* Copper/amber top cap */}
          <mesh position={[0, 8, -14]} castShadow receiveShadow>
            <boxGeometry args={[26, 16, 8]} />
            <meshStandardMaterial color="#b45309" roughness={0.35} metalness={0.55} />
          </mesh>
          {/* Positive (+) snap terminal */}
          <mesh position={[-6, 17, -15]} castShadow>
            <cylinderGeometry args={[2.2, 2.2, 2.5, 16]} />
            <meshStandardMaterial color="#ef4444" metalness={0.75} roughness={0.3} />
          </mesh>
          {/* Negative (-) snap terminal */}
          <mesh position={[6, 17, -15]} castShadow>
            <cylinderGeometry args={[2.6, 2.6, 2.5, 6]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.85} roughness={0.25} />
          </mesh>
        </group>
      );

    case 'switch':
      return (
        <group>
          {/* Switch housing */}
          <mesh position={[0, 3, 0]} castShadow receiveShadow>
            <boxGeometry args={[22, 6, 12]} />
            <meshStandardMaterial color="#1e293b" roughness={0.6} />
          </mesh>
          {/* Left & right metallic terminals */}
          <mesh position={[-10, 2, 0]}>
            <boxGeometry args={[4, 1.8, 3]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.25} />
          </mesh>
          <mesh position={[10, 2, 0]}>
            <boxGeometry args={[4, 1.8, 3]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.25} />
          </mesh>
          {/* Toggle lever (tilts left/right based on open/closed state) */}
          <group
            position={[0, 6, 0]}
            rotation={[0, 0, switchClosed ? -0.45 : 0.45]}
          >
            <mesh position={[0, 3.2, 0]} castShadow>
              <cylinderGeometry args={[1.3, 1.6, 6.5, 12]} />
              <meshStandardMaterial
                color={switchClosed ? '#10b981' : '#f59e0b'}
                metalness={0.5}
                roughness={0.3}
              />
            </mesh>
          </group>
        </group>
      );
  }
}

export function CustomMesh3D({
  model3D,
  asset,
}: {
  model3D: Model3DDefinition;
  asset?: AssetBinary;
}) {
  const [state, setState] = useState<{
    assetId?: string;
    obj: THREE.Group | null;
    error: string | null;
  }>({ obj: null, error: null });

  useEffect(() => {
    let active = true;
    let created: THREE.Group | null = null;

    if (!asset || !model3D.format) {
      return;
    }

    parseModelFromBytes(model3D.format, asset.data, asset.companionFiles)
      .then((res) => {
        if (!active) {
          disposeObject3D(res.object);
          return;
        }
        created = res.object;
        setState({ assetId: asset.id, obj: res.object, error: null });
      })
      .catch((err) => {
        if (!active) return;
        setState({
          assetId: asset.id,
          obj: null,
          error: err instanceof Error ? err.message : String(err),
        });
      });

    return () => {
      active = false;
      if (created) {
        disposeObject3D(created);
      }
    };
  }, [asset, model3D.format]);

  const loadedObj = asset && state.assetId === asset.id ? state.obj : null;
  const loadError = !asset || !model3D.format ? 'Missing 3D asset' : state.assetId === asset.id ? state.error : null;

  if (loadError || !loadedObj) {
    return (
      <mesh position={[0, 5, 0]}>
        <boxGeometry args={[14, 10, 14]} />
        <meshStandardMaterial color="#475569" wireframe />
      </mesh>
    );
  }

  return (
    <group
      position={[model3D.offset.x, model3D.offset.y, model3D.offset.z]}
      rotation={[
        model3D.rotation.x * DEG_TO_RAD,
        model3D.rotation.y * DEG_TO_RAD,
        model3D.rotation.z * DEG_TO_RAD,
      ]}
      scale={[model3D.scale, model3D.scale, model3D.scale]}
    >
      <primitive object={loadedObj} />
    </group>
  );
}
