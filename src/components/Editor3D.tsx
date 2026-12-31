import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { Grid, Html, Line, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { useCircuitStore } from '../store/useCircuitStore';
import type { ComponentInstance, PinType } from '../types/circuit';
import { findPin, getPinWorld3D } from '../utils/geometry';
import { BuiltinMesh3D, CustomMesh3D } from './BuiltinModels3D';

const DEG_TO_RAD = Math.PI / 180;

const PIN_COLORS: Record<PinType, string> = {
  power: '#ef4444',
  ground: '#94a3b8',
  digital: '#38bdf8',
  analog: '#a855f7',
  pwm: '#10b981',
  communication: '#f59e0b',
  passive: '#facc15',
};

function Wire3D({
  from,
  to,
  color,
  selected,
  onSelect,
}: {
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  color: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const points = useMemo(() => {
    const start = new THREE.Vector3(from.x, from.y, from.z);
    const end = new THREE.Vector3(to.x, to.y, to.z);
    const dist = start.distanceTo(end);
    const archHeight = Math.max(8, Math.min(28, dist * 0.25));
    const mid1 = new THREE.Vector3().lerpVectors(start, end, 0.25);
    const mid2 = new THREE.Vector3().lerpVectors(start, end, 0.75);
    mid1.y = Math.max(start.y, end.y) + archHeight;
    mid2.y = Math.max(start.y, end.y) + archHeight;

    const curve = new THREE.CatmullRomCurve3([start, mid1, mid2, end]);
    return curve.getPoints(24).map((p) => [p.x, p.y, p.z] as [number, number, number]);
  }, [from.x, from.y, from.z, to.x, to.y, to.z]);

  return (
    <Line
      points={points}
      color={selected ? '#ffffff' : color}
      lineWidth={selected ? 4 : 2.5}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    />
  );
}

function Instance3D({
  instance,
  onStartDrag,
}: {
  instance: ComponentInstance;
  onStartDrag: (instanceId: string, hitPoint: THREE.Vector3) => void;
}) {
  const library = useCircuitStore((s) => s.library);
  const assets = useCircuitStore((s) => s.assets);
  const selectedInstanceId = useCircuitStore((s) => s.selectedInstanceId);
  const pendingWireStart = useCircuitStore((s) => s.pendingWireStart);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationResult = useCircuitStore((s) => s.simulationResult);
  const selectInstance = useCircuitStore((s) => s.selectInstance);
  const toggleSwitch = useCircuitStore((s) => s.toggleSwitch);
  const handlePinClick = useCircuitStore((s) => s.handlePinClick);

  const [hoveredPinId, setHoveredPinId] = useState<string | null>(null);

  const def = library[instance.componentId];
  if (!def) return null;

  const isSelected = selectedInstanceId === instance.id;
  const asset = def.model3D.assetId ? assets[def.model3D.assetId] : undefined;
  const sim = simulationRunning ? simulationResult?.components[instance.id] : undefined;
  const isSwitch =
    def.model3D.builtinType === 'switch' || def.id === 'builtin-switch';

  return (
    <group
      position={[instance.position.x, instance.position.z, instance.position.y]}
      rotation={[0, -instance.rotationDeg * DEG_TO_RAD, 0]}
      onPointerDown={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        selectInstance(instance.id);
        onStartDrag(instance.id, e.point.clone());
      }}
      onDoubleClick={(e: ThreeEvent<MouseEvent>) => {
        if (!isSwitch) return;
        e.stopPropagation();
        toggleSwitch(instance.id);
      }}
    >
      {/* 3D Model */}
      {def.model3D.kind === 'builtin' && def.model3D.builtinType ? (
        <BuiltinMesh3D
          type={def.model3D.builtinType}
          simResult={sim}
          switchClosed={instance.properties?.closed ?? false}
        />
      ) : (
        <CustomMesh3D model3D={def.model3D} asset={asset} />
      )}

      {/* Selection or limit-exceeded outline ring on workbench plane */}
      {(isSelected || sim?.limitExceeded) && (
        <mesh position={[0, 0.25, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry
            args={[
              Math.max(def.dimensions.width, def.dimensions.depth) * 0.55,
              Math.max(def.dimensions.width, def.dimensions.depth) * 0.55 + 1.5,
              32,
            ]}
          />
          <meshBasicMaterial
            color={sim?.limitExceeded ? '#ef4444' : '#38bdf8'}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}

      {/* Floating label (+ live DC readout when simulating) */}
      <Html
        position={[0, def.dimensions.height + 5, 0]}
        center
        distanceFactor={160}
        style={{ pointerEvents: 'none' }}
      >
        <div
          className={`label-3d ${isSelected ? 'selected' : ''} ${sim?.limitExceeded ? 'warn' : ''}`}
        >
          {instance.label}
          {sim ? ` · ${sim.statusText}` : ''}
        </div>
      </Html>

      {/* Interactive 3D Pin Spheres */}
      {def.pins.map((pin) => {
        const isPending =
          pendingWireStart?.instanceId === instance.id &&
          pendingWireStart?.pinId === pin.id;
        const isHovered = hoveredPinId === pin.id;
        return (
          <group
            key={pin.id}
            position={[pin.position3D.x, pin.position3D.y, pin.position3D.z]}
          >
            <mesh
              onPointerDown={(e) => {
                e.stopPropagation();
                handlePinClick({ instanceId: instance.id, pinId: pin.id });
              }}
              onPointerOver={(e) => {
                e.stopPropagation();
                setHoveredPinId(pin.id);
              }}
              onPointerOut={() => setHoveredPinId(null)}
            >
              <sphereGeometry args={[isPending || isHovered ? 2.1 : 1.4, 14, 14]} />
              <meshStandardMaterial
                color={isPending ? '#ffffff' : PIN_COLORS[pin.type] ?? '#facc15'}
                emissive={isPending || isHovered ? '#38bdf8' : '#000000'}
                emissiveIntensity={0.6}
              />
            </mesh>
            {isHovered && (
              <Html position={[0, 3.5, 0]} center style={{ pointerEvents: 'none' }}>
                <div className="pin-tooltip-3d">
                  {instance.label}.{pin.name}
                </div>
              </Html>
            )}
          </group>
        );
      })}
    </group>
  );
}

function Scene3D() {
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const selectedWireId = useCircuitStore((s) => s.selectedWireId);
  const selectInstance = useCircuitStore((s) => s.selectInstance);
  const selectWire = useCircuitStore((s) => s.selectWire);
  const moveInstance = useCircuitStore((s) => s.moveInstance);
  const beginTransaction = useCircuitStore((s) => s.beginTransaction);
  const commitTransaction = useCircuitStore((s) => s.commitTransaction);

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragOffsetRef = useRef<{ dx: number; dz: number }>({ dx: 0, dz: 0 });

  useEffect(() => {
    if (!draggingId) return;
    function onWindowPointerUp() {
      commitTransaction();
      setDraggingId(null);
    }
    window.addEventListener('pointerup', onWindowPointerUp);
    return () => window.removeEventListener('pointerup', onWindowPointerUp);
  }, [draggingId, commitTransaction]);

  function handleStartDrag(instanceId: string, hitPoint: THREE.Vector3) {
    const inst = circuit.instances.find((i) => i.id === instanceId);
    if (!inst) return;
    beginTransaction();
    dragOffsetRef.current = {
      dx: hitPoint.x - inst.position.x,
      dz: hitPoint.z - inst.position.y,
    };
    setDraggingId(instanceId);
  }

  return (
    <>
      <color attach="background" args={['#0b1120']} />
      <ambientLight intensity={0.75} />
      <directionalLight position={[80, 120, 70]} intensity={1.15} castShadow />
      <directionalLight position={[-60, 60, -80]} intensity={0.45} />

      <OrbitControls
        makeDefault
        enabled={draggingId === null}
        maxPolarAngle={Math.PI / 2 - 0.04}
        minDistance={30}
        maxDistance={450}
      />

      {/* Workbench Ground Plane for raycast dragging */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.05, 0]}
        receiveShadow
        onPointerMove={(e) => {
          if (!draggingId) return;
          e.stopPropagation();
          moveInstance(
            draggingId,
            {
              x: e.point.x - dragOffsetRef.current.dx,
              y: e.point.z - dragOffsetRef.current.dz,
            },
            true,
            false
          );
        }}
        onPointerUp={() => {
          if (draggingId) {
            commitTransaction();
            setDraggingId(null);
          }
        }}
        onClick={(e) => {
          e.stopPropagation();
          selectInstance(null);
          selectWire(null);
        }}
      >
        <planeGeometry args={[1200, 1200]} />
        <meshStandardMaterial color="#0f172a" roughness={0.95} />
      </mesh>

      <Grid
        position={[0, 0.01, 0]}
        args={[400, 400]}
        cellSize={5}
        cellThickness={0.5}
        cellColor="#1e293b"
        sectionSize={25}
        sectionThickness={1}
        sectionColor="#334155"
        fadeDistance={360}
        infiniteGrid
      />

      {/* Components */}
      {circuit.instances.map((inst) => (
        <Instance3D
          key={inst.id}
          instance={inst}
          onStartDrag={handleStartDrag}
        />
      ))}

      {/* 3D Wires */}
      {circuit.wires.map((wire) => {
        const fromInst = circuit.instances.find((i) => i.id === wire.from.instanceId);
        const toInst = circuit.instances.find((i) => i.id === wire.to.instanceId);
        if (!fromInst || !toInst) return null;
        const fromPin = findPin(library[fromInst.componentId], wire.from.pinId);
        const toPin = findPin(library[toInst.componentId], wire.to.pinId);
        if (!fromPin || !toPin) return null;

        return (
          <Wire3D
            key={wire.id}
            from={getPinWorld3D(fromInst, fromPin)}
            to={getPinWorld3D(toInst, toPin)}
            color={wire.color}
            selected={selectedWireId === wire.id}
            onSelect={() => selectWire(wire.id)}
          />
        );
      })}
    </>
  );
}

export function Editor3D() {
  return (
    <div className="editor-pane">
      <div className="pane-header">
        <span className="pane-title">3D Workbench View</span>
        <span className="pane-hint">
          Drag parts on workbench · Click pins to wire · Right-drag / orbit camera
        </span>
      </div>
      <div className="editor-3d-canvas">
        <Canvas
          shadows
          camera={{ position: [0, 110, 125], fov: 42, near: 1, far: 1500 }}
        >
          <Scene3D />
        </Canvas>
      </div>
    </div>
  );
}
