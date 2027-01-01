import { probeKey, sampleVoltage } from '../simulation/probes';
import { channelStats } from '../simulation/trace';
import type { CircuitStudioState as Studio } from '../store/useCircuitStore';
import type { PinRef, Wire } from '../types/circuit';
import type { CommandId } from '../utils/commands';
import type { SheetMode } from '../utils/drawingSheet';
import { samePinRef } from '../utils/wiringRules';
import { ledReturn, type ExampleId } from './exampleProjects';

export interface TutorialStep {
  title: string;
  instruction: string;
  check: (state: Studio) => boolean;
  target?: CommandId | 'pause' | 'probes' | 'resistance' | 'time' | 'waveform' | 'serial-input' | 'footprint';
  pins?: readonly PinRef[];
  part?: string;
}

export interface Tutorial {
  id: ExampleId;
  name: string;
  topic: string;
  description: string;
  drawing: SheetMode;
  steps: TutorialStep[];
}

export function isLedReturn({ from, to }: Wire) {
  const [a, b] = ledReturn;
  return (samePinRef(from, a) && samePinRef(to, b)) || (samePinRef(from, b) && samePinRef(to, a));
}

const drawingVisible = (s: Studio) => !s.arduinoIdeInstanceId && (s.viewMode === '2d' || s.viewMode === 'split');
const pcbVisible = (s: Studio) => !s.arduinoIdeInstanceId && s.viewMode === 'pcb';
const meter = (s: Studio) => !s.arduinoIdeInstanceId && s.instrument === 'meter' && s.meterMode === 'V';
const dividerProbes = (s: Studio) => meter(s) && probeKey(s.probes.A) === 'R2::p1' && probeKey(s.probes.COM) === 'R2::p2';
const scopeProbes = (s: Studio) => !s.arduinoIdeInstanceId && s.instrument === 'scope' && !s.probes.B
  && probeKey(s.probes.A) === 'FG1::pos' && probeKey(s.probes.COM) === 'FG1::neg';
const serial = (s: Studio) => !s.arduinoIdeInstanceId && s.serialOpen;

function dividerReads(s: Studio, expected: number) {
  if (!dividerProbes(s) || !s.simulationResult) return false;
  const volts = sampleVoltage(s.simulationResult, probeKey(s.probes.A), probeKey(s.probes.COM));
  return volts !== null && Math.abs(volts - expected) < 0.001;
}

function capturedSquareWave(s: Studio) {
  const points = s.tracePoints;
  if (!scopeProbes(s) || !points.length || points.at(-1)!.ms - points[0].ms < 20) return false;
  if (s.circuit.instances.find((p) => p.id === 'FG1')?.properties?.waveform !== 'square') return false;
  const { hz, min, max } = channelStats(points, 0, 2.5);
  return hz !== null && Math.abs(hz - 100) < 2 && min < 0.1 && Math.abs(max - 4.76) < 0.1;
}

function pose(s: Studio, angles: number[]) {
  const finger = s.simulationResult?.components.finger;
  return serial(s) && angles.every((angle, i) => finger?.servoJoints?.[i]?.angleDeg === angle &&
    (!finger.motion || Math.abs(finger.motion.joints[i].angleDeg - angle) < 2));
}

// Steps observe the editor and simulator. Only the user's normal edit actions
// modify the document, so Back, Skip and Exit never roll a circuit backwards.
export const tutorials: Tutorial[] = [
  {
    id: 'led', name: 'Light an LED', topic: 'First circuit', drawing: 'schematic',
    description: 'Complete a 9 V circuit with a current-limiting resistor. The tutorial starts with the return wire missing.',
    steps: [
      { title: 'Close the loop', pins: ledReturn,
        instruction: 'Click the circled pin on the right of D1 (cathode), then the circled negative pin on BAT1. Esc cancels a wire.',
        check: (s) => s.circuit.wires.some(isLedReturn) },
      { title: 'Power the LED', target: 'run',
        instruction: 'Click Run. D1 lights up because the loop is closed. R1 limits the current to about 15 mA.',
        check: (s) => s.simulationResult?.components.D1?.ledLit === true && !s.simulationResult.components.D1.limitExceeded },
      { title: 'Find the physical parts', target: 'breadboard',
        instruction: 'Choose Breadboard above the drawing. Follow the same wire from the LED’s cathode to the battery’s negative terminal.',
        check: (s) => drawingVisible(s) && s.drawingMode === 'breadboard' },
      { title: 'Compare both views', target: 'split',
        instruction: 'Choose Split on the toolbar. The 2D and 3D views share the same wires and the same lit LED.',
        check: (s) => drawingVisible(s) && s.viewMode === 'split' && !!s.simulationResult?.components.D1?.ledLit },
    ],
  },
  {
    id: 'divider', name: 'Voltage divider', topic: 'Multimeter', drawing: 'schematic',
    description: 'Measure how two resistors share the voltage from a battery, then change their ratio while the meter is running.',
    steps: [
      { title: 'Open the multimeter', target: 'meter', instruction: 'Click Instruments at the bottom of the window. Use Multimeter in Voltage mode.', check: meter },
      { title: 'Connect across R2', target: 'probes', part: 'R2',
        instruction: 'Use the probe lists: set A to R2 Lead 1 (the midpoint) and COM to R2 Lead 2 (the return).', check: dividerProbes },
      { title: 'Measure half the supply', target: 'run',
        instruction: 'Click Run. Two equal 1 kΩ resistors split the 9 V supply evenly, so the meter should read 4.500 V.',
        check: (s) => dividerReads(s, 4.5) },
      { title: 'Change the ratio', target: 'resistance', part: 'R2',
        instruction: 'Select R2 and set Resistance (Ω) to 2000 in Properties. R2 now takes two thirds of the supply: 6.000 V.',
        check: (s) => s.circuit.instances.find((p) => p.id === 'R2')?.properties?.resistanceOhm === 2000 && dividerReads(s, 6) },
    ],
  },
  {
    id: 'scope', name: 'Square wave', topic: 'Oscilloscope', drawing: 'breadboard',
    description: 'Capture a 100 Hz signal across a 1 kΩ load. Use the time scale to count cycles and see how the waveform changes.',
    steps: [
      { title: 'Open the scope', target: 'scope', instruction: 'Click Instruments at the bottom of the window, then choose Oscilloscope.',
        check: (s) => !s.arduinoIdeInstanceId && s.instrument === 'scope' },
      { title: 'Connect the generator', target: 'probes', part: 'FG1',
        instruction: 'Set channel A to FG1 OUT and COM to FG1 COM using the probe lists. Leave channel B disconnected.', check: scopeProbes },
      { title: 'Capture a waveform', target: 'run',
        instruction: 'Click Run. Each 100 Hz cycle takes 10 ms. The 50 Ω source resistance reduces the peak at the load to 4.76 V.',
        check: capturedSquareWave },
      { title: 'Zoom to two cycles', target: 'time', instruction: 'Set Time to 2 ms/div. The ten horizontal divisions span 20 ms, exactly two cycles.',
        check: (s) => scopeProbes(s) && s.timeDivMs === 2 },
      { title: 'Change the shape', target: 'waveform', part: 'FG1', instruction: 'Select FG1. In Properties, change Waveform to Triangle. Notice that the period stays the same.',
        check: (s) => scopeProbes(s) && s.circuit.instances.find((p) => p.id === 'FG1')?.properties?.waveform === 'triangle' },
    ],
  },
  {
    id: 'blink', name: 'Arduino Blink', topic: 'Arduino IDE', drawing: 'breadboard',
    description: 'Read a sketch and run it on a virtual Uno. The included firmware drives an LED with an integrated 220 Ω resistor.',
    steps: [
      { title: 'Select the Uno', part: 'U1', instruction: 'Click the body of U1. In Properties, look for Arduino IDE & Firmware.',
        check: (s) => s.selectedInstanceId === 'U1' && s.inspectorOpen && s.inspectorTab === 'properties' },
      { title: 'Read Blink.ino', target: 'ide', part: 'U1', instruction: 'Click Open Arduino IDE in Properties. Find the two delay(500) calls in loop(): half a second on, then half a second off.',
        check: (s) => s.arduinoIdeInstanceId === 'U1' },
      { title: 'Run the firmware', target: 'run', instruction: 'Return with ← Circuit, then click Run. Watch D1 for a full second as pin D13 goes high and low.',
        check: (s) => !s.arduinoIdeInstanceId && s.simulationRunning && s.arduinoSnapshots.U1?.simTimeMs >= 1000
          && s.arduinoSnapshots.U1.pins.d13?.mode === 'output' },
      { title: 'Freeze a reading', target: 'pause', instruction: 'Click Pause to freeze the simulation clock. The LED holds its last voltage until you resume.',
        check: (s) => s.simulationPaused && !!s.arduinoSnapshots.U1 },
    ],
  },
  {
    id: 'switch', name: 'Switch and PWM', topic: 'Arduino serial', drawing: 'schematic',
    description: 'Read an active-low switch with a pull-up, watch the serial log and compare a blinking LED with a PWM dimmer.',
    steps: [
      { title: 'Run three outputs', target: 'run', instruction: 'Click Run. D1 blinks, D2 follows the switch and D3 changes brightness as the duty cycle on pin D9 changes.',
        check: (s) => s.simulationRunning && s.arduinoSnapshots.U1?.pins.d9?.mode === 'pwm' },
      { title: 'Read the pull-up', target: 'serial', instruction: 'Open Serial at the bottom. With SW1 open, the pull-up holds D2 on the Uno high. Look for “SW: OPEN”.',
        check: (s) => serial(s) && !!s.serialLogs.get('U1')?.trimEnd().endsWith('SW: OPEN') },
      { title: 'Ground the input', part: 'SW1', instruction: 'Double-click SW1 to close it. The input goes low, LED D2 on pin D8 lights and Serial reports “SW: CLOSED”.',
        check: (s) => !!s.simulationResult?.components.D2?.ledLit && !!s.serialLogs.get('U1')?.trimEnd().endsWith('SW: CLOSED') },
      { title: 'Release the switch', part: 'SW1', instruction: 'Double-click SW1 again. D2 turns off while D1 and D3 keep running independently.',
        check: (s) => s.simulationResult?.components.D2?.ledLit === false && !!s.serialLogs.get('U1')?.trimEnd().endsWith('SW: OPEN') },
    ],
  },
  {
    id: 'finger', name: 'Servo Finger', topic: '3D motion', drawing: 'breadboard',
    description: 'Drive three articulated joints with the included Uno firmware. Send serial commands to isolate a joint and test travel limits.',
    steps: [
      { title: 'Start the sweep', target: 'run', instruction: 'Click Run. Watch the knuckle, middle and tip move together. Pins D9, D10 and D11 each drive one joint.',
        check: (s) => s.simulationRunning && s.simulationResult?.components.finger?.servoJoints?.filter(Boolean).length === 3 },
      { title: 'Open the controls', target: 'serial', instruction: 'Open Serial at the bottom. The sketch lists the keys for individual joints and poses.', check: serial },
      { title: 'Move just one joint', target: 'serial-input', instruction: 'Type 2 in the Serial input and press Send. The middle joint holds at 75° while the other two straighten.',
        check: (s) => pose(s, [0, 75, 0]) },
      { title: 'Test the travel limits', target: 'serial-input', instruction: 'Send c to curl the finger. The joints stop at 75°, 100° and 60°. After finishing, send a to resume the sweep.',
        check: (s) => pose(s, [75, 100, 60]) },
    ],
  },
  {
    id: 'filter', name: 'RC filter board', topic: 'PCB layout', drawing: 'pcb',
    description: 'Explore a routed two-layer KiCad board, follow a footprint to the schematic and deliberately test a width rule. Layout only.',
    steps: [
      { title: 'Find the capacitor', target: 'footprint', part: 'C1', instruction: 'Select C1 under Footprints on the left. Its pads sit on the back copper layer (B.Cu). A via links OUT to the front.',
        check: (s) => pcbVisible(s) && s.circuit.instances.some((p) => p.id === s.selectedInstanceId && p.label === 'C1') },
      { title: 'Follow the selection', target: 'schematic', instruction: 'Click Open schematic. C1 stays selected. The OUT and GND labels connect its pins to the rest of the circuit.',
        check: (s) => drawingVisible(s) && s.drawingMode === 'schematic' && s.circuit.instances.some((p) => p.id === s.selectedInstanceId && p.label === 'C1') },
      { title: 'Test a stricter rule', target: 'pcb', instruction: 'Return to PCB. In Design rules on the right, set Min. track width to 0.4 mm and press Enter. DRC flags the 0.35 mm tracks.',
        check: (s) => pcbVisible(s) && s.circuit.pcb?.rules.minWidth === 0.4 },
      { title: 'Restore the rule', target: 'undo', instruction: 'Click Undo to restore the original 0.2 mm limit. The DRC count returns to zero without changing any copper.',
        check: (s) => pcbVisible(s) && s.circuit.pcb?.rules.minWidth === 0.2 && s.future[0]?.pcb?.rules.minWidth === 0.4 },
    ],
  },
];
