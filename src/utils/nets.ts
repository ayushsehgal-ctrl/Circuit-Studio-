import type { CircuitData, NetLabel, NetTarget, SignalBus } from '../types/circuit';

export const MAX_NET_LABELS = 10_000;
export const MAX_BUSES = 64;
export const MAX_BUS_WIDTH = 64;
export const NAME_PATTERN = /^[a-zA-Z0-9_+./#-]{1,40}$/;

export function targetKey(target: NetTarget) {
  return 'wireId' in target ? `wire:${target.wireId}` : JSON.stringify([target.instanceId, target.pinId]);
}

export function busTap(name: string) {
  const match = /^(.+)\[(0|[1-9]\d?)\]$/.exec(name);
  return match ? { bus: match[1], index: Number(match[2]) } : null;
}

export function netNameError(name: string, buses: SignalBus[] = []) {
  const tap = busTap(name);
  if (tap) {
    const bus = buses.find((b) => b.name === tap.bus);
    if (!bus) return `Create bus ${tap.bus} first.`;
    if (tap.index >= bus.width) return `Use an index from 0 to ${bus.width - 1}.`;
  } else if (!NAME_PATTERN.test(name)) {
    return 'Use 1–40 letters, numbers or _ + - . / #, or a bus lane such as DATA[0].';
  } else if (buses.some((b) => b.name === name)) {
    return `Choose a lane, e.g. ${name}[0].`;
  }
  return null;
}

export function netMetadataError({ buses = [], netLabels = [] }: CircuitData) {
  if (new Set(buses.map((bus) => bus.name)).size !== buses.length) return 'Duplicate bus name.';
  const targets = new Set<string>();
  for (const { name, target } of netLabels) {
    const error = netNameError(name, buses);
    if (error) return error;
    const key = targetKey(target);
    if (targets.has(key)) return 'A pin or wire can only have one label.';
    targets.add(key);
  }
  return null;
}

/** Rename every tap atomically, or detach taps when removing the whole bus. */
export function editBus(circuit: CircuitData, original: string | null, bus: SignalBus | null): CircuitData | string {
  const buses = circuit.buses ?? [];
  if (original !== null && !buses.some((b) => b.name === original)) return 'Bus no longer exists.';
  if (bus) {
    if (!NAME_PATTERN.test(bus.name)) return 'Enter a bus name of 1–40 letters, numbers or _ + - . / #.';
    if (!Number.isInteger(bus.width) || bus.width < 2 || bus.width > MAX_BUS_WIDTH) {
      return `Bus width must be 2–${MAX_BUS_WIDTH}.`;
    }
    if (original === null && buses.length >= MAX_BUSES) return `Maximum of ${MAX_BUSES} buses reached.`;
    if (buses.some((b) => b.name !== original && b.name === bus.name)
      || circuit.netLabels?.some((l) => l.name === bus.name)) return 'Name already in use.';
  }
  const labels: NetLabel[] = [];
  for (const label of circuit.netLabels ?? []) {
    const tap = busTap(label.name);
    if (!tap || tap.bus !== original) labels.push(label);
    else if (bus) {
      if (tap.index >= bus.width) return `Disconnect ${label.name} before reducing the width.`;
      labels.push({ ...label, name: `${bus.name}[${tap.index}]` });
    }
  }
  return {
    ...circuit,
    netLabels: labels,
    buses: original === null && bus ? [...buses, bus]
      : buses.flatMap((b) => b.name !== original ? [b] : bus ? [bus] : []),
  };
}
