import { afterEach, describe, expect, it } from 'vitest';
import sample from '../../../samples/pcb/RC_Filter.kicad_pcb?raw';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { createMemoryPersistence } from '../../storage/persistence';
import { getPersistenceBackend, setPersistenceBackend, useCircuitStore } from '../../store/useCircuitStore';
import { resolveBoard } from '../board';
import { checkBoard } from '../drc';
import { bounds } from '../geometry';
import { importKicad } from '../kicad';
import { testBoard } from './testBoard';

const state = useCircuitStore.getState;
const persistence = getPersistenceBackend();
afterEach(() => setPersistenceBackend(persistence));

describe('KiCad board import', () => {
  it('joins unordered Edge.Cuts, positions a flipped and rotated SMD part, and connects both layers', () => {
    const board = testBoard();
    expect(bounds(board.layout.outline)).toMatchObject({ left: 0, top: 0, width: 36, height: 22 });
    expect(board.layout.cutouts).toHaveLength(1);
    expect(bounds(board.layout.cutouts[0])).toMatchObject({ left: 14, top: 17, width: 8, height: 2 });
    expect(board.pads.find((p) => p.label === 'C1.1')).toMatchObject({
      x: 22, y: 9, rotation: 90, layer: 'B.Cu', mask: 'B.Cu', paste: true,
    });
    expect(board.pads.filter((p) => p.layer === 'hole')).toHaveLength(2);
    expect(board.pads.find((p) => p.slot)).toMatchObject({ drill: 2.4, slot: { length: 3.8, axis: 'x' } });
    expect(board.layout.vias[0]).toMatchObject({ x: 18, y: 9, drill: 0.4 });
    expect([...board.nets.values()].map((n) => n.pads.length).sort()).toEqual([2, 3, 3]);
    expect(checkBoard(board).issues).toEqual([]);
    board.layout.vias = [];
    expect(checkBoard(board).airwires).toHaveLength(1);
  });

  it('imports as a dirty linked project and restores pad definitions, nets and layout through save and recovery', async () => {
    setPersistenceBackend(createMemoryPersistence());
    const project = importKicad(sample);
    state().loadProject({ ...project, projectName: 'Filter', assets: [], createdAt: new Date().toISOString(), imported: true });
    const board = () => resolveBoard(state().circuit, state().library);
    expect(state().currentFilePath).toBeNull();
    expect(state().editRevision).not.toBe(state().savedRevision);
    expect(state().viewMode).toBe('pcb');
    project.circuit.pcb.vias.length = 0;
    expect(board().layout.vias).toHaveLength(1);
    const ref = board().pads.find((p) => p.label === 'C1.1')!.ref;
    state().setNetLabel(ref, 'IN');
    expect(checkBoard(board()).issues.some((i) => i.code === 'short')).toBe(true);
    state().undo();
    const saved = await importProjectFromCsp(await exportProjectToCsp(state()));
    expect(saved.circuit.pcb).toEqual(board().layout);
    await state().saveAutosaveNow();
    state().newProject();
    state().clearLibrary();
    await state().hydrateFromStorage();
    await state().restoreAutosave();
    expect(state().viewMode).toBe('pcb');
    expect(state().circuit).toEqual(saved.circuit);
    expect(checkBoard(board()).issues).toEqual([]);
    state().selectItems([ref.instanceId]);
    state().copySelection();
    state().pasteSelection();
    expect(board().parts).toHaveLength(7);
    expect(board().layout.tracks).toEqual(saved.circuit.pcb!.tracks);
    expect(board().parts.at(-1)?.footprint.name).toBe('C_0805');
  });

  it('accepts legacy modules, duplicate pad numbers, colliding names and track arcs without merging nets', () => {
    const board = testBoard(`(kicad_pcb (version 20171130) (net 1 "A+B!") (net 2 A+B_)
      (setup (trace_min 0.15) (trace_clearance 0.12))
      (module Header (layer F.Cu) (at 40 40 90) (fp_text reference J1) (fp_text value "Test (A)")
        (pad 1 thru_hole oval (at 0 1 90) (size 3 2) (drill oval 2 1) (layers *.Cu *.Mask) (net 1 "A+B!"))
        (pad 1 smd circle (at 0 9) (size 1 1) (layers F.Cu) (net 1))
        (pad 2 smd rect (at 0 5) (size 1 1) (layers F.Cu F.Mask) (net 2)))
      (arc (start 41 40) (mid 45 36) (end 49 40) (layer F.Cu) (width 0.15) (net 1))
      (gr_circle (center 45 40) (end 55 40) (layer Edge.Cuts)))`);
    expect(board.parts[0]).toMatchObject({ label: 'J1', name: 'Test (A)' });
    expect(board.layout.rules.clearance).toBe(0.12);
    expect(new Set(board.pads.map((p) => p.pinId)).size).toBe(3);
    expect(new Set([...board.nets.values()].map((n) => n.name)).size).toBe(2);
    expect(board.layout.tracks.length).toBeGreaterThan(10);
    expect(checkBoard(board).issues).toEqual([]);
    board.pads[0].slot!.length = 2.9;
    expect(checkBoard(board).issues.some((v) => v.code === 'ring')).toBe(true);
  });

  it('reports skipped features, retains orphan copper and refuses open or malformed profiles', () => {
    const board = testBoard(`(kicad_pcb (zone (net 7))
      (segment (start 0 0) (end 4 4) (width 0.5) (layer F.Cu) (net 7))
      (segment (start 0 0) (end 2 4) (width 0.5) (layer In1.Cu) (net 7)))`);
    expect(board.layout.tracks).toHaveLength(1);
    expect(board.layout.importNotes?.join(' ')).toMatch(/zones.*back copper.*Edge.Cuts/);
    expect(checkBoard(board).issues.map((i) => i.code)).toEqual(['orphan']);
    expect(() => importKicad('(kicad_pcb (gr_line (start 1 1) (end 2 2) (layer Edge.Cuts)))')).toThrow(/Open Edge.Cuts/);
    expect(() => importKicad(sample.replace('(drill 1)', '(drill bad)'))).toThrow(/number/);
    expect(() => importKicad(sample.replace('(size 1.15 1.4)', '(size -1 1)'))).toThrow(/footprint/);
    expect(() => importKicad(sample.slice(0, -2))).toThrow(/Unclosed/);
  });
});
