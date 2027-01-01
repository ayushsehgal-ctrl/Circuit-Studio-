import type { CircuitData, ComponentDefinition, NetTarget, PinRef } from '../types/circuit';
import { busTap } from '../utils/nets';
import { auditCircuitWiring, formatPinEndpoint, getWireDisplayLabel } from '../utils/wiringRules';
import { buildNetlist, pinKey, SourceVoltages, UnionFind } from './netlist';
import { MODULE_SUPPLIES, trackResistance } from './moduleModels';
import { servoRigFor, servoSupplyIssue } from './servo';

export type IssueTarget = NetTarget | { instanceId: string };

export interface ElectricalIssue {
  id: string;
  code: 'missing-part' | 'invalid-wire' | 'self-wire' | 'duplicate-wire' | 'pin-limit'
    | 'orphan-label' | 'net-alias' | 'bus-short' | 'dangling-net' | 'unconnected-part'
    | 'unconnected-pin' | 'missing-ground' | 'no-source' | 'short-circuit' | 'supply-conflict'
    | 'bypassed' | 'reverse-bias' | 'led-resistor' | 'limit-exceeded';
  severity: 'error' | 'warning';
  title: string;
  message: string;
  target: IssueTarget;
}

/** Static ERC. No firmware execution, GPIO direction assumptions or DC matrix solve. */
export function checkElectricalRules(circuit: CircuitData, library: Record<string, ComponentDefinition>) {
  const issues: ElectricalIssue[] = [];
  function report(severity: ElectricalIssue['severity'], code: ElectricalIssue['code'],
    target: IssueTarget, title: string, message: string) {
    issues.push({ id: JSON.stringify([code, target]), severity, code, target, title, message });
  }

  const { pins, uf, kindMap, wiredPins, wirePins, root } = buildNetlist(circuit, library);
  const describe = (ref: PinRef) => formatPinEndpoint(ref, circuit, library);
  const audit = auditCircuitWiring(circuit, library);
  const duplicates = new Set(audit.duplicateWireIds);
  const self = new Set(audit.selfWireIds);
  const wires = new Map(circuit.wires.map((wire, i) => [wire.id, getWireDisplayLabel(wire, i)]));
  const nets = new Map<string, NetTarget>();
  for (const wire of circuit.wires) {
    const target = { wireId: wire.id };
    const label = wires.get(wire.id);
    if (!wirePins.has(wire.id)) {
      report('error', 'invalid-wire', target, `${label} · Missing endpoint`,
        `Check ${describe(wire.from)} → ${describe(wire.to)}. Remove or reconnect the broken wire.`);
    } else if (self.has(wire.id)) {
      report('error', 'self-wire', target, `${label} · Self-connection`, `Both ends go to ${describe(wire.from)}.`);
    } else if (duplicates.has(wire.id)) {
      report('error', 'duplicate-wire', target, `${label} · Duplicate wire`,
        `Another wire already joins ${describe(wire.from)} and ${describe(wire.to)}.`);
    } else nets.set(root(wire.from), target);
  }
  for (const { pinRef, count, limit, label } of audit.overLimitPins) {
    report('error', 'pin-limit', pinRef, `${label} · Too many wires`,
      `${count} connected, maximum ${limit}. Move the extra wires to a tie strip.`);
  }

  const attached = new Set(wiredPins);
  const names = new Map<string, string>();
  const lanes = new Map<string, string>();
  const seen = new Set<string>();
  for (const { name, target } of circuit.netLabels ?? []) {
    const key = 'wireId' in target ? wirePins.get(target.wireId) : pinKey(target.instanceId, target.pinId);
    if (!key || !pins.has(key)) {
      if ('wireId' in target && wires.has(target.wireId)) continue; // already reported the broken wire
      report('error', 'orphan-label', target, `${name} · Missing target`,
        'The labelled pin or wire no longer exists. Restore the component or remove the label.');
      continue;
    }
    attached.add(key);
    if (seen.has(name)) continue;
    seen.add(name);
    const net = uf.find(key);
    nets.set(net, target);
    const other = names.get(net);
    const tap = busTap(name);
    const laneKey = tap && JSON.stringify([net, tap.bus]);
    const lane = laneKey && lanes.get(laneKey);
    if (tap && lane) {
      report('error', 'bus-short', target, `${tap.bus} · Shorted lanes`, `${lane} and ${name} share a conductor. Separate their taps.`);
    } else if (other) {
      report('warning', 'net-alias', target, 'Multiple net names', `${other} and ${name} are electrically connected. Check the labels.`);
    }
    if (!other) names.set(net, name);
    if (laneKey && !lane) lanes.set(laneKey, name);
  }

  // Count actual device terminals, not the empty sockets on a breadboard strip
  // or the internally tied, unused pins on a board.
  const counts = new Map<string, number>();
  for (const key of attached) {
    if (kindMap.get(pins.get(key)!.instanceId) === 'breadboard') continue;
    const net = uf.find(key);
    counts.set(net, (counts.get(net) ?? 0) + 1);
  }
  for (const [net, target] of nets) {
    if ((counts.get(net) ?? 0) >= 2) continue;
    const name = names.get(net) ?? ('wireId' in target ? wires.get(target.wireId) : describe(target));
    report('warning', 'dangling-net', target, `${name} · Dangling net`, 'Connect another device terminal to this net.');
  }

  const voltages = new SourceVoltages<string>();
  const islands = new UnionFind();
  const powered = new Set<string>();
  const passive = new Map<string, string>();
  const gpio = new Set<string>();
  const rails = new Set<string>();
  // Treat a closed switch as a conductor for short and rating checks only.
  for (const inst of circuit.instances) {
    if (kindMap.get(inst.id) === 'switch' && inst.properties?.closed) {
      voltages.connect(uf.find(pinKey(inst.id, 'p1')), uf.find(pinKey(inst.id, 'p2')), 0);
    }
  }
  function supply(positive: PinRef, negative: PinRef, volts: number) {
    const a = root(positive);
    const b = root(negative);
    rails.add(a);
    rails.add(b);
    const existing = voltages.connect(a, b, volts);
    if (existing === null || Math.abs(existing - volts) <= 1e-4) return;
    if (existing === 0) {
      report('error', 'short-circuit', positive, `${describe(positive)} · Short circuit`,
        `Direct connection to ${describe(negative)}${names.has(a) ? ` via ${names.get(a)}` : ''}. Separate the supply terminals.`);
    } else {
      report('error', 'supply-conflict', positive, `${describe(positive)} · Conflicting supplies`,
        `This source supplies ${volts} V, but the circuit imposes ${Number(existing.toFixed(3))} V across it.`);
    }
  }

  for (const inst of circuit.instances) {
    const { id, label } = inst;
    const part = { instanceId: id };
    const def = library[inst.componentId];
    const kind = kindMap.get(id);
    if (!def) {
      report('error', 'missing-part', part, `${label} · Missing definition`, `Restore ${inst.componentId} in the library.`);
      continue;
    }
    if (kind === 'breadboard' || !def.pins.length) continue;
    const ref = (pinId: string) => ({ instanceId: id, pinId });
    const used = (pinId: string) => attached.has(pinKey(id, pinId));
    const connected = def.pins.filter((pin) => used(pin.id));
    if (!connected.length) {
      if ((kind !== 'arduino-uno' && kind !== 'esp32') || circuit.instances.length > 1) {
        report('warning', 'unconnected-part', part, `${label} · Unconnected`, 'This component has no electrical connections.');
      }
      continue;
    }
    const first = root(ref(connected[0].id));
    for (const pin of connected) {
      // Relay contacts do not provide a return path for the control side.
      const group = kind === 'relay' ? root(ref(pin.type === 'passive' ? 'com' : 'gnd')) : first;
      islands.union(group, root(ref(pin.id)));
    }
    if (kind === 'battery' || kind === 'arduino-uno' || kind === 'unsupported' || kind === 'signal-generator' || kind === 'bench-supply') powered.add(first);
    else if (connected.length === 2 && def.pins.length === 2) passive.set(id, first);

    if (kind === 'arduino-uno') {
      const ground = ['gnd1', 'gnd2', 'gnd3'].find(used);
      if (!ground && ['5v', 'ioref', '3v3', 'vin'].some(used)) {
        report('warning', 'missing-ground', ref('gnd1'), `${label} · Missing ground`, 'Connect a GND pin to the supply return.');
      }
      const gnd = ref(ground ?? 'gnd1');
      supply(ref(!used('5v') && used('ioref') ? 'ioref' : '5v'), gnd, 5);
      supply(ref('3v3'), gnd, 3.3);
      for (const pin of connected) {
        if (/^(d\d+|a\d+|sda|scl)$/.test(pin.id)) gpio.add(root(ref(pin.id)));
      }
      continue;
    }

    if (kind === 'esp32') {
      const ground = root(ref('gnd1'));
      if (!used('gnd1') && !used('gnd2')) {
        report('warning', 'missing-ground', ref('gnd1'), `${label} · Missing ground`, 'Connect either GND pin to the supply return.');
      }
      for (const pin of connected) {
        if (pin.type === 'power' && root(ref(pin.id)) === ground) {
          report('error', 'short-circuit', ref(pin.id), `${label} · Short circuit`, `${pin.name} is tied to GND.`);
        }
      }
      continue;
    }

    const rig = servoRigFor(def);
    const module = kind && MODULE_SUPPLIES.get(kind);
    for (const pin of def.pins) {
      const signal = (module && pin.id === 'out') || rig?.joints.some((j) => j.servoPin === pin.id);
      if (!used(pin.id) && (signal || def.pins.length === 2 || kind === 'transistor' || pin.type === 'power' || pin.type === 'ground')) {
        report('warning', 'unconnected-pin', ref(pin.id), `${label} · Open pin`, `${describe(ref(pin.id))} has no connection.`);
      }
    }
    if (kind === 'battery') supply(ref('pos'), ref('neg'), inst.properties?.voltageV ?? def.electricalLimits.maxVoltageV ?? 9);
    if ((kind === 'signal-generator' || kind === 'bench-supply') && root(ref('pos')) === root(ref('neg'))) {
      report('error', 'short-circuit', ref('pos'), `${label} · Short circuit`, 'Separate the instrument output and return.');
    }
    if (kind === 'unsupported' || module || rig) {
      const grounds = new Set(connected.filter((p) => p.type === 'ground').map((p) => root(ref(p.id))));
      for (const pin of connected) {
        if (pin.type === 'power' && grounds.has(root(ref(pin.id)))) {
          report('error', 'short-circuit', ref(pin.id), `${label} · Short circuit`, `${pin.name} is tied to this part’s ground.`);
        }
      }
    }
  }

  // Check only voltages fixed by sources. A series resistor, open switch or
  // unknown device breaks this relationship and requires a simulation.
  const referenced = new Set([...powered].map((net) => islands.find(net)));
  for (const inst of circuit.instances) {
    const { id, label } = inst;
    const def = library[inst.componentId];
    if (!def) continue;
    const kind = kindMap.get(id);
    const rig = servoRigFor(def);
    const netOf = (pinId: string) => uf.find(pinKey(id, pinId));
    const drop = (a: string, b: string) => voltages.difference(netOf(a), netOf(b));
    const limits = def.electricalLimits;
    if (kind === 'esp32') {
      const gnd = uf.find(pinKey(id, 'gnd1'));
      for (const pin of def.pins) {
        if (pin.id === 'vin' || pin.type === 'ground') continue;
        const target = { instanceId: id, pinId: pin.id };
        const v = voltages.difference(root(target), gnd);
        if (v !== null && (v < 0 || v > 3.301)) {
          report('error', 'limit-exceeded', target, `${label} · ESP32 logic level`, `${pin.name} is at ${v.toFixed(1)} V. Use 3.3 V logic.`);
        }
      }
      continue;
    }
    if (rig) {
      const power = { instanceId: id, pinId: rig.powerPin };
      const a = root(power);
      const b = root({ instanceId: id, pinId: rig.groundPin });
      const volts = voltages.difference(a, b);
      // A direct short between these terminals was already reported above.
      if (a !== b && volts !== null) {
        const issue = servoSupplyIssue(volts, def.electricalLimits.maxVoltageV);
        if (issue) report('error', 'limit-exceeded', power, `${label} · Servo supply`, issue);
      }
      continue;
    }
    const module = kind && MODULE_SUPPLIES.get(kind);
    if (module) {
      const pinId = kind === 'motor-driver' ? 'vm' : 'vcc';
      const v = drop(pinId, 'gnd');
      const maxV = limits.maxVoltageV;
      if (v !== null && netOf(pinId) !== netOf('gnd') && maxV !== undefined && (v < module.minV - 1e-4 || v > maxV + 1e-4)) {
        report('error', 'limit-exceeded', { instanceId: id, pinId }, `${label} · Supply voltage`,
          `${pinId.toUpperCase()} is at ${Number(v.toFixed(3))} V relative to GND. Use ${module.minV}–${maxV} V.`);
      }
      if ((kind === 'temperature-sensor' || kind === 'distance-sensor') &&
        (drop('out', 'gnd') !== null || drop('out', pinId) !== null)) {
        report('warning', 'bypassed', { instanceId: id, pinId: 'out' }, `${label} · Fixed sensor output`,
          'A supply or jumper fixes the OUT voltage. Connect OUT to a high-impedance input.');
      }
      continue;
    }
    if (kind === 'display') {
      for (const { id: pinId, name } of def.pins) {
        const v = drop(pinId, 'com');
        if (v !== null && Math.abs(v) > (limits.maxVoltageV ?? 5.5) + 1e-4) {
          report('error', 'limit-exceeded', { instanceId: id, pinId }, `${label} · Segment voltage`,
            `${name} is at ${Number(v.toFixed(3))} V relative to COM. Use 0–5 V segment inputs.`);
        }
      }
      continue;
    }
    if (kind === 'potentiometer') {
      // V²/R across the full track gives the minimum dissipation even with a
      // loaded wiper. A fixed wiper can impose much more on a short section.
      const [ra, rb] = trackResistance(inst.properties);
      const total = (drop('a', 'b') ?? 0) ** 2 / (ra + rb);
      const sections = (drop('a', 'w') ?? 0) ** 2 / ra + (drop('w', 'b') ?? 0) ** 2 / rb;
      const mw = 1000 * Math.max(total, sections);
      if (limits.powerRatingMw && mw > limits.powerRatingMw) {
        report('warning', 'limit-exceeded', { instanceId: id }, `${label} · Track power`,
          `At least ${mw.toFixed(1)} mW exceeds the ${limits.powerRatingMw} mW rating.`);
      }
      continue;
    }
    const net = passive.get(id);
    if (!net) continue;
    const part = { instanceId: id };
    const a = uf.find(pinKey(id, def.pins[0].id));
    const b = uf.find(pinKey(id, def.pins[1].id));
    if (a === b) {
      report('warning', 'bypassed', part, `${label} · Bypassed`, 'Both terminals are on the same net. Check the jumpers and labels.');
      continue;
    }
    const island = islands.find(net);
    if (!referenced.has(island) && (counts.get(a) ?? 0) > 1 && (counts.get(b) ?? 0) > 1) {
      referenced.add(island);
      report('warning', 'no-source', part, `${label} · No supply`, 'This part of the circuit has no power source or controller.');
    }
    const difference = voltages.difference(a, b);
    if (kind === 'led') {
      const forward = voltages.difference(uf.find(pinKey(id, 'anode')), uf.find(pinKey(id, 'cathode')));
      const directIO = (gpio.has(a) && (rails.has(b) || gpio.has(b))) || (gpio.has(b) && rails.has(a));
      if (forward !== null && forward < 0) {
        report('warning', 'reverse-bias', { ...part, pinId: 'anode' }, `${label} · Reversed LED`, 'The anode is below the cathode voltage. Check the polarity.');
      } else if ((directIO || forward !== null) && (forward ?? 5) > (limits.maxVoltageV ?? 2.2)
        + (inst.properties?.seriesResistanceOhm ?? 0) * (limits.maxCurrentMa ?? 20) / 1000) {
        report('warning', 'led-resistor', part, `${label} · Direct LED drive`,
          'Add a series resistor or set the LED’s Built-in resistor in Properties to limit current.');
      }
    } else if (kind === 'diode' && difference !== null && difference > (inst.properties?.forwardVoltageV ?? 0.7) + (limits.maxCurrentMa ?? 1000) / 1000) {
      report('error', 'limit-exceeded', part, `${label} · Direct diode drive`, 'Add a series load to limit forward current.');
    } else if (difference !== null && limits.maxVoltageV && Math.abs(difference) > limits.maxVoltageV) {
      report('error', 'limit-exceeded', part, `${label} · Overvoltage`, `${Math.abs(difference).toFixed(1)} V across a ${limits.maxVoltageV} V part.`);
    } else if (kind === 'resistor' && difference !== null && limits.powerRatingMw) {
      const mw = 1000 * difference ** 2 / (inst.properties?.resistanceOhm ?? limits.resistanceOhm ?? 220);
      if (mw > limits.powerRatingMw) {
        report('warning', 'limit-exceeded', part, `${label} · Power rating`, `${mw.toFixed(1)} mW exceeds the ${limits.powerRatingMw} mW rating.`);
      }
    }
  }
  return issues.sort((a, b) => Number(a.severity === 'warning') - Number(b.severity === 'warning'));
}
