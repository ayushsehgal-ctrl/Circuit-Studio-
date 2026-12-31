import { describe, expect, it } from 'vitest';
import { useCircuitStore } from '../../store/useCircuitStore';
import { AvrDebugger, type AvrDebugInfo } from '../avrDebugger';
import { AvrRunner } from '../avrRunner';
import { encodeIntelHex } from '../intelHex';

// nop; loop: rcall write; nop; rjmp loop; write: ldi r16,42; sts 0x100,r16; ret
const hex = encodeIntelHex(Uint8Array.of(0, 0, 2, 0xd0, 0, 0, 0xfd, 0xcf, 10, 0xe2, 0, 0x93, 0, 1, 8, 0x95));
const call = { name: 'Main.ino', line: 3 };
const after = { name: 'Main.ino', line: 4 };
const write = { name: 'Value.cpp', line: 2 };
const info: AvrDebugInfo = {
  sites: [
    { ...call, fn: 'loop', address: 2, end: 4 },
    { ...after, fn: 'loop', address: 4, end: 8 },
    { ...write, fn: 'write', address: 8, end: 16 },
  ],
  globals: [{ name: 'value', address: 0x100, size: 2 }],
};

describe('AVR source debugging', () => {
  it('stops before the instruction, follows a call across tabs, and inspects registers and SRAM', () => {
    const session = new AvrDebugger(new AvrRunner(hex), info);
    expect(session.advance(100)).toMatchObject({ reason: 'entry', location: call, pc: 2 });
    session.resume('step');
    expect(session.advance(100)).toMatchObject({ location: write, pc: 8 });
    session.resume('instruction');
    const paused = session.advance(100)!;
    expect(paused.pc).toBe(10);
    expect(paused.registers[16]).toBe(42);
    expect(paused.globals[0].value).toBe(0);
    session.resume('out');
    expect(session.advance(100)).toMatchObject({ location: after, globals: [{ value: 42 }] });
  });

  it('steps over functions, hits the same breakpoint again next iteration and clears it while running', () => {
    const session = new AvrDebugger(new AvrRunner(hex), info);
    session.advance(100);
    session.resume('over');
    expect(session.advance(100)).toMatchObject({ location: after });
    session.setBreakpoints([write]);
    session.resume('continue');
    const first = session.advance(100)!;
    expect(first).toMatchObject({ location: write, reason: 'breakpoint' });
    session.resume('continue');
    expect(session.advance(100)!.cycles).toBeGreaterThan(first.cycles);
    session.setBreakpoints([]);
    session.resume('continue');
    expect(session.advance(100)).toBeUndefined();
  });

  it('keeps debug builds out of project firmware and retires the paused session on project replacement', () => {
    const store = useCircuitStore.getState;
    store().loadStarterDemo();
    const before = store().circuit;
    const id = before.instances.find((i) => i.componentId === 'builtin-arduino-uno')!.id;
    store().openArduinoIde(id);
    store().startArduinoDebug(id, hex, info, [write]);
    const session = new AvrDebugger(new AvrRunner(hex), info);
    store().pauseArduinoDebug(session.advance(100)!);
    expect(store().simulationPaused).toBe(true);
    expect(store().circuit).toBe(before);
    store().resetSimulation();
    expect(store().simulationDebug?.paused).toBeUndefined();
    expect(store().simulationDebug?.breakpoints).toEqual([write]);
    store().newProject();
    store().pauseArduinoDebug(session.snapshot());
    expect(store().simulationDebug).toBeNull();
    expect(store().simulationPaused || store().simulationRunning).toBe(false);
  });
});
