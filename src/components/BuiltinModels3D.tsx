import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { ComponentSimResult } from '../simulation/dcSolver';
import { servoPose } from '../simulation/servo';
import type { AssetBinary, BuiltinComponentType, Model3DDefinition } from '../types/circuit';
import { motorIndicatorDeg } from '../utils/drawing';
import { bindServoRig, disposeObject3D, parseModelFromBytes } from '../utils/modelLoader';
import {
  DigitBoard, Esp32Board, LightBoard, MotorDriverBoard, PushButtonBody, RangefinderBoard, RelayBoard,
  RotaryPot, ServoBody, TemperatureBoard,
} from './ModuleModels3D';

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

function DcMotorMesh3D({ simResult }: { simResult?: ComponentSimResult }) {
  const motorRpm = simResult?.motorRpm ?? 0;
  const angle = motorIndicatorDeg(simResult?.motorTurns) * DEG_TO_RAD;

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
      <group rotation={[0, 0, angle]} position={[0, 12, -16.5]}>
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
  [-20.3, -24.1],
  [31.8, -11.4],
  [-19.0, 24.1],
  [31.8, 16.5],
];

const DIP_PIN_OFFSETS = Array.from({ length: 14 }, (_, i) => -16.51 + i * 2.54);

const UNO_TOP_J3_XS = Array.from({ length: 10 }, (_, i) => -15.16 + i * 2.54);
const UNO_TOP_J1_XS = Array.from({ length: 8 }, (_, i) => 11.76 + i * 2.54);
const UNO_BOT_PWR_XS = Array.from({ length: 7 }, (_, i) => -1.28 + i * 2.54);
const UNO_BOT_ANALOG_XS = Array.from({ length: 6 }, (_, i) => 19.04 + i * 2.54);

function createArduinoPcbGeometry(): THREE.ExtrudeGeometry {
  // Real Arduino Uno R3 outline (68.6 × 53.3 mm) in XY, then rotated flat into XZ
  const shape = new THREE.Shape();
  shape.moveTo(-34.3, -26.65);
  shape.lineTo(29.1, -26.65);
  shape.lineTo(31.7, -24.05);
  shape.lineTo(31.7, -13.95);
  shape.lineTo(34.3, -11.35);
  shape.lineTo(34.3, 24.05);
  shape.lineTo(31.7, 26.65);
  shape.lineTo(-34.3, 26.65);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 1.6,
    bevelEnabled: true,
    bevelThickness: 0.15,
    bevelSize: 0.15,
    bevelSegments: 2,
  });
  geom.rotateX(-Math.PI / 2);
  return geom;
}

function createLedFlangeGeometry(): THREE.ExtrudeGeometry {
  // 5mm LED base flange (radius 2.9mm) with flat cathode side at x = +2.5mm
  const r = 2.9;
  const flatX = 2.5;
  const angle = Math.acos(flatX / r);
  const shape = new THREE.Shape();
  shape.absarc(0, 0, r, angle, Math.PI * 2 - angle, false);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 1.1,
    bevelEnabled: false,
    curveSegments: 28,
  });
  geom.rotateX(-Math.PI / 2);
  return geom;
}

function FemaleHeaderStrip({
  pinXs,
  z,
}: {
  pinXs: number[];
  z: number;
}) {
  const minX = pinXs[0];
  const maxX = pinXs[pinXs.length - 1];
  const centerX = (minX + maxX) / 2;
  const width = maxX - minX + 2.54;
  return (
    <group position={[centerX, 5.95, z]}>
      {/* Black thermoplastic 2.54mm female header body */}
      <mesh castShadow receiveShadow>
        <boxGeometry args={[width, 8.5, 2.54]} />
        <meshStandardMaterial color="#181a1f" roughness={0.62} metalness={0.08} />
      </mesh>
      {/* Individual recessed pin sockets */}
      {pinXs.map((px) => (
        <mesh key={px} position={[px - centerX, 4.27, 0]}>
          <boxGeometry args={[1.05, 0.08, 1.05]} />
          <meshStandardMaterial color="#050608" roughness={0.95} />
        </mesh>
      ))}
    </group>
  );
}

function ArduinoUnoMesh3D({ simResult }: { simResult?: ComponentSimResult }) {
  const isPowered = Boolean(simResult);
  const pcbGeometry = useMemo(() => createArduinoPcbGeometry(), []);

  useEffect(() => {
    return () => {
      pcbGeometry.dispose();
    };
  }, [pcbGeometry]);

  return (
    <group>
      {/* Real notched Arduino Uno R3 FR4 PCB (1.6mm thick, 68.6 × 53.3mm) */}
      <mesh geometry={pcbGeometry} position={[0, 0.15, 0]} castShadow receiveShadow>
        <meshStandardMaterial color="#0d606e" roughness={0.48} metalness={0.12} />
      </mesh>

      {/* Gold-ringed M3 mounting holes */}
      {ARDUINO_MOUNT_HOLES.map(([hx, hz], idx) => (
        <group key={idx} position={[hx, 1.92, hz]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[1.6, 2.45, 20]} />
            <meshStandardMaterial color="#c9a84c" metalness={0.85} roughness={0.26} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]}>
            <circleGeometry args={[1.6, 18]} />
            <meshStandardMaterial color="#0b0d10" roughness={0.95} />
          </mesh>
        </group>
      ))}

      {/* Metallic USB-B receptacle (15.8 × 12.0 × 10.8mm) */}
      <group position={[-28.0, 7.2, -11.5]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[15.8, 10.8, 12.0]} />
          <meshStandardMaterial color="#c4ccd4" roughness={0.26} metalness={0.86} />
        </mesh>
        <mesh position={[-7.85, 0.2, 0]}>
          <boxGeometry args={[0.3, 7.4, 8.2]} />
          <meshStandardMaterial color="#12151a" roughness={0.88} />
        </mesh>
        <mesh position={[-7.55, 0.2, 0]}>
          <boxGeometry args={[0.6, 2.8, 4.4]} />
          <meshStandardMaterial color="#e5e7eb" roughness={0.5} />
        </mesh>
      </group>

      {/* DC Barrel Jack (13.8 × 9.0 × 10.8mm) */}
      <group position={[-28.2, 7.1, 14.7]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[13.8, 10.6, 9.0]} />
          <meshStandardMaterial color="#1a1d22" roughness={0.62} metalness={0.1} />
        </mesh>
        <mesh position={[-6.9, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[2.8, 2.8, 0.3, 20]} />
          <meshStandardMaterial color="#07080a" roughness={0.92} />
        </mesh>
        <mesh position={[-6.65, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.9, 0.9, 1.4, 14]} />
          <meshStandardMaterial color="#d1d5db" metalness={0.9} roughness={0.2} />
        </mesh>
      </group>

      {/* Tactile Reset Switch near USB */}
      <group position={[-24.5, 2.7, -21.3]}>
        <mesh castShadow>
          <boxGeometry args={[5.4, 1.8, 5.4]} />
          <meshStandardMaterial color="#c4ccd4" metalness={0.82} roughness={0.28} />
        </mesh>
        <mesh position={[0, 1.3, 0]} castShadow>
          <cylinderGeometry args={[1.55, 1.65, 1.4, 18]} />
          <meshStandardMaterial color="#d1d5db" roughness={0.42} />
        </mesh>
      </group>

      {/* ATmega16U2 USB-to-Serial QFN-32 + 16MHz crystal */}
      <mesh position={[-11.9, 2.35, -11.9]} castShadow>
        <boxGeometry args={[5.2, 1.0, 5.2]} />
        <meshStandardMaterial color="#181b20" roughness={0.58} />
      </mesh>
      <mesh position={[-7.2, 2.8, -2.9]} castShadow>
        <boxGeometry args={[8.5, 1.8, 3.2]} />
        <meshStandardMaterial color="#d1d5db" metalness={0.88} roughness={0.22} />
      </mesh>

      {/* 5V Regulator (SOT-223) + 2× 47uF SMD Aluminum Electrolytic Capacitors */}
      <mesh position={[-14.8, 2.6, 13.6]} castShadow>
        <boxGeometry args={[5.5, 1.5, 4.2]} />
        <meshStandardMaterial color="#16191e" roughness={0.62} />
      </mesh>
      <mesh position={[-15.0, 4.5, 6.2]} castShadow>
        <cylinderGeometry args={[2.3, 2.3, 5.2, 20]} />
        <meshStandardMaterial color="#cfd6de" metalness={0.84} roughness={0.25} />
      </mesh>
      <mesh position={[-9.5, 4.5, 6.2]} castShadow>
        <cylinderGeometry args={[2.3, 2.3, 5.2, 20]} />
        <meshStandardMaterial color="#cfd6de" metalness={0.84} roughness={0.25} />
      </mesh>

      {/* ATmega328P DIP-28 IC in 28-pin socket with 14+14 silver leads */}
      <group position={[11.0, 1.85, 6.6]}>
        <mesh position={[0, 1.1, 0]} castShadow receiveShadow>
          <boxGeometry args={[36.2, 2.2, 9.6]} />
          <meshStandardMaterial color="#1c2026" roughness={0.72} />
        </mesh>
        <mesh position={[0, 2.9, 0]} castShadow>
          <boxGeometry args={[34.8, 2.4, 7.6]} />
          <meshStandardMaterial color="#12151a" roughness={0.52} metalness={0.1} />
        </mesh>
        {/* Pin-1 notch */}
        <mesh position={[-17.1, 4.12, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[1.25, 14]} />
          <meshStandardMaterial color="#2c323c" roughness={0.7} />
        </mesh>
        {DIP_PIN_OFFSETS.map((px) => (
          <group key={px}>
            <mesh position={[px, 2.1, -4.15]}>
              <boxGeometry args={[0.55, 1.7, 0.7]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.22} />
            </mesh>
            <mesh position={[px, 2.1, 4.15]}>
              <boxGeometry args={[0.55, 1.7, 0.7]} />
              <meshStandardMaterial color="#cbd5e1" metalness={0.88} roughness={0.22} />
            </mesh>
          </group>
        ))}
      </group>

      {/* ICSP 2×3 gold pin header */}
      <group position={[29.6, 3.6, 2.2]}>
        <mesh position={[0, -0.8, 0]}>
          <boxGeometry args={[5.08, 1.6, 7.62]} />
          <meshStandardMaterial color="#16191e" roughness={0.7} />
        </mesh>
        {[-1.27, 1.27].map((ix) =>
          [-2.54, 0, 2.54].map((iz) => (
            <mesh key={`${ix}-${iz}`} position={[ix, 1.5, iz]}>
              <cylinderGeometry args={[0.32, 0.32, 4.2, 8]} />
              <meshStandardMaterial color="#d4af37" metalness={0.9} roughness={0.22} />
            </mesh>
          ))
        )}
      </group>

      {/* Real 2.54mm female header strips aligned to exact Uno R3 pin coordinates */}
      <FemaleHeaderStrip pinXs={UNO_TOP_J3_XS} z={-24.2} />
      <FemaleHeaderStrip pinXs={UNO_TOP_J1_XS} z={-24.2} />
      <FemaleHeaderStrip pinXs={UNO_BOT_PWR_XS} z={24.2} />
      <FemaleHeaderStrip pinXs={UNO_BOT_ANALOG_XS} z={24.2} />

      {/* ON (green) + L/TX/RX (amber) SMD status LEDs */}
      <mesh position={[21.5, 2.3, -13.5]}>
        <boxGeometry args={[2.0, 0.9, 1.2]} />
        <meshStandardMaterial
          color="#22c55e"
          emissive={isPowered ? '#22c55e' : '#064e3b'}
          emissiveIntensity={isPowered ? 1.5 : 0.12}
        />
      </mesh>
      <mesh position={[-3.5, 2.3, -13.5]}>
        <boxGeometry args={[2.0, 0.9, 1.2]} />
        <meshStandardMaterial
          color="#f59e0b"
          emissive={isPowered ? '#f59e0b' : '#451a03'}
          emissiveIntensity={isPowered ? 0.9 : 0.1}
        />
      </mesh>
    </group>
  );
}

function Led5mmMesh3D({ simResult }: { simResult?: ComponentSimResult }) {
  const lit = Boolean(simResult?.ledLit);
  const brightness = simResult?.ledBrightness ?? 0;
  const emissiveIntensity = lit ? 0.5 + brightness * 2.2 : 0.04;
  const bodyColor = simResult?.burntOut ? '#241d19' : lit ? '#ef4444' : '#b91c1c';
  const flangeGeometry = useMemo(() => createLedFlangeGeometry(), []);

  useEffect(() => {
    return () => {
      flangeGeometry.dispose();
    };
  }, [flangeGeometry]);

  return (
    <group>
      {/* Tinned through-hole solder pads at real 2.54mm pitch (x = ±1.27mm) */}
      <mesh position={[-1.27, 0.18, 0]}>
        <cylinderGeometry args={[0.85, 0.85, 0.36, 16]} />
        <meshStandardMaterial color="#cfd6de" metalness={0.86} roughness={0.24} />
      </mesh>
      <mesh position={[1.27, 0.18, 0]}>
        <cylinderGeometry args={[0.85, 0.85, 0.36, 16]} />
        <meshStandardMaterial color="#cfd6de" metalness={0.86} roughness={0.24} />
      </mesh>

      {/* Square 0.5mm tinned copper leads (Anode left -1.27, Cathode right +1.27) */}
      <mesh position={[-1.27, 3.6, 0]} castShadow>
        <boxGeometry args={[0.5, 6.8, 0.5]} />
        <meshStandardMaterial color="#d8dee6" metalness={0.9} roughness={0.2} />
      </mesh>
      <mesh position={[1.27, 3.6, 0]} castShadow>
        <boxGeometry args={[0.5, 6.8, 0.5]} />
        <meshStandardMaterial color="#d8dee6" metalness={0.9} roughness={0.2} />
      </mesh>

      {/* Internal lead frame: slender anode post + wider cathode reflector cup */}
      <mesh position={[-0.95, 9.2, 0]}>
        <boxGeometry args={[0.42, 3.6, 0.42]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.18} />
      </mesh>
      <mesh position={[0.85, 9.5, 0]}>
        <boxGeometry args={[1.35, 2.7, 0.55]} />
        <meshStandardMaterial color="#e2e8f0" metalness={0.92} roughness={0.18} />
      </mesh>

      {/* Real 5.8mm base flange with flat cathode side */}
      <mesh geometry={flangeGeometry} position={[0, 6.8, 0]} castShadow>
        <meshStandardMaterial
          color={bodyColor}
          emissive={lit ? '#dc2626' : '#450a0a'}
          emissiveIntensity={emissiveIntensity * 0.55}
          roughness={0.22}
          transparent
          opacity={0.92}
        />
      </mesh>

      {/* T-1 3/4 (5.0mm diameter) cylindrical epoxy body */}
      <mesh position={[0, 10.4, 0]} castShadow>
        <cylinderGeometry args={[2.5, 2.5, 5.2, 28]} />
        <meshStandardMaterial
          color={bodyColor}
          emissive={lit ? '#ef4444' : '#450a0a'}
          emissiveIntensity={emissiveIntensity}
          roughness={0.16}
          transparent
          opacity={simResult?.burntOut ? 1 : lit ? 0.94 : 0.72}
        />
      </mesh>

      {/* Hemispherical 5.0mm dome */}
      <mesh position={[0, 13.0, 0]} castShadow>
        <sphereGeometry args={[2.5, 28, 18, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial
          color={bodyColor}
          emissive={lit ? '#f87171' : '#450a0a'}
          emissiveIntensity={emissiveIntensity}
          roughness={0.12}
          transparent
          opacity={simResult?.burntOut ? 1 : lit ? 0.96 : 0.75}
        />
      </mesh>
    </group>
  );
}

export function PackageBody({ dimensions }: { dimensions: import('../types/circuit').ComponentDimensions }) {
  const { width, height, depth } = dimensions;
  return <mesh position={[0, height / 2, 0]}>
    <boxGeometry args={[width, height, depth]} />
    <meshStandardMaterial color="#28564e" roughness={0.65} />
  </mesh>;
}

export function BuiltinMesh3D({
  type,
  simResult,
  switchClosed = false,
  wiperPercent,
  resistanceOhm = 220,
}: {
  type: BuiltinComponentType;
  simResult?: ComponentSimResult;
  switchClosed?: boolean;
  wiperPercent?: number;
  resistanceOhm?: number;
}) {
  switch (type) {
    case 'breadboard':
      return (
        <group>
          <mesh position={[0, 1.6, 0]} castShadow receiveShadow>
            <boxGeometry args={[52, 3.2, 52]} />
            <meshStandardMaterial color="#bdc5d1" />
          </mesh>
          {[-1, 1].map((side) => (
            <group key={side}>
              <mesh position={[0, 3.6, side * 14]} receiveShadow>
                <boxGeometry args={[52, 0.8, 24]} />
                <meshStandardMaterial color="#e3e8ee" />
              </mesh>
              {['#2480d6', '#d3494d'].map((color, i) => (
                <mesh key={color} position={[0, 4.025, side * (i ? 23.4 : 17.3)]}>
                  <boxGeometry args={[45, 0.05, 0.6]} />
                  <meshStandardMaterial color={color} />
                </mesh>
              ))}
            </group>
          ))}
        </group>
      );

    case 'arduino-uno':
      return <ArduinoUnoMesh3D simResult={simResult} />;

    case 'esp32':
      return <Esp32Board />;

    case 'servo':
      return <ServoBody angle={servoPose(simResult)?.[0]?.angleDeg} />;

    case 'relay':
      return <RelayBoard on={simResult?.switchClosed} />;

    case 'motor-driver':
      return <MotorDriverBoard />;

    case 'display':
      return <DigitBoard mask={simResult?.segmentMask} />;

    case 'button':
      return <PushButtonBody pressed={simResult?.switchClosed} />;

    case 'potentiometer':
      return <RotaryPot percent={wiperPercent} />;

    case 'temperature-sensor':
      return <TemperatureBoard />;

    case 'light-sensor':
      return <LightBoard />;

    case 'distance-sensor':
      return <RangefinderBoard />;

    case 'led':
      return <Led5mmMesh3D simResult={simResult} />;

    case 'bench-supply':
    case 'signal-generator':
      return <group>
        <mesh position={[0, 5, 0]} castShadow><boxGeometry args={[40, 10, 24]} />
          <meshStandardMaterial color="#64748b" /></mesh>
        <mesh position={[-6.5, 10, -4]}><boxGeometry args={[23, 0.5, 12]} />
          <meshStandardMaterial color="#0a2024" /></mesh>
        {type === 'bench-supply' ? [-6, -2].map((z) => <mesh key={z} position={[-6.5, 10.3, z]}>
          <boxGeometry args={[18, 0.1, 1.15]} /><meshBasicMaterial color={z === -6 ? '#5eead4' : '#ffc462'} />
        </mesh>) : Array.from({ length: 19 }, (_, i) => <mesh key={i} position={[i - 15.5, 10.3, -4 - 3 * Math.sin(i * Math.PI / 9)]}>
          <boxGeometry args={[1, 0.1, 1.15]} /><meshBasicMaterial color="#5eead4" />
        </mesh>)}
        <mesh position={[12, 12, -4]}><cylinderGeometry args={[4, 4, 4, 28]} />
          <meshStandardMaterial color="#242d3b" /></mesh>
        <mesh position={[12, 14, -6.4]}><boxGeometry args={[0.55, 0.15, 2.7]} /><meshStandardMaterial color="white" /></mesh>
        {[-12, 12].map((x) => <group key={x} position={[x, 11, 7]}>
          <mesh><cylinderGeometry args={[3, 3, 2, 20]} /><meshStandardMaterial color={x < 0 ? '#d52e35' : '#181d26'} /></mesh>
          <mesh><cylinderGeometry args={[1.35, 1.35, 2.1, 16]} /><meshStandardMaterial color="#d4d8de" metalness={0.7} /></mesh>
        </group>)}
      </group>;

    case 'transistor':
      return <group>
        <mesh position={[0, 8, 0]} castShadow>
          <cylinderGeometry args={[4, 4, 8, 24, 1, false, Math.PI / 2, Math.PI]} />
          <meshStandardMaterial color="#282b32" />
        </mesh>
        <mesh position={[0, 8, 0.7]} castShadow>
          <boxGeometry args={[8, 8, 1.5]} /><meshStandardMaterial color="#272931" />
        </mesh>
        {[-5, 0, 5].map((x) => <group key={x} position={[x, 0, 3]}>
          <mesh position={[0, 2, 0]}><boxGeometry args={[0.6, 4, 0.5]} />
            <meshStandardMaterial color="#b8c4d7" metalness={0.6} /></mesh>
          <mesh position={[-x / 4, 4, -1.5]} rotation={[0, Math.atan(x / 6), 0]}>
            <boxGeometry args={[0.6, 0.6, Math.hypot(x / 2, 3) + 0.5]} />
            <meshStandardMaterial color="#b8c4d7" metalness={0.6} /></mesh>
        </group>)}
      </group>;

    case 'diode':
      return <group rotation={[0, 0, -Math.PI / 2]} position={[0, 2.5, 0]}>
        <mesh><cylinderGeometry args={[0.42, 0.42, 22, 12]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.72} /></mesh>
        <mesh castShadow><cylinderGeometry args={[2.45, 2.45, 10, 24]} />
          <meshStandardMaterial color="#20252d" roughness={0.5} /></mesh>
        <mesh position={[0, 2.8, 0]}><cylinderGeometry args={[2.47, 2.47, 1.45, 24]} />
          <meshStandardMaterial color="#dbe2ec" /></mesh>
      </group>;

    case 'capacitor':
      return <group>
        <mesh position={[0, 6.5, 0]} castShadow>
          <boxGeometry args={[11, 9, 7]} />
          <meshStandardMaterial color="#1464a3" roughness={0.4} />
        </mesh>
        {[-1, 1].map((side) => <group key={side}>
          <mesh position={[side * 6, 2.5, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.36, 0.36, 3.5, 10]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.7} />
          </mesh>
          <mesh position={[side * 7.5, 1.25, 0]}>
            <cylinderGeometry args={[0.36, 0.36, 2.5, 10]} />
            <meshStandardMaterial color="#cbd5e1" metalness={0.7} />
          </mesh>
          <mesh position={[side * 1, 11.02, 0]}>
            <boxGeometry args={[0.55, 0.05, 4]} />
            <meshStandardMaterial color="#d5f0ff" />
          </mesh>
        </group>)}
      </group>;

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
          {simResult?.burntOut && <mesh position={[0, 2.8, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[2.27, 2.21, 7.8, 20]} />
            <meshStandardMaterial color="#30231d" roughness={0.95} />
          </mesh>}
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
      return <DcMotorMesh3D simResult={simResult} />;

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
  servoJoints,
}: {
  model3D: Model3DDefinition;
  asset?: AssetBinary;
  servoJoints?: ReturnType<typeof servoPose>;
}) {
  const [state, setState] = useState<{
    asset?: AssetBinary;
    obj: THREE.Group | null;
    applyPose?: ReturnType<typeof bindServoRig>;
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
        const applyPose = model3D.servoRig && bindServoRig(res.object, model3D.servoRig);
        setState({ asset, obj: res.object, applyPose, error: null });
      })
      .catch((err) => {
        if (!active) return;
        setState({
          asset,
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
  }, [asset, model3D.format, model3D.servoRig]);

  const loadedObj = asset && state.asset === asset ? state.obj : null;
  const loadError = !asset || !model3D.format ? 'Missing 3D asset' : state.asset === asset ? state.error : null;
  useLayoutEffect(() => {
    if (loadedObj) state.applyPose?.(servoJoints);
  }, [loadedObj, state, servoJoints]);

  if (loadError || !loadedObj) {
    return (
      <mesh position={[0, 5, 0]}>
        <boxGeometry args={[14, 10, 14]} />
        <meshStandardMaterial color="#475569" wireframe />
        {loadError && model3D.servoRig && <Html center><span className="label-3d warn">{loadError}</span></Html>}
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
