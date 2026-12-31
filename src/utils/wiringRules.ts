import type {
  CircuitData,
  ComponentDefinition,
  PinDefinition,
  PinRef,
  Wire,
} from '../types/circuit';

export const ARDUINO_PIN_WIRE_LIMIT = 1;
export const DEFAULT_PIN_WIRE_LIMIT = 4;

export type WireBlockCode = 'self-wire' | 'duplicate-wire' | 'pin-limit';

export interface WireValidationOk {
  ok: true;
}

export interface WireValidationBlocked {
  ok: false;
  code: WireBlockCode;
  message: string;
  pinRef?: PinRef;
  limit?: number;
}

export type WireValidationResult = WireValidationOk | WireValidationBlocked;

export interface OverLimitPinIssue {
  pinRef: PinRef;
  label: string;
  count: number;
  limit: number;
}

export interface CircuitWiringAudit {
  overLimitPins: OverLimitPinIssue[];
  duplicateWireIds: string[];
  selfWireIds: string[];
  hasWarnings: boolean;
  summary: string | null;
}

export function isArduinoComponent(def: ComponentDefinition | undefined): boolean {
  if (!def) return false;
  return def.id === 'builtin-arduino-uno' || def.model3D.builtinType === 'arduino-uno';
}

export function pinRefKey(ref: PinRef): string {
  return `${ref.instanceId}:${ref.pinId}`;
}

export function samePinRef(a: PinRef, b: PinRef): boolean {
  return a.instanceId === b.instanceId && a.pinId === b.pinId;
}

export function isSameWireConnection(
  aFrom: PinRef,
  aTo: PinRef,
  bFrom: PinRef,
  bTo: PinRef
): boolean {
  return (
    (samePinRef(aFrom, bFrom) && samePinRef(aTo, bTo)) ||
    (samePinRef(aFrom, bTo) && samePinRef(aTo, bFrom))
  );
}

export function formatPinDisplayName(
  pin: PinDefinition | undefined,
  fallbackPinId: string
): string {
  if (!pin) return fallbackPinId;
  const trimmed = pin.name.trim();
  if (trimmed === '-') return '−';
  if (pin.id === 'anode' && /^anode\b/i.test(trimmed)) return 'anode';
  if (pin.id === 'cathode' && /^cathode\b/i.test(trimmed)) return 'cathode';
  return trimmed || fallbackPinId;
}

export function formatPinEndpoint(
  pinRef: PinRef,
  circuit: CircuitData,
  library: Record<string, ComponentDefinition>
): string {
  const inst = circuit.instances.find((i) => i.id === pinRef.instanceId);
  const def = inst ? library[inst.componentId] : undefined;
  const pin = def?.pins.find((p) => p.id === pinRef.pinId);
  const instLabel = inst?.label?.trim() || pinRef.instanceId;
  const pinLabel = formatPinDisplayName(pin, pinRef.pinId);
  return `${instLabel} ${pinLabel}`;
}

export function formatWireEndpoints(
  wire: Pick<Wire, 'from' | 'to'>,
  circuit: CircuitData,
  library: Record<string, ComponentDefinition>
): string {
  const fromText = formatPinEndpoint(wire.from, circuit, library);
  const toText = formatPinEndpoint(wire.to, circuit, library);
  return `${fromText} → ${toText}`;
}

export function getPinWireLimit(
  pinRef: PinRef,
  circuit: CircuitData,
  library: Record<string, ComponentDefinition>
): number {
  const inst = circuit.instances.find((i) => i.id === pinRef.instanceId);
  const def = inst ? library[inst.componentId] : undefined;
  return isArduinoComponent(def) ? ARDUINO_PIN_WIRE_LIMIT : DEFAULT_PIN_WIRE_LIMIT;
}

export function countPinConnections(pinRef: PinRef, wires: Wire[]): number {
  let count = 0;
  for (const w of wires) {
    if (samePinRef(w.from, pinRef) || samePinRef(w.to, pinRef)) {
      count += 1;
    }
  }
  return count;
}

export function validateNewWire(
  from: PinRef,
  to: PinRef,
  circuit: CircuitData,
  library: Record<string, ComponentDefinition>
): WireValidationResult {
  const fromLabel = formatPinEndpoint(from, circuit, library);
  const toLabel = formatPinEndpoint(to, circuit, library);

  if (samePinRef(from, to)) {
    return {
      ok: false,
      code: 'self-wire',
      message: `Cannot connect ${fromLabel} to itself.`,
      pinRef: from,
    };
  }

  const hasDuplicate = circuit.wires.some((w) =>
    isSameWireConnection(w.from, w.to, from, to)
  );
  if (hasDuplicate) {
    return {
      ok: false,
      code: 'duplicate-wire',
      message: `Wire already exists between ${fromLabel} and ${toLabel}.`,
    };
  }

  const fromLimit = getPinWireLimit(from, circuit, library);
  const fromCount = countPinConnections(from, circuit.wires);
  if (fromCount >= fromLimit) {
    return {
      ok: false,
      code: 'pin-limit',
      message: `${fromLabel} is at its limit (${fromLimit} ${fromLimit === 1 ? 'wire' : 'wires'} max).`,
      pinRef: from,
      limit: fromLimit,
    };
  }

  const toLimit = getPinWireLimit(to, circuit, library);
  const toCount = countPinConnections(to, circuit.wires);
  if (toCount >= toLimit) {
    return {
      ok: false,
      code: 'pin-limit',
      message: `${toLabel} is at its limit (${toLimit} ${toLimit === 1 ? 'wire' : 'wires'} max).`,
      pinRef: to,
      limit: toLimit,
    };
  }

  return { ok: true };
}

export function auditCircuitWiring(
  circuit: CircuitData,
  library: Record<string, ComponentDefinition>
): CircuitWiringAudit {
  const pinCounts = new Map<string, { ref: PinRef; count: number }>();
  const seenPairs = new Set<string>();
  const duplicateWireIds: string[] = [];
  const selfWireIds: string[] = [];

  for (const w of circuit.wires) {
    const fromKey = pinRefKey(w.from);
    const toKey = pinRefKey(w.to);

    if (fromKey === toKey) {
      selfWireIds.push(w.id);
      const entry = pinCounts.get(fromKey);
      if (entry) entry.count += 1;
      else pinCounts.set(fromKey, { ref: w.from, count: 1 });
    } else {
      const pairKey = fromKey < toKey ? `${fromKey}|${toKey}` : `${toKey}|${fromKey}`;
      if (seenPairs.has(pairKey)) {
        duplicateWireIds.push(w.id);
      } else {
        seenPairs.add(pairKey);
      }

      const fromEntry = pinCounts.get(fromKey);
      if (fromEntry) fromEntry.count += 1;
      else pinCounts.set(fromKey, { ref: w.from, count: 1 });

      const toEntry = pinCounts.get(toKey);
      if (toEntry) toEntry.count += 1;
      else pinCounts.set(toKey, { ref: w.to, count: 1 });
    }
  }

  const overLimitPins: OverLimitPinIssue[] = [];
  for (const { ref, count } of pinCounts.values()) {
    const limit = getPinWireLimit(ref, circuit, library);
    if (count > limit) {
      overLimitPins.push({
        pinRef: ref,
        label: formatPinEndpoint(ref, circuit, library),
        count,
        limit,
      });
    }
  }

  const parts: string[] = [];
  if (overLimitPins.length === 1) {
    const p = overLimitPins[0];
    parts.push(`${p.label} has ${p.count}/${p.limit} wires`);
  } else if (overLimitPins.length > 1) {
    const preview = overLimitPins
      .slice(0, 3)
      .map((p) => `${p.label} (${p.count}/${p.limit})`)
      .join(', ');
    const more = overLimitPins.length > 3 ? ` +${overLimitPins.length - 3} more` : '';
    parts.push(`${overLimitPins.length} pins exceed wire limits (${preview}${more})`);
  }

  if (duplicateWireIds.length > 0) {
    parts.push(
      `${duplicateWireIds.length} duplicate ${duplicateWireIds.length === 1 ? 'wire' : 'wires'}`
    );
  }

  if (selfWireIds.length > 0) {
    parts.push(
      `${selfWireIds.length} self-connected ${selfWireIds.length === 1 ? 'wire' : 'wires'}`
    );
  }

  const hasWarnings = parts.length > 0;
  return {
    overLimitPins,
    duplicateWireIds,
    selfWireIds,
    hasWarnings,
    summary: hasWarnings ? parts.join('; ') : null,
  };
}
