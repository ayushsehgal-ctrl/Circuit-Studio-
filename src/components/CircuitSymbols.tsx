import { memo } from 'react';
import { BOARD_COLUMNS, BOARD_PITCH, BOARD_ROWS, columnX } from '../data/breadboard';
import { SEGMENTS } from '../data/display';
import { classifyComponent } from '../simulation/netlist';
import { servoPose } from '../simulation/servo';
import type { ComponentSimResult } from '../simulation/dcSolver';
import type { BuiltinComponentType, ComponentDefinition, ComponentInstance } from '../types/circuit';
import { motorIndicatorDeg } from '../utils/drawing';

const SYMBOL_NAMES: Partial<Record<BuiltinComponentType, string>> = {
  'arduino-uno': 'UNO R3', esp32: 'ESP32', servo: 'SERVO', 'motor-driver': 'H-BRIDGE',
  'temperature-sensor': 'TMP36', 'light-sensor': 'LDR', 'distance-sensor': 'RANGE',
};

/** Solderless breadboard in the physical view; a matrix of shorting bars in the schematic. */
export const BreadboardSurface = memo(function BreadboardSurface({ schematic }: { schematic: boolean }) {
  const ink = schematic ? 'var(--text-secondary)' : '#435067';
  return (
    <g fontFamily="ui-monospace, monospace" fontSize="1.85" fontWeight="600" textAnchor="middle" fill={ink}>
      <rect x={-26} y={-26} width={52} height={52} rx={schematic ? 0 : 2}
        stroke={schematic ? ink : '#94a3b8'} strokeWidth={0.5} fill={schematic ? 'var(--bg-canvas)' : '#e3e8ee'} />
      {!schematic && <rect x={-25.6} y={-1.9} width={51.2} height={3.8} rx={0.5} fill="#c5cdd8" />}
      {BOARD_ROWS.map(([id, label, offset]) => {
        const y = offset * BOARD_PITCH;
        const rail = id.length === 2;
        const color = rail ? id.endsWith('p') ? '#d3494d' : '#2480d6' : ink;
        return (
          <g key={id} fill={color}>
            {rail && <path d={`M -21 ${schematic ? y : y + Math.sign(y) * (Math.abs(offset) > 8 ? 1.75 : -1.75)} h 42`}
              stroke={color} strokeWidth={0.55} />}
            {[-23.5, 23.5].map((x) => <text key={x} x={x} y={y + 0.65} fontSize={rail ? 2.8 : 1.85}>
              {rail ? label.slice(-1) : label}
            </text>)}
          </g>
        );
      })}
      {Array.from({ length: BOARD_COLUMNS }, (_, i) => (
        <g key={i} transform={`translate(${columnX(i)},0)`}>
          {(i === 0 || i === BOARD_COLUMNS - 1 || (i + 1) % 5 === 0) && <text y={0.7}>{i + 1}</text>}
          {schematic && <path stroke={ink} strokeWidth={0.45} d="M0 -13.97 V-3.81 M0 3.81 V13.97" />}
        </g>
      ))}
    </g>
  );
});

export function SegmentFace({ mask = 0 }: { mask?: number }) {
  return <g stroke="none" pointerEvents="none">
    <rect x={-9} y={-11} width={18} height={22} rx={1} fill="#131821" />
    {SEGMENTS.map(({ id, x, y, vertical }, i) => {
      const on = !!(mask & (1 << i));
      return <g key={id} data-segment={id} data-lit={on} fill={on ? '#ff5247' : '#3f2a32'}
        transform={`translate(${x} ${y}) rotate(${vertical ? 90 : 0})`}>
        {id === 'dp' ? <circle r={1.05} /> : <path d="M-3.7 0L-2.8 -1H2.8L3.7 0L2.8 1H-2.8Z" />}
      </g>;
    })}
  </g>;
}

/** The interactive editor and static drawings use identical symbol bodies. */
export function PartSymbol({ def, instance, schematic, uri, symbolId, sim }: {
  def: ComponentDefinition; instance: ComponentInstance; schematic: boolean; uri?: string; symbolId?: string; sim?: ComponentSimResult;
}) {
  const kind = classifyComponent(def);
  if (kind === 'breadboard') return null; // The board surface sits below the wires.
  if (schematic) return <SchematicSymbol def={def} instance={instance} lit={sim?.ledLit} sim={sim} />;
  const { width, depth } = def.dimensions;
  const box = { x: -width / 2, y: -depth / 2, width, height: depth };
  const closed = instance.properties?.closed;
  return <>
    {symbolId ? <use href={`#${symbolId}`} /> : uri ? <image href={uri} {...box} preserveAspectRatio="none" />
      : <rect {...box} rx="2" fill="#1e293b" stroke="#64748b" strokeWidth="0.8" />}
    {kind === 'potentiometer' && <path d="M0 -5V-1.5" stroke="#ffce74" strokeWidth="1.2" pointerEvents="none"
      transform={`rotate(${((instance.properties?.wiperPercent ?? 50) - 50) * 2.7})`} />}
    {kind === 'button' && sim?.switchClosed && <g pointerEvents="none">
      <circle r="3.7" fill="#742c32"/><circle r="2.8" fill="#ef925b"/>
    </g>}
    {kind === 'display' && <SegmentFace mask={sim?.segmentMask} />}
    {kind === 'relay' && sim?.switchClosed && <g pointerEvents="none">
      <circle cx="-13" cy="-6" r="1.3" fill="#58ffa3" />
      <path d="M2 0L-3 -4" stroke="#235eae" strokeWidth="1.3" />
      <path d="M7 0H2L-3 4H-6" fill="none" stroke="white" strokeWidth=".6" />
    </g>}
    {kind === 'servo' && <g transform={`translate(8 0) rotate(${(servoPose(sim)?.[0]?.angleDeg ?? 0) - 90})`} pointerEvents="none">
      <path d="M-2 0L-1.5 -10H1.5L2 0Z" fill="#eff3fa" />
      <circle r="2.6" fill="#fff" />
      {[0, -4, -6, -8].map((y) => <circle key={y} cy={y} r={y ? 0.45 : 1} fill="#5e697b" />)}
    </g>}
    {kind === 'switch' && <line x1={-8} y1={0} x2={closed ? 8 : 6} y2={closed ? 0 : -5.5}
      stroke={closed ? '#10b981' : '#f59e0b'} strokeWidth="1.6" strokeLinecap="round" pointerEvents="none" />}
    {kind === 'led' && sim?.ledLit && <circle r={2.5} fill="#ef4444" stroke="#fca5a5" strokeWidth="0.6"
      fillOpacity={0.45 + (sim.ledBrightness ?? 0.5) * 0.55} pointerEvents="none" />}
    {kind === 'dc-motor' && (sim?.motion || !!sim?.motorRpm) && <g pointerEvents="none"
      transform={`rotate(${motorIndicatorDeg(sim.motorTurns)})`} stroke={sim.motorRpm ? '#38bdf8' : '#94a3b8'}>
      <line x1="-8" y1="0" x2="8" y2="0" strokeWidth="1.4" strokeLinecap="round" />
      <line x1="0" y1="-8" x2="0" y2="8" strokeWidth="1.4" strokeLinecap="round" />
    </g>}
  </>;
}

export function SchematicSymbol({ def, instance, lit, sim }: {
  def: ComponentDefinition;
  instance: ComponentInstance;
  lit?: boolean;
  sim?: ComponentSimResult;
}) {
  const kind = classifyComponent(def);
  const { width, depth } = def.dimensions;
  const color = lit ? 'var(--danger-text)' : 'var(--text-primary)';
  const closed = instance.properties?.closed;
  const bg = 'var(--bg-canvas)';
  const value = kind === 'resistor' ? `${instance.properties?.resistanceOhm ?? def.electricalLimits.resistanceOhm ?? 220} Ω`
    : kind === 'potentiometer' ? `${instance.properties?.resistanceOhm ?? 10000} Ω`
    : kind === 'capacitor' ? `${instance.properties?.capacitanceUf ?? 100} µF`
    : kind === 'diode' ? `${instance.properties?.forwardVoltageV ?? 0.7} V`
    : kind === 'signal-generator' ? `${instance.properties?.frequencyHz ?? 10} Hz`
    : kind === 'bench-supply' ? `${instance.properties?.setVoltageV ?? 5} V`
    : kind === 'led' && instance.properties?.seriesResistanceOhm ? `+ ${instance.properties.seriesResistanceOhm} Ω`
    : kind === 'battery' ? `${instance.properties?.voltageV ?? def.electricalLimits.maxVoltageV ?? 9} V` : '';
  const module = kind === 'arduino-uno' || kind === 'unsupported' || def.pins.length !== 2;
  return (
    <g className="schematic-symbol" data-kind={kind} stroke={color} strokeWidth={0.8}
      fill="none" strokeLinejoin="round" strokeLinecap="round" fontFamily="ui-monospace, monospace">
      <rect x={-width / 2} y={-depth / 2} width={width} height={depth} fill="transparent" stroke="none" />
      {kind === 'potentiometer' ? (
        <>
          <path d="M-12.5 0H-7 l1.4 -3 2.8 6 2.8 -6 2.8 6 2.8 -6 1.4 3H12.5" />
          <path d="M0 -10V-3.7M-1.6 -5.3L0 -3.7L1.6 -5.3" />
          <text x={3} y={-7} fontSize={2.6} stroke="none" fill={color}>{instance.properties?.wiperPercent ?? 50}%</text>
        </>
      ) : kind === 'transistor' ? (
        <>
          <circle r={7} fill={bg} strokeWidth={0.4} />
          <path d="M-12.5 0 H-2 M-2 -4 V4 M-2 -2 L5 -6 V-7.5 H10 M-2 2 L5 6 V7.5 H10" />
          <path d={instance.properties?.polarity === 'pnp' ? 'M-1 2.6 L2.7 3.1 L1.3 5.5 Z' : 'M5 6 L1.1 5.4 L2.5 3 Z'} fill={color} stroke="none" />
          <text x={-8.5} y={9} textAnchor="middle" fontSize={3} stroke="none" fill={color}>{(instance.properties?.polarity ?? 'npn').toUpperCase()}</text>
        </>
      ) : module ? (
        <>
          <rect x={-24} y={-depth / 2} width={48} height={depth} fill={bg} />
          {kind === 'display' ? <SegmentFace mask={sim?.segmentMask} /> : kind === 'relay' ? <g>
            <rect x={-10} y={-4} width={4} height={8} />
            <path d="M-10 4L-6 -4M6 -5H13M6 5H13M-1 0H13" />
            <path d={`M-1 0L6 ${sim?.switchClosed ? 5 : -5}`} />
            <path d="M-6 0H-1" strokeDasharray="1 1" />
          </g> : <text y={1} textAnchor="middle" fontSize={3.5} fontWeight="700" fill={color} stroke="none">
            {(def.model3D.builtinType && SYMBOL_NAMES[def.model3D.builtinType]) ?? def.name.slice(0, 8)}
          </text>}
          {def.pins.map(({ id, name, position2D: { x, y } }) => (
            <g key={id}>
              <path d={`M${x} ${y} H${Math.sign(x) * 24}`} strokeWidth={0.55} />
              <text x={Math.sign(x) * 22.4} y={y} dominantBaseline="central" textAnchor={x < 0 ? 'start' : 'end'}
                fill="var(--text-secondary)" stroke="none" fontSize={2.8}>{name.length > 7 ? `${name.slice(0, 6)}…` : name}</text>
            </g>
          ))}
        </>
      ) : kind === 'resistor' ? (
        <path d="M-12.5 0 H-7 l1.4 -3 2.8 6 2.8 -6 2.8 6 2.8 -6 1.4 3 H12.5" />
      ) : kind === 'capacitor' ? (
        <path d="M-12.5 0 H-1.5 M-1.5 -4 V4 M1.5 -4 V4 M1.5 0 H12.5" />
      ) : kind === 'led' || kind === 'diode' ? (
        <>
          <path d="M-12.5 0 H12.5 M3 -4 V4 M-3 -4 L3 0 -3 4 Z" fill={lit ? color : bg} />
          {kind === 'led' && <path d="M0 -4 l3 -3 m-1.7 0 h1.7 v1.7 M4 -3 l3 -3 m-1.7 0 h1.7 v1.7" strokeWidth={0.6} />}
        </>
      ) : kind === 'bench-supply' ? (
        <>
          <path d="M-12.5 0H12.5" />
          <circle r={5} fill={bg} />
          <path d="M-3.6 0H-0.5M-2 -1.5V1.5M0.6 0H3.6" />
        </>
      ) : kind === 'signal-generator' ? (
        <>
          <path d="M-12.5 0H12.5 M-9 -3H-6M-7.5 -4.5V-1.5 M6 -3H9" strokeWidth={0.55} />
          <circle r={5} fill={bg} />
          <path d={instance.properties?.waveform === 'square' ? 'M-3 1.5V-1.5H0V1.5H3V-1.5'
            : instance.properties?.waveform === 'triangle' ? 'M-3 1.5L-1.5 -1.5L1.5 1.5L3 -1.5' : 'M-3 0Q-1.5 -4 0 0T3 0'} />
        </>
      ) : kind === 'battery' ? (
        <>
          <path d="M-12.5 0 H-3 M-3 -4 V4 M-1 -2 V2 M1 -4 V4 M3 -2 V2 M3 0 H12.5" />
          <path d="M-9 -3 H-6 M-7.5 -4.5 V-1.5 M6 -3 H9" strokeWidth={0.5} />
        </>
      ) : kind === 'button' ? (
        <>
          <path d="M-12.5 0H-4M4 0H12.5" />
          <path transform={`translate(0 ${sim?.switchClosed ? 0 : -3})`} d="M-5.5 0H5.5M0 0V-3M-2 -3H2" />
          <circle cx={-4} r={0.9} fill={bg} /><circle cx={4} r={0.9} fill={bg} />
        </>
      ) : kind === 'switch' ? (
        <>
          <path d={`M-12.5 0 H-5 L${closed ? '5 0' : '4 -5'} M5 0 H12.5`} />
          <circle cx={-5} cy={0} r={1} fill={bg} /><circle cx={5} cy={0} r={1} fill={bg} />
        </>
      ) : (
        <>
          <path d="M-12.5 0 H12.5 M-10 -3 H-7 M-8.5 -4.5 V-1.5 M7 -3 H10" />
          <circle r={5.2} fill={bg} />
          <text y={2} textAnchor="middle" fill={color} stroke="none" fontSize={6}>M</text>
        </>
      )}
      {value && <text y={7.6} textAnchor="middle" fontSize={3} stroke="none" fill="var(--text-secondary)">{value}</text>}
    </g>
  );
}
