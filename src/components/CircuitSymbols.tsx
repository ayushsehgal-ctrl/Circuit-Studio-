import { memo } from 'react';
import { BOARD_COLUMNS, BOARD_PITCH, BOARD_ROWS, columnX } from '../data/breadboard';
import { classifyComponent } from '../simulation/netlist';
import type { ComponentDefinition, ComponentInstance } from '../types/circuit';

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

export function SchematicSymbol({ def, instance, lit }: {
  def: ComponentDefinition;
  instance: ComponentInstance;
  lit?: boolean;
}) {
  const kind = classifyComponent(def);
  const { width, depth } = def.dimensions;
  const color = lit ? 'var(--danger-text)' : 'var(--text-primary)';
  const closed = instance.properties?.closed;
  const bg = 'var(--bg-canvas)';
  const value = kind === 'resistor' ? `${instance.properties?.resistanceOhm ?? def.electricalLimits.resistanceOhm ?? 220} Ω`
    : kind === 'battery' ? `${instance.properties?.voltageV ?? def.electricalLimits.maxVoltageV ?? 9} V` : '';
  const module = kind === 'arduino-uno' || kind === 'unsupported' || def.pins.length !== 2;
  return (
    <g className="schematic-symbol" data-kind={kind} stroke={color} strokeWidth={0.8}
      fill="none" strokeLinejoin="round" strokeLinecap="round" fontFamily="ui-monospace, monospace">
      <rect x={-width / 2} y={-depth / 2} width={width} height={depth} fill="transparent" stroke="none" />
      {module ? (
        <>
          <rect x={-24} y={-depth / 2} width={48} height={depth} fill={bg} />
          <text y={1} textAnchor="middle" fontSize={3.5} fontWeight="700" fill={color} stroke="none">
            {kind === 'arduino-uno' ? 'UNO R3' : def.name.slice(0, 8)}
          </text>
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
      ) : kind === 'led' ? (
        <>
          <path d="M-12.5 0 H12.5 M3 -4 V4 M-3 -4 L3 0 -3 4 Z" fill={lit ? color : bg} />
          <path d="M0 -4 l3 -3 m-1.7 0 h1.7 v1.7 M4 -3 l3 -3 m-1.7 0 h1.7 v1.7" strokeWidth={0.6} />
        </>
      ) : kind === 'battery' ? (
        <>
          <path d="M-12.5 0 H-3 M-3 -4 V4 M-1 -2 V2 M1 -4 V4 M3 -2 V2 M3 0 H12.5" />
          <path d="M-9 -3 H-6 M-7.5 -4.5 V-1.5 M6 -3 H9" strokeWidth={0.5} />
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
