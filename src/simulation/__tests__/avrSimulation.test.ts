import { describe, expect, it } from 'vitest';
import { BUILTIN_COMPONENTS } from '../../data/builtinComponents';
import { exportProjectToCsp, importProjectFromCsp } from '../../formats/csp';
import type { CircuitData, ComponentDefinition } from '../../types/circuit';
import { ARDUINO_UNO_FREQ_HZ, AvrRunner } from '../avrRunner';
import { BLINK_SAMPLE_HEX, STAGE3_DEMO_HEX } from '../avrSampleHex';
import { solveCircuitDC } from '../dcSolver';
import { parseIntelHex } from '../intelHex';

function makeLibrary(): Record<string, ComponentDefinition> {
  return Object.fromEntries(BUILTIN_COMPONENTS.map((c) => [c.id, c]));
}

describe('Intel HEX parser', () => {
  it('parses valid Intel HEX and rejects bad checksums or missing EOF', () => {
    const parsed = parseIntelHex(BLINK_SAMPLE_HEX);
    expect(parsed.byteCount).toBeGreaterThan(0);
    expect(parsed.progMem.length).toBe(16384);

    // Bad checksum
    expect(() => parseIntelHex(':02000000000000\n:00000001FF\n')).toThrow(/checksum/i);
    // Missing EOF
    expect(() => parseIntelHex(':020000000000FE\n')).toThrow(/EOF/i);
  });
});

describe('Arduino Uno avr8js + DC solver integration', () => {
  it('flashes Blink LED on D13 at the exact 500 ms ON / 500 ms OFF rate', () => {
    const runner = new AvrRunner(BLINK_SAMPLE_HEX);
    const ms = (t: number) => Math.round((ARDUINO_UNO_FREQ_HZ * t) / 1000);

    // At 250 ms -> D13 should be HIGH
    runner.stepCycles(ms(250));
    const snap1 = runner.captureSnapshot();
    expect(snap1.pins['d13'].mode).toBe('output');
    expect(snap1.pins['d13'].high).toBe(true);

    // Advance 500 ms (to 750 ms) -> D13 should be LOW
    runner.stepCycles(ms(500));
    const snap2 = runner.captureSnapshot();
    expect(snap2.pins['d13'].high).toBe(false);

    // Advance another 500 ms (to 1250 ms) -> D13 should be HIGH again
    runner.stepCycles(ms(500));
    const snap3 = runner.captureSnapshot();
    expect(snap3.pins['d13'].high).toBe(true);
  });

  it('reads a switch input on D2, drives LED on D8, prints Serial text, and dims PWM LED on D9', () => {
    const lib = makeLibrary();
    const makeCircuit = (switchClosed: boolean): CircuitData => ({
      instances: [
        {
          id: 'u1',
          componentId: 'builtin-arduino-uno',
          label: 'U1',
          position: { x: 0, y: 0, z: 0 },
          rotationDeg: 0,
          properties: {
            firmwareHex: STAGE3_DEMO_HEX,
            firmwareFileName: 'stage3_demo.hex',
          },
        },
        {
          id: 'sw1',
          componentId: 'builtin-switch',
          label: 'SW1',
          position: { x: 50, y: 0, z: 0 },
          rotationDeg: 0,
          properties: { closed: switchClosed },
        },
        {
          id: 'r8',
          componentId: 'builtin-resistor',
          label: 'R1',
          position: { x: 50, y: 30, z: 0 },
          rotationDeg: 0,
          properties: { resistanceOhm: 220 },
        },
        {
          id: 'd8led',
          componentId: 'builtin-led',
          label: 'D1',
          position: { x: 80, y: 30, z: 0 },
          rotationDeg: 0,
        },
        {
          id: 'r9',
          componentId: 'builtin-resistor',
          label: 'R2',
          position: { x: 50, y: 60, z: 0 },
          rotationDeg: 0,
          properties: { resistanceOhm: 220 },
        },
        {
          id: 'd9led',
          componentId: 'builtin-led',
          label: 'D2',
          position: { x: 80, y: 60, z: 0 },
          rotationDeg: 0,
        },
      ],
      wires: [
        // Switch between D2 and GND (active-LOW with INPUT_PULLUP)
        { id: 'w1', from: { instanceId: 'u1', pinId: 'd2' }, to: { instanceId: 'sw1', pinId: 'p1' }, color: '#38bdf8' },
        { id: 'w2', from: { instanceId: 'sw1', pinId: 'p2' }, to: { instanceId: 'u1', pinId: 'gnd1' }, color: '#64748b' },
        // D8 -> R1 (220Ω) -> D1 -> GND
        { id: 'w3', from: { instanceId: 'u1', pinId: 'd8' }, to: { instanceId: 'r8', pinId: 'p1' }, color: '#f59e0b' },
        { id: 'w4', from: { instanceId: 'r8', pinId: 'p2' }, to: { instanceId: 'd8led', pinId: 'anode' }, color: '#f59e0b' },
        { id: 'w5', from: { instanceId: 'd8led', pinId: 'cathode' }, to: { instanceId: 'u1', pinId: 'gnd1' }, color: '#64748b' },
        // D9~ (PWM) -> R2 (220Ω) -> D2 -> GND
        { id: 'w6', from: { instanceId: 'u1', pinId: 'd9' }, to: { instanceId: 'r9', pinId: 'p1' }, color: '#10b981' },
        { id: 'w7', from: { instanceId: 'r9', pinId: 'p2' }, to: { instanceId: 'd9led', pinId: 'anode' }, color: '#10b981' },
        { id: 'w8', from: { instanceId: 'd9led', pinId: 'cathode' }, to: { instanceId: 'u1', pinId: 'gnd1' }, color: '#64748b' },
      ],
    });

    const runner = new AvrRunner(STAGE3_DEMO_HEX);
    const ms = (t: number) => Math.round((ARDUINO_UNO_FREQ_HZ * t) / 1000);

    // 1. Start with switch OPEN (INPUT_PULLUP keeps D2 HIGH)
    const circuitOpen = makeCircuit(false);
    runner.stepCycles(ms(30)); // run setup + initial poll
    let snap = runner.captureSnapshot();
    let dc = solveCircuitDC(circuitOpen, lib, { arduinoPins: { u1: snap } });
    // Feed DC-solved logic inputs back to AVR
    runner.setExternalInputs(dc.arduinoDigitalInputs['u1']);
    runner.stepCycles(ms(30));
    snap = runner.captureSnapshot();
    dc = solveCircuitDC(circuitOpen, lib, { arduinoPins: { u1: snap } });

    const serial1 = runner.drainSerialOutput();
    expect(serial1).toContain('Circuit Studio Ready');
    expect(serial1).toContain('SW: OPEN');
    expect(dc.arduinoDigitalInputs['u1']['d2']).toBe(true);
    expect(dc.components['d8led'].ledLit).toBe(false);

    // Capture initial low PWM brightness (~10% duty, OCR1AL = 25)
    expect(snap.pins['d9'].mode).toBe('pwm');
    expect(snap.pins['d9'].duty).toBeGreaterThan(0.05);
    expect(snap.pins['d9'].duty).toBeLessThan(0.2);
    const lowBrightness = dc.components['d9led'].ledBrightness ?? 0;
    expect(dc.components['d9led'].ledLit).toBe(true);

    // 2. Close switch (D2 pulled to GND -> LOW) -> D8 LED turns ON and Serial prints SW: CLOSED
    const circuitClosed = makeCircuit(true);
    dc = solveCircuitDC(circuitClosed, lib, { arduinoPins: { u1: snap } });
    expect(dc.arduinoDigitalInputs['u1']['d2']).toBe(false);
    runner.setExternalInputs(dc.arduinoDigitalInputs['u1']);
    runner.stepCycles(ms(25));
    snap = runner.captureSnapshot();
    dc = solveCircuitDC(circuitClosed, lib, { arduinoPins: { u1: snap } });

    const serial2 = runner.drainSerialOutput();
    expect(serial2).toContain('SW: CLOSED');
    expect(dc.components['d8led'].ledLit).toBe(true);

    // 3. Advance ~250 ms so Timer1 PWM steps up to mid (~50%), then measure a clean 25 ms window
    runner.stepCycles(ms(250));
    runner.captureSnapshot(); // flush transition window
    runner.stepCycles(ms(25));
    snap = runner.captureSnapshot();
    dc = solveCircuitDC(circuitClosed, lib, { arduinoPins: { u1: snap } });
    const midBrightness = dc.components['d9led'].ledBrightness ?? 0;

    // Advance another ~250 ms so PWM steps up to high (~94%), then measure a clean 25 ms window
    runner.stepCycles(ms(250));
    runner.captureSnapshot();
    runner.stepCycles(ms(25));
    snap = runner.captureSnapshot();
    dc = solveCircuitDC(circuitClosed, lib, { arduinoPins: { u1: snap } });
    const highBrightness = dc.components['d9led'].ledBrightness ?? 0;

    expect(midBrightness).toBeGreaterThan(lowBrightness + 0.15);
    expect(highBrightness).toBeGreaterThan(midBrightness + 0.15);
  });

  it('warns when an Arduino digital output pin exceeds its current limit', () => {
    const lib = makeLibrary();
    // D13 directly connected to LED -> GND with NO resistor (exceeds 40 mA ATmega328P abs max!)
    const circuit: CircuitData = {
      instances: [
        { id: 'u1', componentId: 'builtin-arduino-uno', label: 'U1', position: { x: 0, y: 0, z: 0 }, rotationDeg: 0 },
        { id: 'd1', componentId: 'builtin-led', label: 'D1', position: { x: 40, y: 0, z: 0 }, rotationDeg: 0 },
      ],
      wires: [
        { id: 'w1', from: { instanceId: 'u1', pinId: 'd13' }, to: { instanceId: 'd1', pinId: 'anode' }, color: '#ef4444' },
        { id: 'w2', from: { instanceId: 'd1', pinId: 'cathode' }, to: { instanceId: 'u1', pinId: 'gnd1' }, color: '#64748b' },
      ],
    };

    const res = solveCircuitDC(circuit, lib, {
      arduinoPins: {
        u1: {
          cycles: 1000,
          simTimeMs: 0.06,
          pins: {
            d13: { mode: 'output', duty: 1, high: true },
          },
        },
      },
    });

    expect(res.components['u1'].limitExceeded).toBe(true);
    expect(
      res.warnings.some(
        (w) =>
          w.code === 'limit-exceeded' &&
          w.instanceId === 'u1' &&
          w.message.includes('D13')
      )
    ).toBe(true);
  });

  it('persists loaded .hex firmware inside .csp project archives', async () => {
    const lib = makeLibrary();
    const circuit: CircuitData = {
      instances: [
        {
          id: 'u1',
          componentId: 'builtin-arduino-uno',
          label: 'U1',
          position: { x: 0, y: 0, z: 0 },
          rotationDeg: 0,
          properties: {
            firmwareHex: BLINK_SAMPLE_HEX,
            firmwareFileName: 'blink.ino.hex',
          },
        },
      ],
      wires: [],
    };

    const bytes = await exportProjectToCsp({
      projectName: 'Blink Test',
      circuit,
      library: lib,
      assets: {},
    });
    const imported = await importProjectFromCsp(bytes);
    expect(imported.circuit.instances[0].properties?.firmwareHex).toBe(BLINK_SAMPLE_HEX);
    expect(imported.circuit.instances[0].properties?.firmwareFileName).toBe('blink.ino.hex');
  });
});
