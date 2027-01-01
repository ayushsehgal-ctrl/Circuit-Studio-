import type {
  CircuitData,
  ComponentDefinition,
  PinDefinition,
  PinRef,
  Wire,
} from '../types/circuit';

export const ARDUINO_PIN_WIRE_LIMIT = 1;
export const DEFAULT_PIN_WIRE_LIMIT = 4;

export type WireBlockCode =
  | 'self-wire'
  | 'duplicate-wire'
  | 'pin-limit'
  | 'invalid-part'
  | 'invalid-wire';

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

export function hasPartConnections(circuit: CircuitData, instanceId: string): boolean {
  return circuit.wires.some((w) => w.from.instanceId === instanceId || w.to.instanceId === instanceId)
    || !!circuit.netLabels?.some(({ target }) => 'instanceId' in target && target.instanceId === instanceId);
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

/**
 * Parses the positive integer suffix of a wire label like "W1" or "W12".
 */
export function parseWireNumber(label: string | undefined): number | null {
  if (!label) return null;
  const m = /^W(\d+)$/i.exec(label.trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Ensures every wire in `circuit` has a stable, unique `W<n>` label and returns
 * a normalized CircuitData with an up-to-date monotonic `nextWireNumber`.
 * Existing valid unique labels are never renumbered.
 */
export function ensureCircuitWireLabels(circuit: CircuitData): CircuitData {
  const used = new Set<number>();
  let maxNum = 0;

  for (const w of circuit.wires) {
    const n = parseWireNumber(w.label);
    if (n !== null && !used.has(n)) {
      used.add(n);
      if (n > maxNum) maxNum = n;
    }
  }

  let cursor = 1;
  const takeLowestUnused = (): number => {
    while (used.has(cursor)) cursor += 1;
    const assigned = cursor;
    used.add(assigned);
    if (assigned > maxNum) maxNum = assigned;
    cursor += 1;
    return assigned;
  };

  const seenInPass = new Set<number>();
  let changed = false;
  const nextWires = circuit.wires.map((w) => {
    const n = parseWireNumber(w.label);
    if (n !== null && !seenInPass.has(n)) {
      seenInPass.add(n);
      const canonical = `W${n}`;
      if (w.label !== canonical) {
        changed = true;
        return { ...w, label: canonical };
      }
      return w;
    }
    changed = true;
    return { ...w, label: `W${takeLowestUnused()}` };
  });

  const nextWireNumber = Math.max(circuit.nextWireNumber ?? 1, maxNum + 1);
  if (!changed && circuit.nextWireNumber === nextWireNumber) {
    return circuit;
  }
  return {
    ...circuit,
    wires: nextWires,
    nextWireNumber,
  };
}

/**
 * Allocates the next stable wire label (e.g. "W3") and updated `nextWireNumber`
 * without ever reusing a label currently in use or lower than `nextWireNumber`.
 */
export function allocateNextWireLabel(circuit: CircuitData): {
  label: string;
  nextWireNumber: number;
} {
  const used = new Set<number>();
  let maxExisting = 0;
  for (const w of circuit.wires) {
    const n = parseWireNumber(w.label);
    if (n !== null) {
      used.add(n);
      if (n > maxExisting) maxExisting = n;
    }
  }
  let candidate = Math.max(circuit.nextWireNumber ?? 1, maxExisting + 1);
  while (used.has(candidate)) {
    candidate += 1;
  }
  return {
    label: `W${candidate}`,
    nextWireNumber: candidate + 1,
  };
}

/**
 * Returns the display label for a wire (falls back to W<index+1> if unlabelled).
 */
export function getWireDisplayLabel(wire: Pick<Wire, 'label'>, fallbackIndex = 0): string {
  const trimmed = wire.label?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : `W${fallbackIndex + 1}`;
}

/**
 * Formats a wire with its stable number and readable endpoints: "W1 · U1 D13 → D1 anode".
 */
export function formatWireSummary(
  wire: Pick<Wire, 'label' | 'from' | 'to'>,
  circuit: CircuitData,
  library: Record<string, ComponentDefinition>,
  fallbackIndex = 0
): string {
  const tag = getWireDisplayLabel(wire, fallbackIndex);
  return `${tag} · ${formatWireEndpoints(wire, circuit, library)}`;
}

export function getPinWireLimit(
  pinRef: PinRef,
  circuit: CircuitData,
  library: Record<string, ComponentDefinition>
): number {
  const inst = circuit.instances.find((i) => i.id === pinRef.instanceId);
  const def = inst ? library[inst.componentId] : undefined;
  if (def?.model3D.builtinType === 'breadboard') return 1;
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
  library: Record<string, ComponentDefinition>,
  ignoreWireId?: string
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

  const activeWires = ignoreWireId
    ? circuit.wires.filter((w) => w.id !== ignoreWireId)
    : circuit.wires;

  const hasDuplicate = activeWires.some((w) =>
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
  const fromCount = countPinConnections(from, activeWires);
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
  const toCount = countPinConnections(to, activeWires);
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

/**
 * Validates reconnecting one end of an existing wire to a new pin.
 */
export function validateReconnectWireEnd(
  wireId: string,
  end: 'from' | 'to',
  newPin: PinRef,
  circuit: CircuitData,
  library: Record<string, ComponentDefinition>
): WireValidationResult {
  const wire = circuit.wires.find((w) => w.id === wireId);
  if (!wire) {
    return { ok: false, code: 'invalid-wire', message: 'Wire not found.' };
  }
  const nextFrom = end === 'from' ? newPin : wire.from;
  const nextTo = end === 'to' ? newPin : wire.to;
  return validateNewWire(nextFrom, nextTo, circuit, library, wireId);
}

/**
 * Validates inserting a two-pin component instance in series into an existing wire.
 * The wire (A -> B) will be split into (A -> partPinA) and (partPinB -> B).
 */
export function validateInsertInWire(
  instanceId: string,
  wireId: string,
  circuit: CircuitData,
  library: Record<string, ComponentDefinition>,
  reversed = false
): WireValidationResult {
  const inst = circuit.instances.find((i) => i.id === instanceId);
  const def = inst ? library[inst.componentId] : undefined;
  if (!inst || !def || def.pins.length !== 2) {
    return {
      ok: false,
      code: 'invalid-part',
      message: 'Only two-pin components can be inserted into a wire.',
    };
  }

  const wire = circuit.wires.find((w) => w.id === wireId);
  if (!wire) {
    return {
      ok: false,
      code: 'invalid-wire',
      message: 'Selected wire no longer exists.',
    };
  }

  if (wire.from.instanceId === instanceId || wire.to.instanceId === instanceId) {
    return {
      ok: false,
      code: 'self-wire',
      message: `${inst.label} is already connected to ${getWireDisplayLabel(wire)}.`,
    };
  }

  const entryPin: PinRef = {
    instanceId,
    pinId: reversed ? def.pins[1].id : def.pins[0].id,
  };
  const exitPin: PinRef = {
    instanceId,
    pinId: reversed ? def.pins[0].id : def.pins[1].id,
  };

  // Simulate removing `wire` and adding the two new segments sequentially
  const wiresWithoutTarget = circuit.wires.filter((w) => w.id !== wireId);
  const tempCircuit1: CircuitData = { ...circuit, wires: wiresWithoutTarget };
  const check1 = validateNewWire(wire.from, entryPin, tempCircuit1, library);
  if (!check1.ok) return check1;

  const tempCircuit2: CircuitData = {
    ...circuit,
    wires: [
      ...wiresWithoutTarget,
      { id: '__temp_insert_1', from: wire.from, to: entryPin, color: wire.color },
    ],
  };
  const check2 = validateNewWire(exitPin, wire.to, tempCircuit2, library);
  if (!check2.ok) return check2;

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
