import { describe, expect, it } from 'vitest';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { circuit, library } from '../../simulation/__tests__/testCircuit';
import { useCircuitStore } from '../../store/useCircuitStore';
import { headerFootprint, netId, resolveBoard, syncLayout } from '../board';
import { checkBoard } from '../drc';
import { emptyLayout, PcbLayoutSchema, rectangle, type Track } from '../model';
import { bendPoints, extendRoute, viaSize } from '../route';

const state = useCircuitStore.getState;
const pin = (instanceId: string, pinId: string) => ({ instanceId, pinId });

describe('Linked PCB layouts', () => {
  it('projects breadboard strips and bus lanes without routing unused internal pins', () => {
    state().loadStarterDemo();
    const rev = state().editRevision;
    const board = () => resolveBoard(state().circuit, state().library);
    expect(checkBoard(board()).issues.map((v) => v.code)).toEqual(['unrouted', 'unrouted']);
    expect(state().editRevision).toBe(rev);
    expect(state().circuit.pcb).toBeUndefined();
    state().newProject();
    const a = state().addInstance('builtin-led')!.id;
    const b = state().addInstance('builtin-resistor')!.id;
    const bb = state().addInstance('builtin-breadboard')!.id;
    state().addWire(pin(a, 'anode'), pin(bb, 'a1'));
    state().addWire(pin(b, 'p1'), pin(bb, 'd1'));
    state().updateBus(null, { name: 'OUT', width: 2 });
    state().setNetLabel(pin(a, 'cathode'), 'OUT[1]');
    state().setNetLabel(pin(b, 'p2'), 'OUT[1]');
    expect(board().pads).toHaveLength(4);
    expect(checkBoard(board()).airwires).toHaveLength(2);
    state().setNetLabel(pin(b, 'p2'), 'OUT[0]');
    expect(checkBoard(board()).airwires).toHaveLength(1);
    expect(netId(board(), pin(b, 'p1'))).toBe(netId(board(), pin(a, 'anode')));
  });

  it('keeps PCB placement independent through schematic edits, undo, deletion, and .csp round-trip', async () => {
    state().loadStarterDemo();
    const { circuit, library } = state();
    const layout = syncLayout(circuit, library);
    layout.placements[1].x = 12.25;
    layout.placements[1].rotation = 90;
    expect(state().updatePcb(layout)).toBe(true);
    expect(state().circuit.instances).toEqual(circuit.instances);
    const { id } = circuit.instances[1];
    state().moveInstance(id, { x: 120 });
    state().renameInstance(id, 'IND1');
    state().addInstance('builtin-resistor');
    const updated = resolveBoard(state().circuit, library);
    expect(updated.parts).toHaveLength(3);
    expect(updated.parts[1]).toMatchObject({ label: 'IND1', x: 12.25, rotation: 90 });
    expect(updated.layout.placements.slice(0, 2)).toEqual(layout.placements);
    expect(updated.pads.filter((p) => p.ref.instanceId === id).map((p) => p.x)).toEqual([12.25, 12.25]);
    state().deleteInstance(id);
    expect(state().circuit.pcb!.placements).toHaveLength(2);
    state().undo();
    expect(state().circuit.pcb).toEqual(updated.layout);
    const saved = await importProjectFromCsp(await exportProjectToCsp(state()));
    expect(saved.circuit.pcb).toEqual(updated.layout);
    expect(PcbLayoutSchema.safeParse({ ...layout, placements: layout.placements.concat(layout.placements) }).success).toBe(false);
  });

  it('keeps mechanical and obsolete pads visible but only links real schematic terminals', () => {
    const data = circuit([['R1', 'resistor']], []);
    const layout = syncLayout(data, library);
    const footprint = headerFootprint(library['builtin-resistor']);
    footprint.pads[1].pinId = 'old';
    footprint.pads.push({ ...footprint.pads[1], x: 6, pinId: 'mount', layer: 'hole' });
    layout.placements[0].footprint = footprint;
    const board = resolveBoard(data, library, layout);
    expect(board.pads).toHaveLength(3);
    expect(netId(board, pin('R1', 'p1'))).toBeDefined();
    expect(netId(board, pin('R1', 'old'))).toBeUndefined();
    expect(netId(board, pin('R1', 'mount'))).toBeUndefined();
    expect(checkBoard(board).issues.map((i) => i.code)).toEqual(['footprint', 'footprint']);
  });
});

function fixture() {
  const schematic = circuit([['L', 'led'], ['R', 'led']], ['L.cathode R.anode', 'L.anode R.cathode']);
  const layout = emptyLayout(40, 30);
  layout.placements = [
    { instanceId: 'L', x: 8.73, y: 15, side: 'F.Cu', rotation: 0 },
    { instanceId: 'R', x: 31.27, y: 15, side: 'F.Cu', rotation: 0 },
  ];
  const net = pin('L', 'cathode');
  const track: Track = { id: 'main', net, layer: 'F.Cu', width: 0.3, start: { x: 10, y: 15 }, end: { x: 30, y: 15 } };
  const report = () => checkBoard(resolveBoard(schematic, library, layout));
  return { layout, schematic, report, track, codes: () => report().issues.map((v) => v.code) };
}

describe('Physical connectivity and DRC', () => {
  it('counts connections by actual copper, including intermediate joins and vias', () => {
    const { layout, report, track, codes } = fixture();
    expect(report().airwires).toHaveLength(2);
    const mid = { x: 20, y: 15 };
    layout.tracks.push({ ...track, end: { x: 20, y: 16 } }, { ...track, id: 'other', start: mid, layer: 'B.Cu' });
    expect(report().airwires).toHaveLength(2);
    layout.tracks[0].end = { x: 21, y: 15 };
    layout.vias.push({ ...mid, net: track.net, id: 'v1', diameter: 0.8, drill: 0.4 });
    expect(codes()).toEqual(['unrouted']);
    layout.placements[1].y -= 4;
    expect(report().airwires).toHaveLength(2);
  });

  it('separates crossings by layer, checks exact clearance, and invalidates stale schematic anchors', () => {
    const { layout, track, schematic, codes } = fixture();
    const crossing: Track = { ...track, id: 'x', net: pin('R', 'cathode'), start: { x: 20, y: 10 }, end: { x: 20, y: 20 } };
    layout.tracks.push(track, crossing);
    expect(codes()).toContain('short');
    crossing.layer = 'B.Cu';
    expect(codes()).not.toContain('short');
    expect(codes()).toContain('isolated');
    crossing.layer = 'F.Cu';
    crossing.end.y = 14.5;
    expect(codes()).not.toContain('clearance');
    crossing.end.y += 0.01;
    expect(codes()).toContain('clearance');
    schematic.netLabels = [];
    expect(codes()).toContain('orphan');
    expect(codes()).toContain('short');
  });

  it('checks a track across a cutout even with both endpoints on-board, drill sizes and annular rings', () => {
    const { layout, track, codes } = fixture();
    layout.cutouts = [rectangle(3, 3).map((p) => ({ x: p.x + 11, y: p.y + 14 }))];
    layout.tracks.push({ ...track, width: 0.1 });
    layout.vias.push({ x: 20, y: 15, net: track.net, id: 'v1', diameter: 0.45, drill: 0.25 });
    expect(codes()).toEqual(expect.arrayContaining(['edge', 'width', 'ring', 'drill']));
  });

  it('commits a multi-layer draft with a 45° bend and a through via as a single connected path', () => {
    const { layout, track, codes } = fixture();
    const route = extendRoute({ tracks: [], vias: [], net: track.net, cursor: track.start, layer: 'F.Cu' },
      bendPoints(track.start, { x: 20, y: 11 }, '45°', true), 0.25, viaSize(layout));
    const final = extendRoute(route, bendPoints(route.cursor, track.end, '45°', false), 0.25);
    expect(layout.tracks).toHaveLength(0);
    layout.tracks = final.tracks;
    layout.vias = final.vias;
    expect(layout.tracks.map((t) => t.layer)).toEqual(['F.Cu', 'F.Cu', 'B.Cu', 'B.Cu']);
    expect(codes()).toEqual(['unrouted']);
  });
});
