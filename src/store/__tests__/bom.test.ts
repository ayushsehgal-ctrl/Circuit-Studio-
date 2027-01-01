import { beforeEach, describe, expect, it } from 'vitest';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { footprintFor, syncLayout } from '../../pcb/board';
import { createMemoryPersistence } from '../../storage/persistence';
import { billOfMaterials, bomCsv, bomTotals, formatPrice, parsePrice, pricingFor } from '../../utils/bom';
import { setPersistenceBackend, useCircuitStore } from '../useCircuitStore';

const state = useCircuitStore.getState;
const rows = () => billOfMaterials(state().circuit, state().library);

describe('Bill of materials', () => {
  beforeEach(() => {
    setPersistenceBackend(createMemoryPersistence());
    state().newProject();
  });

  it('groups by part, effective value and package, ignoring placement and control state', () => {
    const r1 = state().addInstance('builtin-resistor')!;
    const r2 = state().addInstance('builtin-resistor')!;
    const r3 = state().addInstance('builtin-resistor')!;
    state().updateInstanceProperties(r3.id, { resistanceOhm: 330 });
    state().renameInstance(r1.id, 'R10');
    state().rotateInstance(r2.id, 90);
    state().addInstance('builtin-switch');
    state().toggleSwitch(state().addInstance('builtin-switch')!.id);
    expect(rows().map((r) => [r.value, r.refs])).toEqual([
      ['220 Ω', ['R2', 'R10']], ['330 Ω', ['R3']], ['', ['SW1', 'SW2']],
    ]);
    const board = syncLayout(state().circuit, state().library);
    board.placements[0].footprint = { ...footprintFor(state().library[r1.componentId]), name: 'Different package' };
    state().updatePcb(board);
    expect(rows()).toHaveLength(4);
    expect(rows().find((r) => r.footprint === 'Different package')?.refs).toEqual(['R10']);
  });

  it('distinguishes missing prices from zero, computes exact fractional costs and persists one undoable edit', async () => {
    state().loadStarterDemo();
    const led = state().addInstance('builtin-led')!;
    const other = state().addInstance('builtin-led')!;
    const list = rows();
    expect(list).toHaveLength(3);
    list.find((r) => r.value === 'Bare LED')!.units = parsePrice('.0123')!;
    list.find((r) => r.value.includes('integrated'))!.units = 0;
    const pricing = pricingFor(list, 'EUR');
    state().setBomPricing(pricing);
    pricing.prices[0].units = 12345;
    expect(bomTotals(rows())).toEqual({ total: 246, unpriced: 1 });
    state().undo();
    expect(state().circuit.bom).toBeUndefined();
    state().redo();
    state().renameInstance(led.id, 'LED');
    state().deleteInstance(other.id);
    const project = await importProjectFromCsp(await exportProjectToCsp(state()));
    expect(project.circuit.bom?.currency).toBe('EUR');
    const restored = billOfMaterials(project.circuit, state().library);
    expect(bomTotals(restored)).toEqual({ total: 123, unpriced: 1 });
    expect(restored.find((r) => r.refs.includes('LED'))?.units).toBe(123);
  });

  it('validates decimals and quotes spreadsheet text including embedded delimiters', () => {
    for (const invalid of ['-0.1', 'NaN', '.', '2.00001', '1e2', '1,2', '1000000']) expect(parsePrice(invalid)).toBeNull();
    expect(parsePrice(' ')).toBeUndefined();
    expect([0, 1000, 1010, 1000000000001].map(formatPrice)).toEqual(['0.00', '0.10', '0.101', '100000000.0001']);
    state().addInstance('builtin-capacitor');
    const csv = bomCsv([{ ...rows()[0], name: '=CMD,"x"', units: 1050 }], 'USD');
    expect(csv).toContain(`"'=CMD,""x"""`);
    expect(csv).toContain('"100 µF"');
    expect(csv).toContain('"USD","0.105","0.105"');
  });
});
