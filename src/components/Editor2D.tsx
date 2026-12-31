import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  WheelEvent as ReactWheelEvent,
} from 'react';
import { useCircuitStore } from '../store/useCircuitStore';
import { contactStrip } from '../data/breadboard';
import type { PinRef, PinType, Vec2 } from '../types/circuit';
import { drawingLibrary } from '../utils/drawing';
import { findPin, getPinWorld2D } from '../utils/geometry';
import { computePinCallouts } from '../utils/pinLabels';
import { getCircuitBounds2D, routeCircuitWires } from '../utils/wireRouting';
import {
  getWireDisplayLabel,
  samePinRef,
  validateReconnectWireEnd,
} from '../utils/wiringRules';
import { PartContextMenu, type PartContextMenuState } from './PartContextMenu';
import { BreadboardSurface, SchematicSymbol } from './CircuitSymbols';

const WIRE_SNAP_THRESHOLD_2D = 6.0; // mm
const WIRE_DRAG_START_PX = 4;

interface WireEndDrag2D {
  wireId: string;
  end: 'from' | 'to';
  fixedPos: Vec2;
  fixedPin: PinRef;
  originalPin: PinRef;
  color: string;
  startClient: Vec2;
  currentWorld: Vec2;
  active: boolean;
  snapTarget: { pinRef: PinRef; pos: Vec2 } | null;
  blockedTarget: { pinRef: PinRef; pos: Vec2; message: string } | null;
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

function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function Editor2D() {
  const circuit = useCircuitStore((s) => s.circuit);
  const physicalLibrary = useCircuitStore((s) => s.library);
  const drawingMode = useCircuitStore((s) => s.drawingMode);
  const setDrawingMode = useCircuitStore((s) => s.setDrawingMode);
  const schematic = drawingMode === 'schematic';
  const library = useMemo(() => drawingLibrary(physicalLibrary, drawingMode), [physicalLibrary, drawingMode]);
  const theme = useCircuitStore((s) => s.theme);
  const selectedInstanceId = useCircuitStore((s) => s.selectedInstanceId);
  const selectedWireId = useCircuitStore((s) => s.selectedWireId);
  const pendingWireStart = useCircuitStore((s) => s.pendingWireStart);
  const wireColor = useCircuitStore((s) => s.wireColor);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationPaused = useCircuitStore((s) => s.simulationPaused);
  const simulationActive = simulationRunning || simulationPaused;
  const simulationResult = useCircuitStore((s) => s.simulationResult);
  const fitViewNonce = useCircuitStore((s) => s.fitViewNonce);

  const selectInstance = useCircuitStore((s) => s.selectInstance);
  const selectWire = useCircuitStore((s) => s.selectWire);
  const moveInstance = useCircuitStore((s) => s.moveInstance);
  const toggleSwitch = useCircuitStore((s) => s.toggleSwitch);
  const beginTransaction = useCircuitStore((s) => s.beginTransaction);
  const commitTransaction = useCircuitStore((s) => s.commitTransaction);
  const handlePinClick = useCircuitStore((s) => s.handlePinClick);
  const cancelPendingWire = useCircuitStore((s) => s.cancelPendingWire);
  const reconnectWireEnd = useCircuitStore((s) => s.reconnectWireEnd);
  const setStatus = useCircuitStore((s) => s.setStatus);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const [viewBox, setViewBox] = useState({ x: -105, y: -72, w: 205, h: 145 });
  const [mouseWorld, setMouseWorld] = useState<Vec2>({ x: 0, y: 0 });
  const [hoveredPin, setHoveredPin] = useState<{
    label: string;
    instanceId: string;
    strip?: string;
    x: number;
    y: number;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<PartContextMenuState | null>(null);
  const [wireDrag, setWireDrag] = useState<WireEndDrag2D | null>(null);
  const wireDragRef = useRef<WireEndDrag2D | null>(null);

  const dragStateRef = useRef<
    | { mode: 'none' }
    | { mode: 'pan'; startClient: Vec2; startViewBox: { x: number; y: number; w: number; h: number } }
    | { mode: 'instance'; instanceId: string; offset: Vec2 }
    | { mode: 'wire-end' }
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
    const padX = 24;
    const padY = 26;
    const bw = Math.max(96, bounds.maxX - bounds.minX + padX * 2);
    const bh = Math.max(76, bounds.maxY - bounds.minY + padY * 2);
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

  // Fit on initial mount and whenever a project is loaded/reset (fitViewNonce)
  const lastFit = useRef('');
  useEffect(() => {
    const key = `${drawingMode}:${fitViewNonce}`;
    if (lastFit.current === key) return;
    const id = window.requestAnimationFrame(() => {
      lastFit.current = key;
      fitViewToCircuit();
    });
    return () => window.cancelAnimationFrame(id);
  }, [drawingMode, fitViewNonce, fitViewToCircuit]);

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
    // Account for letterboxing after changing split ratio or opening a dock.
    const transform = svgRef.current?.getScreenCTM();
    if (!transform) return { x: 0, y: 0 };
    const { x, y } = new DOMPoint(clientX, clientY).matrixTransform(transform.inverse());
    return { x, y };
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

  function findSnapCandidate2D(
    wireId: string,
    end: 'from' | 'to',
    worldPos: Vec2
  ): {
    snapTarget: { pinRef: PinRef; pos: Vec2 } | null;
    blockedTarget: { pinRef: PinRef; pos: Vec2; message: string } | null;
  } {
    let bestValid: { pinRef: PinRef; pos: Vec2; dist: number } | null = null;
    let bestBlocked: { pinRef: PinRef; pos: Vec2; dist: number; message: string } | null = null;

    for (const inst of circuit.instances) {
      const def = library[inst.componentId];
      if (!def) continue;
      for (const pin of def.pins) {
        const pos = getPinWorld2D(inst, pin);
        const dist = Math.hypot(pos.x - worldPos.x, pos.y - worldPos.y);
        if (dist > WIRE_SNAP_THRESHOLD_2D) continue;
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
  }

  function onWirePointerDown(
    e: ReactPointerEvent<SVGGElement>,
    wireId: string
  ) {
    e.stopPropagation();
    setContextMenu(null);
    if (e.button !== 0) return;
    selectWire(wireId);

    const wire = circuit.wires.find((w) => w.id === wireId);
    if (!wire) return;
    const fromInst = circuit.instances.find((i) => i.id === wire.from.instanceId);
    const toInst = circuit.instances.find((i) => i.id === wire.to.instanceId);
    const fromPin = fromInst ? findPin(library[fromInst.componentId], wire.from.pinId) : undefined;
    const toPin = toInst ? findPin(library[toInst.componentId], wire.to.pinId) : undefined;
    if (!fromInst || !toInst || !fromPin || !toPin) return;

    const fromWorld = getPinWorld2D(fromInst, fromPin);
    const toWorld = getPinWorld2D(toInst, toPin);
    const clickWorld = clientToWorld(e.clientX, e.clientY);
    const dFrom = Math.hypot(clickWorld.x - fromWorld.x, clickWorld.y - fromWorld.y);
    const dTo = Math.hypot(clickWorld.x - toWorld.x, clickWorld.y - toWorld.y);

    const end: 'from' | 'to' = dFrom <= dTo ? 'from' : 'to';
    const fixedPos = end === 'from' ? toWorld : fromWorld;
    const fixedPin = end === 'from' ? wire.to : wire.from;
    const originalPin = end === 'from' ? wire.from : wire.to;

    const nextDrag: WireEndDrag2D = {
      wireId: wire.id,
      end,
      fixedPos,
      fixedPin,
      originalPin,
      color: wire.color,
      startClient: { x: e.clientX, y: e.clientY },
      currentWorld: clickWorld,
      active: false,
      snapTarget: null,
      blockedTarget: null,
    };
    wireDragRef.current = nextDrag;
    setWireDrag(nextDrag);
    dragStateRef.current = { mode: 'wire-end' };
    try {
      svgRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
  }

  function onCanvasPointerDown(e: ReactPointerEvent<SVGSVGElement>) {
    setContextMenu(null);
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
    } else if (drag.mode === 'wire-end' && wireDragRef.current) {
      const wd = wireDragRef.current;
      const movedPx = Math.hypot(
        e.clientX - wd.startClient.x,
        e.clientY - wd.startClient.y
      );
      const isActive = wd.active || movedPx >= WIRE_DRAG_START_PX;
      if (!isActive) return;

      const { snapTarget, blockedTarget } = findSnapCandidate2D(
        wd.wireId,
        wd.end,
        world
      );
      const updated: WireEndDrag2D = {
        ...wd,
        active: true,
        currentWorld: world,
        snapTarget,
        blockedTarget,
      };
      wireDragRef.current = updated;
      setWireDrag(updated);
    }
  }

  function onCanvasPointerUp(e: ReactPointerEvent<SVGSVGElement>) {
    if (dragStateRef.current.mode === 'instance') {
      commitTransaction();
    } else if (dragStateRef.current.mode === 'wire-end' && wireDragRef.current) {
      const wd = wireDragRef.current;
      if (wd.active) {
        if (wd.snapTarget && !samePinRef(wd.snapTarget.pinRef, wd.originalPin)) {
          reconnectWireEnd(wd.wireId, wd.end, wd.snapTarget.pinRef);
        } else if (wd.blockedTarget && !samePinRef(wd.blockedTarget.pinRef, wd.originalPin)) {
          setStatus({ type: 'warning', text: wd.blockedTarget.message });
        }
      }
      wireDragRef.current = null;
      setWireDrag(null);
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
    setContextMenu(null);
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

  function onInstanceContextMenu(
    e: ReactMouseEvent<SVGGElement>,
    instanceId: string
  ) {
    e.preventDefault();
    e.stopPropagation();
    selectInstance(instanceId);
    setContextMenu({
      instanceId,
      clientX: e.clientX,
      clientY: e.clientY,
    });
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
  const canvasBg = isLight ? '#f4f5f6' : '#1b1d20';
  const gridMinor = isLight ? '#e5e7eb' : '#24272c';
  const gridMajor = isLight ? '#d1d5db' : '#2e3238';
  const axisColor = isLight ? '#9ca3af' : '#3f444d';
  const labelColor = isLight ? '#18181b' : '#e4e4e7';
  const labelSelectedColor = isLight ? '#2563eb' : '#3b82f6';
  const pinStroke = isLight ? '#ffffff' : '#141619';
  const leaderColor = isLight ? '#71717a' : '#636873';
  const pinTextColor = isLight ? '#27272a' : '#d4d4d8';

  return (
    <div className="editor-pane drawing-pane">
      <div className="pane-header">
        <div className="drawing-switch" role="group" aria-label="Circuit drawing">
          <button aria-pressed={!schematic} onClick={() => setDrawingMode('breadboard')}>Breadboard</button>
          <button aria-pressed={schematic} onClick={() => setDrawingMode('schematic')}>Schematic</button>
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
        data-drawing={drawingMode}
        aria-label={schematic ? 'Schematic drawing' : 'Breadboard drawing'}
        style={wireDrag?.active ? { cursor: 'grabbing' } : undefined}
        viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
        onWheel={onWheel}
        onPointerDown={onCanvasPointerDown}
        onPointerMove={onCanvasPointerMove}
        onPointerUp={onCanvasPointerUp}
        onPointerCancel={onCanvasPointerUp}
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

        {/* Sockets are above jumpers, but the board body sits under them. */}
        {circuit.instances.map((inst) => library[inst.componentId]?.model3D.builtinType === 'breadboard' && (
          <g key={inst.id} className="board-surface" transform={`translate(${inst.position.x}, ${inst.position.y}) rotate(${inst.rotationDeg})`}
            style={{ cursor: 'grab' }} onPointerDown={(e) => onInstancePointerDown(e, inst.id, inst.position.x, inst.position.y)}
            onContextMenu={(e) => onInstanceContextMenu(e, inst.id)}>
            <BreadboardSurface schematic={schematic} />
          </g>
        ))}

        {/* Routed Orthogonal Wires (drawn cleanly around components with crossing halos) */}
        {circuit.wires.map((wire, wireIdx) => {
          const routed = routedWires[wire.id];
          if (!routed) return null;

          const d = routed.svgPath;
          const isSelected = selectedWireId === wire.id;
          const isBeingDragged = Boolean(wireDrag?.active && wireDrag.wireId === wire.id);
          const wireSim = simulationActive ? simulationResult?.wires[wire.id] : undefined;
          const wireLabel = getWireDisplayLabel(wire, wireIdx);
          const badgeW = Math.max(5.8, wireLabel.length * 1.9 + 2.4);

          return (
            <g
              key={wire.id}
              className="wire-2d"
              data-wire={wire.id}
              style={{
                cursor: isBeingDragged ? 'grabbing' : 'grab',
                opacity: isBeingDragged ? 0.25 : 1,
              }}
              onPointerDown={(e) => onWirePointerDown(e, wire.id)}
            >
              {/* Invisible wide hit target */}
              <path d={d} fill="none" stroke="transparent" strokeWidth="5.5" />

              {/* Contrasting canvas halo so crossing/adjacent wires stay visually distinct */}
              <path
                d={d}
                fill="none"
                stroke={canvasBg}
                strokeWidth={isSelected ? 3.4 : schematic ? 1.7 : 2.7}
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
                strokeWidth={isSelected ? 1.65 : schematic ? 0.7 : 1.25}
                strokeLinecap="round"
                strokeLinejoin="round"
              />

              {/* Stable wire number badge (W1, W2...) */}
              <g
                className="wire-label-2d"
                transform={`translate(${routed.labelPos.x}, ${routed.labelPos.y})`}
                pointerEvents="none"
              >
                <rect
                  x={-badgeW / 2}
                  y={-2.1}
                  width={badgeW}
                  height={4.2}
                  rx="0.9"
                  fill={isSelected ? labelSelectedColor : isLight ? '#ffffff' : '#181a1e'}
                  stroke={isSelected ? labelSelectedColor : wire.color}
                  strokeWidth="0.45"
                />
                <text
                  x={0}
                  y={0.05}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize="2.25"
                  fontWeight="700"
                  fontFamily="ui-monospace, monospace"
                  fill={isSelected ? '#ffffff' : isLight ? '#18181b' : '#f4f4f5'}
                >
                  {wireLabel}
                </text>
              </g>
            </g>
          );
        })}

        {/* Active wire-end drag rubber-band preview */}
        {wireDrag?.active && (() => {
          const endPos = wireDrag.snapTarget ? wireDrag.snapTarget.pos : wireDrag.currentWorld;
          const midX = (wireDrag.fixedPos.x + endPos.x) / 2;
          return (
            <g pointerEvents="none">
              <path
                d={`M ${wireDrag.fixedPos.x} ${wireDrag.fixedPos.y} L ${midX} ${wireDrag.fixedPos.y} L ${midX} ${endPos.y} L ${endPos.x} ${endPos.y}`}
                fill="none"
                stroke={wireDrag.color}
                strokeWidth="1.5"
                strokeDasharray={wireDrag.snapTarget ? undefined : '2.4 1.4'}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {wireDrag.snapTarget ? (
                <circle
                  cx={wireDrag.snapTarget.pos.x}
                  cy={wireDrag.snapTarget.pos.y}
                  r="2.3"
                  fill="none"
                  stroke={labelSelectedColor}
                  strokeWidth="0.7"
                />
              ) : wireDrag.blockedTarget ? (
                <circle
                  cx={wireDrag.blockedTarget.pos.x}
                  cy={wireDrag.blockedTarget.pos.y}
                  r="2.3"
                  fill="none"
                  stroke="#ef4444"
                  strokeWidth="0.7"
                />
              ) : (
                <circle
                  cx={wireDrag.currentWorld.x}
                  cy={wireDrag.currentWorld.y}
                  r="1.35"
                  fill={wireDrag.color}
                  stroke={canvasBg}
                  strokeWidth="0.45"
                />
              )}
            </g>
          );
        })()}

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
          const board = def.model3D.builtinType === 'breadboard';
          const isSelected = selectedInstanceId === inst.id;
          const w = def.dimensions.width;
          const h = def.dimensions.depth;
          const uri = symbolUris[def.id];
          const sim = simulationActive ? simulationResult?.components[inst.id] : undefined;
          const isSwitch =
            def.model3D.builtinType === 'switch' || def.id === 'builtin-switch';
          const switchClosed = inst.properties?.closed ?? false;
          const isLed = def.model3D.builtinType === 'led' || def.id === 'builtin-led';
          const isMotor =
            def.model3D.builtinType === 'dc-motor' || def.id === 'builtin-dc-motor';
          const callouts = schematic || board ? [] : computePinCallouts(def);
          const hasDenseTop = callouts.some((c) => c.side === 'top' && c.isDenseRow);
          const hasDenseBottom = callouts.some((c) => c.side === 'bottom' && c.isDenseRow);
          const designatorY = hasDenseTop ? -h / 2 - 14.5 : -h / 2 - 3.0;
          const simBadgeY = hasDenseBottom ? h / 2 + 16.5 : h / 2 + 5.5;

          return (
            <g
              key={inst.id}
              data-part={inst.id}
              data-selected={isSelected}
              transform={`translate(${inst.position.x}, ${inst.position.y}) rotate(${inst.rotationDeg})`}
              onPointerDown={(e) =>
                onInstancePointerDown(e, inst.id, inst.position.x, inst.position.y)
              }
              onContextMenu={(e) => onInstanceContextMenu(e, inst.id)}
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
              {board ? null : schematic ? (
                <SchematicSymbol def={def} instance={inst} lit={sim?.ledLit} />
              ) : uri ? (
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
              {!schematic && isSwitch && (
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

              {/* Dynamic 2D LED lit indicator (crisp CAD fill, no neon glow) */}
              {!schematic && isLed && sim?.ledLit && (
                <circle
                  cx="0"
                  cy="0"
                  r={2.5}
                  fill="#ef4444"
                  stroke="#fca5a5"
                  strokeWidth="0.6"
                  fillOpacity={0.45 + (sim.ledBrightness ?? 0.5) * 0.55}
                  pointerEvents="none"
                />
              )}

              {/* Dynamic 2D DC Motor spinning rotor overlay */}
              {!schematic && isMotor && sim && (sim.motorRpm ?? 0) !== 0 && (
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
                y={designatorY}
                textAnchor="middle"
                fontSize="3.4"
                fontWeight="700"
                fontFamily="ui-monospace, monospace"
                fill={isSelected ? labelSelectedColor : labelColor}
                pointerEvents="none"
              >
                {inst.label}
              </text>

              {/* Simulation readout badge under component */}
              {sim && (
                <g transform={`translate(0, ${simBadgeY})`} pointerEvents="none">
                  <rect
                    x={-Math.max(12, sim.statusText.length * 1.25)}
                    y={-3.0}
                    width={Math.max(24, sim.statusText.length * 2.5)}
                    height={4.4}
                    rx="0.8"
                    fill={
                      sim.limitExceeded
                        ? '#7f1d1d'
                        : isLight
                          ? '#ffffff'
                          : '#23262b'
                    }
                    stroke={
                      sim.limitExceeded
                        ? '#dc2626'
                        : isLight
                          ? '#d4d4d8'
                          : '#3f444d'
                    }
                    strokeWidth="0.35"
                  />
                  <text
                    x={0}
                    y={0.1}
                    textAnchor="middle"
                    fontSize="2.45"
                    fontFamily="ui-monospace, monospace"
                    fill={
                      sim.limitExceeded
                        ? '#fecaca'
                        : isLight
                          ? '#18181b'
                          : '#e4e4e7'
                    }
                  >
                    {sim.statusText}
                  </text>
                </g>
              )}

              {/* Every Pin: leader line + always-visible non-overlapping label + interactive pad */}
              {callouts.map((callout) => (
                  <g key={callout.pin.id}>
                    {/* Leader line from pin to callout label */}
                    <line
                      x1={callout.px}
                      y1={callout.py}
                      x2={callout.elbowX}
                      y2={callout.elbowY}
                      stroke={leaderColor}
                      strokeWidth="0.28"
                      pointerEvents="none"
                    />
                    {/* Always-visible pin label with subtle canvas-color halo so wires never obscure text */}
                    <text
                      x={callout.labelX}
                      y={callout.labelY}
                      transform={
                        callout.rotationDeg !== 0
                          ? `rotate(${callout.rotationDeg} ${callout.labelX} ${callout.labelY})`
                          : undefined
                      }
                      textAnchor={callout.textAnchor}
                      dominantBaseline="central"
                      fontSize={callout.isDenseRow ? '1.85' : '2.15'}
                      fontWeight="600"
                      fontFamily="ui-monospace, monospace"
                      fill={pinTextColor}
                      stroke={canvasBg}
                      strokeWidth="0.9"
                      strokeLinejoin="round"
                      style={{ paintOrder: 'stroke fill' }}
                      pointerEvents="none"
                    >
                      {callout.label}
                    </text>
                  </g>
              ))}

              {def.pins.map((pin) => {
                const isPendingStart = pendingWireStart?.instanceId === inst.id && pendingWireStart.pinId === pin.id;
                const worldPin = getPinWorld2D(inst, pin);
                const wireCount = pinWireCounts.get(`${inst.id}:${pin.id}`) ?? 0;
                const strip = board ? contactStrip(pin.id) : undefined;
                const highlight = board && hoveredPin?.instanceId === inst.id && hoveredPin.strip === strip;
                const color = board && !schematic ? '#364254' : PIN_COLORS[pin.type];
                return (
                    <g
                      key={pin.id}
                      data-pin={pin.id}
                      aria-label={`${inst.label} ${pin.name}`}
                      transform={`translate(${pin.position2D.x}, ${pin.position2D.y})`}
                      style={{ cursor: 'crosshair' }}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        if (e.button !== 0) return;
                        handlePinClick({ instanceId: inst.id, pinId: pin.id });
                      }}
                      onPointerEnter={() =>
                        setHoveredPin({
                          label: `${inst.label} ${pin.name} (${strip ?? pin.type})`,
                          instanceId: inst.id, strip,
                          x: worldPin.x,
                          y: worldPin.y - 4.5,
                        })
                      }
                      onPointerLeave={() => setHoveredPin(null)}
                    >
                      <circle r={board ? 1.24 : 1.4} fill="transparent" />
                      {wireCount >= 2 && (
                        <circle
                          r="1.35"
                          fill={PIN_COLORS[pin.type] ?? '#a1a1aa'}
                          fillOpacity="0.28"
                          pointerEvents="none"
                        />
                      )}
                      <circle
                        r={isPendingStart ? 1.15 : wireCount > 0 ? 0.95 : board ? 0.68 : 0.8}
                        fill={highlight ? '#22c55e' : isPendingStart ? labelSelectedColor : color}
                        stroke={highlight || isPendingStart ? labelSelectedColor : board && wireCount ? '#f59e0b' : board ? 'none' : pinStroke}
                        strokeWidth={board || isPendingStart ? 0.5 : 0.32}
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
      {contextMenu && (
        <PartContextMenu
          menu={contextMenu}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
