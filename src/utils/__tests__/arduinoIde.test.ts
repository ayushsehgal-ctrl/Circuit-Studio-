import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_SKETCH_FILE_BYTES, MAX_SKETCH_FILES } from '../../../shared/arduinoSketch.mjs';
import { boardId, withBoardOption } from '../../../shared/arduinoBoard.mjs';
import { ARDUINO_EXAMPLES, DEFAULT_BLINK_SKETCH } from '../../data/arduinoExamples';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { ComponentInstancePropertiesSchema } from '../../schemas/validation';
import { STAGE3_DEMO_HEX } from '../../simulation/avrSampleHex';
import { createMemoryPersistence } from '../../storage/persistence';
import { setPersistenceBackend, useCircuitStore } from '../../store/useCircuitStore';
import { parsePlotterLine, parseSerialLogForPlotter } from '../serialPlotter';
import { loadCspBytesIntoStore, saveProjectCsp } from '../projectFiles';

describe('Arduino IDE workspace, sketch persistence in .csp, and Serial Plotter', () => {
  beforeEach(() => {
    setPersistenceBackend(createMemoryPersistence());
    useCircuitStore.getState().restoreBuiltinLibrary();
    useCircuitStore.getState().newProject();
  });

  it('parses labeled, CSV, and single-value lines for the Serial Plotter', () => {
    expect(parsePlotterLine('sin:50.25,cos:49.75')).toEqual({
      values: { sin: 50.25, cos: 49.75 },
    });
    expect(parsePlotterLine('10, 20, 30')).toEqual({
      values: { ch1: 10, ch2: 20, ch3: 30 },
    });
    expect(parsePlotterLine('42.5')).toEqual({
      values: { ch1: 42.5 },
    });
    expect(parsePlotterLine('Hello from Arduino!')).toBeNull();

    const parsed = parseSerialLogForPlotter(
      'Starting...\nsin:10,cos:90\nsin:25,cos:75\nignore text\nsin:40,cos:60\n'
    );
    expect(parsed.seriesNames).toEqual(['sin', 'cos']);
    expect(parsed.samples).toHaveLength(3);
    expect(parsed.samples[2].values.sin).toBe(40);
    const partial = parseSerialLogForPlotter('stale:1\r\nsin:3,cos:4\r\nsin:5,cos:1.', 1);
    expect(partial.seriesNames).toEqual(['sin', 'cos']);
    expect(partial.samples[0].values.cos).toBe(4);
  });

  it('isolates live serial traffic, clears one board at a time, and ignores stale worker output', () => {
    const store = useCircuitStore.getState();
    const a = store.addInstance('builtin-arduino-uno')!.id;
    const b = store.addInstance('builtin-arduino-uno')!.id;
    for (const id of [a, b]) store.loadArduinoFirmware(id, STAGE3_DEMO_HEX, 'demo.hex');
    store.startSimulation();
    store.appendSerialOutput(a, 'first');
    store.appendSerialOutput(b, 'second');
    store.appendSerialOutput(a, '\r\n');
    const logs = () => useCircuitStore.getState().serialLogs;
    expect(logs().get(a)).toBe('first\r\n');
    store.clearSerialLog(a);
    expect(logs().has(a)).toBe(false);
    expect(logs().get(b)).toBe('second');
    store.deleteInstance(b);
    store.appendSerialOutput(b, 'late');
    expect(logs().size).toBe(0);
    store.appendSerialOutput(a, 'new');
    store.resetSimulation();
    store.stopSimulation();
    store.appendSerialOutput(a, 'previous run');
    expect(logs().size).toBe(0);
  });

  it('saves and restores each Arduino instance sketch (.ino) and board FQBN inside .csp', async () => {
    const u1 = useCircuitStore
      .getState()
      .addInstance('builtin-arduino-uno', { x: -40, y: 0, z: 0 })!;
    const u2 = useCircuitStore
      .getState()
      .addInstance('builtin-arduino-uno', { x: 60, y: 0, z: 0 })!;

    const sketch1 = DEFAULT_BLINK_SKETCH;
    const sketch2 = ARDUINO_EXAMPLES.find((e) => e.id === 'serial-hello')!.code;

    useCircuitStore.getState().updateArduinoSketch(u1.id, {
      sketchCode: sketch1,
      sketchFileName: 'Blink.ino',
      boardFqbn: 'arduino:avr:uno',
    });
    useCircuitStore.getState().updateArduinoSketch(u2.id, {
      sketchCode: sketch2,
      sketchFileName: 'Counter.ino',
      boardFqbn: withBoardOption('arduino:avr:nano', 'cpu', 'atmega328old'),
    });

    const snap = useCircuitStore.getState();
    const bytes = await exportProjectToCsp({
      projectName: 'Dual Arduino Sketches',
      circuit: snap.circuit,
      library: snap.library,
      assets: snap.assets,
    });

    useCircuitStore.getState().newProject();
    const imported = await importProjectFromCsp(bytes);
    useCircuitStore.getState().loadProject({
      projectName: imported.manifest.name,
      createdAt: imported.manifest.createdAt,
      circuit: imported.circuit,
      components: imported.components,
      assets: imported.assets,
    });

    const after = useCircuitStore.getState();
    const loaded1 = after.circuit.instances.find((i) => i.id === u1.id)!;
    const loaded2 = after.circuit.instances.find((i) => i.id === u2.id)!;
    expect(loaded1.properties?.sketchCode).toBe(sketch1);
    expect(loaded1.properties?.sketchFileName).toBe('Blink.ino');
    expect(loaded1.properties?.boardFqbn).toBe('arduino:avr:uno');
    expect(loaded2.properties?.sketchCode).toBe(sketch2);
    expect(loaded2.properties?.sketchFileName).toBe('Counter.ino');
    expect(loaded2.properties?.boardFqbn).toBe('arduino:avr:nano:cpu=atmega328old');
    expect(boardId(loaded2.properties!.boardFqbn!)).toBe('arduino:avr:nano');
    // Opening a project must never auto-open IDE or auto-run simulation
    expect(after.arduinoIdeInstanceId).toBeNull();
    expect(after.simulationRunning).toBe(false);
  });

  it('preserves other board choices when setting or resetting an option', () => {
    const target = 'vendor:platform:board:cpu=slow,clock=16';
    expect(withBoardOption(target, 'cpu', 'fast')).toBe('vendor:platform:board:cpu=fast,clock=16');
    expect(withBoardOption(target, 'clock', '')).toBe('vendor:platform:board:cpu=slow');
    expect(withBoardOption('vendor:platform:board:cpu=fast', 'cpu', '')).toBe('vendor:platform:board');
    expect(() => withBoardOption(target, 'clock', 'oops:bad')).toThrow();
  });

  it('opens and closes the Arduino IDE workspace for a selected Arduino', () => {
    useCircuitStore.getState().loadStarterDemo();
    const unoId = useCircuitStore.getState().circuit.instances[0].id;

    useCircuitStore.getState().openArduinoIde(unoId);
    expect(useCircuitStore.getState().arduinoIdeInstanceId).toBe(unoId);

    useCircuitStore.getState().closeArduinoIde();
    expect(useCircuitStore.getState().arduinoIdeInstanceId).toBeNull();
  });

  it('keeps same-named tabs separate on two boards, including empty files, and opens idle', async () => {
    const store = useCircuitStore.getState();
    const first = store.addInstance('builtin-arduino-uno')!;
    const second = store.addInstance('builtin-arduino-uno')!;
    const example = ARDUINO_EXAMPLES.find((ex) => ex.id === 'blink-files')!;
    store.updateArduinoSketch(first.id, {
      sketchCode: example.code,
      sketchFileName: example.fileName,
      sketchFiles: example.files,
    });
    const otherFiles = [{ name: 'Led.h', text: '// Second board — 5 V\n' }, { name: 'Empty.cpp', text: '' }];
    store.updateArduinoSketch(second.id, { sketchFiles: otherFiles });

    const bytes = await exportProjectToCsp(useCircuitStore.getState());
    const zip = await JSZip.loadAsync(bytes);
    expect(await zip.file(`sketches/${first.id}.ino`)?.async('string')).toBe(example.code);
    expect(await zip.file(`sketches/${first.id}/Led.cpp`)?.async('string')).toContain('digitalWrite');
    expect(await zip.file(`sketches/${second.id}/Led.h`)?.async('string')).toBe(otherFiles[0].text);

    store.openArduinoIde(second.id);
    store.loadArduinoFirmware(second.id, STAGE3_DEMO_HEX, 'demo.hex');
    store.startSimulation();
    store.appendSerialOutput(second.id, 'old project');
    expect(useCircuitStore.getState().serialLogs.size).toBe(1);
    expect(await loadCspBytesIntoStore(bytes)).toBe(true);
    const loaded = useCircuitStore.getState();
    expect(loaded.circuit.instances[0].properties?.sketchFiles).toEqual(example.files);
    expect(loaded.circuit.instances[1].properties?.sketchFiles).toEqual(otherFiles);
    expect(loaded.circuit.instances[1].properties?.sketchCode).toBe(DEFAULT_BLINK_SKETCH);
    expect(loaded.arduinoIdeInstanceId).toBeNull();
    expect(loaded.simulationRunning).toBe(false);
    expect(loaded.simulationResult).toBeNull();
    expect(loaded.serialLogs.size).toBe(0);
    expect(loaded.editRevision).toBe(loaded.savedRevision);
  });

  it('restores a removed tab with its edits through undo and autosave', async () => {
    const store = useCircuitStore.getState();
    const uno = store.addInstance('builtin-arduino-uno')!;
    const files = [{ name: 'Pins.h', text: '#define PIN 13' }];
    store.updateArduinoSketch(uno.id, { sketchFiles: files });
    store.updateArduinoSketch(uno.id, { sketchFiles: [] }, true);
    store.undo();
    expect(useCircuitStore.getState().circuit.instances[0].properties?.sketchFiles).toEqual(files);
    await store.saveAutosaveNow();
    store.redo();
    expect(useCircuitStore.getState().circuit.instances[0].properties?.sketchFiles).toEqual([]);
    store.newProject();
    await store.hydrateFromStorage();
    await store.restoreAutosave();
    const restored = useCircuitStore.getState();
    expect(restored.circuit.instances[0].properties?.sketchFiles).toEqual(files);
    expect(restored.currentFilePath).toBeNull();
    expect(restored.editRevision).not.toBe(restored.savedRevision);
  });

  it('keeps later edits dirty until the corresponding sketch snapshot reaches disk', async () => {
    const store = useCircuitStore.getState();
    const board = store.addInstance('builtin-arduino-uno')!;
    const revision = useCircuitStore.getState().editRevision;
    const saved = { name: 'Blink.csp', filePath: 'C:/projects/Blink.csp' };
    const writes: { data: Uint8Array; filePath: string | null }[] = [];
    vi.stubGlobal('window', { electronAPI: { saveCspDialog: async (args: typeof writes[number]) => {
      writes.push(args);
      return saved;
    } } });
    try {
      const first = saveProjectCsp({ saveAs: true });
      store.updateArduinoSketch(board.id, { sketchCode: '// after Ctrl+S' });
      expect(await first).toBe(false); // save-and-close must leave the editor open
      expect(useCircuitStore.getState().savedRevision).toBe(revision);
      expect(useCircuitStore.getState().editRevision).toBeGreaterThan(revision);
      expect(await saveProjectCsp()).toBe(true);
      expect(writes.map((w) => w.filePath)).toEqual([null, saved.filePath]);
      const projects = await Promise.all(writes.map((w) => importProjectFromCsp(w.data)));
      expect(projects.map((p) => p.circuit.instances[0].properties?.sketchCode))
        .toEqual([DEFAULT_BLINK_SKETCH, '// after Ctrl+S']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('never applies an earlier save path or clean state to a replacement project', async () => {
    const store = useCircuitStore.getState();
    store.loadStarterDemo();
    vi.stubGlobal('window', { electronAPI: { saveCspDialog: async () => {
      store.loadStarterDemo();
      store.updateArduinoSketch('inst-uno-1', { sketchCode: '// replacement' });
      return { name: 'Original.csp', filePath: 'C:/projects/Original.csp' };
    } } });
    try {
      expect(await saveProjectCsp()).toBe(false);
      const current = useCircuitStore.getState();
      expect(current.currentFilePath).toBeNull();
      expect(current.editRevision).not.toBe(current.savedRevision);
      expect(current.status?.text).not.toContain('Original.csp');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('recovers an old archive with a display name and only the external .ino', async () => {
    const uno = useCircuitStore.getState().addInstance('builtin-arduino-uno')!;
    const zip = await JSZip.loadAsync(await exportProjectToCsp(useCircuitStore.getState()));
    const circuit = JSON.parse(await zip.file('circuit.json')!.async('string'));
    circuit.instances[0].properties = { sketchFileName: 'My old sketch.ino' };
    zip.file('circuit.json', JSON.stringify(circuit));
    zip.file(`sketches/${uno.id}.ino`, '// Legacy\n');
    const result = await importProjectFromCsp(await zip.generateAsync({ type: 'uint8array' }));
    expect(result.circuit.instances[0].properties).toEqual({
      sketchCode: '// Legacy\n', sketchFileName: 'My old sketch.ino',
    });
  });

  it('rejects ambiguous, oversized or non-source tabs before saving or opening', () => {
    const valid = (names: string[], text = '') => ComponentInstancePropertiesSchema.safeParse({
      sketchCode: '', sketchFileName: 'Main.ino', sketchFiles: names.map((name) => ({ name, text })),
    }).success;
    for (const name of ['../Led.h', 'dir\\Pins.h', 'con.h', 'MAIN.ino', 'Main.ino.cpp', 'config.json']) {
      expect(valid([name]), name).toBe(false);
    }
    expect(valid(['Pins.h', 'pins.H'])).toBe(false);
    expect(valid(['Pins.h'], 'é'.repeat(MAX_SKETCH_FILE_BYTES / 2 + 1))).toBe(false);
    expect(valid(Array.from({ length: MAX_SKETCH_FILES }, (_, i) => `src${i}.cpp`))).toBe(false);
    expect(valid(['Pins.h', 'Spi.hpp', 'Sample.c', 'Logic.cpp', 'Read.ino'])).toBe(true);
  });
});
