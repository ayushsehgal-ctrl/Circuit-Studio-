import { memo, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent, WheelEvent } from 'react';
import { netId, type Board, type BoardPad } from '../../pcb/board';
import type { BoardTarget, Report } from '../../pcb/drc';
import { bounds, drillShape, mm, nearestPoint } from '../../pcb/geometry';
import { layerColor, otherLayer, type Layer, type Placement, type Track, type Via } from '../../pcb/model';
import { bendPoints, type Bend, type Route } from '../../pcb/route';
import { channels, PROBE_COLORS, probeKey } from '../../simulation/probes';
import { useCircuitStore } from '../../store/useCircuitStore';
import type { Vec2 } from '../../types/circuit';
import { FitIcon } from '../Icons';

const highlight = '#66f9df';
const shift = (p: Vec2) => `translate(${p.x} ${p.y})`;
const pathPoints = (points: Vec2[]) => points.map((p) => `${p.x},${p.y}`).join(' ');
const zero = { x: 0, y: 0 };
// Pixel offsets keep labels distinct even when several probes share a pad.
const probeEnds = { A: [-13, -18], B: [-13, 18], C: [13, 18], D: [0, -34], COM: [13, -18] };

interface Drawing {
  board: Board;
  activeNet?: string;
  selected: BoardTarget | null;
  partId?: string;
  layer: Layer;
  report?: Report;
  airwires: boolean;
  silkscreen: boolean;
  draft?: Route;
}

interface Props extends Drawing {
  grid: number;
  width: number;
  bend: Bend;
  routing: boolean;
  via: boolean;
  focus?: Vec2;
  onSelect: (target: BoardTarget | null) => void;
  onMove: (id: string, patch: Vec2) => void;
  onStep: (p: Vec2, target: BoardTarget | null, invert: boolean) => void;
  onProbe?: (pad: BoardPad) => void;
  onCancel: () => void;
  onFit: () => void;
}

interface Drag {
  pointer: number;
  client: Vec2;
  start: Vec2;
  part?: Placement;
  delta: Vec2;
  board: Board;
}

function offset(pad: BoardPad, drag?: Drag) {
  return drag?.part?.instanceId === pad.ref.instanceId ? drag.delta : zero;
}

const ProbeMarkers = memo(function ProbeMarkers({ board, scale, drag }: { board: Board; scale: number; drag?: Drag }) {
  const panel = useCircuitStore((s) => s.instrument);
  const probes = useCircuitStore((s) => s.probes);
  if (!panel) return null;
  return channels(panel).concat('COM').map((id) => {
    const key = probeKey(probes[id]);
    const pad = key && board.pads.find((p) => p.id === key && p.layer !== 'hole');
    if (!pad) return null;
    const color = PROBE_COLORS[id];
    const [x, y] = probeEnds[id];
    return <g key={id} data-probe-pcb={id} pointerEvents="none" transform={`${shift(offset(pad, drag))} ${shift(pad)} scale(${1 / scale})`}>
      <circle r={4} fill="none" stroke={color} strokeWidth={2} />
      <path d={`M0 0L${x} ${y}`} stroke={color} strokeWidth={2} />
      <circle cx={x} cy={y} r={8} fill={color} stroke="#16181d" />
      <text x={x} y={y + 4} textAnchor="middle" fontSize={11} fontWeight="800" fill="#16181d">{id === 'COM' ? '−' : id}</text>
    </g>;
  });
});

// Keep the expensive board drawing independent of the crosshair and zoom.
export const BoardArtwork = memo(function BoardArtwork({ board, selected, partId, activeNet, layer, report, draft, airwires,
  silkscreen, drag }: Drawing & { drag?: Drag }) {
  const { layout } = board;
  const endpoints = new Set(airwires && report ? report.airwires.flatMap(({ from, to }) => [from.id, to.id]) : []);
  function trace(t: Track, pending = false) {
    const id = netId(board, t.net);
    const active = id === activeNet && !!id;
    const picked = selected?.kind === 'track' && t.id === selected.id;
    const line = { x1: t.start.x, y1: t.start.y, x2: t.end.x, y2: t.end.y };
    return <g key={t.id} data-kind="track" data-id={t.id} data-layer={t.layer} strokeLinecap="round"
      opacity={!picked && !active && layer !== t.layer ? 0.7 : 1} pointerEvents={pending ? 'none' : undefined}>
      <title>{board.nets.get(id ?? '')?.name ?? 'Unassigned'} · {t.layer} · {t.width} mm</title>
      <line {...line} stroke="transparent" strokeWidth={8} vectorEffect="non-scaling-stroke" />
      {picked && <line {...line} stroke="white" strokeWidth={t.width + 0.3} />}
      <line {...line} stroke={active ? highlight : layerColor[t.layer]} strokeWidth={t.width} />
    </g>;
  }
  function via(v: Via, pending = false) {
    const id = netId(board, v.net);
    return <g key={v.id} data-kind="via" data-id={v.id} transform={shift(v)} pointerEvents={pending ? 'none' : undefined}>
      <title>Via · {board.nets.get(id ?? '')?.name ?? 'Unassigned'} · Ø{v.drill} mm</title>
      <circle r={v.diameter / 2} fill={id && id === activeNet ? highlight : '#efad61'}
        stroke={selected?.id === v.id ? 'white' : 'transparent'} strokeWidth={0.16} />
      <circle r={v.drill / 2} fill="#0b151b" />
    </g>;
  }
  return <>
    {board.parts.map((p) => {
      const b = p.box;
      const moved = drag?.part?.instanceId === p.instanceId ? drag.delta : zero;
      const picked = partId === p.instanceId;
      const flip = p.side === 'B.Cu';
      return <g key={p.instanceId} data-kind="part" data-id={p.instanceId} data-ref={p.label}
        transform={`${shift(moved)} ${shift(p)} rotate(${p.rotation})`}>
        <title>{p.label} · {p.name} · {p.footprint.name}</title>
        <rect x={flip ? -b.right : b.left} y={b.top} width={b.width} height={b.height} rx={0.32}
          fill={picked ? '#58a6ff24' : 'transparent'} stroke={picked ? highlight : silkscreen ? '#bdd9cd' : 'none'}
          strokeDasharray={flip ? '0.7 0.4' : undefined} strokeWidth={picked ? 0.21 : 0.13} />
        {(silkscreen || picked) && <text x={(flip ? -1 : 1) * (b.left + b.right) / 2} y={b.top - 0.65}
          fontSize={1.62} fill={picked ? highlight : '#ecfff4'} textAnchor="middle" fontWeight="600">{p.label}</text>}
      </g>;
    })}
    {[otherLayer(layer), layer].map((side) => <g key={side}>
      {layout.tracks.filter((t) => t.layer === side).map((t) => trace(t))}
    </g>)}
    {layout.vias.map((v) => via(v))}
    {draft?.tracks.map((t) => trace(t, true))}
    {draft?.vias.map((v) => via(v, true))}
    {airwires && report?.airwires.map(({ from, to, netId }, i) => {
      const a = offset(from, drag), b = offset(to, drag);
      return <line key={i} data-airwire={netId} x1={from.x + a.x} y1={from.y + a.y} x2={to.x + b.x} y2={to.y + b.y}
        stroke={activeNet === netId ? highlight : '#a2d5f6'} strokeWidth={activeNet === netId ? 1.9 : 1.25}
        strokeDasharray="5 3" vectorEffect="non-scaling-stroke" pointerEvents="none" />;
    })}
    {board.pads.map((p) => {
      const picked = selected?.kind === 'pad' && selected.id === p.id;
      const active = activeNet === p.netId;
      const color = p.layer === 'hole' ? '#0b151b' : p.layer === 'both' ? '#f4bf60' : layerColor[p.layer];
      const hole = drillShape(p);
      return <g key={p.id} data-kind="pad" data-id={p.id} data-pad={p.label} data-layer={p.layer}
        transform={`${shift(offset(p, drag))} ${shift(p)} rotate(${p.rotation})`}>
        <title>{p.label} · {p.layer === 'hole' ? 'NPTH' : board.nets.get(p.netId)?.name ?? 'No connection'}
          {p.drill ? ` · Ø${p.drill} mm` : ` · ${p.layer}`}</title>
        {endpoints.has(p.id) && <rect width={p.width + 0.4} height={p.height + 0.4}
          x={-p.width / 2 - 0.2} y={-p.height / 2 - 0.2} rx={p.radius + 0.2}
          fill="none" stroke={active ? highlight : '#bce8ff'} strokeWidth={1.3} vectorEffect="non-scaling-stroke" />}
        <rect width={p.width} height={p.height} x={-p.width / 2} y={-p.height / 2} rx={p.radius}
          fill={active ? highlight : color} stroke={picked ? 'white' : p.layer === 'hole' ? '#d4d4d8' : 'none'} strokeWidth={0.16} />
        {p.drill > 0 && <rect x={-hole.width / 2} y={-hole.height / 2} width={hole.width} height={hole.height}
          rx={hole.radius} fill="#0c161b" pointerEvents="none" />}
      </g>;
    })}
  </>;
});

function hit(element: EventTarget | null): BoardTarget | null {
  const node = element instanceof Element && element.closest<SVGElement>('[data-kind]');
  return node ? { kind: node.dataset.kind as BoardTarget['kind'], id: node.dataset.id! } : null;
}

export default function PcbCanvas(props: Props) {
  const { board, draft, layer, grid, focus, onStep, onSelect, onMove, onCancel, onFit, onProbe } = props;
  const routing = props.routing && !onProbe;
  const { outline, cutouts } = board.layout;
  const b = bounds(outline);
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ x: 800, y: 600 });
  const [zoom, setZoom] = useState(focus ? 1.5 : 1);
  const [center, setCenter] = useState<Vec2 | undefined>(focus);
  const [pointer, setPointer] = useState<Vec2>();
  const [invert, setInvert] = useState(false);
  const [drag, setDrag] = useState<Drag>();
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width && height) setSize({ x: width, y: height });
    });
    observer.observe(svg.current!);
    return () => observer.disconnect();
  }, []);
  const mid = center ?? { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 };
  const scale = Math.min(size.x / Math.max(1, b.width), size.y / Math.max(1, b.height)) * 0.8 * zoom;
  const width = size.x / scale, height = size.y / scale;
  const minX = mid.x - width / 2, minY = mid.y - height / 2;
  const pitch = grid * Math.max(1, Math.ceil(5 / (scale * grid)));
  const snap = (n: number) => mm(Math.round(n / grid) * grid);
  function cursor(e: PointerEvent | WheelEvent) {
    const rect = svg.current!.getBoundingClientRect();
    return { x: minX + (e.clientX - rect.left) / scale, y: minY + (e.clientY - rect.top) / scale };
  }
  function snapped(e: PointerEvent, target: BoardTarget | null) {
    const p = cursor(e);
    if (routing && target) {
      if (target.kind === 'track') {
        const t = board.layout.tracks.find((t) => t.id === target.id)!;
        return nearestPoint(p, t.start, t.end);
      }
      const obj = target.kind === 'pad' ? board.pads.find((p) => p.id === target.id)
        : board.layout.vias.find((v) => v.id === target.id);
      if (obj) return { x: obj.x, y: obj.y };
    }
    return { x: snap(p.x), y: snap(p.y) };
  }
  function down(e: PointerEvent<SVGSVGElement>) {
    if (e.button === 2) { onCancel(); return; }
    if (e.button > 1 || drag) return;
    e.preventDefault();
    svg.current!.focus();
    const target = hit(e.target);
    if (onProbe && target && e.button === 0) {
      const pad = target.kind === 'pad' && board.pads.find((p) => p.id === target.id);
      if (pad && board.netByPin.has(pad.id)) onProbe(pad);
      return;
    }
    if (routing && e.button === 0) { onStep(snapped(e, target), target, e.shiftKey); return; }
    if (e.button === 0 && !onProbe) onSelect(target);
    const id = target?.kind === 'pad' ? board.pads.find((p) => p.id === target.id)?.ref.instanceId
      : target?.kind === 'part' ? target.id : null;
    const part = e.button === 0 && id ? board.layout.placements.find((p) => p.instanceId === id) : undefined;
    if (!part && target && e.button === 0) return;
    svg.current!.setPointerCapture(e.pointerId);
    setDrag({ pointer: e.pointerId, client: { x: e.clientX, y: e.clientY }, start: mid, part, delta: zero, board });
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    setPointer(snapped(e, hit(e.target)));
    setInvert(e.shiftKey);
    if (!drag || drag.pointer !== e.pointerId || drag.board !== board) return;
    const dx = (e.clientX - drag.client.x) / scale, dy = (e.clientY - drag.client.y) / scale;
    const p = drag.part;
    if (!p) setCenter({ x: drag.start.x - dx, y: drag.start.y - dy });
    else if (Math.hypot(dx, dy) * scale > 3 || drag.delta !== zero) {
      setDrag({ ...drag, delta: { x: snap(p.x + dx) - p.x, y: snap(p.y + dy) - p.y } });
    }
  }
  function up(e: PointerEvent<SVGSVGElement>) {
    if (drag?.pointer !== e.pointerId) return;
    const { part, delta } = drag;
    if (part && board === drag.board && (delta.x || delta.y)) {
      onMove(part.instanceId, { x: mm(part.x + delta.x), y: mm(part.y + delta.y) });
    }
    setDrag(undefined);
  }
  function magnify(factor: number, p: Vec2 = mid) {
    if (drag) return;
    const next = Math.min(100, Math.max(0.15, zoom * factor));
    setCenter({ x: p.x + (mid.x - p.x) * zoom / next, y: p.y + (mid.y - p.y) * zoom / next });
    setZoom(next);
  }
  const outlinePath = [outline, ...cutouts].map((loop) => `M${pathPoints(loop)} Z`).join(' ');
  const dim = 19 / scale;
  return <div className="pcb-stage">
    <svg ref={svg} className={`pcb-canvas ${routing || onProbe ? 'routing' : ''}`} aria-label="PCB layout canvas" tabIndex={0}
      viewBox={`${minX} ${minY} ${width} ${height}`} onPointerDown={down} onPointerMove={move} onPointerUp={up}
      onPointerCancel={() => setDrag(undefined)} onLostPointerCapture={() => setDrag(undefined)}
      onPointerLeave={() => setPointer(undefined)} onContextMenu={(e) => e.preventDefault()}
      onWheel={(e) => magnify(Math.exp(-e.deltaY * 0.0015), cursor(e))}>
      <defs>
        <pattern id="pcb-grid" width={pitch} height={pitch} patternUnits="userSpaceOnUse">
          <circle cx={pitch} cy={pitch} r={1.35 / scale} fill="#89adaf" opacity={0.64} />
        </pattern>
      </defs>
      <path d={outlinePath} fill="#133e38" stroke="#8ac6a3" strokeWidth={1.5} fillRule="evenodd" vectorEffect="non-scaling-stroke" />
      <rect x={minX} y={minY} width={width} height={height} fill="url(#pcb-grid)" pointerEvents="none" />
      <g className="pcb-dimensions" fill="currentColor" textAnchor="middle" fontSize={11 / scale} pointerEvents="none">
        <path d={`M${b.left} ${b.top - dim}h${b.width}m0 ${dim * 0.75}v${-dim}M${b.left} ${b.top - dim * 0.25}v${-dim}
          M${b.left - dim} ${b.top}v${b.height}m${dim * 0.75} 0h${-dim}M${b.left - dim * 0.25} ${b.top}h${-dim}`}
          fill="none" stroke="currentColor" strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
        <text x={b.left + b.width / 2} y={b.top - dim * 1.32}>{mm(b.width)} mm</text>
        <text transform={`translate(${b.left - dim * 1.32} ${b.top + b.height / 2}) rotate(-90)`}>{mm(b.height)} mm</text>
      </g>
      <BoardArtwork board={board} selected={props.selected} partId={props.partId} activeNet={props.activeNet} draft={draft} layer={layer}
        report={props.report} silkscreen={props.silkscreen} airwires={props.airwires} drag={drag?.part ? drag : undefined} />
      <ProbeMarkers board={board} scale={scale} drag={drag?.part ? drag : undefined} />
      {focus && <circle cx={focus.x} cy={focus.y} r={13 / scale} fill="none" pointerEvents="none" stroke="#ff9f68" strokeWidth={2 / scale} />}
      {routing && pointer && <g pointerEvents="none" fill="none" stroke={layerColor[layer]}>
        {draft && <polyline points={pathPoints(bendPoints(draft.cursor, pointer, props.bend, invert))}
          strokeWidth={props.width} strokeLinecap="round" strokeLinejoin="round" />}
        <circle cx={pointer.x} cy={pointer.y} r={props.via ? 0.4 : 7 / scale} strokeWidth={1.5 / scale} />
      </g>}
    </svg>
    <div className="pcb-zoom">
      <button className="cad-icon-btn" aria-label="Zoom out" onClick={() => magnify(0.8)}>−</button>
      <button className="cad-icon-btn" aria-label="Fit board" title="Fit board" onClick={onFit}><FitIcon /></button>
      <button className="cad-icon-btn" aria-label="Zoom in" onClick={() => magnify(1.25)}>+</button>
    </div>
    <output className="pcb-coords" aria-live="off">{pointer ? `X ${mm(pointer.x).toFixed(2)}  Y ${mm(pointer.y).toFixed(2)} mm` : 'mm'} · {Math.round(zoom * 100)}%</output>
  </div>;
}
