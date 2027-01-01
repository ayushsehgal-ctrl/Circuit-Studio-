import { useRef, useState } from 'react';
import type { ComponentDefinition, PinDefinition, Vec2 } from '../types/circuit';
import { PIN_COLORS, svgToDataUri } from '../utils/drawing';
import { computePinCallouts, type PinCallout } from '../utils/pinLabels';
import { defaultSymbol } from '../utils/componentEditor';
import { BreadboardSurface } from './CircuitSymbols';

export function PinLegends({ callouts, ink, background, leader, active }: {
  callouts: PinCallout[]; ink: string; background: string; leader: string; active?: string;
}) {
  return <g pointerEvents="none" fontWeight="600" fontFamily="ui-monospace, monospace">
    {callouts.map(({ pin, px, py, elbowX, elbowY, labelX, labelY, label, rotationDeg, textAnchor, isDenseRow }) => {
      const selected = pin.id === active;
      return <g key={pin.id}>
        <line x1={px} y1={py} x2={elbowX} y2={elbowY} stroke={selected ? 'var(--accent)' : leader} strokeWidth={selected ? 0.55 : 0.28} />
        <text x={labelX} y={labelY} transform={rotationDeg ? `rotate(${rotationDeg} ${labelX} ${labelY})` : undefined}
          textAnchor={textAnchor} dominantBaseline="central" fontSize={isDenseRow ? 1.85 : 2.15}
          fill={selected ? 'var(--net-color)' : ink} stroke={background} strokeWidth="0.9" strokeLinejoin="round"
          style={{ paintOrder: 'stroke fill' }}>{label}</text>
      </g>;
    })}
  </g>;
}

export function PinDiagram({ def, active, select, move }: {
  def: ComponentDefinition; active?: PinDefinition; select: (id: string) => void;
  move?: (pin: PinDefinition, point: Vec2) => void;
}) {
  const drag = useRef<{ id: string; inverse: DOMMatrix } | null>(null);
  const [lockedBox, lock] = useState('');
  const { width, depth } = def.dimensions;
  const board = def.model3D.builtinType === 'breadboard';
  const callouts = board ? [] : computePinCallouts(def);
  const x = Math.max(width / 2, ...def.pins.map((p) => Math.abs(p.position2D.x)),
    ...callouts.map((c) => Math.abs(c.labelX) + (c.rotationDeg ? 0 : c.label.length * (c.textAnchor === 'middle' ? 0.75 : 1.4)))) + 3;
  const y = Math.max(depth / 2, ...def.pins.map((p) => Math.abs(p.position2D.y)),
    ...callouts.map((c) => Math.abs(c.labelY) + (c.rotationDeg ? c.label.length * 1.25 : 0))) + 3;
  const viewBox = `${-x} ${-y} ${x * 2} ${y * 2}`;
  const r = board ? 0.85 : Math.max(0.75, Math.min(def.pins.length > 12 ? 1.1 : 1.45, Math.max(x, y) * 0.044));
  return <svg className="pin-diagram studio-stage" viewBox={lockedBox || viewBox} aria-label="Physical pinout · top view"
    onPointerMove={(e) => {
      const current = drag.current;
      if (!current || !move) return;
      const pin = def.pins.find((p) => p.id === current.id);
      const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(current.inverse);
      if (pin) move(pin, { x: +point.x.toFixed(2), y: +point.y.toFixed(2) });
    }}
    onLostPointerCapture={() => { drag.current = null; lock(''); }}>
    {board ? <BreadboardSurface schematic={false} /> : <image x={-width / 2} y={-depth / 2} width={width} height={depth}
      preserveAspectRatio="none" href={svgToDataUri(def.symbol2D.svgContent || defaultSymbol(def))} />}
    <PinLegends callouts={callouts} ink="var(--text-primary)" background="var(--bg-canvas)" leader="var(--text-muted)" active={active?.id} />
    {def.pins.map((pin) => <g key={pin.id} transform={`translate(${pin.position2D.x} ${pin.position2D.y})`}
      data-terminal={pin.id} style={{ cursor: move ? 'grab' : 'pointer' }}
      onPointerDown={(e) => {
        if (e.button || !e.isPrimary) return;
        select(pin.id);
        const svg = e.currentTarget.ownerSVGElement!;
        if (move) {
          svg.setPointerCapture(e.pointerId);
          drag.current = { id: pin.id, inverse: svg.getScreenCTM()!.inverse() };
          lock(viewBox);
        }
      }}>
      <title>{pin.name} · {pin.type}</title>
      {pin.id === active?.id && <circle r={r + 0.6} stroke="var(--accent)" strokeWidth="0.6" fill="none" />}
      <circle r={r} fill={board ? '#364254' : PIN_COLORS[pin.type]} stroke={pin.id === active?.id ? 'white' : '#182333'} strokeWidth=".3" />
      <circle r={r + 0.4} fill="transparent" />
    </g>)}
  </svg>;
}
