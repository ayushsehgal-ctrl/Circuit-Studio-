import { useEffect, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { ComponentSimResult } from '../simulation/dcSolver';
import type { AssetBinary, BuiltinComponentType, Model3DDefinition } from '../types/circuit';
import { disposeObject3D, parseModelFromBytes } from '../utils/modelLoader';

const DEG_TO_RAD = Math.PI / 180;

const RESISTOR_DIGIT_COLORS = [
  '#111827', // 0 black
  '#78350f', // 1 brown
  '#dc2626', // 2 red
  '#ea580c', // 3 orange
  '#eab308', // 4 yellow
  '#16a34a', // 5 green
  '#2563eb', // 6 blue
  '#7c3aed', // 7 violet
  '#64748b', // 8 grey
  '#f8fafc', // 9 white
];

function getResistorBandColors(ohms: number): [string, string, string] {
  const safe = Math.max(10, Math.round(ohms));
  const digits = String(safe);
  const d1 = Number(digits[0]) || 2;
  const d2 = Number(digits[1] ?? 0) || 0;
  const mult = Math.max(0, Math.min(7, digits.length - 2));
  return [
    RESISTOR_DIGIT_COLORS[d1] ?? '#dc2626',
    RESISTOR_DIGIT_COLORS[d2] ?? '#dc2626',
    RESISTOR_DIGIT_COLORS[mult] ?? '#78350f',
  ];
}

function DcMotorMesh3D({ motorRpm }: { motorRpm: number }) {
  const rotorRef = useRef<THREE.Group | null>(null);

  useFrame((_, delta) => {
    if (!rotorRef.current || motorRpm === 0) return;
    const visualRadPerSec = (motorRpm / 3000) * 14;
    rotorRef.current.rotation.z += visualRadPerSec * delta;
  });

  return (
    <group>
      {/* Cylindrical steel housing */}
      <mesh position={[0, 12, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[12, 12, 24, 32]} />
        <meshStandardMaterial color="#7c8b9e" metalness={0.82} roughness={0.28} />
      </mesh>
      {/* Rear plastic endcap */}
      <mesh position={[0, 12, 12.2]} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[11.2, 11.2, 2.5, 28]} />
        <meshStandardMaterial color="#1e293b" roughness={0.65} />
      </mesh>
      {/* Front bearing boss */}
      <mesh position={[0, 12, -12.6]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[4.2, 4.5, 1.8, 20]} />
        <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.22} />
      </mesh>
      {/* Rotating drive shaft + indicator blade */}
      <group ref={rotorRef} position={[0, 12, -16.5]}>
        <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
          <cylinderGeometry args={[1.6, 1.6, 10, 16]} />
          <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.18} />
        </mesh>
        <mesh position={[0, 0, -4.2]} castShadow>
          <boxGeometry args={[13, 2.2, 1.2]} />
          <meshStandardMaterial
            color={motorRpm !== 0 ? '#38bdf8' : '#94a3b8'}
            emissive={motorRpm !== 0 ? '#0284c7' : '#000000'}
            emissiveIntensity={motorRpm !== 0 ? 0.5 : 0}
            roughness={0.32}
          />
        </mesh>
        <mesh position={[0, 0, -4.2]} rotation={[0, 0, Math.PI / 2]} castShadow>
          <boxGeometry args={[13, 2.2, 1.2]} />
          <meshStandardMaterial
            color={motorRpm !== 0 ? '#38bdf8' : '#94a3b8'}
            emissive={motorRpm !== 0 ? '#0284c7' : '#000000'}
            emissiveIntensity={motorRpm !== 0 ? 0.5 : 0}
            roughness={0.32}
          />
        </mesh>
      </group>
      {/* Copper terminals */}
      <mesh position={[-5, 8, 13.5]} castShadow>
        <boxGeometry args={[1.8, 4, 2.2]} />
        <meshStandardMaterial color="#d97706" metalness={0.82} roughness={0.28} />
      </mesh>
      <mesh position={[5, 8, 13.5]} castShadow>
        <boxGeometry args={[1.8, 4, 2.2]} />
        <meshStandardMaterial color="#d97706" metalness={0.82} roughness={0.28} />
      </mesh>
    </group>
  );
}

const ARDUINO_MOUNT_HOLES: Array<[number, number]> = [
  [-20, -23.5],
  [30.5, -18.5],
  [-19, 23.5],
  [30.5, 18.5],
];

const DIP_PIN_OFFSETS = [-11, -9, -7, -5, -3, -1, 1, 3, 5, 7, 9, 11];

function ArduinoUnoMesh3D({ simResult }: { simResult?: ComponentSimResult }) {
  const isPowered = Boolean(simResult);
  return (
    <group>
      {/* Teal FR4 PCB */}
      <mesh position={[0, 1.2, 0]} castShadow receiveShadow>
        <boxGeometry args={[68, 2.4, 53]} />
        <meshStandardMaterial color="#0b7285" roughness={0.46} metalness={0.14} />
      </mesh>
      {/* Subtle white silkscreen border */}
      <mesh position={[0, 2.43, -25.4]}>
        <boxGeometry args={[64, 0.08, 0.5]} />
        <meshStandardMaterial color="#e0f2fe" roughness={0.7} />
      </mesh>
      <mesh position={[0, 2.43, 25.4]}>
        <boxGeometry args={[64, 0.08, 0.5]} />
        <meshStandardMaterial color="#e0f2fe" roughness={0.7} />
      </mesh>

      {/* Gold-ringed corner mounting holes */}
      {ARDUINO_MOUNT_HOLES.map(([hx, hz], idx) => (
        <group key={idx} position={[hx, 2.45, hz]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[1.15, 2.0, 18]} />
            <meshStandardMaterial color="#eab308" metalness={0.85} roughness={0.25} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
            <circleGeometry args={[1.15, 16]} />
            <meshStandardMaterial color="#090d16" roughness={0.9} />
          </mesh>
        </group>
      ))}

      {/* Metallic USB-B port with recessed dark interior */}
      <group position={[-28.5, 7.6, -11.5]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[15.5, 10.4, 12]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.24} metalness={0.88} />
        </mesh>
        <mesh position={[-7.6, 0.3, 0]}>
          <boxGeometry args={[0.5, 7.2, 8.2]} />
          <meshStandardMaterial color="#0f172a" roughness={0.85} />
        </mesh>
        <mesh position={[-7.3, 0.3, 0]}>
          <boxGeometry args={[0.6, 2.8, 4.4]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.5} />
        </mesh>
      </group>

      {/* DC Barrel Jack */}
      <group position={[-27.5, 6.8, 15.5]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[13.5, 9.2, 9]} />
          <meshStandardMaterial color="#18202c" roughness={0.62} metalness={0.12} />
        </mesh>
        <mesh position={[-6.8, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[2.8, 2.8, 0.4, 18]} />
          <meshStandardMaterial color="#05070b" roughness={0.9} />
        </mesh>
        <mesh position={[-6.6, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.85, 0.85, 1.2, 12]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.2} />
        </mesh>
      </group>

      {/* 5V Voltage regulator (SOT-223) + electrolytic capacitors */}
      <mesh position={[-16, 3.3, 15]} castShadow>
        <boxGeometry args={[6.2, 1.8, 4.4]} />
        <meshStandardMaterial color="#111827" roughness={0.65} />
      </mesh>
      <mesh position={[-16, 5.1, 7.5]} castShadow>
        <cylinderGeometry args={[2.5, 2.5, 5.2, 18]} />
        <meshStandardMaterial color="#cbd5e1" metalness={0.82} roughness={0.26} />
      </mesh>
      <mesh position={[-9.5, 5.1, 7.5]} castShadow>
        <cylinderGeometry args={[2.5, 2.5, 5.2, 18]} />
        <meshStandardMaterial color="#cbd5e1" metalness={0.82} roughness={0.26} />
      </mesh>

      {/* 16 MHz silver crystal oscillator */}
      <mesh position={[-7, 3.6, -5.5]} castShadow>
        <boxGeometry args={[8.5, 2.2, 3.4]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
      </mesh>

      {/* ATmega328P DIP-28 IC on socket with silver pin rows & pin-1 notch */}
      <group position={[11, 2.4, 3.5]}>
        {/* Socket */}
        <mesh position={[0, 1.0, 0]} castShadow receiveShadow>
          <boxGeometry args={[30, 2.0, 9.8]} />
          <meshStandardMaterial color="#1e293b" roughness={0.75} />
        </mesh>
        {/* IC body */}
        <mesh position={[0, 2.7, 0]} castShadow>
          <boxGeometry args={[27.5, 2.4, 7.8]} />
          <meshStandardMaterial color="#0b1018" roughness={0.55} metalness={0.12} />
        </mesh>
        {/* Pin-1 semicircular notch */}
        <mesh position={[-13.5, 3.92, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[1.3, 14]} />
          <meshStandardMaterial color="#334155" roughness={0.7} />
        </mesh>
        {/* Metallic DIP leads */}
        {DIP_PIN_OFFSETS.map((px) => (
          <group key={px}>
            <mesh position={[px, 2.0, -4.3]}>
              <boxGeometry args={[0.7, 1.8, 0.9]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.22} />
            </mesh>
            <mesh position={[px, 2.0, 4.3]}>
              <boxGeometry args={[0.7, 1.8, 0.9]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.22} />
            </mesh>
          </group>
        ))}
      </group>

      {/* ICSP 2x3 gold pin header on right edge */}
      <group position={[29.5, 4.2, 2]}>
        <mesh position={[0, -0.8, 0]}>
          <boxGeometry args={[5.2, 1.4, 7.6]} />
          <meshStandardMaterial color="#111827" roughness={0.7} />
        </mesh>
        {[-1.3, 1.3].map((ix) =>
          [-2.3, 0, 2.3].map((iz) => (
            <mesh key={`${ix}-${iz}`} position={[ix, 1.2, iz]}>
              <cylinderGeometry args={[0.35, 0.35, 3.8, 8]} />
              <meshStandardMaterial color="#eab308" metalness={0.9} roughness={0.22} />
            </mesh>
          ))
        )}
      </group>

      {/* Top digital female pin header strip (aligned with pins D13..D2 at z = -23) */}
      <group position={[9, 6.2, -23]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[48, 7.6, 3.2]} />
          <meshStandardMaterial color="#111827" roughness={0.58} />
        </mesh>
        <mesh position={[0, 3.82, 0]}>
          <boxGeometry args={[46.5, 0.12, 1.2]} />
          <meshStandardMaterial color="#020617" roughness={0.9} />
        </mesh>
      </group>

      {/* Bottom power/analog female pin header strip (aligned with 5V..A2 at z = 23) */}
      <group position={[8, 6.2, 23]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[38, 7.6, 3.2]} />
          <meshStandardMaterial color="#111827" roughness={0.58} />
        </mesh>
        <mesh position={[0, 3.82, 0]}>
          <boxGeometry args={[36.5, 0.12, 1.2]} />
          <meshStandardMaterial color="#020617" roughness={0.9} />
        </mesh>
      </group>

      {/* Power ON green SMD LED + TX/RX indicator LEDs */}
      <mesh position={[20, 3.0, -14]}>
        <boxGeometry args={[2.4, 1.1, 1.8]} />
        <meshStandardMaterial
          color="#22c55e"
          emissive={isPowered ? '#22c55e' : '#064e3b'}
          emissiveIntensity={isPowered ? 2.1 : 0.25}
        />
      </mesh>
      <mesh position={[-11, 3.0, -13.5]}>
        <boxGeometry args={[2.0, 1.0, 1.4]} />
        <meshStandardMaterial
          color="#f59e0b"
          emissive={isPowered ? '#f59e0b' : '#451a03'}
          emissiveIntensity={isPowered ? 1.1 : 0.15}
        />
      </mesh>
      <mesh position={[-11, 3.0, -10.5]}>
        <boxGeometry args={[2.0, 1.0, 1.4]} />
        <meshStandardMaterial
          color="#f59e0b"
          emissive="#451a03"
          emissiveIntensity={0.15}
        />
      </mesh>

      {/* Tactile Reset Button with silver housing */}
      <group position={[-25, 3.4, -22]}>
        <mesh castShadow>
          <boxGeometry args={[5.5, 2.0, 5.5]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.25} />
        </mesh>
        <mesh position={[0, 1.5, 0]} castShadow>
          <cylinderGeometry args={[1.6, 1.7, 1.8, 16]} />
          <meshStandardMaterial color="#ef4444" roughness={0.38} />
        </mesh>
      </group>
    </group>
  );
}

export function BuiltinMesh3D({
  type,
  simResult,
  switchClosed = false,
  resistanceOhm = 220,
}: {
  type: BuiltinComponentType;
  simResult?: ComponentSimResult;
  switchClosed?: boolean;
  resistanceOhm?: number;
}) {
  switch (type) {
    case 'arduino-uno':
      return <ArduinoUnoMesh3D simResult={simResult} />;

    case 'led': {
      const lit = Boolean(simResult?.ledLit);
      const brightness = simResult?.ledBrightness ?? 0;
      const emissiveIntensity = lit ? 0.45 + brightness * 3.2 : 0.08;
      const bodyColor = lit ? '#ff4444' : '#b91c1c';

      return (
        <group>
          {/* Metallic solder pads on workbench */}
          <mesh position={[-2.5, 0.25, 0]}>
            <cylinderGeometry args={[1.2, 1.2, 0.5, 14]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.22} />
          </mesh>
          <mesh position={[2.5, 0.25, 0]}>
            <cylinderGeometry args={[1.2, 1.2, 0.5, 14]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.22} />
          </mesh>
          {/* Anode & cathode leads */}
          <mesh position={[-2.5, 3.2, 0]} castShadow>
            <cylinderGeometry args={[0.42, 0.42, 6.2, 10]} />
            <meshStandardMaterial color="#d8e1eb" metalness={0.9} roughness={0.2} />
          </mesh>
          <mesh position={[2.5, 3.2, 0]} castShadow>
            <cylinderGeometry args={[0.42, 0.42, 6.2, 10]} />
            <meshStandardMaterial color="#d8e1eb" metalness={0.9} roughness={0.2} />
          </mesh>
          {/* Internal metal anvil & post visible inside translucent dome */}
          <mesh position={[-1.1, 8.2, 0]}>
            <boxGeometry args={[0.6, 3.8, 0.6]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
          </mesh>
          <mesh position={[1.0, 8.6, 0]}>
            <boxGeometry args={[1.6, 2.8, 0.7]} />
            <meshStandardMaterial color="#e2e8f0" metalness={0.9} roughness={0.2} />
          </mesh>
          {/* Base flange */}
          <mesh position={[0, 6.3, 0]} castShadow>
            <cylinderGeometry args={[4.4, 4.4, 1.4, 24]} />
            <meshStandardMaterial
              color={bodyColor}
              emissive={lit ? '#ff2a2a' : '#450a0a'}
              emissiveIntensity={emissiveIntensity * 0.6}
              roughness={0.18}
              transparent
              opacity={0.9}
            />
          </mesh>
          {/* Body cylinder */}
          <mesh position={[0, 9.4, 0]} castShadow>
            <cylinderGeometry args={[3.75, 3.75, 5.2, 24]} />
            <meshStandardMaterial
              color={bodyColor}
              emissive={lit ? '#ff3b3b' : '#450a0a'}
              emissiveIntensity={emissiveIntensity}
              roughness={0.14}
              transparent
              opacity={lit ? 0.94 : 0.72}
            />
          </mesh>
          {/* Glossy hemispherical dome */}
          <mesh position={[0, 12.0, 0]} castShadow>
            <sphereGeometry args={[3.75, 24, 18, 0, Math.PI * 2, 0, Math.PI / 2]} />
            <meshStandardMaterial
              color={bodyColor}
              emissive={lit ? '#ff5555' : '#450a0a'}
              emissiveIntensity={emissiveIntensity}
              roughness={0.1}
              transparent
              opacity={lit ? 0.96 : 0.74}
            />
          </mesh>
          {/* Live glow halo & soft point light when lit */}
          {lit && (
            <>
              <mesh position={[0, 11.4, 0]}>
                <sphereGeometry args={[5.0 + brightness * 2.2, 18, 18]} />
                <meshBasicMaterial
                  color="#ff4444"
                  transparent
                  opacity={0.09 + brightness * 0.36}
                  depthWrite={false}
                />
              </mesh>
              <pointLight
                position={[0, 14, 0]}
                color="#ff4d4d"
                intensity={3 + brightness * 36}
                distance={42}
              />
            </>
          )}
        </group>
      );
    }

    case 'resistor': {
      const [b1, b2, b3] = getResistorBandColors(resistanceOhm);
      return (
        <group>
          {/* Solder base pads */}
          <mesh position={[-11, 0.25, 0]}>
            <cylinderGeometry args={[1.15, 1.15, 0.5, 12]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.22} />
          </mesh>
          <mesh position={[11, 0.25, 0]}>
            <cylinderGeometry args={[1.15, 1.15, 0.5, 12]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.22} />
          </mesh>
          {/* Bent metallic axial leads */}
          <mesh position={[0, 2.8, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.45, 0.45, 22, 12]} />
            <meshStandardMaterial color="#d8e1eb" metalness={0.9} roughness={0.2} />
          </mesh>
          <mesh position={[-11, 1.4, 0]} castShadow>
            <cylinderGeometry args={[0.45, 0.45, 2.8, 10]} />
            <meshStandardMaterial color="#d8e1eb" metalness={0.9} roughness={0.2} />
          </mesh>
          <mesh position={[11, 1.4, 0]} castShadow>
            <cylinderGeometry args={[0.45, 0.45, 2.8, 10]} />
            <meshStandardMaterial color="#d8e1eb" metalness={0.9} roughness={0.2} />
          </mesh>
          {/* Peanut-shaped ceramic resistor body: center waist + rounded endcaps */}
          <mesh position={[0, 2.8, 0]} rotation={[0, 0, Math.PI / 2]} castShadow receiveShadow>
            <cylinderGeometry args={[2.05, 2.05, 9.5, 20]} />
            <meshStandardMaterial color="#dfbe8b" roughness={0.48} />
          </mesh>
          <mesh position={[-5.1, 2.8, 0]} castShadow>
            <sphereGeometry args={[2.35, 18, 14]} />
            <meshStandardMaterial color="#dfbe8b" roughness={0.48} />
          </mesh>
          <mesh position={[5.1, 2.8, 0]} castShadow>
            <sphereGeometry args={[2.35, 18, 14]} />
            <meshStandardMaterial color="#dfbe8b" roughness={0.48} />
          </mesh>
          {/* 4 precision color bands */}
          <mesh position={[-3.3, 2.8, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[2.14, 2.14, 1.15, 20]} />
            <meshStandardMaterial color={b1} roughness={0.42} />
          </mesh>
          <mesh position={[-1.0, 2.8, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[2.14, 2.14, 1.15, 20]} />
            <meshStandardMaterial color={b2} roughness={0.42} />
          </mesh>
          <mesh position={[1.3, 2.8, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[2.14, 2.14, 1.15, 20]} />
            <meshStandardMaterial color={b3} roughness={0.42} />
          </mesh>
          <mesh position={[3.6, 2.8, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[2.14, 2.14, 0.85, 20]} />
            <meshStandardMaterial color="#eab308" metalness={0.7} roughness={0.25} />
          </mesh>
        </group>
      );
    }

    case 'dc-motor':
      return <DcMotorMesh3D motorRpm={simResult?.motorRpm ?? 0} />;

    case 'battery':
      return (
        <group>
          {/* Dark 9V battery body */}
          <mesh position={[0, 8, 3]} castShadow receiveShadow>
            <boxGeometry args={[26, 16, 30]} />
            <meshStandardMaterial color="#1e293b" roughness={0.5} metalness={0.22} />
          </mesh>
          {/* Copper/amber top cap */}
          <mesh position={[0, 8, -14]} castShadow receiveShadow>
            <boxGeometry args={[26, 16, 8]} />
            <meshStandardMaterial color="#b45309" roughness={0.32} metalness={0.58} />
          </mesh>
          {/* Positive (+) snap terminal */}
          <mesh position={[-6, 17, -15]} castShadow>
            <cylinderGeometry args={[2.2, 2.2, 2.5, 16]} />
            <meshStandardMaterial color="#ef4444" metalness={0.75} roughness={0.28} />
          </mesh>
          {/* Negative (-) snap terminal */}
          <mesh position={[6, 17, -15]} castShadow>
            <cylinderGeometry args={[2.6, 2.6, 2.5, 6]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.22} />
          </mesh>
        </group>
      );

    case 'switch':
      return (
        <group>
          {/* Phenolic switch housing */}
          <mesh position={[0, 2.8, 0]} castShadow receiveShadow>
            <boxGeometry args={[20, 5.6, 12]} />
            <meshStandardMaterial color="#1e293b" roughness={0.58} metalness={0.12} />
          </mesh>
          {/* Brushed aluminum top mounting plate */}
          <mesh position={[0, 5.8, 0]} castShadow receiveShadow>
            <boxGeometry args={[21, 0.8, 12.6]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.82} roughness={0.28} />
          </mesh>
          {/* Threaded collar & hex nut */}
          <mesh position={[0, 7.0, 0]} castShadow>
            <cylinderGeometry args={[2.6, 2.6, 1.8, 6]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.88} roughness={0.22} />
          </mesh>
          <mesh position={[0, 8.2, 0]} castShadow>
            <cylinderGeometry args={[1.9, 1.9, 1.4, 18]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.9} roughness={0.2} />
          </mesh>
          {/* Left & right metallic screw terminals */}
          <mesh position={[-10.5, 2.0, 0]} castShadow>
            <boxGeometry args={[3.4, 1.6, 3.6]} />
            <meshStandardMaterial color="#d8e1eb" metalness={0.88} roughness={0.22} />
          </mesh>
          <mesh position={[10.5, 2.0, 0]} castShadow>
            <boxGeometry args={[3.4, 1.6, 3.6]} />
            <meshStandardMaterial color="#d8e1eb" metalness={0.88} roughness={0.22} />
          </mesh>
          {/* Status indicator LED strip on housing */}
          <mesh position={[0, 6.25, 4.6]}>
            <boxGeometry args={[6, 0.4, 1.2]} />
            <meshStandardMaterial
              color={switchClosed ? '#10b981' : '#f59e0b'}
              emissive={switchClosed ? '#10b981' : '#f59e0b'}
              emissiveIntensity={0.9}
            />
          </mesh>
          {/* Chrome bat-handle toggle lever */}
          <group
            position={[0, 8.4, 0]}
            rotation={[0, 0, switchClosed ? -0.45 : 0.45]}
          >
            <mesh position={[0, 3.0, 0]} castShadow>
              <cylinderGeometry args={[1.45, 0.95, 6.2, 16]} />
              <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.16} />
            </mesh>
            <mesh position={[0, 6.2, 0]} castShadow>
              <sphereGeometry args={[1.55, 16, 14]} />
              <meshStandardMaterial
                color={switchClosed ? '#10b981' : '#f59e0b'}
                emissive={switchClosed ? '#059669' : '#b45309'}
                emissiveIntensity={0.35}
                roughness={0.25}
                metalness={0.3}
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
