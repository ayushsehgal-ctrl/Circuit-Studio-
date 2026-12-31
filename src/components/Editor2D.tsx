import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react';
import { useCircuitStore } from '../store/useCircuitStore';
import type { PinType, Vec2 } from '../types/circuit';
import { findPin, getPinWorld2D } from '../utils/geometry';
import { getCircuitBounds2D, routeCircuitWires } from '../utils/wireRouting';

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
  '3v3',
  'a0',
]);

function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function Editor2D() {
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const theme = useCircuitStore((s) => s.theme);
  const selectedInstanceId = useCircuitStore((s) => s.selectedInstanceId);
  const selectedWireId = useCircuitStore((s) => s.selectedWireId);
  const pendingWireStart = useCircuitStore((s) => s.pendingWireStart);
  const wireColor = useCircuitStore((s) => s.wireColor);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationPaused = useCircuitStore((s) => s.simulationPaused);
  const simulationActive = simulationRunning || simulationPaused;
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
  const [viewBox, setViewBox] = useState({ x: -105, y: -72, w: 205, h: 145 });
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

  // Compute obstacle-avoiding orthogonal wire paths with exact pin endpoints
  const routedWires = useMemo(
    () => routeCircuitWires(circuit.instances, circuit.wires, library),
    [circuit.instances, circuit.wires, library]
  );

  // Track connected wire count per pin so multi-wire junctions show a clean solder dot
  const pinWireCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const w of circuit.wires) {
      const k1 = `${w.from.instanceId}:${w.from.pinId}`;
      const k2 = `${w.to.instanceId}:${w.to.pinId}`;
      counts.set(k1, (counts.get(k1) ?? 0) + 1);
      counts.set(k2, (counts.get(k2) ?? 0) + 1);
    }
    return counts;
  }, [circuit.wires]);

  const fitViewToCircuit = useCallback(() => {
    const bounds = getCircuitBounds2D(circuit.instances, library, routedWires);
    const padX = 14;
    const padY = 14;
    const bw = Math.max(80, bounds.maxX - bounds.minX + padX * 2);
    const bh = Math.max(60, bounds.maxY - bounds.minY + padY * 2);
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;

    const svg = svgRef.current;
    const aspect =
      svg && svg.clientHeight > 0 ? svg.clientWidth / svg.clientHeight : 1.35;

    let vw = bw;
    let vh = bh;
    if (vw / vh > aspect) {
      vh = vw / aspect;
    } else {
      vw = vh * aspect;
    }

    setViewBox({
      x: cx - vw / 2,
      y: cy - vh / 2,
      w: vw,
      h: vh,
    });
  }, [circuit.instances, library, routedWires]);

  // Fit on initial mount and when instance set changes significantly (e.g. loading a project)
  const circuitSignature = useMemo(
    () => circuit.instances.map((i) => i.id).join(','),
    [circuit.instances]
  );
  const lastFittedSigRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastFittedSigRef.current === circuitSignature) return;
    lastFittedSigRef.current = circuitSignature;
    const id = window.requestAnimationFrame(() => {
      fitViewToCircuit();
    });
    return () => window.cancelAnimationFrame(id);
  }, [circuitSignature, fitViewToCircuit]);

  function zoomBy(factor: number) {
    setViewBox((vb) => {
      const nextW = Math.max(40, Math.min(800, vb.w * factor));
      const nextH = Math.max(30, Math.min(600, vb.h * factor));
      const cx = vb.x + vb.w / 2;
      const cy = vb.y + vb.h / 2;
      return {
        x: cx - nextW / 2,
        y: cy - nextH / 2,
        w: nextW,
        h: nextH,
      };
    });
  }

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

  const isLight = theme === 'light';
  const canvasBg = isLight ? '#f8fafc' : '#0a0f1c';
  const gridMinor = isLight ? '#e2e8f0' : '#162033';
  const gridMajor = isLight ? '#cbd5e1' : '#23324a';
  const axisColor = isLight ? '#94a3b8' : '#334155';
  const labelColor = isLight ? '#0f172a' : '#e2e8f0';
  const labelSelectedColor = isLight ? '#0284c7' : '#38bdf8';
  const pinStroke = isLight ? '#ffffff' : '#090d16';

  return (
    <div className="editor-pane">
      <div className="pane-header">
        <div className="pane-header-left">
          <span className="pane-badge badge-2d">2D</span>
          <span className="pane-title">Schematic</span>
        </div>
        <div className="pane-controls">
          <button
            className="pane-tool-btn"
            onClick={() => zoomBy(0.85)}
            title="Zoom in"
            aria-label="Zoom in 2D"
          >
            +
          </button>
          <button
            className="pane-tool-btn"
            onClick={() => zoomBy(1.18)}
            title="Zoom out"
            aria-label="Zoom out 2D"
          >
            −
          </button>
          <button
            className="pane-tool-btn"
            onClick={fitViewToCircuit}
            title="Fit circuit to 2D view"
          >
            Fit
          </button>
        </div>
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
            <path d="M 5 0 L 0 0 0 5" fill="none" stroke={gridMinor} strokeWidth="0.24" />
          </pattern>
          <pattern id="grid-major" width="25" height="25" patternUnits="userSpaceOnUse">
            <rect width="25" height="25" fill="url(#grid-minor)" />
            <path d="M 25 0 L 0 0 0 25" fill="none" stroke={gridMajor} strokeWidth="0.42" />
          </pattern>
        </defs>

        {/* Grid background */}
        <rect x="-2000" y="-2000" width="4000" height="4000" fill={canvasBg} />
        <rect x="-2000" y="-2000" width="4000" height="4000" fill="url(#grid-major)" />

        {/* Subtle origin axes */}
        <line x1="-1000" y1="0" x2="1000" y2="0" stroke={axisColor} strokeWidth="0.32" strokeDasharray="2 3" opacity="0.55" />
        <line x1="0" y1="-1000" x2="0" y2="1000" stroke={axisColor} strokeWidth="0.32" strokeDasharray="2 3" opacity="0.55" />

        {/* Routed Orthogonal Wires (drawn cleanly around components with crossing halos) */}
        {circuit.wires.map((wire) => {
          const routed = routedWires[wire.id];
          if (!routed) return null;

          const d = routed.svgPath;
          const isSelected = selectedWireId === wire.id;
          const wireSim = simulationActive ? simulationResult?.wires[wire.id] : undefined;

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
              <path d={d} fill="none" stroke="transparent" strokeWidth="5.5" />

              {/* Contrasting canvas halo so crossing/adjacent wires stay visually distinct */}
              <path
                d={d}
                fill="none"
                stroke={canvasBg}
                strokeWidth={isSelected ? '3.4' : '2.7'}
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* Live energized glow during simulation */}
              {wireSim?.energized && (
                <path
                  d={d}
                  fill="none"
                  stroke="#fbbf24"
                  strokeWidth="2.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={isLight ? 0.45 : 0.34}
                />
              )}

              {/* Selection highlight */}
              {isSelected && (
                <path
                  d={d}
                  fill="none"
                  stroke={isLight ? '#0284c7' : '#f8fafc'}
                  strokeWidth="2.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={0.85}
                />
              )}

              {/* Primary wire conductor */}
              <path
                d={d}
                fill="none"
                stroke={wire.color}
                strokeWidth={isSelected ? '1.65' : '1.25'}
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
            strokeWidth="1.25"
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
          const sim = simulationActive ? simulationResult?.components[inst.id] : undefined;
          const isArduino =
            def.model3D.builtinType === 'arduino-uno' || def.id === 'builtin-arduino-uno';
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
                  stroke={labelSelectedColor}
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
                    r={5.5 + (sim.ledBrightness ?? 0.5) * 7.5}
                    fill="#ef4444"
                    fillOpacity={0.1 + (sim.ledBrightness ?? 0.5) * 0.58}
                  />
                  <circle
                    cx="0"
                    cy="0"
                    r={3.2 + (sim.ledBrightness ?? 0.5) * 2.0}
                    fill="#fca5a5"
                    fillOpacity={0.2 + (sim.ledBrightness ?? 0.5) * 0.8}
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
                y={-h / 2 - 2.6}
                textAnchor="middle"
                fontSize="4"
                fontWeight="700"
                fill={isSelected ? labelSelectedColor : labelColor}
                pointerEvents="none"
              >
                {inst.label}
              </text>

              {/* Simulation readout badge under component */}
              {sim && (
                <g transform={`translate(0, ${h / 2 + 5.0})`} pointerEvents="none">
                  <rect
                    x={-Math.max(13, sim.statusText.length * 1.35)}
                    y={-3.4}
                    width={Math.max(26, sim.statusText.length * 2.7)}
                    height={5}
                    rx="1.3"
                    fill={
                      sim.limitExceeded
                        ? '#7f1d1d'
                        : !sim.simulated
                          ? isLight
                            ? '#e2e8f0'
                            : '#334155'
                          : isLight
                            ? '#ffffff'
                            : '#0f172a'
                    }
                    stroke={
                      sim.limitExceeded
                        ? '#ef4444'
                        : !sim.simulated
                          ? '#94a3b8'
                          : '#38bdf8'
                    }
                    strokeWidth="0.38"
                  />
                  <text
                    x={0}
                    y={0}
                    textAnchor="middle"
                    fontSize="2.75"
                    fontFamily="monospace"
                    fill={
                      sim.limitExceeded
                        ? '#fecaca'
                        : isLight
                          ? '#0f172a'
                          : '#e2e8f0'
                    }
                  >
                    {sim.statusText}
                  </text>
                </g>
              )}

              {/* Interactive Pins + key silkscreen labels on Arduino */}
              {def.pins.map((pin) => {
                const isPendingStart =
                  pendingWireStart?.instanceId === inst.id &&
                  pendingWireStart?.pinId === pin.id;
                const worldPin = getPinWorld2D(inst, pin);
                const wireCount = pinWireCounts.get(`${inst.id}:${pin.id}`) ?? 0;
                const showArduinoPinLabel =
                  isArduino && (KEY_ARDUINO_PIN_IDS.has(pin.id) || wireCount > 0);
                const isTopHeader = pin.position2D.y < 0;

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
                    {/* Multi-wire junction halo */}
                    {wireCount >= 2 && (
                      <circle
                        r="2.1"
                        fill={PIN_COLORS[pin.type] ?? '#f59e0b'}
                        fillOpacity="0.32"
                        pointerEvents="none"
                      />
                    )}
                    <circle
                      r={isPendingStart ? '2.05' : wireCount > 0 ? '1.55' : '1.3'}
                      fill={PIN_COLORS[pin.type] ?? '#f59e0b'}
                      stroke={isPendingStart ? '#ffffff' : pinStroke}
                      strokeWidth={isPendingStart ? '0.8' : '0.45'}
                    />
                    {showArduinoPinLabel && (
                      <text
                        x={0}
                        y={isTopHeader ? (pin.id === 'd8' ? 6.8 : 4.2) : -2.6}
                        textAnchor="middle"
                        fontSize="2.2"
                        fontWeight="700"
                        fontFamily="monospace"
                        fill="#e0f2fe"
                        pointerEvents="none"
                      >
                        {pin.name}
                      </text>
                    )}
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
              fill={isLight ? '#0f172a' : '#0f172a'}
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
