import { ComponentDefinitionSchema, validateAndSanitizeSvg } from '../schemas/validation';
import { classifyComponent } from '../simulation/netlist';
import { contactStrip } from '../data/breadboard';
import type { CircuitData, ComponentDefinition, PinDefinition, PinRef } from '../types/circuit';
import { generateDefaultSymbolSvg } from './geometry';

export const ratings = {
  maxVoltageV: 'Max voltage (V)', maxCurrentMa: 'Max current (mA)',
  powerRatingMw: 'Power rating (mW)', resistanceOhm: 'Resistance (Ω)',
};

export function nextPin(def: ComponentDefinition, original?: ComponentDefinition): PinDefinition {
  let n = 1;
  while (def.pins.some((p) => p.id === `p${n}`) || original?.pins.some((p) => p.id === `p${n}`)) n++;
  const { width, depth, height } = def.dimensions;
  // Alternate edges, then work outwards from the centre in 2.54 mm steps.
  let x = 0, y = 0;
  for (let i = 0; i <= def.pins.length; i++) {
    x = i % 2 ? width / 2 : -width / 2;
    y = +(Math.ceil(Math.floor(i / 2) / 2) * (i % 4 < 2 ? -1 : 1) * Math.min(2.54, depth / 4)).toFixed(3);
    if (!def.pins.some((p) => p.position2D.x === x && p.position2D.y === y)) break;
  }
  return { id: `p${n}`, name: `P${n}`, type: 'passive', position2D: { x, y }, position3D: { x, y: height, z: y } };
}

export function newComponent(): ComponentDefinition {
  const def: ComponentDefinition = {
    schemaVersion: '1.0.0', id: 'draft', name: '', category: 'custom',
    dimensions: { width: 24, depth: 16, height: 5 }, electricalLimits: {}, pins: [],
    symbol2D: { kind: 'svg' },
    model3D: { kind: 'builtin', scale: 1, rotation: { x: 0, y: 0, z: 0 }, offset: { x: 0, y: 0, z: 0 } },
  };
  def.pins.push(nextPin(def));
  def.pins.push(nextPin(def));
  return def;
}

export function defaultSymbol(def: ComponentDefinition) {
  return generateDefaultSymbolSvg(def.name || 'Part', def.dimensions.width, def.dimensions.depth);
}

export function readSymbol(svg: string) {
  if (svg.length > 500_000) throw new Error('The symbol exceeds 500,000 characters.');
  const markup = validateAndSanitizeSvg(svg);
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
    if (doc.documentElement.localName !== 'svg' || doc.querySelector('parsererror')) {
      throw new Error('The symbol must be a well-formed SVG image.');
    }
  }
  return markup;
}

export function validatedComponent(draft: ComponentDefinition, id: string) {
  const def = structuredClone(draft);
  def.id = id;
  def.name = def.name.trim();
  def.isBuiltin = false;
  if (!def.name) throw new Error('Enter a component name.');
  const kind = classifyComponent(def);
  const { maxVoltageV, resistanceOhm } = def.electricalLimits;
  if (kind === 'battery' && maxVoltageV !== undefined && (maxVoltageV <= 0 || maxVoltageV > 1000)) {
    throw new Error('Choose a battery voltage above 0 and up to 1,000 V.');
  }
  if (kind === 'resistor' && resistanceOhm !== undefined && (resistanceOhm <= 0 || resistanceOhm > 1e9)) {
    throw new Error('Choose a resistance above 0 and up to 1 GΩ.');
  }
  for (const key of ['manufacturer', 'partNumber', 'datasheetUrl', 'description'] as const) {
    const text = def[key]?.trim();
    if (text) def[key] = text;
    else delete def[key];
  }
  const ids = new Set<string>();
  for (const pin of def.pins) {
    pin.name = pin.name.trim();
    if (!pin.name || !pin.id.trim()) throw new Error('Every pin needs a name and ID.');
    if (ids.has(pin.id)) throw new Error(`Duplicate pin ID: ${pin.id}.`);
    ids.add(pin.id);
  }
  if (def.symbol2D.svgContent) def.symbol2D.svgContent = readSymbol(def.symbol2D.svgContent);
  else if (def.symbol2D.kind === 'svg') def.symbol2D.svgContent = defaultSymbol(def);
  const result = ComponentDefinitionSchema.safeParse(def);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(`${issue.path.join('.')}: ${issue.message}`);
  }
  return result.data;
}

/** A pin's ID is its electrical identity. Labels and geometry are free to change. */
export function protectedPins(def: ComponentDefinition, circuit: CircuitData, other: (PinRef | null | undefined)[]) {
  const protectedIds = new Set<string>();
  const rig = def.model3D.servoRig;
  if (rig) {
    protectedIds.add(rig.powerPin).add(rig.groundPin);
    for (const joint of rig.joints) protectedIds.add(joint.servoPin);
  }
  if (def.footprint || def.model3D.builtinType) for (const pin of def.pins) protectedIds.add(pin.id);
  const instances = new Set(circuit.instances.filter((i) => i.componentId === def.id).map((i) => i.id));
  function keep(ref?: PinRef | null) {
    if (ref && instances.has(ref.instanceId)) protectedIds.add(ref.pinId);
  }
  for (const w of circuit.wires) { keep(w.from); keep(w.to); }
  for (const { target } of circuit.netLabels ?? []) if ('pinId' in target) keep(target);
  for (const ref of other) keep(ref);
  // Even unconnected PCB pads can have manually edited geometry and copper.
  if (circuit.pcb?.placements.some((p) => instances.has(p.instanceId))) {
    for (const pin of def.pins) protectedIds.add(pin.id);
  }
  return protectedIds;
}

const unoPins: Record<string, string> = {
  d0: 'UART RX · serial receive', d1: 'UART TX · serial transmit',
  d2: 'External interrupt INT0', d3: 'PWM · external interrupt INT1',
  d10: 'PWM · SPI chip select', d11: 'PWM · SPI COPI (MOSI)', d12: 'SPI CIPO (MISO)',
  d13: 'Onboard LED · SPI clock', a4: 'ADC4 · I²C data (SDA)', a5: 'ADC5 · I²C clock (SCL)',
  sda: 'I²C data · shared with A4', scl: 'I²C clock · shared with A5', aref: 'Analog reference',
  ioref: 'I/O voltage reference', reset: 'Active-low reset', '3v3': '3.3 V rail', '5v': '5 V logic rail', vin: 'Unregulated input',
};

export function pinFunction(def: ComponentDefinition, pin: PinDefinition): string {
  if (pin.description) return pin.description;
  const kind = classifyComponent(def);
  if (kind === 'breadboard') return `Contact strip ${contactStrip(pin.id)}`;
  if (kind === 'arduino-uno') {
    if (Object.hasOwn(unoPins, pin.id)) return unoPins[pin.id];
    if (/^a[0-5]$/.test(pin.id)) return `Analog input · ADC${pin.id.slice(1)}`;
    if (pin.type === 'pwm') return 'Digital I/O · PWM output';
    if (pin.type === 'digital') return 'Digital input / output';
  }
  const joints = def.model3D.servoRig?.joints.filter((j) => j.servoPin === pin.id);
  if (joints?.length) return joints.map((j) => `${j.node} · ${j.minDeg}–${j.maxDeg}°`).join(', ');
  if (pin.id === 'anode') return 'Anode (+)';
  if (pin.id === 'cathode') return 'Cathode (−)';
  if (pin.type === 'ground') return 'Ground reference';
  return '';
}
