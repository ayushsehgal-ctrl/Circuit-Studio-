import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { Edges, Grid, Html, Line, OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { focusedIssue, useCircuitStore } from '../store/useCircuitStore';
import type { ComponentInstance, PinDefinition, PinRef, PinType, Vec2, Vec3 } from '../types/circuit';
import { contactStrip } from '../data/breadboard';
import { locateIssue } from '../utils/drawing';
import { markers } from '../simulation/probes';
import { servoPose } from '../simulation/servo';
import type { Motion } from '../simulation/mechanics/settings';
import { findPin, getPinWorld3D } from '../utils/geometry';
import { computePinCallouts, type PinCallout } from '../utils/pinLabels';
import { getCircuitBounds2D, routeCircuitWires } from '../utils/wireRouting';
import {
  getWireDisplayLabel,
  samePinRef,
  validateReconnectWireEnd,
} from '../utils/wiringRules';
import { BuiltinMesh3D, CustomMesh3D, PackageBody } from './BuiltinModels3D';
import { PartContextMenu, type PartContextMenuState } from './PartContextMenu';
import { IssueMarker } from './Icons';

const DEG_TO_RAD = Math.PI / 180;
const WIRE_SNAP_THRESHOLD_3D = 7.5; // mm planar/3D threshold
const WIRE_DRAG_START_PX_3D = 4;

interface WireEndDrag3D {
  wireId: string;
  end: 'from' | 'to';
  fixedPos: Vec3;
  originalPin: PinRef;
  color: string;
  startClient: Vec2;
  currentPoint: Vec3;
  active: boolean;
  snapTarget: { pinRef: PinRef; pos: Vec3 } | null;
  blockedTarget: { pinRef: PinRef; pos: Vec3; message: string } | null;
}

const PIN_COLORS: Record<PinType, string> = {
  power: '#dc2626',
  ground: '#71717a',
  digital: '#3b82f6',
  analog: '#8b5cf6',
  pwm: '#059669',
  communication: '#d97706',
  passive: '#a1a1aa',
};

type CameraPreset = 'fit' | 'top';

const labelTextureCache = new Map<string, { texture: THREE.CanvasTexture; aspect: number }>();

function getPinLabelTexture(
  text: string,
  isLight: boolean,
  highlighted: boolean
): { texture: THREE.CanvasTexture; aspect: number } {
  const key = `${text}|${isLight ? 'L' : 'D'}|${highlighted ? 'H' : 'N'}`;
  const cached = labelTextureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  const fontSize = 36;
  const padX = 12;
  const padY = 8;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const tex = new THREE.CanvasTexture(canvas);
    return { texture: tex, aspect: 2 };
  }

  ctx.font = `700 ${fontSize}px ui-monospace, "Cascadia Mono", Consolas, monospace`;
  const textWidth = Math.ceil(ctx.measureText(text).width);
  canvas.width = Math.max(40, textWidth + padX * 2);
  canvas.height = fontSize + padY * 2;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = highlighted
    ? '#2563eb'
    : isLight
      ? 'rgba(244, 245, 246, 0.92)'
      : 'rgba(24, 26, 30, 0.90)';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = highlighted
    ? '#2563eb'
    : isLight
      ? 'rgba(113, 113, 122, 0.35)'
      : 'rgba(113, 113, 122, 0.42)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);

  ctx.font = `700 ${fontSize}px ui-monospace, "Cascadia Mono", Consolas, monospace`;
  ctx.fillStyle = highlighted ? '#ffffff' : isLight ? '#18181b' : '#e4e4e7';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 1);

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;

  const entry = { texture, aspect: canvas.width / canvas.height };
  labelTextureCache.set(key, entry);
  return entry;
}

function PinCallout3D({
  callout,
  labelY,
  isLight,
  highlighted,
}: {
  callout: PinCallout;
  labelY: number;
  isLight: boolean;
  highlighted: boolean;
}) {
  const { texture, aspect } = useMemo(
    () => getPinLabelTexture(callout.label, isLight, highlighted),
    [callout.label, isLight, highlighted]
  );

  const planeH = callout.isDenseRow ? 2.15 : 2.6;
  const planeW = planeH * aspect;

  let cx = callout.elbowX;
  let cz = callout.elbowY;
  let zRot = 0;

  if (callout.isDenseRow) {
    // Rotate text vertically along the Z axis so 2.54mm-pitched pins never overlap
    zRot = Math.PI / 2;
    const sign = callout.side === 'top' ? -1 : 1;
    cz = callout.elbowY + sign * (planeW / 2 + 0.55);
  } else if (callout.side === 'left') {
    cx = callout.elbowX - planeW / 2 - 0.5;
  } else if (callout.side === 'right') {
    cx = callout.elbowX + planeW / 2 + 0.5;
  } else if (callout.side === 'top') {
    cz = callout.elbowY - planeH / 2 - 0.5;
  } else {
    cz = callout.elbowY + planeH / 2 + 0.5;
  }

  const pinPos = callout.pin.position3D;
  const leaderPoints = useMemo<Array<[number, number, number]>>(
    () => [
      [pinPos.x, pinPos.y, pinPos.z],
      [callout.elbowX, labelY, callout.elbowY],
    ],
    [pinPos.x, pinPos.y, pinPos.z, callout.elbowX, labelY, callout.elbowY]
  );

  return (
    <group>
      <Line
        points={leaderPoints}
        color={highlighted ? '#3b82f6' : isLight ? '#71717a' : '#636873'}
        lineWidth={highlighted ? 1.5 : 1}
      />
      <mesh
        position={[cx, labelY, cz]}
        rotation={[-Math.PI / 2, 0, zRot]}
        renderOrder={5}
      >
        <planeGeometry args={[planeW, planeH]} />
        <meshBasicMaterial
          map={texture}
          transparent
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  );
}

const wireBadgeTextureCache = new Map<
  string,
  { texture: THREE.CanvasTexture; aspect: number }
>();

function getWireBadgeTexture(
  label: string,
  wireColor: string,
  isLight: boolean,
  selected: boolean
): { texture: THREE.CanvasTexture; aspect: number } {
  const key = `${label}|${wireColor}|${isLight ? 'L' : 'D'}|${selected ? 'S' : 'N'}`;
  const cached = wireBadgeTextureCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  const fontSize = 34;
  const padX = 14;
  const padY = 8;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const tex = new THREE.CanvasTexture(canvas);
    return { texture: tex, aspect: 1.6 };
  }

  ctx.font = `700 ${fontSize}px ui-monospace, "Cascadia Mono", Consolas, monospace`;
  const textWidth = Math.ceil(ctx.measureText(label).width);
  canvas.width = Math.max(54, textWidth + padX * 2);
  canvas.height = fontSize + padY * 2;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const r = 10;
  const w = canvas.width;
  const h = canvas.height;
  ctx.beginPath();
  ctx.moveTo(r, 2);
  ctx.lineTo(w - r, 2);
  ctx.quadraticCurveTo(w - 2, 2, w - 2, r);
  ctx.lineTo(w - 2, h - r);
  ctx.quadraticCurveTo(w - 2, h - 2, w - r, h - 2);
  ctx.lineTo(r, h - 2);
  ctx.quadraticCurveTo(2, h - 2, 2, h - r);
  ctx.lineTo(2, r);
  ctx.quadraticCurveTo(2, 2, r, 2);
  ctx.closePath();

  ctx.fillStyle = selected
    ? '#2563eb'
    : isLight
      ? 'rgba(255, 255, 255, 0.96)'
      : 'rgba(24, 26, 30, 0.94)';
  ctx.fill();

  ctx.strokeStyle = selected ? '#2563eb' : wireColor;
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.font = `700 ${fontSize}px ui-monospace, "Cascadia Mono", Consolas, monospace`;
  ctx.fillStyle = selected ? '#ffffff' : isLight ? '#18181b' : '#f4f4f5';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, w / 2, h / 2 + 1);

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;

  const entry = { texture, aspect: w / h };
  wireBadgeTextureCache.set(key, entry);
  return entry;
}

function Wire3D({
  wireId,
  wireLabel,
  from,
  to,
  routedPoints2D,
  laneY,
  color,
  isLight,
  selected,
  energized,
  dimmed,
  onEntityPointerDown,
  onSelect,
  onWireHoverChange,
  onStartWireDrag,
}: {
  wireId: string;
  wireLabel: string;
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
  routedPoints2D?: Vec2[];
  laneY: number;
  color: string;
  isLight: boolean;
  selected: boolean;
  energized: boolean;
  dimmed: boolean;
  onEntityPointerDown: () => void;
  onSelect: (toggle: boolean) => void;
  onWireHoverChange: (hovered: boolean) => void;
  onStartWireDrag: (
    wireId: string,
    hitPoint: THREE.Vector3,
    clientX: number,
    clientY: number
  ) => void;
}) {
  const { geometry, midPoint } = useMemo(() => {
    const start = new THREE.Vector3(from.x, from.y, from.z);
    const end = new THREE.Vector3(to.x, to.y, to.z);

    const controlPts: THREE.Vector3[] = [];
    controlPts.push(start);

    if (routedPoints2D && routedPoints2D.length >= 3) {
      const startLift = from.y > 5 ? from.y + 2.0 : Math.max(from.y + 1.6, laneY);
      const endLift = to.y > 5 ? to.y + 2.0 : Math.max(to.y + 1.6, laneY);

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
      const lowArch = Math.max(3.2, Math.min(8.5, dist * 0.1));
      const midY = Math.max(start.y, end.y) + lowArch;
      const mid1 = new THREE.Vector3().lerpVectors(start, end, 0.25);
      const mid2 = new THREE.Vector3().lerpVectors(start, end, 0.75);
      mid1.y = midY;
      mid2.y = midY;
      controlPts.push(mid1, mid2);
    }

    controlPts.push(end);

    const cleaned: THREE.Vector3[] = [controlPts[0]];
    for (let i = 1; i < controlPts.length; i++) {
      if (controlPts[i].distanceTo(cleaned[cleaned.length - 1]) > 0.25) {
        cleaned.push(controlPts[i]);
      }
    }
    if (cleaned.length < 2) {
      cleaned.push(end.clone().add(new THREE.Vector3(0, 0.5, 0)));
    }

    const curve = new THREE.CatmullRomCurve3(cleaned, false, 'catmullrom', 0.22);
    const tubularSegments = Math.max(24, Math.min(72, cleaned.length * 10));
    const radius = selected ? 0.78 : 0.52;
    const mid = curve.getPointAt(0.5);
    return {
      geometry: new THREE.TubeGeometry(curve, tubularSegments, radius, 8, false),
      midPoint: mid,
    };
  }, [from.x, from.y, from.z, to.x, to.y, to.z, routedPoints2D, laneY, selected]);

  const badge = useMemo(
    () => getWireBadgeTexture(wireLabel, color, isLight, selected),
    [wireLabel, color, isLight, selected]
  );
  const badgeH = 3.2;
  const badgeW = badgeH * badge.aspect;

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  return (
    <group>
      <mesh
        geometry={geometry}
        castShadow={!dimmed}
        onPointerOver={(e) => {
          e.stopPropagation();
          onWireHoverChange(true);
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          onWireHoverChange(false);
        }}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (e.button !== 0) return;
          onEntityPointerDown();
          const toggle = e.shiftKey || e.ctrlKey || e.metaKey;
          onSelect(toggle);
          if (toggle) return;
          onStartWireDrag(
            wireId,
            e.point.clone(),
            e.nativeEvent.clientX,
            e.nativeEvent.clientY
          );
        }}
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <meshStandardMaterial
          color={selected ? '#3b82f6' : color}
          emissive={selected ? '#1d4ed8' : energized ? '#d97706' : '#000000'}
          emissiveIntensity={selected ? 0.35 : energized ? 0.2 : 0}
          roughness={0.42}
          metalness={0.1}
          transparent={dimmed}
          opacity={dimmed ? 0.22 : 1}
        />
      </mesh>

      {/* Stable 3D wire number badge (W1, W2...) */}
      {!dimmed && (
        <sprite
          position={[midPoint.x, midPoint.y + 2.4, midPoint.z]}
          scale={[badgeW, badgeH, 1]}
          renderOrder={8}
        >
          <spriteMaterial
            map={badge.texture}
            transparent
            depthTest={false}
            depthWrite={false}
          />
        </sprite>
      )}
    </group>
  );
}

function WireDragPreview3D({ drag }: { drag: WireEndDrag3D }) {
  const endPos = drag.snapTarget ? drag.snapTarget.pos : drag.currentPoint;
  const geometry = useMemo(() => {
    const start = new THREE.Vector3(drag.fixedPos.x, drag.fixedPos.y, drag.fixedPos.z);
    const end = new THREE.Vector3(endPos.x, endPos.y, endPos.z);
    const dist = start.distanceTo(end);
    const archY = Math.max(start.y, end.y) + Math.max(4, Math.min(14, dist * 0.16));
    const mid1 = new THREE.Vector3().lerpVectors(start, end, 0.3);
    const mid2 = new THREE.Vector3().lerpVectors(start, end, 0.7);
    mid1.y = archY;
    mid2.y = archY;
    const curve = new THREE.CatmullRomCurve3([start, mid1, mid2, end]);
    return new THREE.TubeGeometry(curve, 32, 0.62, 8, false);
  }, [drag.fixedPos.x, drag.fixedPos.y, drag.fixedPos.z, endPos.x, endPos.y, endPos.z]);

  useEffect(() => {
    return () => geometry.dispose();
  }, [geometry]);

  return (
    <group>
      <mesh geometry={geometry}>
        <meshStandardMaterial
          color={drag.snapTarget ? '#3b82f6' : drag.color}
          emissive={drag.snapTarget ? '#2563eb' : '#000000'}
          emissiveIntensity={drag.snapTarget ? 0.35 : 0}
          roughness={0.35}
        />
      </mesh>
      {drag.snapTarget ? (
        <mesh
          position={[drag.snapTarget.pos.x, drag.snapTarget.pos.y + 0.15, drag.snapTarget.pos.z]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <ringGeometry args={[1.4, 2.2, 24]} />
          <meshBasicMaterial color="#3b82f6" side={THREE.DoubleSide} />
        </mesh>
      ) : drag.blockedTarget ? (
        <mesh
          position={[
            drag.blockedTarget.pos.x,
            drag.blockedTarget.pos.y + 0.15,
            drag.blockedTarget.pos.z,
          ]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <ringGeometry args={[1.4, 2.2, 24]} />
          <meshBasicMaterial color="#ef4444" side={THREE.DoubleSide} />
        </mesh>
      ) : (
        <mesh position={[endPos.x, endPos.y, endPos.z]}>
          <sphereGeometry args={[1.0, 12, 12]} />
          <meshStandardMaterial color={drag.color} />
        </mesh>
      )}
    </group>
  );
}

// One draw call and a single hover label for all 238 sockets.
function BoardSockets({ pins, pending, onConnect }: {
  pins: PinDefinition[];
  pending?: string;
  onConnect: (pin: string) => void;
}) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const [hover, setHover] = useState<PinDefinition>();
  const canvas = useThree((state) => state.gl.domElement);
  const portal = useMemo(() => ({ current: canvas.parentElement! }), [canvas]);
  useLayoutEffect(() => {
    const sockets = mesh.current!;
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    const strip = hover && contactStrip(hover.id);
    pins.forEach((pin, i) => {
      const { x, y, z } = pin.position3D;
      sockets.setMatrixAt(i, matrix.makeTranslation(x, y, z));
      sockets.setColorAt(i, color.set(pin.id === pending ? '#2563eb'
        : strip && contactStrip(pin.id) === strip ? '#16a34a' : '#283341'));
    });
    sockets.instanceMatrix.needsUpdate = true;
    if (sockets.instanceColor) sockets.instanceColor.needsUpdate = true;
    sockets.computeBoundingSphere();
  }, [pins, pending, hover]);

  return (
    <>
      <instancedMesh ref={mesh} args={[undefined, undefined, pins.length]}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (e.button === 0 && e.instanceId !== undefined) onConnect(pins[e.instanceId].id);
        }}
        onPointerMove={(e) => { if (e.instanceId !== undefined) setHover(pins[e.instanceId]); }}
        onPointerOut={() => setHover(undefined)}>
        <boxGeometry args={[1.55, 0.18, 1.55]} />
        <meshStandardMaterial />
      </instancedMesh>
      {hover && <Html portal={portal} center style={{ pointerEvents: 'none' }}
        position={[hover.position3D.x, 9, hover.position3D.z]}>
        <div className="label-3d">{hover.name} · {contactStrip(hover.id)}</div>
      </Html>}
    </>
  );
}

/** Attachments are in component-local millimetres, outside the scaled GLB.
 * A bow makes slack visible even when the anchor is directly below the tip. */
function TipString({ string }: { string: NonNullable<Motion['string']> }) {
  const tip = new THREE.Vector3().copy(string.tip);
  const anchor = new THREE.Vector3().copy(string.anchor);
  const slack = string.slackMm;
  const color = slack > 0 ? '#38bdf8' : '#ffad32';
  const mid = anchor.clone().lerp(tip, 0.5);
  const bow = Math.min(40, Math.sqrt(slack * (slack + 2 * anchor.distanceTo(tip))) * 0.7);
  mid.x += bow;
  mid.y = Math.max(anchor.y, mid.y - bow / 2);
  const points = slack ? new THREE.QuadraticBezierCurve3(anchor, mid, tip).getPoints(16) : [anchor, tip];
  return <group>
    <Line points={points} color={color} lineWidth={2.6} raycast={() => null} />
    <mesh position={[anchor.x, anchor.y + 0.6, anchor.z]} raycast={() => null}>
      <cylinderGeometry args={[2.8, 3.5, 1.2, 24]} />
      <meshStandardMaterial color="#64748b" />
    </mesh>
    <mesh position={tip} raycast={() => null}>
      <sphereGeometry args={[1.65, 12, 8]} />
      <meshBasicMaterial color={color} />
    </mesh>
  </group>;
}

function ContactStop({ stop }: { stop: NonNullable<Motion['stop']> }) {
  const { center, size } = stop;
  return <mesh position={[center.x, center.y, center.z]} raycast={() => null}>
    <boxGeometry args={[size.x, size.y, size.z]} />
    <meshBasicMaterial color="#f59e0b" transparent opacity={0.28} depthWrite={false} />
    <Edges color="#f59e0b" lineWidth={1.5} raycast={() => null} />
  </mesh>;
}

function Instance3D({
  instance,
  isLight,
  onEntityPointerDown,
  onStartDrag,
  onOpenContextMenu,
}: {
  instance: ComponentInstance;
  isLight: boolean;
  onEntityPointerDown: () => void;
  onStartDrag: (instanceId: string, hitPoint: THREE.Vector3) => void;
  onOpenContextMenu: (menu: PartContextMenuState) => void;
}) {
  const library = useCircuitStore((s) => s.library);
  const assets = useCircuitStore((s) => s.assets);
  const isSelected = useCircuitStore((s) => s.selectedInstanceIds.includes(instance.id));
  const pendingWireStart = useCircuitStore((s) => s.pendingWireStart);
  const instrument = useCircuitStore((s) => s.instrument);
  const probes = useCircuitStore((s) => s.probes);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationPaused = useCircuitStore((s) => s.simulationPaused);
  const simulationActive = simulationRunning || simulationPaused;
  const simulationResult = useCircuitStore((s) => s.simulationResult);
  const selectInstance = useCircuitStore((s) => s.selectInstance);
  const toggleSwitch = useCircuitStore((s) => s.toggleSwitch);
  const holdButton = useCircuitStore((s) => s.holdButton);
  const handlePinClick = useCircuitStore((s) => s.handlePinClick);

  const [hoveredPinId, setHoveredPinId] = useState<string | null>(null);
  // Keep each label in one DOM root while the canvas connects/disconnects its
  // event target (e.g. switching between the split view and the Arduino IDE).
  const canvas = useThree((state) => state.gl.domElement);
  const labelPortal = useMemo(() => ({ current: canvas.parentElement! }), [canvas]);

  const def = library[instance.componentId];
  const board = def?.model3D.builtinType === 'breadboard';
  const callouts = useMemo(() => (def && !board ? computePinCallouts(def) : []), [def, board]);
  if (!def) return null;

  const asset = def.model3D.assetId ? assets[def.model3D.assetId] : undefined;
  const sim = simulationActive ? simulationResult?.components[instance.id] : undefined;
  const isSwitch =
    def.model3D.builtinType === 'switch' || def.id === 'builtin-switch';

  const halfW = def.dimensions.width / 2 + 1.4;
  const halfD = def.dimensions.depth / 2 + 1.4;
  const labelOnBench = def.model3D.servoRig || def.model3D.builtinType === 'display'
    || (def.model3D.builtinType === 'servo' && instance.properties?.physics?.enabled);
  const outlinePts: Array<[number, number, number]> = [
    [-halfW, 0.25, -halfD],
    [halfW, 0.25, -halfD],
    [halfW, 0.25, halfD],
    [-halfW, 0.25, halfD],
    [-halfW, 0.25, -halfD],
  ];

  // Height for 3D pin callout labels: slightly above workbench (or header top for tall boards)
  const labelY = 0.35;

  return (
    <group
      position={[instance.position.x, instance.position.z, instance.position.y]}
      rotation={[0, -instance.rotationDeg * DEG_TO_RAD, 0]}
      onPointerDown={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        onEntityPointerDown();
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
          selectInstance(instance.id, true);
          return;
        }
        if (!isSelected) selectInstance(instance.id);
        if (def.model3D.builtinType === 'button' && simulationActive) {
          holdButton(instance.id, e.pointerId);
          return;
        }
        onStartDrag(instance.id, e.point.clone());
      }}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
      }}
      onContextMenu={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        e.nativeEvent.preventDefault();
        onEntityPointerDown();
        if (!isSelected) selectInstance(instance.id);
        onOpenContextMenu({
          instanceId: instance.id,
          clientX: e.nativeEvent.clientX,
          clientY: e.nativeEvent.clientY,
        });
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
          wiperPercent={instance.properties?.wiperPercent}
          resistanceOhm={
            instance.properties?.resistanceOhm ??
            def.electricalLimits.resistanceOhm ??
            220
          }
        />
      ) : def.model3D.kind === 'builtin' ? (
        <PackageBody dimensions={def.dimensions} />
      ) : (
        <CustomMesh3D model3D={def.model3D} asset={asset} servoJoints={servoPose(sim)} />
      )}
      {sim?.motion?.stop && <ContactStop stop={sim.motion.stop} />}
      {sim?.motion?.string && <TipString string={sim.motion.string} />}

      {/* Crisp CAD rectangular selection / limit outline on workbench plane */}
      {(isSelected || sim?.limitExceeded) && (
        <Line
          points={outlinePts}
          color={sim?.limitExceeded ? '#dc2626' : '#3b82f6'}
          lineWidth={1.8}
        />
      )}

      {/* Floating component designator (+ live DC readout when simulating) */}
      <Html
        portal={labelPortal}
        position={labelOnBench ? [0, 1, halfD + 7] : [0, def.dimensions.height + 3.2, board ? -27 : 0]}
        center
        distanceFactor={def.model3D.servoRig ? undefined : 165}
        style={{ pointerEvents: 'none' }}
      >
        <div
          className={`label-3d ${isSelected ? 'selected' : ''} ${sim?.limitExceeded ? 'warn' : ''}`}
        >
          {instance.label}
          {sim ? ` · ${sim.statusText}` : ''}
        </div>
      </Html>

      {markers(instrument, probes, instance.id).map(({ id, pinId, color }, i) => {
        const p = def.pins.find((pin) => pin.id === pinId)?.position3D;
        if (!p) return null;
        const end: [number, number, number] = [p.x + (id === 'COM' ? 5 : -5), Math.max(p.y + 7, def.dimensions.height + 14) + 2 * i, p.z];
        return <group key={id}>
          <Line points={[[p.x, p.y, p.z], end]} color={color} lineWidth={2.5} raycast={() => null} />
          <Html portal={labelPortal} position={end} center zIndexRange={[17000000, 16800000]} style={{ pointerEvents: 'none' }}>
            <span data-probe-3d={id} className="probe-tag" style={{ background: color }}>{id === 'COM' ? '−' : id}</span>
          </Html>
        </group>;
      })}
      {board && <BoardSockets pins={def.pins}
        pending={pendingWireStart?.instanceId === instance.id ? pendingWireStart.pinId : undefined}
        onConnect={(pinId) => {
          onEntityPointerDown();
          handlePinClick({ instanceId: instance.id, pinId });
        }} />}
      {/* Every Pin: interactive 3D pin pad + always-visible non-overlapping 3D callout */}
      {callouts.map((callout) => {
        const { pin } = callout;
        const isPending =
          pendingWireStart?.instanceId === instance.id &&
          pendingWireStart?.pinId === pin.id;
        const isHovered = hoveredPinId === pin.id;

        return (
          <group key={pin.id}>
            <PinCallout3D
              callout={callout}
              labelY={labelY}
              isLight={isLight}
              highlighted={isPending || isHovered}
            />
            <group position={[pin.position3D.x, pin.position3D.y, pin.position3D.z]}>
              <mesh
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onEntityPointerDown();
                  handlePinClick({ instanceId: instance.id, pinId: pin.id });
                }}
                onClick={(e) => {
                  e.stopPropagation();
                }}
                onPointerOver={(e) => {
                  e.stopPropagation();
                  setHoveredPinId(pin.id);
                }}
                onPointerOut={() => setHoveredPinId(null)}
              >
                <sphereGeometry args={[isPending || isHovered ? 1.15 : 0.72, 12, 12]} />
                <meshStandardMaterial
                  color={isPending ? '#3b82f6' : PIN_COLORS[pin.type] ?? '#a1a1aa'}
                  emissive={isPending || isHovered ? '#2563eb' : '#000000'}
                  emissiveIntensity={isPending || isHovered ? 0.45 : 0}
                  roughness={0.35}
                  metalness={0.18}
                />
              </mesh>
            </group>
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
  motionReach,
}: {
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  fitTrigger: number;
  preset: CameraPreset;
  motionReach: number;
}) {
  const gl = useThree((state) => state.gl);
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const fitViewNonce = useCircuitStore((s) => s.fitViewNonce);
  const issue = useCircuitStore(focusedIssue);
  const location = useMemo(() => issue && locateIssue(issue.target, circuit, library), [issue, circuit, library]);
  const portal = useMemo(() => ({ current: gl.domElement.parentElement! }), [gl]);

  // Reserve space for the test stop and loose string without moving the
  // camera whenever a fixture is switched on or the string goes taut.
  const fixtures = useMemo(() => circuit.instances.some((part) =>
    part.properties?.physics?.enabled && library[part.componentId]?.model3D.servoRig), [circuit.instances, library]);
  const lastFit = useRef({ nonce: -1, trigger: -1, width: 0, height: 0, fixtures, manual: false });
  useEffect(() => {
    const controls = controlsRef.current;
    const manual = () => { lastFit.current.manual = true; };
    controls?.addEventListener('start', manual);
    return () => controls?.removeEventListener('start', manual);
  }, [controlsRef]);

  // Fit before the first draw at the new aspect ratio. Scheduling a separate
  // animation frame briefly cropped both ends when closing the serial dock.
  useFrame(({ camera, size: { width, height } }) => {
    const last = lastFit.current;
    const jump = last.nonce !== fitViewNonce;
    const resizeRig = motionReach && !last.manual && (last.width !== width || last.height !== height || last.fixtures !== fixtures);
    if (!jump && !resizeRig && last.trigger === fitTrigger) return;
    const controls = controlsRef.current;
    if (!controls || !(camera instanceof THREE.PerspectiveCamera) || !width || !height) return;
    lastFit.current = { nonce: fitViewNonce, trigger: fitTrigger, width, height, fixtures, manual: false };
    const focus = jump || resizeRig || preset === 'top' ? location : null;
    const bounds = getCircuitBounds2D(circuit.instances, library);
    const pad = 22;
    const sideView = !focus && motionReach > 0 && preset === 'fit';
    const cx = focus?.x ?? (bounds.minX + bounds.maxX) / 2;
    const cy = focus?.z ?? (sideView ? motionReach * 0.3 : 3);
    const cz = focus?.y ?? (bounds.minY + bounds.maxY) / 2;
    const spanX = Math.max(85, bounds.maxX - bounds.minX + pad * 2);
    const spanZ = Math.max(70, bounds.maxY - bounds.minY + pad * 2);

    const aspect = width / height;
    // Frame the rig's reach rather than its current pose. A low viewing angle
    // keeps the hinge faces visible as the links rise off the workbench.
    const radius = focus ? focus.span / (2 * Math.min(1, aspect))
      : motionReach ? Math.max(((fixtures ? spanX : bounds.maxX - bounds.minX) + 12) / aspect,
        sideView ? motionReach + (bounds.maxY - bounds.minY) * 0.36 : spanZ) / 2
      : Math.hypot(spanX, spanZ) * 0.54;
    const fovRad = THREE.MathUtils.degToRad(camera.fov);
    const distance = (radius / Math.tan(fovRad / 2)) * 1.04;
    const dist = Math.max(95, motionReach ? distance : Math.min(360, distance));
    controls.maxDistance = motionReach ? Math.max(1100, dist * 1.4) : 460;
    camera.far = Math.max(1500, controls.maxDistance * 1.5);

    if (preset === 'top') {
      camera.position.set(cx, cy - 3 + dist * 1.08, cz + 4);
    } else if (sideView) {
      camera.position.set(cx + dist * 0.12, cy + dist * 0.36, cz + dist * 0.93);
    } else {
      camera.position.set(cx + dist * 0.14, cy - 3 + dist * 0.76, cz + dist * 0.8);
    }
    camera.lookAt(cx, cy, cz);
    camera.updateProjectionMatrix();

    controls.target.set(cx, cy, cz);
    controls.update();
  });

  return issue && location && (
    <Html portal={portal} center position={[location.x, location.z, location.y]} style={{ pointerEvents: 'none' }}>
      <IssueMarker data-check-target={issue.code} className={`check-${issue.severity}`} size={36} />
    </Html>
  );
}

function Scene3D({
  fitTrigger,
  preset,
  onOpenContextMenu,
  onCloseContextMenu,
  onCursorChange,
}: {
  fitTrigger: number;
  preset: CameraPreset;
  onOpenContextMenu: (menu: PartContextMenuState) => void;
  onCloseContextMenu: () => void;
  onCursorChange: (cursor: '' | 'grab' | 'grabbing') => void;
}) {
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const theme = useCircuitStore((s) => s.theme);
  const selectedWireIds = useCircuitStore((s) => s.selectedWireIds);
  const selectedWires = useMemo(() => new Set(selectedWireIds), [selectedWireIds]);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationPaused = useCircuitStore((s) => s.simulationPaused);
  const simulationActive = simulationRunning || simulationPaused;
  const simulationResult = useCircuitStore((s) => s.simulationResult);
  const selectInstance = useCircuitStore((s) => s.selectInstance);
  const selectWire = useCircuitStore((s) => s.selectWire);
  const moveInstance = useCircuitStore((s) => s.moveInstance);
  const beginTransaction = useCircuitStore((s) => s.beginTransaction);
  const commitTransaction = useCircuitStore((s) => s.commitTransaction);
  const reconnectWireEnd = useCircuitStore((s) => s.reconnectWireEnd);
  const setStatus = useCircuitStore((s) => s.setStatus);

  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [wireDrag, setWireDrag] = useState<WireEndDrag3D | null>(null);
  const wireDragRef = useRef<WireEndDrag3D | null>(null);
  const [hoveredWireCount, setHoveredWireCount] = useState(0);
  const dragOffsetRef = useRef<{ dx: number; dz: number }>({ dx: 0, dz: 0 });
  const entityClickedRef = useRef(false);

  const markEntityPointerDown = useCallback(() => {
    entityClickedRef.current = true;
    onCloseContextMenu();
  }, [onCloseContextMenu]);

  const routedWires = useMemo(
    () => routeCircuitWires(circuit.instances, circuit.wires, library),
    [circuit.instances, circuit.wires, library]
  );
  const motionReach = useMemo(() => circuit.instances.reduce((reach, instance) => {
    const def = library[instance.componentId];
    if (!def?.model3D.servoRig) return reach;
    const { width, height, depth } = def.dimensions;
    return Math.max(reach, instance.position.z + Math.max(width, height, depth));
  }, 0), [circuit.instances, library]);
  const jumperHeight = circuit.instances.reduce((height, instance) => {
    const def = library[instance.componentId];
    return def?.model3D.builtinType === 'breadboard'
      ? Math.max(height, instance.position.z + def.dimensions.height + 2) : height;
  }, 2.2);

  // Sync canvas cursor for wire hover (grab) and active wire drag (grabbing)
  useEffect(() => {
    if (wireDrag?.active) {
      onCursorChange('grabbing');
    } else if (hoveredWireCount > 0) {
      onCursorChange('grab');
    } else {
      onCursorChange('');
    }
    return () => {
      onCursorChange('');
    };
  }, [onCursorChange, wireDrag?.active, hoveredWireCount]);

  const handleWireHoverChange = useCallback((hovered: boolean) => {
    setHoveredWireCount((c) => Math.max(0, c + (hovered ? 1 : -1)));
  }, []);

  const findSnapCandidate3D = useCallback(
    (
      wireId: string,
      end: 'from' | 'to',
      point: Vec3
    ): {
      snapTarget: { pinRef: PinRef; pos: Vec3 } | null;
      blockedTarget: { pinRef: PinRef; pos: Vec3; message: string } | null;
    } => {
      let bestValid: { pinRef: PinRef; pos: Vec3; dist: number } | null = null;
      let bestBlocked: {
        pinRef: PinRef;
        pos: Vec3;
        dist: number;
        message: string;
      } | null = null;

      for (const inst of circuit.instances) {
        const def = library[inst.componentId];
        if (!def) continue;
        for (const pin of def.pins) {
          const pos = getPinWorld3D(inst, pin);
          // Compare primarily in ground plane (x, z) so ground-plane raycast snaps cleanly to elevated pins
          const dist = Math.hypot(pos.x - point.x, pos.z - point.z);
          if (dist > WIRE_SNAP_THRESHOLD_3D) continue;
          const pinRef: PinRef = { instanceId: inst.id, pinId: pin.id };
          const check = validateReconnectWireEnd(wireId, end, pinRef, circuit, library);
          if (check.ok) {
            if (!bestValid || dist < bestValid.dist) {
              bestValid = { pinRef, pos, dist };
            }
          } else {
            if (!bestBlocked || dist < bestBlocked.dist) {
              bestBlocked = { pinRef, pos, dist, message: check.message };
            }
          }
        }
      }

      if (bestValid) {
        return {
          snapTarget: { pinRef: bestValid.pinRef, pos: bestValid.pos },
          blockedTarget: null,
        };
      }
      if (bestBlocked) {
        return {
          snapTarget: null,
          blockedTarget: {
            pinRef: bestBlocked.pinRef,
            pos: bestBlocked.pos,
            message: bestBlocked.message,
          },
        };
      }
      return { snapTarget: null, blockedTarget: null };
    },
    [circuit, library]
  );

  const finishWireDrag = useCallback(() => {
    const wd = wireDragRef.current;
    if (!wd) return;
    if (wd.active) {
      if (wd.snapTarget && !samePinRef(wd.snapTarget.pinRef, wd.originalPin)) {
        reconnectWireEnd(wd.wireId, wd.end, wd.snapTarget.pinRef);
      } else if (
        wd.blockedTarget &&
        !samePinRef(wd.blockedTarget.pinRef, wd.originalPin)
      ) {
        setStatus({ type: 'warning', text: wd.blockedTarget.message });
      }
    }
    wireDragRef.current = null;
    setWireDrag(null);
  }, [reconnectWireEnd, setStatus]);

  useEffect(() => {
    if (!draggingId && !wireDrag) return;
    function onWindowPointerUp() {
      if (draggingId) {
        commitTransaction();
        setDraggingId(null);
      }
      if (wireDragRef.current) {
        finishWireDrag();
      }
    }
    window.addEventListener('pointerup', onWindowPointerUp);
    return () => window.removeEventListener('pointerup', onWindowPointerUp);
  }, [draggingId, wireDrag, commitTransaction, finishWireDrag]);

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

  function handleStartWireDrag(
    wireId: string,
    hitPoint: THREE.Vector3,
    clientX: number,
    clientY: number
  ) {
    const wire = circuit.wires.find((w) => w.id === wireId);
    if (!wire) return;
    const fromInst = circuit.instances.find((i) => i.id === wire.from.instanceId);
    const toInst = circuit.instances.find((i) => i.id === wire.to.instanceId);
    const fromPin = fromInst
      ? findPin(library[fromInst.componentId], wire.from.pinId)
      : undefined;
    const toPin = toInst
      ? findPin(library[toInst.componentId], wire.to.pinId)
      : undefined;
    if (!fromInst || !toInst || !fromPin || !toPin) return;

    const fromWorld = getPinWorld3D(fromInst, fromPin);
    const toWorld = getPinWorld3D(toInst, toPin);
    const dFrom = Math.hypot(
      hitPoint.x - fromWorld.x,
      hitPoint.y - fromWorld.y,
      hitPoint.z - fromWorld.z
    );
    const dTo = Math.hypot(
      hitPoint.x - toWorld.x,
      hitPoint.y - toWorld.y,
      hitPoint.z - toWorld.z
    );

    const end: 'from' | 'to' = dFrom <= dTo ? 'from' : 'to';
    const fixedPos = end === 'from' ? toWorld : fromWorld;
    const originalPin = end === 'from' ? wire.from : wire.to;

    const nextDrag: WireEndDrag3D = {
      wireId: wire.id,
      end,
      fixedPos,
      originalPin,
      color: wire.color,
      startClient: { x: clientX, y: clientY },
      currentPoint: { x: hitPoint.x, y: Math.max(2, hitPoint.y), z: hitPoint.z },
      active: false,
      snapTarget: null,
      blockedTarget: null,
    };
    wireDragRef.current = nextDrag;
    setWireDrag(nextDrag);
  }

  const isLight = theme === 'light';
  const bgHex = isLight ? '#eff0f2' : '#1b1d20';
  const floorHex = isLight ? '#e8eaed' : '#1e2024';
  const cellHex = isLight ? '#d4d7dd' : '#272a30';
  const sectionHex = isLight ? '#b4b9c2' : '#343840';

  return (
    <>
      <color attach="background" args={[bgHex]} />

      {/* Neutral CAD studio lighting */}
      <hemisphereLight
        args={[isLight ? '#ffffff' : '#e5e7eb', isLight ? '#d4d4d8' : '#18181b', isLight ? 1.1 : 0.92]}
      />
      <directionalLight
        position={[70, 130, 80]}
        intensity={isLight ? 1.3 : 1.35}
        color="#ffffff"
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
        position={[-80, 70, -70]}
        intensity={isLight ? 0.45 : 0.52}
        color="#e4e4e7"
      />

      <CameraAutoFitter
        controlsRef={controlsRef}
        fitTrigger={fitTrigger}
        preset={preset}
        motionReach={motionReach}
      />

      <OrbitControls
        ref={controlsRef}
        makeDefault
        enabled={draggingId === null && wireDrag === null}
        enableDamping
        dampingFactor={0.08}
        maxPolarAngle={Math.PI / 2 - 0.04}
        minDistance={25}
      />

      {/* Workbench Ground Plane for shadows, raycast dragging, and empty-space deselection */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.05, 0]}
        receiveShadow
        onPointerDown={() => {
          entityClickedRef.current = false;
          onCloseContextMenu();
        }}
        onPointerMove={(e) => {
          if (draggingId) {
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
            return;
          }
          if (wireDragRef.current) {
            e.stopPropagation();
            const wd = wireDragRef.current;
            const movedPx = Math.hypot(
              e.nativeEvent.clientX - wd.startClient.x,
              e.nativeEvent.clientY - wd.startClient.y
            );
            const isActive = wd.active || movedPx >= WIRE_DRAG_START_PX_3D;
            if (!isActive) return;

            const pt: Vec3 = { x: e.point.x, y: 2.5, z: e.point.z };
            const { snapTarget, blockedTarget } = findSnapCandidate3D(
              wd.wireId,
              wd.end,
              pt
            );
            const updated: WireEndDrag3D = {
              ...wd,
              active: true,
              currentPoint: pt,
              snapTarget,
              blockedTarget,
            };
            wireDragRef.current = updated;
            setWireDrag(updated);
          }
        }}
        onPointerUp={() => {
          if (draggingId) {
            commitTransaction();
            setDraggingId(null);
          }
          if (wireDragRef.current) {
            finishWireDrag();
          }
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (entityClickedRef.current) {
            entityClickedRef.current = false;
            return;
          }
          if (e.delta > 4) return;
          selectInstance(null);
        }}
      >
        <planeGeometry args={[1200, 1200]} />
        <meshStandardMaterial color={floorHex} roughness={0.94} metalness={0.02} />
      </mesh>

      <Grid
        position={[0, 0.01, 0]}
        args={[400, 400]}
        cellSize={5}
        cellThickness={0.45}
        cellColor={cellHex}
        sectionSize={25}
        sectionThickness={0.85}
        sectionColor={sectionHex}
        fadeDistance={360}
        infiniteGrid
      />

      {/* Components */}
      {circuit.instances.map((inst) => (
        <Instance3D
          key={inst.id}
          instance={inst}
          isLight={isLight}
          onEntityPointerDown={markEntityPointerDown}
          onStartDrag={handleStartDrag}
          onOpenContextMenu={onOpenContextMenu}
        />
      ))}

      {/* Routed 3D jumper wires */}
      {circuit.wires.map((wire, idx) => {
        const fromInst = circuit.instances.find((i) => i.id === wire.from.instanceId);
        const toInst = circuit.instances.find((i) => i.id === wire.to.instanceId);
        if (!fromInst || !toInst) return null;
        const fromPin = findPin(library[fromInst.componentId], wire.from.pinId);
        const toPin = findPin(library[toInst.componentId], wire.to.pinId);
        if (!fromPin || !toPin) return null;

        const wireSim = simulationActive ? simulationResult?.wires[wire.id] : undefined;
        const isBeingDragged = Boolean(wireDrag?.active && wireDrag.wireId === wire.id);

        return (
          <Wire3D
            key={wire.id}
            wireId={wire.id}
            wireLabel={getWireDisplayLabel(wire, idx)}
            from={getPinWorld3D(fromInst, fromPin)}
            to={getPinWorld3D(toInst, toPin)}
            routedPoints2D={routedWires[wire.id]?.points}
            laneY={jumperHeight + (idx % 5) * 0.6}
            color={wire.color}
            isLight={isLight}
            selected={selectedWires.has(wire.id)}
            energized={Boolean(wireSim?.energized)}
            dimmed={isBeingDragged}
            onEntityPointerDown={markEntityPointerDown}
            onSelect={(toggle) => selectWire(wire.id, toggle)}
            onWireHoverChange={handleWireHoverChange}
            onStartWireDrag={handleStartWireDrag}
          />
        );
      })}

      {/* Active 3D wire-end drag preview */}
      {wireDrag?.active && <WireDragPreview3D drag={wireDrag} />}
    </>
  );
}

export function Editor3D() {
  const [fitTrigger, setFitTrigger] = useState(0);
  const [preset, setPreset] = useState<CameraPreset>('fit');
  const [contextMenu, setContextMenu] = useState<PartContextMenuState | null>(null);
  const [canvasCursor, setCanvasCursor] = useState<'' | 'grab' | 'grabbing'>('');
  const closeContextMenu = useCallback(() => setContextMenu(null), []);

  return (
    <div className="editor-pane">
      <div className="pane-header">
        <div className="pane-header-left">
          <span className="pane-badge">3D</span>
          <span className="pane-title">Viewport</span>
        </div>
        <div className="pane-controls">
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
      <div
        className="editor-3d-canvas"
        style={canvasCursor ? { cursor: canvasCursor } : undefined}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Canvas
          shadows="percentage"
          dpr={[1, 2]}
          camera={{ position: [15, 110, 120], fov: 40, near: 1, far: 1500 }}
        >
          <Scene3D
            fitTrigger={fitTrigger}
            preset={preset}
            onOpenContextMenu={setContextMenu}
            onCloseContextMenu={closeContextMenu}
            onCursorChange={setCanvasCursor}
          />
        </Canvas>
      </div>
      {contextMenu && (
        <PartContextMenu menu={contextMenu} onClose={closeContextMenu} />
      )}
    </div>
  );
}
