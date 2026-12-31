import { useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react';
import { useCircuitStore } from '../store/useCircuitStore';
import type { PinType, Vec2 } from '../types/circuit';
import { findPin, getPinWorld2D } from '../utils/geometry';

const PIN_COLORS: Record<PinType, string> = {
  power: '#ef4444',
  ground: '#94a3b8',
  digital: '#38bdf8',
  analog: '#a855f7',
  pwm: '#10b981',
  communication: '#f59e0b',
  passive: '#facc15',
};

function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function Editor2D() {
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const selectedInstanceId = useCircuitStore((s) => s.selectedInstanceId);
  const selectedWireId = useCircuitStore((s) => s.selectedWireId);
  const pendingWireStart = useCircuitStore((s) => s.pendingWireStart);
  const wireColor = useCircuitStore((s) => s.wireColor);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationResult = useCircuitStore((s) => s.simulationResult);

  const selectInstance = useCircuitStore((s) => s.selectInstance);
  const selectWire = useCircuitStore((s) => s.selectWire);
  const moveInstance = useCircuitStore((s) => s.moveInstance);
  const toggleSwitch = useCircuitStore((s) => s.toggleSwitch);
  const beginTransaction = useCircuitStore((s) => s.beginTransaction);
  const commitTransaction = useCircuitStore((s) => s.commitTransaction);
  const handlePinClick = useCircuitStore((s) => s.handlePinClick);
  const cancelPendingWire = useCircuitStore((s) => s.cancelPendingWire);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const [viewBox, setViewBox] = useState({ x: -110, y: -75, w: 220, h: 150 });
  const [mouseWorld, setMouseWorld] = useState<Vec2>({ x: 0, y: 0 });
  const [hoveredPin, setHoveredPin] = useState<{
    label: string;
    x: number;
    y: number;
  } | null>(null);

  const dragStateRef = useRef<
    | { mode: 'none' }
    | { mode: 'pan'; startClient: Vec2; startViewBox: { x: number; y: number; w: number; h: number } }
    | { mode: 'instance'; instanceId: string; offset: Vec2 }
  >({ mode: 'none' });

  const symbolUris = useMemo(() => {
    const map: Record<string, string> = {};
    for (const def of Object.values(library)) {
      if (def.symbol2D.svgContent) {
        map[def.id] = svgToDataUri(def.symbol2D.svgContent);
      }
    }
    return map;
  }, [library]);

  function clientToWorld(clientX: number, clientY: number): Vec2 {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const nx = (clientX - rect.left) / Math.max(1, rect.width);
    const ny = (clientY - rect.top) / Math.max(1, rect.height);
    return {
      x: viewBox.x + nx * viewBox.w,
      y: viewBox.y + ny * viewBox.h,
    };
  }

  function onWheel(e: ReactWheelEvent<SVGSVGElement>) {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.12 : 0.89;
    const world = clientToWorld(e.clientX, e.clientY);
    const nextW = Math.max(40, Math.min(800, viewBox.w * factor));
    const nextH = Math.max(30, Math.min(600, viewBox.h * factor));
    const rx = (world.x - viewBox.x) / viewBox.w;
    const ry = (world.y - viewBox.y) / viewBox.h;
    setViewBox({
      x: world.x - rx * nextW,
      y: world.y - ry * nextH,
      w: nextW,
      h: nextH,
    });
  }

  function onCanvasPointerDown(e: ReactPointerEvent<SVGSVGElement>) {
    if (e.button !== 0 && e.button !== 1) return;
    if (pendingWireStart) {
      cancelPendingWire();
      return;
    }
    selectInstance(null);
    selectWire(null);
    dragStateRef.current = {
      mode: 'pan',
      startClient: { x: e.clientX, y: e.clientY },
      startViewBox: { ...viewBox },
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onCanvasPointerMove(e: ReactPointerEvent<SVGSVGElement>) {
    const world = clientToWorld(e.clientX, e.clientY);
    setMouseWorld(world);

    const drag = dragStateRef.current;
    if (drag.mode === 'pan') {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const dx = ((e.clientX - drag.startClient.x) / Math.max(1, rect.width)) * drag.startViewBox.w;
      const dy = ((e.clientY - drag.startClient.y) / Math.max(1, rect.height)) * drag.startViewBox.h;
      setViewBox({
        ...drag.startViewBox,
        x: drag.startViewBox.x - dx,
        y: drag.startViewBox.y - dy,
      });
    } else if (drag.mode === 'instance') {
      moveInstance(
        drag.instanceId,
        {
          x: world.x - drag.offset.x,
          y: world.y - drag.offset.y,
        },
        true,
        false
      );
    }
  }

  function onCanvasPointerUp(e: ReactPointerEvent<SVGSVGElement>) {
    if (dragStateRef.current.mode === 'instance') {
      commitTransaction();
    }
    dragStateRef.current = { mode: 'none' };
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }

  function onInstancePointerDown(
    e: ReactPointerEvent<SVGGElement>,
    instanceId: string,
    instX: number,
    instY: number
  ) {
    e.stopPropagation();
    if (e.button !== 0) return;
    selectInstance(instanceId);
    beginTransaction();
    const world = clientToWorld(e.clientX, e.clientY);
    dragStateRef.current = {
      mode: 'instance',
      instanceId,
      offset: { x: world.x - instX, y: world.y - instY },
    };
    try {
      svgRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events without an active pointer ID cannot be captured
    }
  }

  const pendingStartWorld = useMemo(() => {
    if (!pendingWireStart) return null;
    const inst = circuit.instances.find((i) => i.id === pendingWireStart.instanceId);
    if (!inst) return null;
    const def = library[inst.componentId];
    const pin = findPin(def, pendingWireStart.pinId);
    if (!pin) return null;
    return getPinWorld2D(inst, pin);
  }, [pendingWireStart, circuit.instances, library]);

  return (
    <div className="editor-pane">
      <div className="pane-header">
        <span className="pane-title">2D Schematic View</span>
        <span className="pane-hint">
          Drag parts to move · Click any two pins to wire · Scroll to zoom
        </span>
      </div>
      <svg
        ref={svgRef}
        className="editor-2d-svg"
        viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
        onWheel={onWheel}
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onCanvasPointerMove}
        onPointerUp={onCanvasPointerUp}
      >
        <defs>
          <pattern id="grid-minor" width="5" height="5" patternUnits="userSpaceOnUse">
            <path d="M 5 0 L 0 0 0 5" fill="none" stroke="#1e293b" strokeWidth="0.25" />
          </pattern>
          <pattern id="grid-major" width="25" height="25" patternUnits="userSpaceOnUse">
            <rect width="25" height="25" fill="url(#grid-minor)" />
            <path d="M 25 0 L 0 0 0 25" fill="none" stroke="#334155" strokeWidth="0.45" />
          </pattern>
        </defs>

        {/* Infinite-style grid background */}
        <rect x="-2000" y="-2000" width="4000" height="4000" fill="url(#grid-major)" />

        {/* Origin axes */}
        <line x1="-1000" y1="0" x2="1000" y2="0" stroke="#334155" strokeWidth="0.4" strokeDasharray="2 2" />
        <line x1="0" y1="-1000" x2="0" y2="1000" stroke="#334155" strokeWidth="0.4" strokeDasharray="2 2" />

        {/* Wires */}
        {circuit.wires.map((wire) => {
          const fromInst = circuit.instances.find((i) => i.id === wire.from.instanceId);
          const toInst = circuit.instances.find((i) => i.id === wire.to.instanceId);
          if (!fromInst || !toInst) return null;
          const fromPin = findPin(library[fromInst.componentId], wire.from.pinId);
          const toPin = findPin(library[toInst.componentId], wire.to.pinId);
          if (!fromPin || !toPin) return null;

          const p1 = getPinWorld2D(fromInst, fromPin);
          const p2 = getPinWorld2D(toInst, toPin);
          const midX = (p1.x + p2.x) / 2;
          const d = `M ${p1.x} ${p1.y} L ${midX} ${p1.y} L ${midX} ${p2.y} L ${p2.x} ${p2.y}`;
          const isSelected = selectedWireId === wire.id;
          const wireSim = simulationRunning ? simulationResult?.wires[wire.id] : undefined;

          return (
            <g
              key={wire.id}
              className="wire-2d"
              onPointerDown={(e) => {
                e.stopPropagation();
                selectWire(wire.id);
              }}
            >
              {/* Invisible wide hit target */}
              <path d={d} fill="none" stroke="transparent" strokeWidth="5" />
              {wireSim?.energized && (
                <path
                  d={d}
                  fill="none"
                  stroke="#fbbf24"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={0.32}
                />
              )}
              {isSelected && (
                <path
                  d={d}
                  fill="none"
                  stroke="#f8fafc"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={0.7}
                />
              )}
              <path
                d={d}
                fill="none"
                stroke={wire.color}
                strokeWidth={isSelected ? '1.6' : '1.15'}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          );
        })}

        {/* Pending wire rubber-band preview */}
        {pendingStartWorld && (
          <path
            d={`M ${pendingStartWorld.x} ${pendingStartWorld.y} L ${(pendingStartWorld.x + mouseWorld.x) / 2} ${pendingStartWorld.y} L ${(pendingStartWorld.x + mouseWorld.x) / 2} ${mouseWorld.y} L ${mouseWorld.x} ${mouseWorld.y}`}
            fill="none"
            stroke={wireColor}
            strokeWidth="1.2"
            strokeDasharray="2.5 1.5"
            pointerEvents="none"
          />
        )}

        {/* Component Instances */}
        {circuit.instances.map((inst) => {
          const def = library[inst.componentId];
          if (!def) return null;
          const isSelected = selectedInstanceId === inst.id;
          const w = def.dimensions.width;
          const h = def.dimensions.depth;
          const uri = symbolUris[def.id];
          const sim = simulationRunning ? simulationResult?.components[inst.id] : undefined;
          const isSwitch =
            def.model3D.builtinType === 'switch' || def.id === 'builtin-switch';
          const switchClosed = inst.properties?.closed ?? false;
          const isLed = def.model3D.builtinType === 'led' || def.id === 'builtin-led';
          const isMotor =
            def.model3D.builtinType === 'dc-motor' || def.id === 'builtin-dc-motor';

          return (
            <g
              key={inst.id}
              transform={`translate(${inst.position.x}, ${inst.position.y}) rotate(${inst.rotationDeg})`}
              onPointerDown={(e) =>
                onInstancePointerDown(e, inst.id, inst.position.x, inst.position.y)
              }
              onDoubleClick={(e) => {
                if (!isSwitch) return;
                e.stopPropagation();
                toggleSwitch(inst.id);
              }}
              style={{ cursor: 'grab' }}
            >
              {/* Limit exceeded warning halo */}
              {sim?.limitExceeded && (
                <rect
                  x={-w / 2 - 2.6}
                  y={-h / 2 - 2.6}
                  width={w + 5.2}
                  height={h + 5.2}
                  rx="3"
                  fill="none"
                  stroke="#ef4444"
                  strokeWidth="1.4"
                />
              )}

              {/* Selection halo */}
              {isSelected && (
                <rect
                  x={-w / 2 - 2}
                  y={-h / 2 - 2}
                  width={w + 4}
                  height={h + 4}
                  rx="2.5"
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="1.2"
                  strokeDasharray="3 1.5"
                />
              )}

              {/* 2D Symbol */}
              {uri ? (
                <image
                  href={uri}
                  x={-w / 2}
                  y={-h / 2}
                  width={w}
                  height={h}
                  preserveAspectRatio="none"
                />
              ) : (
                <rect
                  x={-w / 2}
                  y={-h / 2}
                  width={w}
                  height={h}
                  rx="2"
                  fill="#1e293b"
                  stroke="#64748b"
                  strokeWidth="0.8"
                />
              )}

              {/* Dynamic 2D Switch lever overlay */}
              {isSwitch && (
                <line
                  x1={-8}
                  y1={0}
                  x2={switchClosed ? 8 : 6}
                  y2={switchClosed ? 0 : -5.5}
                  stroke={switchClosed ? '#10b981' : '#f59e0b'}
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  pointerEvents="none"
                />
              )}

              {/* Dynamic 2D LED glow overlay */}
              {isLed && sim?.ledLit && (
                <g pointerEvents="none">
                  <circle
                    cx="0"
                    cy="0"
                    r={6.5 + (sim.ledBrightness ?? 0.5) * 4.5}
                    fill="#ef4444"
                    fillOpacity={0.22 + (sim.ledBrightness ?? 0.5) * 0.35}
                  />
                  <circle
                    cx="0"
                    cy="0"
                    r="4.2"
                    fill="#fca5a5"
                    fillOpacity={0.55 + (sim.ledBrightness ?? 0.5) * 0.4}
                  />
                </g>
              )}

              {/* Dynamic 2D DC Motor spinning rotor overlay */}
              {isMotor && sim && (sim.motorRpm ?? 0) !== 0 && (
                <g pointerEvents="none">
                  <g>
                    <line x1="-8" y1="0" x2="8" y2="0" stroke="#38bdf8" strokeWidth="1.4" strokeLinecap="round" />
                    <line x1="0" y1="-8" x2="0" y2="8" stroke="#38bdf8" strokeWidth="1.4" strokeLinecap="round" />
                    <animateTransform
                      attributeName="transform"
                      type="rotate"
                      from={sim.motorRpm! > 0 ? '0 0 0' : '360 0 0'}
                      to={sim.motorRpm! > 0 ? '360 0 0' : '0 0 0'}
                      dur={`${Math.max(0.2, 2400 / Math.max(200, Math.abs(sim.motorRpm!)))}s`}
                      repeatCount="indefinite"
                    />
                  </g>
                </g>
              )}

              {/* Instance label */}
              <text
                x={0}
                y={-h / 2 - 3.2}
                textAnchor="middle"
                fontSize="4.2"
                fontWeight="600"
                fill={isSelected ? '#38bdf8' : '#cbd5e1'}
                pointerEvents="none"
              >
                {inst.label}
              </text>

              {/* Simulation readout badge under component */}
              {sim && (
                <g transform={`translate(0, ${h / 2 + 5.2})`} pointerEvents="none">
                  <rect
                    x={-Math.max(14, sim.statusText.length * 1.4)}
                    y={-3.6}
                    width={Math.max(28, sim.statusText.length * 2.8)}
                    height={5.2}
                    rx="1.4"
                    fill={
                      sim.limitExceeded
                        ? '#7f1d1d'
                        : !sim.simulated
                          ? '#334155'
                          : '#0f172a'
                    }
                    stroke={
                      sim.limitExceeded
                        ? '#ef4444'
                        : !sim.simulated
                          ? '#94a3b8'
                          : '#38bdf8'
                    }
                    strokeWidth="0.35"
                  />
                  <text
                    x={0}
                    y={0}
                    textAnchor="middle"
                    fontSize="2.9"
                    fontFamily="monospace"
                    fill={sim.limitExceeded ? '#fecaca' : '#e2e8f0'}
                  >
                    {sim.statusText}
                  </text>
                </g>
              )}

              {/* Interactive Pins */}
              {def.pins.map((pin) => {
                const isPendingStart =
                  pendingWireStart?.instanceId === inst.id &&
                  pendingWireStart?.pinId === pin.id;
                const worldPin = getPinWorld2D(inst, pin);
                return (
                  <g
                    key={pin.id}
                    transform={`translate(${pin.position2D.x}, ${pin.position2D.y})`}
                    style={{ cursor: 'crosshair' }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      handlePinClick({ instanceId: inst.id, pinId: pin.id });
                    }}
                    onPointerEnter={() =>
                      setHoveredPin({
                        label: `${inst.label}.${pin.name} (${pin.type})`,
                        x: worldPin.x,
                        y: worldPin.y - 4.5,
                      })
                    }
                    onPointerLeave={() => setHoveredPin(null)}
                  >
                    <circle r="3.4" fill="transparent" />
                    <circle
                      r={isPendingStart ? '2.1' : '1.45'}
                      fill={PIN_COLORS[pin.type] ?? '#facc15'}
                      stroke={isPendingStart ? '#ffffff' : '#0f172a'}
                      strokeWidth={isPendingStart ? '0.8' : '0.45'}
                    />
                  </g>
                );
              })}
            </g>
          );
        })}

        {/* Pin Tooltip */}
        {hoveredPin && (
          <g transform={`translate(${hoveredPin.x}, ${hoveredPin.y})`} pointerEvents="none">
            <rect
              x={-hoveredPin.label.length * 1.45}
              y={-5.2}
              width={hoveredPin.label.length * 2.9}
              height={6}
              rx="1.2"
              fill="#0f172a"
              stroke="#38bdf8"
              strokeWidth="0.35"
            />
            <text
              x={0}
              y={-1.1}
              textAnchor="middle"
              fontSize="3.4"
              fill="#f8fafc"
              fontFamily="monospace"
            >
              {hoveredPin.label}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}
