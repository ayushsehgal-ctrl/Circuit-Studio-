import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { createRouter, routerPath } from '../../../electron/freerouting.cjs';
import { circuit, library } from '../../simulation/__tests__/testCircuit';
import { useCircuitStore } from '../../store/useCircuitStore';
import { resolveBoard } from '../board';
import { checkBoard } from '../drc';
import { emptyLayout, rectangle } from '../model';
import { exportDsn, importSes } from '../specctra';

function fixture() {
  const schematic = circuit([['X', 'led'], ['Y', 'led']], ['X.anode Y.anode', 'X.cathode Y.cathode']);
  const layout = emptyLayout(40, 30);
  layout.placements = ['X', 'Y'].map((instanceId, i) => ({
    instanceId, x: i ? 35 : 5, y: 15, rotation: i ? 180 : 0, side: 'F.Cu',
    footprint: { name: 'SMD', pads: ['anode', 'cathode'].map((pinId, j) => ({
      x: 0, y: j ? 10 : -10, pinId, width: 2, height: 1, radius: 0.2, rotation: 0, drill: 0, layer: 'F.Cu',
    })) },
  }));
  return { schematic, layout, board: resolveBoard(schematic, library, layout) };
}

function session(board, path = 'F.Cu 2500 50000 -50000 100000 -100000') {
  const [, name] = exportDsn(board).match(/\(net (\w+) \(pins P1-1 P2-1\)/);
  return `(session "example" (routes (resolution um 10) (network_out (net ${name}
    (wire (path ${path})) (via "CSV800000D400000" 100000 -100000)
    (wire (path B.Cu 3000 100000 -100000 210000 -178900 350000 -250000))))))`;
}

describe('Specctra exchange', () => {
  it('avoids launching the macOS 15 native router on earlier Macs', () => {
    const resources = '/Applications/Circuit Studio.app/Contents/Resources';
    for (const version of ['22.6.0', '23.6.0']) {
      expect(routerPath(resources, 'darwin', version)).toBe(path.join(resources, 'freerouting', 'freerouting.jar'));
    }
    expect(routerPath(resources, 'darwin', '24.0.0')).toBe(path.join(resources, 'freerouting', 'freerouting-cli'));
    expect(routerPath(null, 'darwin', '25.1.0')).toContain(path.join('Application Support', 'Circuit Studio', 'tools'));
    expect(routerPath(resources, 'win32')).toMatch(/freerouting-cli\.exe$/);
  });

  it('maps session units, paths and plated vias to schematic pins and rejects stale placement', () => {
    const { board, layout, schematic } = fixture();
    const ses = session(board);
    const next = importSes(board, ses);
    expect(next.tracks).toHaveLength(3);
    expect(next.vias[0]).toMatchObject({ x: 10, y: 10, diameter: 0.8, drill: 0.4 });
    expect(next.tracks[1]).toMatchObject({ layer: 'B.Cu', width: 0.3, start: { x: 10, y: 10 },
      end: { x: 21, y: 17.89 }, net: { instanceId: 'X', pinId: 'anode' } });
    expect(layout.tracks).toHaveLength(0);
    layout.placements[1].x = 20;
    expect(() => importSes(resolveBoard(schematic, library, layout), ses)).toThrow(/does not match/);
  });

  it('retains protected copper exactly once and fails atomically on invalid sessions', () => {
    const { board } = fixture();
    const original = { id: 'manual', net: board.pads[0].ref, layer: 'F.Cu', width: 0.25,
      start: { x: 10, y: 10 }, end: { x: 5, y: 5 } };
    board.layout.tracks.push(original);
    expect(exportDsn(board)).toContain('(type protect)');
    const result = importSes(board, session(board));
    expect(result.tracks).toHaveLength(3);
    expect(result.tracks[0]).toEqual(original);
    for (const invalid of [session(board, 'In1.Cu 2500 0 0 1 1'), session(board, 'F.Cu 0 0 0 1 1'),
      session(board).replace('CSV800', 'Foreign'), session(board).slice(0, -1), '('.repeat(110)]) {
      expect(() => importSes(board, invalid)).toThrow();
    }
    expect(board.layout.tracks).toEqual([original]);
  });
});

const router = createRouter();
const installed = await router.available();
function job(board) {
  return { dsn: exportDsn(board, 0.25), width: 0.2, edge: 0.3, clearance: 0.2 };
}

describe.skipIf(!installed)('Freerouting CLI integration', () => {
  it('routes the Uno starter with one protected track and no shorts or open nets', async () => {
    useCircuitStore.getState().loadStarterDemo();
    const { circuit, library } = useCircuitStore.getState();
    const board = resolveBoard(circuit, library);
    const { x, y, ref } = board.pads.find((p) => p.ref.pinId === 'd13');
    board.layout.tracks.push({ id: 'manual', net: ref, layer: 'F.Cu', width: 0.3, start: { x, y }, end: { x, y: y + 4 } });
    const layout = importSes(board, await router.route(job(board)));
    expect(layout.tracks[0]).toEqual(board.layout.tracks[0]);
    expect(checkBoard(resolveBoard(circuit, library, layout)).issues).toEqual([]);
  }, 30000);

  it('routes crossing SMD nets around a milled cutout', async () => {
    const { board, schematic } = fixture();
    board.layout.cutouts = [rectangle(6, 6).map((p) => ({ x: p.x + 17, y: p.y + 12 }))];
    const layout = importSes(board, await router.route(job(board)));
    expect(checkBoard(resolveBoard(schematic, library, layout)).issues).toEqual([]);
  }, 30000);

  it('cancels a pending job and refuses concurrent runs', async () => {
    const args = job(fixture().board);
    const pending = router.route(args);
    await expect(router.route(args)).rejects.toThrow(/already running/);
    router.cancel();
    expect(await pending).toBeNull();
  });
});
