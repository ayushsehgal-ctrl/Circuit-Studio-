import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadExample, type ExampleId } from '../../data/exampleProjects';
import { tutorials } from '../../data/tutorials';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import { resolveBoard } from '../../pcb/board';
import { checkBoard } from '../../pcb/drc';
import { CircuitEngine } from '../../simulation/circuitEngine';
import { checkElectricalRules } from '../../simulation/electricalRules';
import { channelStats, intervalFor } from '../../simulation/trace';
import { createMemoryPersistence } from '../../storage/persistence';
import { openExample } from '../../utils/openExample';
import { getPersistenceBackend, setPersistenceBackend, useCircuitStore } from '../useCircuitStore';

const state = useCircuitStore.getState;
const signal = () => new AbortController().signal;
const lesson = (id: ExampleId) => tutorials.find((t) => t.id === id)!;

async function start(id: ExampleId) {
  const tutorial = lesson(id);
  const project = await loadExample(id, signal());
  await openExample(tutorial, project, true, false, signal());
  return (index: number) => tutorial.steps[index].check(state());
}

function startEngine() {
  const { circuit, library } = state();
  expect(checkElectricalRules(circuit, library)).toEqual([]);
  state().startSimulation();
  const engine = new CircuitEngine();
  for (const p of circuit.instances) {
    if (p.properties?.firmwareHex) engine.load(p.id, p.properties.firmwareHex);
  }
  engine.configure(circuit, library);
  return engine;
}

describe('Guided example projects', () => {
  const backend = getPersistenceBackend();
  beforeEach(() => {
    setPersistenceBackend(createMemoryPersistence());
    state().clearLibrary();
    state().loadStarterDemo();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setPersistenceBackend(backend);
  });

  it('detaches the practice circuit from the complete template, preserves library conflicts and checks the actual return wire', async () => {
    const template = await loadExample('led', signal());
    const tutorial = lesson('led');
    const { projectId, projectSession } = state();
    state().registerComponent({ ...state().library['builtin-led'], name: 'My existing lamp' });
    state().markProjectSaved('original.csp', state().editRevision);
    state().startSimulation();
    state().setInstrument('scope');
    expect(await openExample(tutorial, template, true, false, signal())).toBe(projectSession + 1);
    const { library, circuit } = state();
    expect(state().projectId).not.toBe(projectId);
    expect(state().currentFilePath).toBeNull();
    expect(state().editRevision).not.toBe(state().savedRevision);
    expect(state().simulationRunning).toBe(false);
    expect(state().instrument).toBeNull();
    expect(library['builtin-led'].name).toBe('My existing lamp');
    expect(library[circuit.instances.find((p) => p.id === 'D1')!.componentId].name).toMatch(/LED/);
    expect(circuit.wires).toHaveLength(2);
    const complete = (i: number) => tutorial.steps[i].check(state());
    const cathode = { instanceId: 'D1', pinId: 'cathode' };
    state().addWire(cathode, { instanceId: 'BAT1', pinId: 'pos' });
    expect(complete(0)).toBe(false);
    state().undo();
    state().handlePinClick({ instanceId: 'BAT1', pinId: 'neg' });
    state().handlePinClick(cathode);
    expect(complete(0)).toBe(true);
    expect(complete(1)).toBe(false);
    startEngine();
    expect(complete(1)).toBe(true);
    expect(state().simulationResult!.components.D1.currentA).toBeCloseTo(0.015, 3);
    state().setDrawingMode('breadboard');
    expect(complete(2)).toBe(true);
    state().setViewMode('split');
    expect(complete(3)).toBe(true);
    const practiceId = state().projectId;
    state().deleteInstance('R1');
    await openExample(tutorial, template, false, false, signal());
    expect(state().projectId).not.toBe(practiceId);
    expect(state().past).toHaveLength(0);
    expect(state().circuit.instances).toHaveLength(3);
    expect(state().circuit.wires.map((w) => w.label)).toEqual(['W1', 'W2', 'W3']);
    expect(state().circuit.wires[2].from).toEqual(cathode);
  });

  it('keeps the working copy on cancelled saves, aborted loads and changes during a save', async () => {
    const template = await loadExample('divider', signal());
    const open = (s = signal()) => openExample(lesson('divider'), template, true, true, s);
    state().setProjectName('Unsaved circuit');
    const { circuit, projectSession } = state();
    const saveCspDialog = vi.fn().mockResolvedValueOnce(null);
    vi.stubGlobal('window', { electronAPI: { saveCspDialog } });
    expect(await open()).toBe(false);
    expect(state().circuit).toBe(circuit);
    const stop = new AbortController();
    stop.abort();
    await expect(open(stop.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(saveCspDialog).toHaveBeenCalledTimes(1);
    saveCspDialog.mockImplementationOnce(() => {
      state().setProjectName('Edited during save');
      return { name: 'old.csp', filePath: 'old.csp' };
    });
    expect(await open()).toBe(false);
    expect(state().projectSession).toBe(projectSession);
    expect(state().projectName).toBe('Edited during save');
    saveCspDialog.mockImplementationOnce(() => {
      state().newProject();
      return { name: 'other.csp', filePath: 'other.csp' };
    });
    expect(await open()).toBe(false);
    expect(state().circuit.instances).toEqual([]);
    expect(state().currentFilePath).toBeNull();
  });

  it('requires the correct meter polarity and a re-solved 6 V reading after the resistor edit', async () => {
    const complete = await start('divider');
    state().setInstrument('meter');
    state().setMeterMode('mA');
    expect(complete(0)).toBe(false);
    state().setMeterMode('V');
    expect(complete(0)).toBe(true);
    const mid = { instanceId: 'R2', pinId: 'p1' }, low = { instanceId: 'R2', pinId: 'p2' };
    state().setProbe('A', low);
    state().setProbe('COM', mid);
    expect(complete(1)).toBe(false);
    state().setProbe('A', mid);
    state().setProbe('COM', low);
    expect(complete(1)).toBe(true);
    expect(complete(2)).toBe(false);
    const engine = startEngine();
    expect(complete(2)).toBe(true);
    state().setMeterMode('Ω');
    expect(complete(2)).toBe(false);
    state().setMeterMode('V');
    state().updateInstanceProperties('R2', { resistanceOhm: 2000 });
    expect(complete(3)).toBe(false);
    state().applySimulationFrame(engine.configure(state().circuit, state().library));
    expect(complete(2)).toBe(false);
    expect(complete(3)).toBe(true);
  });

  it('captures a loaded 100 Hz square wave across the generator terminals', async () => {
    const complete = await start('scope');
    state().setInstrument('scope');
    state().setProbe('A', { instanceId: 'FG1', pinId: 'pos' });
    state().setProbe('COM', { instanceId: 'FG1', pinId: 'neg' });
    state().setProbe('B', { instanceId: 'R1', pinId: 'p1' });
    expect(complete(1)).toBe(false);
    state().setProbe('B');
    expect(complete(1)).toBe(true);
    const engine = startEngine();
    engine.setTrace({ inputs: ['FG1::pos'], com: 'FG1::neg', intervalMs: intervalFor(state().timeDivMs) });
    state().applySimulationFrame(engine.advance(5).frame);
    expect(complete(2)).toBe(false);
    state().applySimulationFrame(engine.advance(30).frame);
    expect(complete(2)).toBe(true);
    const stats = channelStats(state().tracePoints, 0, 2.5);
    expect(stats.hz).toBeCloseTo(100, 0);
    expect(stats.max).toBeCloseTo(4.76, 2);
    state().setTimeDiv(2);
    expect(complete(3)).toBe(true);
    state().updateInstanceProperties('FG1', { waveform: 'triangle' });
    expect(complete(2)).toBe(false);
    expect(complete(4)).toBe(true);
  });

  it('runs the included Blink firmware through a complete on/off cycle and pauses the clock', async () => {
    const complete = await start('blink');
    state().selectInstance('U1');
    expect(complete(0)).toBe(true);
    state().openArduinoIde('U1');
    expect(complete(1)).toBe(true);
    state().closeArduinoIde();
    const engine = startEngine();
    const lit = [30, 500, 500].map((ms) => {
      state().applySimulationFrame(engine.advance(ms).frame);
      return state().simulationResult!.components.D1.ledLit;
    });
    expect(lit).toEqual([true, false, true]);
    expect(complete(2)).toBe(true);
    state().pauseSimulation();
    expect(complete(3)).toBe(true);
  });

  it('reads the real pull-up, PWM and serial transitions on a saved and reopened Stage 3 project', async () => {
    await start('switch');
    const saved = await importProjectFromCsp(await exportProjectToCsp(state()));
    state().loadProject({ ...saved, projectName: saved.manifest.name, createdAt: saved.manifest.createdAt });
    const complete = (i: number) => lesson('switch').steps[i].check(state());
    const engine = startEngine();
    function tick(ms: number) {
      state().applySimulationFrame(engine.advance(ms).frame);
      state().appendSerialOutput('U1', engine.runners.get('U1')!.drainSerialOutput());
    }
    // A worker batch spans setup and the first input read. A floating input
    // before INPUT_PULLUP takes effect must not produce a false closure.
    tick(80);
    expect(state().serialLogs.get('U1')).not.toContain('SW: CLOSED');
    expect(complete(0)).toBe(true);
    expect(complete(1)).toBe(false);
    state().toggleSerial();
    expect(complete(1)).toBe(true);
    for (const index of [2, 3]) {
      state().toggleSwitch('SW1');
      engine.configure(state().circuit, state().library);
      tick(80);
      expect(complete(index), state().serialLogs.get('U1')).toBe(true);
      expect(complete(1)).toBe(index === 3);
    }
    state().toggleSwitch('SW1');
    const closed = startEngine();
    const { result } = closed.advance(80).frame;
    expect(result.components.D2.ledLit).toBe(true);
    expect(closed.runners.get('U1')!.drainSerialOutput().match(/SW: \w+/g)).toEqual(['SW: CLOSED']);
  });

  it('keeps the selected footprint linked and restores clean copper after testing a stricter rule', async () => {
    const complete = await start('filter');
    const drc = () => checkBoard(resolveBoard(state().circuit, state().library));
    const { circuit, library } = state();
    expect(drc().count).toBe(0);
    state().selectInstance(circuit.instances.find((p) => p.label === 'C1')!.id);
    expect(complete(0)).toBe(true);
    state().setDrawingMode('schematic');
    expect(complete(1)).toBe(true);
    state().setViewMode('pcb');
    expect(complete(3)).toBe(false);
    const pcb = circuit.pcb!;
    state().updatePcb({ ...pcb, rules: { ...pcb.rules, minWidth: 0.4 } });
    expect(complete(2)).toBe(true);
    expect(drc().issues.some((i) => i.code === 'width')).toBe(true);
    state().undo();
    expect(complete(3)).toBe(true);
    expect(drc().count).toBe(0);
    await start('filter');
    expect(Object.keys(state().library)).toEqual(Object.keys(library));
    expect(state().circuit.pcb!.tracks).toEqual(pcb.tracks);
  });
});
