import stage3Sketch from '../../samples/stage3_demo/stage3_demo.ino?raw';
import filterBoard from '../../samples/pcb/RC_Filter.kicad_pcb?raw';
import fingerUrl from '../../samples/ServoFinger/ServoFinger.csp?url';
import { runProjectJob } from '../formats/projectJobs';
import { runFileJob } from '../pcb/fileJobs';
import { BLINK_SAMPLE_HEX, STAGE3_DEMO_HEX } from '../simulation/avrSampleHex';
import type { BuiltinComponentType, CircuitFragment, ComponentInstance, PinRef } from '../types/circuit';
import { DEFAULT_ARDUINO_SKETCH } from './arduinoExamples';
import { BUILTIN_COMPONENTS } from './builtinComponents';

export type ExampleId = 'led' | 'divider' | 'scope' | 'blink' | 'switch' | 'finger' | 'filter';

function part(id: string, kind: BuiltinComponentType, x: number, y: number, properties: ComponentInstance['properties']): ComponentInstance {
  return { id, label: id, componentId: `builtin-${kind}`, position: { x, y, z: 0 }, rotationDeg: 0, properties };
}

const red = '#ef4444', ground = '#64748b', blue = '#38bdf8';
const pin = (instanceId: string, pinId: string): PinRef => ({ instanceId, pinId });
export const ledReturn = [pin('D1', 'cathode'), pin('BAT1', 'neg')] as const;

function circuit(instances: ComponentInstance[], links: [PinRef, PinRef, string][]): CircuitFragment {
  const used = new Set(instances.map((p) => p.componentId));
  const wires = links.map(([from, to, color], i) => ({ id: `w${i + 1}`, label: `W${i + 1}`, from, to, color }));
  return { circuit: { instances, wires, nextWireNumber: wires.length + 1 }, assets: [],
    components: BUILTIN_COMPONENTS.filter((c) => used.has(c.id)) };
}

function uno(interactive: boolean) {
  return part('U1', 'arduino-uno', -28, 0, {
    ...DEFAULT_ARDUINO_SKETCH,
    ...(interactive ? { sketchCode: stage3Sketch, sketchFileName: 'stage3_demo.ino',
      firmwareFileName: 'stage3_demo.ino.hex', firmwareHex: STAGE3_DEMO_HEX }
      : { firmwareFileName: 'Blink.ino.hex', firmwareHex: BLINK_SAMPLE_HEX }),
  });
}

/** Read the bundled examples through the same parsers as Open and Import KiCad.
 * A template has no file path, project ID or history of its own. */
export async function loadExample(id: ExampleId, signal: AbortSignal): Promise<CircuitFragment> {
  signal.throwIfAborted();
  switch (id) {
    case 'led': return circuit([
      part('BAT1', 'battery', 0, 24, { voltageV: 9 }), part('R1', 'resistor', -25, -21, { resistanceOhm: 470 }),
      part('D1', 'led', 25, -21, {}),
    ], [
      [pin('BAT1', 'pos'), pin('R1', 'p1'), red], [pin('R1', 'p2'), pin('D1', 'anode'), blue], [...ledReturn, ground],
    ]);
    case 'divider': return circuit([
      part('BAT1', 'battery', 0, 24, { voltageV: 9 }), part('R1', 'resistor', -25, -21, { resistanceOhm: 1000 }),
      part('R2', 'resistor', 25, -21, { resistanceOhm: 1000 }),
    ], [
      [pin('BAT1', 'pos'), pin('R1', 'p1'), red], [pin('R1', 'p2'), pin('R2', 'p1'), blue], [pin('R2', 'p2'), pin('BAT1', 'neg'), ground],
    ]);
    case 'scope': return circuit([
      part('FG1', 'signal-generator', 0, -22, { waveform: 'square', frequencyHz: 100, amplitudeV: 2.5, offsetV: 2.5 }),
      part('R1', 'resistor', 0, 18, { resistanceOhm: 1000 }),
    ], [[pin('FG1', 'pos'), pin('R1', 'p1'), blue], [pin('R1', 'p2'), pin('FG1', 'neg'), ground]]);
    case 'blink': return circuit([uno(false), part('D1', 'led', 40, 0, { seriesResistanceOhm: 220 })], [
      [pin('U1', 'd13'), pin('D1', 'anode'), blue], [pin('D1', 'cathode'), pin('U1', 'gnd1'), ground],
    ]);
    case 'switch': return circuit([
      uno(true), part('D1', 'led', 42, -48, { seriesResistanceOhm: 220 }),
      part('D2', 'led', 42, 16, { seriesResistanceOhm: 220 }), part('D3', 'led', 42, -16, { seriesResistanceOhm: 220 }),
      part('SW1', 'switch', 42, 48, { closed: false }),
    ], [
      [pin('U1', 'd13'), pin('D1', 'anode'), blue], [pin('U1', 'd9'), pin('D3', 'anode'), '#a855f7'],
      [pin('U1', 'd8'), pin('D2', 'anode'), '#10b981'], [pin('U1', 'd2'), pin('SW1', 'p1'), '#f59e0b'],
      [pin('D1', 'cathode'), pin('D3', 'cathode'), ground], [pin('D3', 'cathode'), pin('D2', 'cathode'), ground],
      [pin('D2', 'cathode'), pin('SW1', 'p2'), ground], [pin('SW1', 'p2'), pin('U1', 'gnd1'), ground],
    ]);
    case 'finger': {
      const response = await fetch(fingerUrl, { signal });
      if (!response.ok) throw new Error('Could not read the bundled Servo Finger project.');
      const { circuit, components, assets } = await runProjectJob('open', new Uint8Array(await response.arrayBuffer()), signal);
      // Use the current Uno documentation with the original rig and firmware.
      return { circuit, assets, components: components.map((c) => BUILTIN_COMPONENTS.find((b) => b.id === c.id) ?? c) };
    }
    case 'filter': {
      const { circuit, components } = typeof Worker === 'undefined'
        ? (await import('../pcb/kicad')).importKicad(filterBoard)
        : await runFileJob('kicad', filterBoard, signal);
      // The general importer allocates a fresh namespace per file. Give the
      // bundled board stable part IDs so repeated lessons reuse its library entries.
      const ids = new Map(components.map((c, i) => [c.id, `example-filter-${i}`]));
      for (const p of circuit.instances) p.componentId = ids.get(p.componentId)!;
      return { circuit, components: components.map((c) => ({ ...c, id: ids.get(c.id)! })), assets: [] };
    }
  }
}
