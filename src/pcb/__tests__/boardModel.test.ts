import { Box3, Mesh, Raycaster, Vector3 } from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { describe, expect, it } from 'vitest';
import { circuit, library } from '../../simulation/__tests__/testCircuit';
import { resolveBoard } from '../board';
import { placedComponents } from '../boardAssembly';
import { exportBoardStl } from '../boardSolid';
import { testBoard } from './testBoard';

// Check the actual STL triangle soup after welding coincident vertices. Every
// edge must have exactly two opposite uses, including the drill walls.
function readSolid(bytes: Uint8Array<ArrayBuffer>) {
  const geometry = new STLLoader().parse(bytes.buffer);
  const positions = geometry.getAttribute('position');
  const vertices = new Set<string>();
  const edges = new Set<string>();
  const open = new Set<string>();
  let volume = 0;
  for (let i = 0; i < positions.count; i += 3) {
    const tri = [0, 1, 2].map((j) => new Vector3().fromBufferAttribute(positions, i + j));
    const ids = tri.map((v) => v.toArray().join(','));
    for (const [j, a] of ids.entries()) {
      const b = ids[(j + 1) % 3];
      const key = `${a}:${b}`;
      if (a === b || edges.has(key)) throw new Error(`Degenerate or duplicate STL edge: ${key}`);
      vertices.add(a);
      edges.add(key);
      if (!open.delete(`${b}:${a}`)) open.add(key);
    }
    volume += tri[0].dot(tri[1].cross(tri[2])) / 6;
  }
  expect(open.size).toBe(0);
  expect(volume).toBeGreaterThan(0);
  geometry.computeBoundingBox();
  const mesh = new Mesh(geometry);
  const euler = vertices.size - edges.size / 2 + positions.count / 3;
  const through = (x: number, y: number) => new Raycaster(new Vector3(x, y, 30), new Vector3(0, 0, -1))
    .intersectObject(mesh).length === 0;
  return { holes: 1 - euler / 2, through, volume, box: geometry.boundingBox! };
}

describe('Physical PCB export', () => {
  it('produces a closed millimetre solid including rounded edges, cutout, plated holes, via and slot', () => {
    const solid = readSolid(exportBoardStl(testBoard()));
    expect(solid.holes).toBe(8);
    expect(solid.box.min.toArray()).toEqual([0, 0, 0]);
    expect(solid.box.max.x).toBe(36);
    expect(solid.box.max.y).toBe(22);
    expect(solid.box.max.z).toBeCloseTo(1.6, 6);
    for (const [x, y] of [[0.1, 0.1], [18, 4], [5, 13], [31, 10.46], [18, 13], [4, 18], [33.8, 4]]) {
      expect(solid.through(x, y)).toBe(true);
    }
    expect(solid.through(18.25, 13)).toBe(false);
    expect(solid.through(32, 5.3)).toBe(false);
    const profile = 36 * 22 - (16 - 4 * Math.PI), cutout = 12 + Math.PI;
    const drills = Math.PI * (4 * 0.5 ** 2 + 0.2 ** 2 + 2 * 1.2 ** 2) + 1.4 * 2.4;
    expect(Math.abs(solid.volume - (profile - cutout - drills) * 1.6)).toBeLessThan(0.2);
  });

  it('preserves all aligned holes in the two Uno header rows', () => {
    const board = resolveBoard(circuit([['U1', 'arduino-uno']], []), library);
    board.layout.thickness = 2.4;
    const solid = readSolid(exportBoardStl(board));
    expect(solid.holes).toBe(31);
    expect(solid.box.max.z).toBeCloseTo(2.4, 6);
    for (const pad of board.pads) expect(solid.through(pad.x, solid.box.max.y - pad.y)).toBe(true);
  });

  it('refuses to fill in overlapping or out-of-board drills', () => {
    const board = testBoard();
    for (const x of [5, -1, 36]) {
      board.layout.vias[0].x = x;
      expect(() => exportBoardStl(board)).toThrow(/drills|holes/);
    }
  });

  it('seats rotated and reflected component terminals on the correct face, leaving mounting holes empty', () => {
    const board = testBoard();
    const group = placedComponents(board);
    group.updateMatrixWorld();
    expect(group.children.map((c) => c.name)).toEqual(['J1', 'J2', 'R1', 'C1']);
    for (const label of ['R1', 'C1']) {
      const part = group.getObjectByName(label)!;
      const extent = new Box3().setFromObject(part);
      if (label === 'R1') expect(extent.min.z).toBeCloseTo(1.6, 6);
      else expect(extent.max.z).toBeCloseTo(0, 6);
      for (const pad of board.pads.filter((p) => p.ref.instanceId === part.userData.instanceId)) {
        const hit = new Raycaster(new Vector3(pad.x, 22 - pad.y, 40), new Vector3(0, 0, -1)).intersectObject(part);
        expect(hit.some(({ object }) => object instanceof Mesh && object.material.name === 'Tin')).toBe(true);
      }
    }
  });
});
