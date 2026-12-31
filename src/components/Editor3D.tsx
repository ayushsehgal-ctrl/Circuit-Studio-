import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { Grid, Html, OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { useCircuitStore } from '../store/useCircuitStore';
import type { ComponentInstance, PinType, Vec2 } from '../types/circuit';
import { findPin, getPinWorld3D } from '../utils/geometry';
import { getCircuitBounds2D, routeCircuitWires } from '../utils/wireRouting';
import { BuiltinMesh3D, CustomMesh3D } from './BuiltinModels3D';

const DEG_TO_RAD = Math.PI / 180;

const PIN_COLORS: Record<PinType, string> = {
  power: '#ef4444',
  ground: '#94a3b8',
  digital: '#38bdf8',
  analog: '#a855f7',
  pwm: '#10b981',
  communication: '#f59e0b',
  passive: '#f59e0b',
};

const KEY_ARDUINO_PIN_IDS = new Set([
  'd13',
  'd9',
  'd8',
  'd2',
  '5v',
  'gnd1',
  'a0',
]);

type CameraPreset = 'fit' | 'top';

function Wire3D({
  from,
  to,
  routedPoints2D,
  wireIndex,
  color,
  selected,
  energized,
  onSelect,
}: {
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  routedPoints2D?: Vec2[];
  wireIndex: number;
  color: string;
  selected: boolean;
  energized: boolean;
  onSelect: () => void;
}) {
  const geometry = useMemo(() => {
    const start = new THREE.Vector3(from.x, from.y, from.z);
    const end = new THREE.Vector3(to.x, to.y, to.z);
    const laneY = 2.6 + (wireIndex % 5) * 0.65;

    const controlPts: THREE.Vector3[] = [];
    controlPts.push(start);

    if (routedPoints2D && routedPoints2D.length >= 3) {
      // Short vertical riser from pin if pin is elevated (e.g. Arduino header)
      const startLift = from.y > 5 ? from.y + 2.2 : Math.max(from.y + 1.8, laneY);
      const endLift = to.y > 5 ? to.y + 2.2 : Math.max(to.y + 1.8, laneY);

      const firstMid = routedPoints2D[1];
      const lastMid = routedPoints2D[routedPoints2D.length - 2];

      controlPts.push(new THREE.Vector3(from.x, startLift, from.z));
      if (Math.hypot(firstMid.x - from.x, firstMid.y - from.z) > 1.0) {
        controlPts.push(new THREE.Vector3(firstMid.x, laneY, firstMid.y));
      }

      for (let i = 2; i < routedPoints2D.length - 2; i++) {
        const pt = routedPoints2D[i];
        controlPts.push(new THREE.Vector3(pt.x, laneY, pt.y));
      }

      if (
        routedPoints2D.length > 3 &&
        Math.hypot(lastMid.x - to.x, lastMid.y - to.z) > 1.0
      ) {
        controlPts.push(new THREE.Vector3(lastMid.x, laneY, lastMid.y));
      }

      controlPts.push(new THREE.Vector3(to.x, endLift, to.z));
    } else {
      const dist = start.distanceTo(end);
      const lowArch = Math.max(3.5, Math.min(9.5, dist * 0.1));
      const midY = Math.max(start.y, end.y) + lowArch;
      const mid1 = new THREE.Vector3().lerpVectors(start, end, 0.25);
      const mid2 = new THREE.Vector3().lerpVectors(start, end, 0.75);
      mid1.y = midY;
      mid2.y = midY;
      controlPts.push(mid1, mid2);
    }

    controlPts.push(end);

    // Deduplicate very close consecutive points for stable CatmullRomCurve3 tangents
    const cleaned: THREE.Vector3[] = [controlPts[0]];
    for (let i = 1; i < controlPts.length; i++) {
      if (controlPts[i].distanceTo(cleaned[cleaned.length - 1]) > 0.25) {
        cleaned.push(controlPts[i]);
      }
    }
    if (cleaned.length < 2) {
      cleaned.push(end.clone().add(new THREE.Vector3(0, 0.5, 0)));
    }

    const curve = new THREE.CatmullRomCurve3(cleaned, false, 'catmullrom', 0.25);
    const tubularSegments = Math.max(24, Math.min(72, cleaned.length * 10));
    const radius = selected ? 0.85 : 0.58;
    return new THREE.TubeGeometry(curve, tubularSegments, radius, 8, false);
  }, [from.x, from.y, from.z, to.x, to.y, to.z, routedPoints2D, wireIndex, selected]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  return (
    <mesh
      geometry={geometry}
      castShadow
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      <meshStandardMaterial
        color={selected ? '#ffffff' : color}
        emissive={selected ? '#38bdf8' : energized ? '#f59e0b' : '#000000'}
        emissiveIntensity={selected ? 0.55 : energized ? 0.25 : 0}
        roughness={0.38}
        metalness={0.12}
      />
    </mesh>
  );
}

function Instance3D({
  instance,
  showKeyPinLabels,
  onStartDrag,
}: {
  instance: ComponentInstance;
  showKeyPinLabels: boolean;
  onStartDrag: (instanceId: string, hitPoint: THREE.Vector3) => void;
}) {
  const library = useCircuitStore((s) => s.library);
  const assets = useCircuitStore((s) => s.assets);
  const selectedInstanceId = useCircuitStore((s) => s.selectedInstanceId);
  const pendingWireStart = useCircuitStore((s) => s.pendingWireStart);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationPaused = useCircuitStore((s) => s.simulationPaused);
  const simulationActive = simulationRunning || simulationPaused;
  const simulationResult = useCircuitStore((s) => s.simulationResult);
  const selectInstance = useCircuitStore((s) => s.selectInstance);
  const toggleSwitch = useCircuitStore((s) => s.toggleSwitch);
  const handlePinClick = useCircuitStore((s) => s.handlePinClick);

  const [hoveredPinId, setHoveredPinId] = useState<string | null>(null);

  const def = library[instance.componentId];
  if (!def) return null;

  const isSelected = selectedInstanceId === instance.id;
  const asset = def.model3D.assetId ? assets[def.model3D.assetId] : undefined;
  const sim = simulationActive ? simulationResult?.components[instance.id] : undefined;
  const isSwitch =
    def.model3D.builtinType === 'switch' || def.id === 'builtin-switch';
  const isArduino =
    def.model3D.builtinType === 'arduino-uno' || def.id === 'builtin-arduino-uno';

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
          resistanceOhm={
            instance.properties?.resistanceOhm ??
            def.electricalLimits.resistanceOhm ??
            220
          }
        />
      ) : (
        <CustomMesh3D model3D={def.model3D} asset={asset} />
      )}

      {/* Selection or limit-exceeded outline ring on workbench plane */}
      {(isSelected || sim?.limitExceeded) && (
        <mesh position={[0, 0.2, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry
            args={[
              Math.max(def.dimensions.width, def.dimensions.depth) * 0.54,
              Math.max(def.dimensions.width, def.dimensions.depth) * 0.54 + 1.4,
              36,
            ]}
          />
          <meshBasicMaterial
            color={sim?.limitExceeded ? '#ef4444' : '#38bdf8'}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}

      {/* Floating component label (+ live DC readout when simulating) */}
      <Html
        position={[0, def.dimensions.height + 5.5, 0]}
        center
        distanceFactor={175}
        style={{ pointerEvents: 'none' }}
      >
        <div
          className={`label-3d ${isSelected ? 'selected' : ''} ${sim?.limitExceeded ? 'warn' : ''}`}
        >
          {instance.label}
          {sim ? ` · ${sim.statusText}` : ''}
        </div>
      </Html>

      {/* Interactive 3D Pin Spheres + Key Pin Labels */}
      {def.pins.map((pin) => {
        const isPending =
          pendingWireStart?.instanceId === instance.id &&
          pendingWireStart?.pinId === pin.id;
        const isHovered = hoveredPinId === pin.id;
        const isKeyPin = isArduino && showKeyPinLabels && KEY_ARDUINO_PIN_IDS.has(pin.id);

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
              <sphereGeometry args={[isPending || isHovered ? 1.85 : 1.15, 14, 14]} />
              <meshStandardMaterial
                color={isPending ? '#ffffff' : PIN_COLORS[pin.type] ?? '#f59e0b'}
                emissive={isPending || isHovered ? '#38bdf8' : '#000000'}
                emissiveIntensity={0.65}
                roughness={0.3}
                metalness={0.2}
              />
            </mesh>

            {isKeyPin && !isHovered && (
              <Html
                position={[
                  pin.id === 'd8' ? 1.5 : pin.id === 'd9' ? -1.5 : 0,
                  pin.id === 'd8' ? 4.4 : 2.6,
                  pin.position3D.z < 0 ? -2.2 : 2.2,
                ]}
                center
                distanceFactor={155}
                style={{ pointerEvents: 'none' }}
              >
                <div className="pin-key-badge-3d">{pin.name}</div>
              </Html>
            )}

            {isHovered && (
              <Html position={[0, 3.8, 0]} center style={{ pointerEvents: 'none' }}>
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

function CameraAutoFitter({
  controlsRef,
  fitTrigger,
  preset,
}: {
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  fitTrigger: number;
  preset: CameraPreset;
}) {
  const { camera } = useThree();
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);

  const fitCamera = useCallback(() => {
    const bounds = getCircuitBounds2D(circuit.instances, library);
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cz = (bounds.minY + bounds.maxY) / 2;
    const spanX = Math.max(85, bounds.maxX - bounds.minX);
    const spanZ = Math.max(70, bounds.maxY - bounds.minY);
    const radius = Math.hypot(spanX, spanZ) * 0.56;

    const persp = camera as THREE.PerspectiveCamera;
    const fovRad = ((persp.fov || 40) * Math.PI) / 180;
    const dist = Math.max(95, Math.min(340, (radius / Math.tan(fovRad / 2)) * 1.05));

    if (preset === 'top') {
      camera.position.set(cx, dist * 1.08, cz + 6);
    } else {
      camera.position.set(cx + dist * 0.16, dist * 0.72, cz + dist * 0.84);
    }
    camera.lookAt(cx, 3, cz);
    camera.updateProjectionMatrix();

    if (controlsRef.current) {
      controlsRef.current.target.set(cx, 3, cz);
      controlsRef.current.update();
    }
  }, [camera, circuit.instances, controlsRef, library, preset]);

  const circuitSignature = useMemo(
    () => circuit.instances.map((i) => i.id).join(','),
    [circuit.instances]
  );

  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      fitCamera();
    });
    return () => window.cancelAnimationFrame(id);
  }, [circuitSignature, fitTrigger, preset, fitCamera]);

  return null;
}

function Scene3D({
  fitTrigger,
  preset,
  showKeyPinLabels,
}: {
  fitTrigger: number;
  preset: CameraPreset;
  showKeyPinLabels: boolean;
}) {
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const theme = useCircuitStore((s) => s.theme);
  const selectedWireId = useCircuitStore((s) => s.selectedWireId);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationPaused = useCircuitStore((s) => s.simulationPaused);
  const simulationActive = simulationRunning || simulationPaused;
  const simulationResult = useCircuitStore((s) => s.simulationResult);
  const selectInstance = useCircuitStore((s) => s.selectInstance);
  const selectWire = useCircuitStore((s) => s.selectWire);
  const moveInstance = useCircuitStore((s) => s.moveInstance);
  const beginTransaction = useCircuitStore((s) => s.beginTransaction);
  const commitTransaction = useCircuitStore((s) => s.commitTransaction);

  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragOffsetRef = useRef<{ dx: number; dz: number }>({ dx: 0, dz: 0 });

  // Share the 2D obstacle-avoiding routes so 3D jumper wires run neatly around components
  const routedWires = useMemo(
    () => routeCircuitWires(circuit.instances, circuit.wires, library),
    [circuit.instances, circuit.wires, library]
  );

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

  const isLight = theme === 'light';
  const bgHex = isLight ? '#eef2f6' : '#0a0f1c';
  const floorHex = isLight ? '#e2e8f0' : '#0f172a';
  const cellHex = isLight ? '#cbd5e1' : '#1b273c';
  const sectionHex = isLight ? '#94a3b8' : '#2d3f5e';

  return (
    <>
      <color attach="background" args={[bgHex]} />

      {/* Studio 3-point lighting for clear PCB, metal, and LED readability */}
      <hemisphereLight
        args={[isLight ? '#ffffff' : '#dbeafe', isLight ? '#cbd5e1' : '#0f172a', isLight ? 1.15 : 0.9]}
      />
      <directionalLight
        position={[75, 130, 85]}
        intensity={isLight ? 1.35 : 1.45}
        color="#fff8ee"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-150}
        shadow-camera-right={150}
        shadow-camera-top={150}
        shadow-camera-bottom={-150}
        shadow-camera-near={10}
        shadow-camera-far={420}
        shadow-bias={-0.0004}
      />
      <directionalLight
        position={[-85, 75, -75]}
        intensity={isLight ? 0.55 : 0.65}
        color="#bae6fd"
      />

      <CameraAutoFitter
        controlsRef={controlsRef}
        fitTrigger={fitTrigger}
        preset={preset}
      />

      <OrbitControls
        ref={controlsRef}
        makeDefault
        enabled={draggingId === null}
        enableDamping
        dampingFactor={0.08}
        maxPolarAngle={Math.PI / 2 - 0.04}
        minDistance={30}
        maxDistance={460}
      />

      {/* Workbench Ground Plane for shadows and raycast dragging */}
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
        <meshStandardMaterial color={floorHex} roughness={0.92} metalness={0.04} />
      </mesh>

      <Grid
        position={[0, 0.01, 0]}
        args={[400, 400]}
        cellSize={5}
        cellThickness={0.5}
        cellColor={cellHex}
        sectionSize={25}
        sectionThickness={0.9}
        sectionColor={sectionHex}
        fadeDistance={360}
        infiniteGrid
      />

      {/* Components */}
      {circuit.instances.map((inst) => (
        <Instance3D
          key={inst.id}
          instance={inst}
          showKeyPinLabels={showKeyPinLabels}
          onStartDrag={handleStartDrag}
        />
      ))}

      {/* Low, neatly routed 3D jumper wires */}
      {circuit.wires.map((wire, idx) => {
        const fromInst = circuit.instances.find((i) => i.id === wire.from.instanceId);
        const toInst = circuit.instances.find((i) => i.id === wire.to.instanceId);
        if (!fromInst || !toInst) return null;
        const fromPin = findPin(library[fromInst.componentId], wire.from.pinId);
        const toPin = findPin(library[toInst.componentId], wire.to.pinId);
        if (!fromPin || !toPin) return null;

        const wireSim = simulationActive ? simulationResult?.wires[wire.id] : undefined;

        return (
          <Wire3D
            key={wire.id}
            from={getPinWorld3D(fromInst, fromPin)}
            to={getPinWorld3D(toInst, toPin)}
            routedPoints2D={routedWires[wire.id]?.points}
            wireIndex={idx}
            color={wire.color}
            selected={selectedWireId === wire.id}
            energized={Boolean(wireSim?.energized)}
            onSelect={() => selectWire(wire.id)}
          />
        );
      })}
    </>
  );
}

export function Editor3D() {
  const [fitTrigger, setFitTrigger] = useState(0);
  const [preset, setPreset] = useState<CameraPreset>('fit');
  const [showKeyPinLabels, setShowKeyPinLabels] = useState(true);

  return (
    <div className="editor-pane">
      <div className="pane-header">
        <div className="pane-header-left">
          <span className="pane-badge badge-3d">3D</span>
          <span className="pane-title">Workbench</span>
        </div>
        <div className="pane-controls">
          <button
            className={`pane-tool-btn ${showKeyPinLabels ? 'active' : ''}`}
            onClick={() => setShowKeyPinLabels((v) => !v)}
            title="Toggle key pin labels"
          >
            Pins
          </button>
          <button
            className={`pane-tool-btn ${preset === 'top' ? 'active' : ''}`}
            onClick={() => {
              setPreset((p) => (p === 'top' ? 'fit' : 'top'));
              setFitTrigger((n) => n + 1);
            }}
            title="Toggle top-down / isometric view"
          >
            {preset === 'top' ? 'Iso' : 'Top'}
          </button>
          <button
            className="pane-tool-btn"
            onClick={() => {
              setPreset('fit');
              setFitTrigger((n) => n + 1);
            }}
            title="Fit camera to circuit"
          >
            Fit
          </button>
        </div>
      </div>
      <div className="editor-3d-canvas">
        <Canvas
          shadows="percentage"
          dpr={[1, 2]}
          camera={{ position: [20, 115, 130], fov: 40, near: 1, far: 1500 }}
        >
          <Scene3D
            fitTrigger={fitTrigger}
            preset={preset}
            showKeyPinLabels={showKeyPinLabels}
          />
        </Canvas>
      </div>
    </div>
  );
}
