import { describe, expect, it } from 'vitest';
import { useCircuitStore } from '../../store/useCircuitStore';
import { drawingSource, prepareSheet } from '../drawingSheet';
import { outputSize } from '../drawingExport';
import { printSize } from '../drawingPdf';
import { getPinWorld2D } from '../geometry';

describe('Static project drawings', () => {
  it('uses actual terminals, rotated symbols, bus lanes and PCB connectivity without changing the workspace', () => {
    const state = useCircuitStore.getState;
    state().loadStarterDemo();
    state().rotateInstance(state().circuit.instances[0].id, 90);
    state().updateBus(null, { name: 'LED', width: 2 });
    state().setNetLabel({ wireId: state().circuit.wires[0].id }, 'LED[1]');
    const { circuit, library } = state();
    const source = drawingSource(circuit, library);
    expect(Object.keys(source.library)).toHaveLength(2);
    expect(source.circuit.instances[0].properties?.sketchCode).toBeUndefined();
    const wire = circuit.wires[0];
    for (const mode of ['breadboard', 'schematic'] as const) {
      const sheet = prepareSheet(source, mode);
      if (sheet.mode === 'pcb') throw new Error('Wrong projection');
      const start = sheet.circuit.instances.find((p) => p.id === wire.from.instanceId)!;
      const pin = sheet.parts[start.componentId].pins.find((p) => p.id === wire.from.pinId)!;
      expect(sheet.routes[wire.id].points[0]).toEqual(getPinWorld2D(start, pin));
      expect(sheet.nets.tags[0].name).toBe('LED[1]');
      expect(sheet.nets.spines.map((s) => s.name)).toEqual(mode === 'schematic' ? ['LED[1:0]'] : []);
    }
    const sheet = prepareSheet(source, 'pcb');
    expect(sheet.board?.nets.size).toBe(2);
    expect(sheet.board?.pads.length).toBe(33);
    expect(circuit.pcb).toBeUndefined();
    expect(circuit.instances[0].properties?.sketchCode).toBeTruthy();
  });

  it('preserves aspect ratio and fits images inside the printable area in both orientations', () => {
    expect(outputSize({ width: 40, height: 20 }, 'png', 'A4', 2400)).toEqual({ width: 2400, height: 1200 });
    for (const paper of ['A4', 'Letter'] as const) {
      for (const aspect of [0.3, 0.8, 1, 1.25, 3.5]) {
        const { width, height, paperWidth, paperHeight } = printSize(aspect, 1, paper);
        expect(width / height).toBeCloseTo(aspect, 2);
        expect(width * 72 / 300).toBeLessThan(paperWidth - 56);
        expect(height * 72 / 300).toBeLessThan(paperHeight - 56);
        expect(paperWidth > paperHeight).toBe(aspect >= 1);
      }
    }
  });
});
