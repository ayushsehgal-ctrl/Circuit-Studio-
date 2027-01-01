import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { syncLayout } from '../../pcb/board';
import { createMemoryPersistence } from '../../storage/persistence';
import { expiredVersions } from '../../storage/versions';
import { loadCspBytesIntoStore, saveProjectCsp } from '../../utils/projectFiles';
import { compareVersions, createCheckpoint, restoreVersion } from '../../utils/projectVersions';
import { getPersistenceBackend, setPersistenceBackend, useCircuitStore } from '../useCircuitStore';

const state = useCircuitStore.getState;
const signal = () => new AbortController().signal;
const list = () => getPersistenceBackend().listVersions(state().projectId);

describe('Local project versions', () => {
  beforeEach(() => {
    setPersistenceBackend(createMemoryPersistence());
    state().clearLibrary();
    state().loadStarterDemo();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('associates legacy files, automatic saves and autosaves with the document across renames and reopen', async () => {
    const legacy = await exportProjectToCsp({ ...state(), projectId: undefined });
    await loadCspBytesIntoStore(legacy);
    const first = await createCheckpoint('Before renaming', signal());
    expect(state().editRevision).toBe(state().savedRevision);
    state().loadStarterDemo();
    expect(await list()).toEqual([]);
    await loadCspBytesIntoStore(legacy);
    expect(await list()).toEqual([first]);
    state().setProjectName('New name');
    let bytes: Uint8Array;
    vi.stubGlobal('window', { electronAPI: { saveCspDialog: (payload: { data: Uint8Array }) => {
      bytes = payload.data; return { name: 'Renamed.csp', filePath: 'Renamed.csp' };
    } } });
    expect(await saveProjectCsp()).toBe(true);
    state().newProject();
    await loadCspBytesIntoStore(bytes!);
    expect(state().projectId).toBe(first.projectId);
    const saved = (await list()).find((v) => v.kind === 'save')!;
    expect(await getPersistenceBackend().getVersion(saved)).toEqual(bytes!);
    await state().saveAutosaveNow();
    state().newProject();
    await state().hydrateFromStorage();
    await state().restoreAutosave();
    expect(await list()).toHaveLength(2);
    await getPersistenceBackend().deleteVersion(first);
    expect(await list()).toEqual([saved]);
    expect(await getPersistenceBackend().getVersion(first)).toBeUndefined();
  });

  it('compares by stable IDs, and restores Arduino, mesh, PCB and BOM data with a recoverable pre-restore backup', async () => {
    const [uno, led] = state().circuit.instances;
    const mesh = { id: 'body', fileName: 'mechanism.gltf', mimeType: 'model/gltf+json', data: new TextEncoder().encode('{}'),
      companionFiles: { 'position.bin': Uint8Array.of(3, 4, 5) } };
    state().registerComponent({ ...state().library['builtin-led'], id: 'indicator', name: 'Panel', isBuiltin: false,
      model3D: { ...state().library['builtin-led'].model3D, kind: 'mesh', assetId: mesh.id, fileName: mesh.fileName, format: 'gltf' } }, mesh);
    const display = state().addInstance('indicator')!;
    const layout = syncLayout(state().circuit, state().library);
    layout.tracks.push({ id: 't1', net: { instanceId: uno.id, pinId: 'd13' }, layer: 'F.Cu',
      width: 0.35, start: { x: 5, y: 8 }, end: { x: 15, y: 8 } });
    state().updatePcb(layout);
    state().setBomPricing({ currency: 'GBP', prices: [{ componentId: 'indicator', value: '', footprint: '', units: 81 }] });
    state().updateArduinoSketch(uno.id, { sketchFiles: [{ name: 'Pins.h', text: '#define PIN 13' }] });
    state().markProjectSaved('lab.csp', state().editRevision);
    const { circuit, projectSession } = state();
    const first = await createCheckpoint('First build', signal());
    expect((await compareVersions(first, undefined, signal())).details).toEqual({ added: [], changed: [], removed: [] });
    state().rotateInstance(led.id, 90);
    state().deleteWire('wire-1');
    state().deleteInstance(display.id);
    state().updateArduinoSketch(uno.id, { sketchFiles: [] });
    state().setBomPricing({ currency: 'USD', prices: [] });
    state().updatePcb({ ...state().circuit.pcb!, tracks: [] });
    const r = state().addInstance('builtin-resistor')!;
    const second = await createCheckpoint('Another build', signal());
    state().moveInstance(r.id, { x: 777 });
    const expectedBackup = state().circuit;
    const comparison = await compareVersions(first, second, signal());
    expect(comparison.marks.parts.get(led.id)).toBe('changed');
    expect(comparison.marks.parts.get(r.id)).toBe('added');
    expect(comparison.marks.parts.get(display.id)).toBe('removed');
    expect(comparison.marks.wires.get('wire-1')).toBe('removed');
    expect(comparison.marks.copper.get('t1')).toBe('removed');
    expect(comparison.details.changed.join(' ')).toMatch(/sketch.*BOM/);
    expect(comparison.sources[1].circuit.instances.at(-1)?.position.x).not.toBe(777);
    expect(state().circuit).toBe(expectedBackup);
    state().clearHistory();
    state().removeComponentFromLibrary(display.componentId);
    state().startSimulation();
    await restoreVersion(first, signal());
    expect(state().projectSession).toBeGreaterThan(projectSession);
    expect(state().currentFilePath).toBe('lab.csp');
    expect(state().editRevision).not.toBe(state().savedRevision);
    expect(state().simulationRunning).toBe(false);
    expect(state().circuit).toEqual(circuit);
    expect(state().assets.body.companionFiles).toEqual(mesh.companionFiles);
    expect(state().library.indicator.name).toBe('Panel');
    const backup = (await list()).find((v) => v.kind === 'backup')!;
    expect((await importProjectFromCsp((await getPersistenceBackend().getVersion(backup))!)).circuit).toEqual(expectedBackup);
    state().newProject();
    state().markProjectSaved('other.csp', state().editRevision);
    await restoreVersion(backup, signal());
    expect(state().currentFilePath).toBeNull();
    expect(state().circuit).toEqual(expectedBackup);
  });

  it('keeps a replacement project and later edits safe while loading or backing up', async () => {
    const v = await createCheckpoint('Session', signal());
    const pending = restoreVersion(v, signal());
    state().newProject();
    await expect(pending).rejects.toThrow(/project changed/);
    expect(state().circuit.instances).toHaveLength(0);
    const db = getPersistenceBackend();
    const write = db.saveVersion;
    db.saveVersion = async (info, bytes) => { await write(info, bytes); state().setProjectName('New edit'); };
    await expect(restoreVersion(v, signal())).rejects.toThrow(/project changed/);
    expect(state().projectName).toBe('New edit');
    const controller = new AbortController();
    const cancel = restoreVersion(v, controller.signal);
    controller.abort();
    await expect(cancel).rejects.toMatchObject({ name: 'AbortError' });
    expect(state().circuit.instances).toHaveLength(0);
  });

  it('bounds automatic archives without pruning named checkpoints; a history quota error never fails a file save', async () => {
    const named = await createCheckpoint('Pinned', signal());
    const saves = Array.from({ length: 24 }, (_, n) => ({ ...named, id: `save${n}`, savedAt: new Date(n).toISOString(), kind: 'save' as const }));
    expect(expiredVersions([named, ...saves])).toEqual(saves.slice(0, 4).reverse());
    expect(expiredVersions([named, ...saves.map((v) => ({ ...v, bytes: 40 * 1024 * 1024 }))])).toHaveLength(22);
    const db = getPersistenceBackend();
    db.saveVersion = async () => { throw new Error('Quota exceeded'); };
    vi.stubGlobal('window', { electronAPI: { saveCspDialog: async () => ({ name: 'File.csp', filePath: 'File.csp' }) } });
    state().setProjectName('File');
    expect(await saveProjectCsp()).toBe(true);
    expect(state().status?.type).toBe('warning');
    expect(state().editRevision).toBe(state().savedRevision);
    await expect(restoreVersion(named, signal())).rejects.toThrow('Quota exceeded');
    expect(state().projectName).toBe('File');
  });
});
