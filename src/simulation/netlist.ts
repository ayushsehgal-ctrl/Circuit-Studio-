import { contactStrip } from '../data/breadboard';
import type { BuiltinComponentType, CircuitData, ComponentDefinition, PinRef } from '../types/circuit';

export function pinKey(instanceId: string, pinId: string): string {
  return `${instanceId}::${pinId}`;
}

export function classifyComponent(def?: ComponentDefinition): BuiltinComponentType | 'servo-rig' | 'unsupported' {
  if (def?.model3D.servoRig) return 'servo-rig';
  const kind = def?.model3D.builtinType ?? def?.symbol2D.builtinType;
  if (kind) return kind;
  switch (def?.id) {
    case 'builtin-battery': return 'battery';
    case 'builtin-arduino-uno': return 'arduino-uno';
    case 'builtin-resistor': return 'resistor';
    case 'builtin-switch': return 'switch';
    case 'builtin-led': return 'led';
    case 'builtin-dc-motor': return 'dc-motor';
    case 'builtin-breadboard': return 'breadboard';
    default: return 'unsupported';
  }
}

export class UnionFind {
  private parent = new Map<string, string>();

  find(key: string): string {
    if (!this.parent.has(key)) this.parent.set(key, key);
    let root = key;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    while (key !== root) {
      const next = this.parent.get(key)!;
      this.parent.set(key, root);
      key = next;
    }
    return root;
  }

  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

/** Known voltage differences across ideal sources. Each tree has its own
 * reference, so separate supplies can float or be connected in series. */
export class SourceVoltages<Net> {
  private links = new Map<Net, { parent: Net; volts: number }>();

  private find(net: Net) {
    let offset = 0;
    let link = this.links.get(net);
    while (link) {
      offset += link.volts;
      net = link.parent;
      link = this.links.get(net);
    }
    return { root: net, offset };
  }

  difference(positive: Net, negative: Net): number | null {
    const a = this.find(positive);
    const b = this.find(negative);
    return a.root === b.root ? a.offset - b.offset : null;
  }

  /** Return the existing voltage if this source would close a loop. */
  connect(positive: Net, negative: Net, volts: number): number | null {
    const a = this.find(positive);
    const b = this.find(negative);
    if (a.root === b.root) return a.offset - b.offset;
    this.links.set(a.root, { parent: b.root, volts: volts + b.offset - a.offset });
    return null;
  }
}

/** The editor, rule checks and simulator resolve connections from the same physical pin IDs. */
export function buildNetlist(circuit: CircuitData, library: Record<string, ComponentDefinition>) {
  const uf = new UnionFind();
  const kindMap = new Map<string, ReturnType<typeof classifyComponent>>();
  const pins = new Map<string, PinRef>();
  const wiredPins = new Set<string>();
  const key = (ref: PinRef) => pinKey(ref.instanceId, ref.pinId);

  for (const inst of circuit.instances) {
    const def = library[inst.componentId];
    const kind = classifyComponent(def);
    kindMap.set(inst.id, kind);
    if (!def) continue;
    const contacts = new Map<string, string>();
    for (const pin of def.pins) {
      const id = pinKey(inst.id, pin.id);
      pins.set(id, { instanceId: inst.id, pinId: pin.id });
      if (kind === 'breadboard') {
        const strip = contactStrip(pin.id);
        const first = contacts.get(strip);
        if (first) uf.union(id, first);
        else contacts.set(strip, id);
      }
    }
    if (kind === 'esp32') uf.union(pinKey(inst.id, 'gnd1'), pinKey(inst.id, 'gnd2'));
    if (kind === 'arduino-uno') {
      for (const [a, b] of [['gnd1', 'gnd2'], ['gnd1', 'gnd3'], ['5v', 'ioref'], ['a4', 'sda'], ['a5', 'scl']]) {
        uf.union(pinKey(inst.id, a), pinKey(inst.id, b));
      }
    }
  }

  const wirePins = new Map<string, string>();
  for (const wire of circuit.wires) {
    const a = key(wire.from);
    const b = key(wire.to);
    if (!pins.has(a) || !pins.has(b)) continue;
    uf.union(a, b);
    wirePins.set(wire.id, a);
    wiredPins.add(a);
    wiredPins.add(b);
  }

  // Full, case-sensitive names are the identity. A bus is a bundle, never a short across lanes.
  const namedPins = new Map<string, string>();
  for (const { name, target } of circuit.netLabels ?? []) {
    const id = 'wireId' in target ? wirePins.get(target.wireId) : key(target);
    if (!id || !pins.has(id)) continue;
    const first = namedPins.get(name);
    if (first) {
      uf.union(first, id);
      wiredPins.add(first);
      wiredPins.add(id);
    } else namedPins.set(name, id);
  }

  return { uf, pins, kindMap, wiredPins, wirePins, namedPins, root: (ref: PinRef) => uf.find(key(ref)) };
}
