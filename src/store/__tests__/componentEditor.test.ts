import { beforeEach, describe, expect, it } from 'vitest';
import { exportComponentToCsc, importComponentFromCsc } from '../../formats/csc';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { syncLayout } from '../../pcb/board';
import { createMemoryPersistence } from '../../storage/persistence';
import { newComponent, nextPin, pinFunction } from '../../utils/componentEditor';
import { drawingLibrary } from '../../utils/drawing';
import { getPersistenceBackend, setPersistenceBackend, useCircuitStore } from '../useCircuitStore';

const state = useCircuitStore.getState;
const header = () => ({ ...newComponent(), name: 'JST <A&B>', manufacturer: 'Lab', partNumber: '0001', datasheetUrl: 'https://example.org/doc.pdf' });

describe('Component editor and pin reference', () => {
  beforeEach(() => {
    setPersistenceBackend(createMemoryPersistence());
    state().newProject();
  });

  it('preserves a custom pinout and documentation in the device library and both archive types', async () => {
    const draft = header();
    draft.pins.push({ ...nextPin(draft), type: 'digital', name: 'SIG', description: 'Active high' });
    const saved = (await state().saveComponent(draft))!;
    expect(state().editRevision).toBe(state().savedRevision);
    expect(saved.symbol2D.svgContent).toContain('&lt;A&amp;B&gt;');
    expect((await getPersistenceBackend().loadCustomLibrary()).components).toEqual([saved]);
    expect((await importComponentFromCsc(await exportComponentToCsc(saved))).component).toMatchObject(saved);
    state().addInstance(saved.id);
    const project = await importProjectFromCsp(await exportProjectToCsp(state()));
    const [def] = project.components;
    expect(def).toEqual(saved);
    expect(pinFunction(def, def.pins[2])).toBe('Active high');
    expect(drawingLibrary(state().library, 'schematic')[saved.id].pins.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
  });

  it('relinks placed instances in one undoable edit, protecting wire, net and PCB pin IDs', async () => {
    const part = (await state().saveComponent(header()))!;
    const a = state().addInstance(part.id)!, b = state().addInstance(part.id)!;
    const from = { instanceId: a.id, pinId: 'p1' }, to = { instanceId: b.id, pinId: 'p1' };
    state().addWire(from, to);
    state().setNetLabel({ instanceId: a.id, pinId: 'p2' }, 'BUS');
    for (const pin of part.pins) {
      await expect(state().saveComponent({ ...part, pins: [pin] }, part)).rejects.toThrow(/in use/);
    }
    state().updatePcb(syncLayout(state().circuit, state().library));
    const before = state().circuit;
    const draft = structuredClone(part);
    draft.pins[0].name = 'IN';
    const next = (await state().saveComponent(draft, part))!;
    expect(state().circuit.instances.map((i) => i.componentId)).toEqual([next.id, next.id]);
    expect(state().circuit.wires[0]).toMatchObject({ from, to });
    expect(state().circuit.pcb).toEqual(before.pcb);
    state().removeComponentFromLibrary(part.id);
    state().undo();
    expect(state().circuit).toEqual(before);
    expect(state().library[part.id].pins[0].name).toBe('P1');
    state().redo();
    expect(state().library[state().circuit.instances[0].componentId].pins[0].name).toBe('IN');
  });

  it('keeps the built-in board and its pin roles while customizing a variant', async () => {
    state().loadStarterDemo();
    const uno = state().library['builtin-arduino-uno'];
    const copy = (await state().saveComponent({ ...uno, name: 'Lab controller' }, uno))!;
    expect(copy.id).not.toBe(uno.id);
    expect(state().circuit.instances[0].componentId).toBe(uno.id);
    expect(pinFunction(copy, copy.pins.find((p) => p.id === 'd13')!)).toContain('SPI');
    expect(state().addInstance(copy.id)?.properties?.sketchCode).toBeTruthy();
  });

  it('rejects invalid definitions and does not apply an async revision to a new project', async () => {
    const def = header();
    await expect(state().saveComponent({ ...def, pins: [...def.pins, def.pins[0]] })).rejects.toThrow(/Duplicate/);
    await expect(state().saveComponent({ ...def, datasheetUrl: 'file:///doc' })).rejects.toThrow(/HTTPS/);
    await expect(state().saveComponent({ ...def, symbol2D: { kind: 'svg', svgContent: '<svg onload="x()"/>' } })).rejects.toThrow(/Unsafe/);
    const part = (await state().saveComponent(def))!;
    state().addInstance(part.id);
    const pending = state().saveComponent({ ...part, name: 'Revised' }, part);
    state().newProject();
    expect(await pending).toBeNull();
    expect(state().circuit.instances).toHaveLength(0);
  });
});
