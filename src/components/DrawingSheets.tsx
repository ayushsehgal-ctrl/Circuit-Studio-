import { memo, useId, useLayoutEffect, useRef, type CSSProperties, type ReactNode, type Ref } from 'react';
import { PIN_COLORS, svgToDataUri } from '../utils/drawing';
import { sheetNames, type DrawingSheet, type SheetMode } from '../utils/drawingSheet';
import { computePinCallouts } from '../utils/pinLabels';
import { getWireDisplayLabel } from '../utils/wiringRules';
import { BreadboardSurface, PartSymbol } from './CircuitSymbols';
import { BusSpines, NetTags } from './NetDrawing';
import { PinLegends } from './PinDiagram';
import { BoardArtwork } from './pcb/PcbCanvas';
import './DrawingSheets.css';

export function DrawingSelector({ mode, change, disabled }: { mode: SheetMode; change: (mode: SheetMode) => void; disabled?: boolean }) {
  return <div className="drawing-switch" role="group" aria-label="Drawing view">
    {(Object.keys(sheetNames) as SheetMode[]).map((key) => <button key={key} aria-pressed={key === mode} disabled={disabled}
      onClick={() => change(key)}>{sheetNames[key]}</button>)}
  </div>;
}

interface Options {
  dark?: boolean;
  wireNumbers?: boolean;
  pinNames?: boolean;
  silkscreen?: boolean;
}

function SheetInk({ sheet, wireNumbers = true, pinNames = true, silkscreen = true }: Options & { sheet: DrawingSheet }) {
  const prefix = useId().replace(/[^a-z0-9]/gi, '');
  if (sheet.mode === 'pcb') {
    const { board } = sheet;
    const { outline, cutouts } = board.layout;
    const path = [outline, ...cutouts].map((loop) => `M${loop.map((p) => `${p.x},${p.y}`).join(' ')} Z`).join(' ');
    return <>
      <path d={path} stroke="#65a785" strokeWidth="0.15" fill="#133e38" fillRule="evenodd" />
      <BoardArtwork board={board} selected={null} layer="F.Cu" airwires={false} silkscreen={silkscreen} />
    </>;
  }
  const { circuit, parts, routes, counts, nets, mode } = sheet;
  const schematic = mode === 'schematic';
  const images = new Map<string, string>();
  const transform = (p: typeof circuit.instances[number]) => `translate(${p.position.x} ${p.position.y}) rotate(${p.rotationDeg})`;
  return <>
    {!schematic && <defs>{Object.values(parts).map(({ id, dimensions: d, symbol2D }, i) => {
      if (!symbol2D.svgContent) return null;
      const key = `symbol-${prefix}-${i}`;
      images.set(id, key);
      return <image key={key} id={key} href={svgToDataUri(symbol2D.svgContent)} preserveAspectRatio="none"
        x={-d.width / 2} y={-d.depth / 2} width={d.width} height={d.depth} />;
    })}</defs>}
    {circuit.instances.map((p) => parts[p.componentId].model3D.builtinType === 'breadboard' &&
      <g key={p.id} transform={transform(p)}><BreadboardSurface schematic={schematic} /></g>)}
    <BusSpines spines={nets.spines} />
    {circuit.wires.map((wire, index) => {
      const route = routes[wire.id];
      if (!route) return null;
      const label = getWireDisplayLabel(wire, index);
      const width = Math.max(5.8, label.length * 1.9 + 2.4);
      const color = CSS.supports('color', wire.color) && !wire.color.includes('(') ? wire.color : '#0284c7';
      return <g key={wire.id} data-wire={wire.id} strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d={route.svgPath} stroke="var(--bg-canvas)" strokeWidth={schematic ? 1.7 : 2.7} />
        <path d={route.svgPath} stroke={color} strokeWidth={schematic ? 0.7 : 1.25} />
        {wireNumbers && <g transform={`translate(${route.labelPos.x} ${route.labelPos.y})`}>
          <rect x={-width / 2} y={-2.1} width={width} height="4.2" rx="0.9" stroke={color} strokeWidth="0.45" fill="var(--bg-canvas)" />
          <text y="0.05" fontSize="2.25" fontWeight="700" dominantBaseline="central" textAnchor="middle" fill="var(--text-primary)">{label}</text>
        </g>}
      </g>;
    })}
    {circuit.instances.map((p) => {
      const def = parts[p.componentId];
      const board = def.model3D.builtinType === 'breadboard';
      const labels = board || schematic || !pinNames ? [] : computePinCallouts(def);
      const y = -def.dimensions.depth / 2 - (labels.some((c) => c.side === 'top' && c.isDenseRow) ? 14.5 : 3);
      return <g key={p.id} transform={transform(p)} data-part={p.id}>
        <PartSymbol def={def} instance={p} schematic={schematic} symbolId={images.get(def.id)} />
        <text y={y} textAnchor="middle" fontSize="3.4" fontWeight="700" fill="var(--text-primary)">{p.label}</text>
        <PinLegends callouts={labels} ink="var(--text-secondary)" leader="var(--text-muted)" background="var(--bg-canvas)" />
        {def.pins.map(({ id, type, position2D }) => {
          const connected = counts.get(`${p.id}:${id}`) ?? 0;
          return <circle key={id} cx={position2D.x} cy={position2D.y} r={connected > 1 ? 1.2 : connected ? 0.95 : board ? 0.68 : 0.8}
            fill={board && !schematic ? '#364254' : PIN_COLORS[type]} strokeWidth="0.32"
            stroke={board ? connected ? '#f59e0b' : 'none' : 'var(--bg-canvas)'} />;
        })}
      </g>;
    })}
    <NetTags tags={nets.tags} />
  </>;
}

/** Fit the actual text, callouts, routed paths, outlying pads and rotated parts.
 * Comparisons deliberately use one world-space rectangle for both revisions. */
export const DrawingSheets = memo(function DrawingSheets({ sheets, titles, svgRef, dark, annotation, ...options }: Options & {
  sheets: DrawingSheet[]; titles: string[]; svgRef?: Ref<SVGSVGElement>; annotation?: (sheet: DrawingSheet) => ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const nodes = Array.from(root.current!.querySelectorAll('svg'));
    const boxes = nodes.map((svg) => svg.querySelector<SVGGElement>('[data-ink]')!.getBBox()).filter((b) => b.width || b.height);
    const x = boxes.length ? Math.min(...boxes.map((b) => b.x)) : 0;
    const y = boxes.length ? Math.min(...boxes.map((b) => b.y)) : 0;
    const w = Math.max(1, ...boxes.map((b) => b.x + b.width - x));
    const h = Math.max(1, ...boxes.map((b) => b.y + b.height - y));
    const pad = Math.max(3, Math.max(w, h) * 0.05);
    for (const svg of nodes) {
      const rect = { x: x - pad, y: y - pad, width: w + 2 * pad, height: h + 2 * pad };
      svg.setAttribute('viewBox', Object.values(rect).join(' '));
      const bg = svg.querySelector('[data-paper]')!;
      for (const [key, value] of Object.entries(rect)) bg.setAttribute(key, String(value));
    }
  }, [sheets, options.pinNames, options.silkscreen, options.wireNumbers, annotation]);
  const paper = dark ? '#1b1d20' : '#ffffff';
  return <div className="drawing-sheets" ref={root}>
    {sheets.map((sheet, i) => <figure key={i}>
      {sheets.length > 1 && <figcaption>{titles[i]}</figcaption>}
      <svg ref={i ? undefined : svgRef} data-theme={dark ? 'dark' : 'light'} fontFamily="ui-monospace, monospace"
        style={{ '--bg-canvas': paper } as CSSProperties} role="img" aria-label={titles[i]}>
        <title>{titles[i]}</title>
        <rect data-paper="" fill={paper} />
        <g data-ink=""><SheetInk sheet={sheet} {...options} />{annotation?.(sheet)}</g>
      </svg>
    </figure>)}
  </div>;
});
