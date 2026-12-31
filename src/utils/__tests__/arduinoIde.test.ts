import { beforeEach, describe, expect, it } from 'vitest';
import { ARDUINO_EXAMPLES, DEFAULT_BLINK_SKETCH } from '../../data/arduinoExamples';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { createMemoryPersistence } from '../../storage/persistence';
import { setPersistenceBackend, useCircuitStore } from '../../store/useCircuitStore';
import { parsePlotterLine, parseSerialLogForPlotter } from '../serialPlotter';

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
      boardFqbn: 'arduino:avr:nano',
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
    expect(loaded2.properties?.boardFqbn).toBe('arduino:avr:nano');
    // Opening a project must never auto-open IDE or auto-run simulation
    expect(after.arduinoIdeInstanceId).toBeNull();
    expect(after.simulationRunning).toBe(false);
  });

  it('opens and closes the Arduino IDE workspace for a selected Arduino', () => {
    useCircuitStore.getState().loadStarterDemo();
    const unoId = useCircuitStore.getState().circuit.instances[0].id;

    useCircuitStore.getState().openArduinoIde(unoId);
    expect(useCircuitStore.getState().arduinoIdeInstanceId).toBe(unoId);

    useCircuitStore.getState().closeArduinoIde();
    expect(useCircuitStore.getState().arduinoIdeInstanceId).toBeNull();
  });
});
