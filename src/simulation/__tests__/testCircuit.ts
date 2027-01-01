import { BUILTIN_COMPONENTS } from '../../data/builtinComponents';
import type { CircuitData, ComponentInstanceProperties, BuiltinComponentType } from '../../types/circuit';

export const library = Object.fromEntries(BUILTIN_COMPONENTS.map((part) => [part.id, part]));

export function circuit(parts: [string, BuiltinComponentType, ComponentInstanceProperties?][], nets: string[]): CircuitData {
  return {
    instances: parts.map(([id, kind, properties]) => ({
      id, componentId: `builtin-${kind}`, label: id, position: { x: 0, y: 0, z: 0 }, rotationDeg: 0, properties,
    })),
    wires: [],
    netLabels: nets.flatMap((net, index) => net.split(' ').map((endpoint) => {
      const [instanceId, pinId] = endpoint.split('.');
      if (!library[`builtin-${parts.find(([id]) => id === instanceId)?.[1]}`]?.pins.some((p) => p.id === pinId)) {
        throw new Error(`Unknown endpoint: ${endpoint}`);
      }
      return { name: `N${index}`, target: { instanceId, pinId } };
    })),
  };
}
