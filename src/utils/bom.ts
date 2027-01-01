import { footprintFor } from '../pcb/board';
import { classifyComponent } from '../simulation/netlist';
import type { BomPricing, CircuitData, ComponentDefinition, ComponentInstance } from '../types/circuit';

type Item = Omit<BomPricing['prices'][number], 'units'>;
export interface BomRow extends Item {
  key: string;
  name: string;
  manufacturer?: string;
  partNumber?: string;
  refs: string[];
  units?: number;
}

const itemKey = ({ componentId, value, footprint }: Item) => JSON.stringify([componentId, value, footprint]);

/** Only purchasing attributes belong in the key, never switch position, sketch, sensor input or pose. */
export function partValue(def: ComponentDefinition | undefined, { properties: p }: ComponentInstance) {
  switch (classifyComponent(def)) {
    case 'resistor': return `${p?.resistanceOhm ?? def?.electricalLimits.resistanceOhm ?? 220} Ω`;
    case 'potentiometer': return `${p?.resistanceOhm ?? 10000} Ω`;
    case 'battery': return `${p?.voltageV ?? def?.electricalLimits.maxVoltageV ?? 9} V`;
    case 'capacitor': return `${p?.capacitanceUf ?? 100} µF`;
    case 'diode': return `${p?.forwardVoltageV ?? 0.7} V Vf`;
    case 'transistor': return `${(p?.polarity ?? 'npn').toUpperCase()} · β ${p?.gain ?? 100}`;
    case 'led': return p?.seriesResistanceOhm ? `${p.seriesResistanceOhm} Ω integrated` : 'Bare LED';
    default: return '';
  }
}

const natural = new Intl.Collator('en', { numeric: true });

export function billOfMaterials(circuit: CircuitData, library: Record<string, ComponentDefinition>) {
  const groups = new Map<string, BomRow>();
  const overrides = new Map(circuit.pcb?.placements.map((p) => [p.instanceId, p.footprint?.name]));
  const prices = new Map(circuit.bom?.prices.map((p) => [itemKey(p), p.units]));
  const packages = new Map<string, string>();
  for (const part of circuit.instances) {
    const { componentId, id, label } = part;
    const def = library[componentId];
    if (!packages.has(componentId)) {
      packages.set(componentId, def && classifyComponent(def) !== 'breadboard' && (def.pins.length || def.footprint) ? footprintFor(def).name : '');
    }
    const item = { componentId, value: partValue(def, part), footprint: overrides.get(id) ?? packages.get(componentId)! };
    const key = itemKey(item);
    const group = groups.get(key);
    if (group) group.refs.push(label);
    else {
      // The library titles include default values that may have been overridden in Properties.
      const name = (def?.name || componentId).replace(/^(Resistor|Battery|Transistor) \((220Ω|9V|NPN \/ PNP)\)$/, '$1');
      groups.set(key, { ...item, key, name, manufacturer: def?.manufacturer, partNumber: def?.partNumber,
        refs: [label], units: prices.get(key) });
    }
  }
  for (const row of groups.values()) row.refs.sort(natural.compare);
  return [...groups.values()].sort((a, b) => natural.compare(a.refs[0], b.refs[0]));
}

/** Convert decimal text exactly, including sub-cent prices. null = invalid; undefined = not quoted. */
export function parsePrice(text: string): number | null | undefined {
  const value = text.trim();
  if (!value) return undefined;
  if (!/^(?:\d{1,6}(?:\.\d{0,4})?|\.\d{1,4})$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return Number(whole + fraction.padEnd(4, '0'));
}

export function formatPrice(units: number) {
  return `${Math.floor(units / 10000)}.${String(units % 10000).padStart(4, '0').replace(/0{1,2}$/, '')}`;
}

export function bomTotals(rows: BomRow[]) {
  let total = 0, unpriced = 0;
  for (const { units, refs } of rows) {
    if (units === undefined) unpriced += refs.length;
    else total += units * refs.length;
  }
  return { total, unpriced };
}

export function pricingFor(rows: BomRow[], currency: string): BomPricing {
  return { currency, prices: rows.flatMap(({ componentId, value, footprint, units }) =>
    units === undefined ? [] : [{ componentId, value, footprint, units }]) };
}

function csvField(value: string) {
  // Keep project-supplied text literal even in spreadsheets that interpret formulas.
  const text = /^\s*[=+@-]/.test(value) ? `'${value}` : value;
  return `"${text.replaceAll('"', '""')}"`;
}

export function bomCsv(rows: BomRow[], currency: string) {
  const { total, unpriced } = bomTotals(rows);
  const lines = [
    ['References', 'Part', 'Manufacturer', 'Part number', 'Value', 'Footprint', 'Quantity', 'Currency', 'Unit price', 'Subtotal'],
    ...rows.map((r) => [r.refs.join(', '), r.name, r.manufacturer ?? '', r.partNumber ?? '', r.value, r.footprint,
      String(r.refs.length), currency, r.units === undefined ? '' : formatPrice(r.units),
      r.units === undefined ? '' : formatPrice(r.units * r.refs.length)]),
    [unpriced ? `Priced subtotal (${unpriced} unpriced)` : 'Total', '', '', '', '', '', '', currency, '', formatPrice(total)],
  ];
  return '\uFEFF' + lines.map((line) => line.map(csvField).join(',')).join('\r\n') + '\r\n';
}
