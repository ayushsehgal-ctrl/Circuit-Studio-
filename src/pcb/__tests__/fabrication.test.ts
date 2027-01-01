import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { drillCounts, exportDrill } from '../drill';
import { fabricationZip } from '../fabrication';
import { bounds } from '../geometry';
import { defaultPlot, gerberLayers } from '../gerber';
import { testBoard } from './testBoard';

// Re-read plotted integer coordinates as physical millimetres (Gerber 4.6).
function points(text: string) {
  return Array.from(text.matchAll(/X(-?\d+)Y(-?\d+)D(0\d)\*/g), ([, x, y, op]) => ({ x: +x / 1e6, y: +y / 1e6, op }));
}

describe('Gerber plots', () => {
  it('shares a bottom-left datum, plots the closed profile and cutout, and puts copper on the correct faces', () => {
    const files = gerberLayers(testBoard());
    expect(Object.keys(files)).toHaveLength(9);
    for (const text of Object.values(files)) {
      expect(text).toContain('%FSLAX46Y46*%');
      expect(text).toContain('%MOMM*%');
      expect(text.trim()).toMatch(/M02\*$/);
      expect(text).not.toMatch(/NaN|Infinity/);
    }
    const profile = files['Edge_Cuts.gko'].split(/(?=X-?\d+Y-?\d+D02\*)/).slice(1).map(points);
    expect(profile).toHaveLength(2);
    for (const loop of profile) expect(loop.at(-1)).toEqual({ ...loop[0], op: '01' });
    expect(bounds(profile[0])).toMatchObject({ left: 0, bottom: 22, width: 36, height: 22 });
    expect(bounds(profile[1])).toMatchObject({ left: 14, top: 3, width: 8, height: 2 });
    const front = files['F_Cu.gtl'], back = files['B_Cu.gbl'];
    const input = 'X5000000Y13000000D02*\nX13000000Y13000000D01*';
    expect(front).toContain(input);
    expect(back).not.toContain(input);
    expect(back).toContain('X18000000Y13000000D02*\nX22000000Y13000000D01*');
    for (const copper of [front, back]) {
      expect(points(copper).filter((p) => p.op === '03')).toHaveLength(5); // four PTH pads and one via
      expect(copper).toContain('X18000000Y13000000D03*');
      expect(copper).not.toContain('X4000000Y18000000D03*'); // mechanical hole
    }
  });

  it('respects paste and mask layers, including tented and exposed vias and rotated roundrect pads', () => {
    const board = testBoard();
    const files = gerberLayers(board);
    expect(bounds(points(files['B_Paste.gbp']))).toMatchObject({ left: 21.3, top: 10.45, right: 22.7, bottom: 13.55 });
    expect(bounds(points(files['F_Paste.gtp']))).toMatchObject({ left: 12.425, top: 12.3, right: 15.575, bottom: 13.7 });
    const via = 'X18000000Y13000000D03*';
    expect(files['F_Mask.gts']).not.toContain(via);
    expect(files['B_Mask.gbs']).toContain('O,3.9X2.5*%'); // expanded NPTH slot
    for (const p of board.pads) if (p.layer === 'B.Cu') p.paste = false;
    const exposed = gerberLayers(board, { ...defaultPlot, maskMargin: 0, tentVias: false, silkscreen: false });
    expect(exposed['B_Paste.gbp']).toBeUndefined();
    expect(exposed['F_Silkscreen.gto']).toBeUndefined();
    expect(exposed['F_Mask.gts']).toContain(via);
    expect(exposed['B_Mask.gbs']).toContain(via);
    expect(exposed['B_Mask.gbs']).toContain('O,3.8X2.4*%');
  });
});

describe('Excellon and fabrication package', () => {
  it('keeps plated through drills and vias separate from mounting holes and routes slots centre to centre', () => {
    const board = testBoard();
    expect(drillCounts(board)).toEqual({ PTH: 5, NPTH: 2 });
    const pth = exportDrill(board, 'PTH');
    const mechanical = exportDrill(board, 'NPTH');
    expect(pth).toContain('T01C0.400000\r\nT02C1.000000');
    expect(pth).toContain('T01\r\nX18.000000Y13.000000');
    expect(pth).toContain('X31.000000Y10.460000');
    expect(pth).not.toContain('G85');
    expect(mechanical).toContain('T01C2.400000');
    expect(mechanical).toContain('X4.000000Y18.000000');
    expect(mechanical).toContain('X31.300000Y4.000000G85X32.700000Y4.000000');
    const slot = board.pads.find((p) => p.slot)!;
    slot.rotation = 90;
    expect(exportDrill(board, 'NPTH')).toContain('X32.000000Y4.700000G85X32.000000Y3.300000');
  });

  it('bundles CAM layers and matching drill programs, records unresolved checks and preserves import notes', async () => {
    const board = testBoard();
    board.layout.importNotes = ['Pours skipped.'];
    board.layout.vias = [];
    const zip = await JSZip.loadAsync(await fabricationZip({ board, name: 'Filter', settings: defaultPlot, issues: 1, unrouted: 1 }),
      { checkCRC32: true });
    expect(Object.keys(zip.files)).toHaveLength(12);
    expect(await zip.file('Filter-PTH.drl')!.async('text')).not.toContain('C0.400000');
    expect(await zip.file('Filter-NPTH.drl')!.async('text')).toContain('G85');
    expect(await zip.file('Filter-F_Cu.gtl')!.async('text')).toContain('Copper,L1,Top');
    expect(await zip.file('README.txt')!.async('text')).toMatch(/36 x 22 mm, 1.6 mm thick[\s\S]*1 unrouted[\s\S]*Pours skipped/);
  });
});
