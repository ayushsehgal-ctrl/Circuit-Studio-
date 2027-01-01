import type { NetTarget } from '../types/circuit';
import type { NetLayout } from '../utils/netLayout';
import { targetKey } from '../utils/nets';

export function BusSpines({ spines }: Pick<NetLayout, 'spines'>) {
  return (
    <g pointerEvents="none" stroke="var(--bus-color)" fill="none">
      {spines.map(({ name, left, right, y, taps }) => (
        <g key={name} data-bus={name}>
          <path d={`M${left} ${y} H${right}`} strokeWidth={1.5} />
          <text x={left} y={y - 2} fill="var(--bus-color)" stroke="none" fontSize={3} fontWeight="bold">{name}</text>
          {taps.map((t) => <path key={targetKey(t.target)} d={`M${t.x + 3} ${y} l-3 3 V${t.y}`}
            strokeWidth={0.55} strokeDasharray="2 1" />)}
        </g>
      ))}
    </g>
  );
}

export function NetTags({ tags, inspect }: Pick<NetLayout, 'tags'> & { inspect?: (target: NetTarget) => void }) {
  return (
    <g fontFamily="ui-monospace, monospace" fontWeight="600" fontSize={2.65} textAnchor="middle">
      {tags.map(({ name, target, at, x, y, width, bus }) => (
        <g key={targetKey(target)} data-net={name} color={bus ? 'var(--bus-color)' : 'var(--net-color)'}
          style={inspect && { cursor: 'pointer' }} onPointerDown={inspect && ((e) => { e.stopPropagation(); inspect(target); })}>
          <line x1={at.x} x2={x} y1={at.y} y2={y} stroke="currentColor" strokeWidth={0.45} pointerEvents="none" />
          <rect x={x - width / 2} y={y - 2.1} width={width} height={4.2} rx={0.7}
            fill="var(--bg-canvas)" stroke="currentColor" strokeWidth={0.35} />
          <text x={x} y={y} fill="currentColor" dominantBaseline="central">{name}</text>
        </g>
      ))}
    </g>
  );
}
