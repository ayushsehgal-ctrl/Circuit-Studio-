import type { AvrRunner } from './avrRunner';

export interface SourceLine {
  name: string;
  line: number;
}

interface AvrSite extends SourceLine {
  fn: string;
  address: number;
  end: number;
}

export interface AvrDebugInfo {
  sites: AvrSite[];
  globals: Array<{ name: string; address: number; size: number }>;
}

export type DebugStep = 'continue' | 'step' | 'over' | 'out' | 'instruction';

export interface AvrPause {
  reason: 'entry' | 'step' | 'breakpoint' | 'pause';
  location?: AvrSite;
  pc: number;
  sp: number;
  sreg: number;
  cycles: number;
  registers: number[];
  globals: Array<{ name: string; value: number; size: number }>;
}

export function sameLine(a: SourceLine, b: SourceLine) {
  return a.line === b.line && a.name === b.name;
}

/** Debug the same CPU that drives the circuit, with no second copy of its state. */
export class AvrDebugger {
  private readonly runner: AvrRunner;
  private readonly info: AvrDebugInfo;
  private readonly byPC: Array<AvrSite | undefined>;
  private readonly breaks: Uint8Array;
  private entry = true;
  private mode: DebugStep = 'continue';
  private startSite?: AvrSite;
  private startSP = 0;
  private returned = false;

  constructor(runner: AvrRunner, info: AvrDebugInfo) {
    this.runner = runner;
    this.info = info;
    // The AVR program counter addresses words. ELF and the IDE use bytes.
    this.byPC = new Array(runner.cpu.progMem.length);
    this.breaks = new Uint8Array(this.byPC.length);
    for (const site of info.sites) this.byPC.fill(site, site.address / 2, site.end / 2);
  }

  setBreakpoints(points: SourceLine[]) {
    this.breaks.fill(0);
    for (const point of points) {
      const first = this.info.sites.find((site) => sameLine(point, site));
      if (first) this.breaks[first.address / 2] = 1;
    }
  }

  resume(mode: DebugStep) {
    this.startSite = this.byPC[this.runner.cpu.pc];
    this.startSP = this.runner.cpu.SP;
    this.mode = mode;
    this.returned = false;
  }

  advance(cycles: number): AvrPause | undefined {
    const { cpu } = this.runner;
    let reason: AvrPause['reason'] | undefined;
    let previousPC = cpu.pc;
    // Inspect the next PC after executing, so Continue always leaves a breakpoint.
    this.runner.stepCycles(cycles, () => {
      const site = this.byPC[cpu.pc];
      if (this.mode === 'out' || this.mode === 'over') {
        // A return can enter unmapped core code before calling loop() again.
        if (cpu.progMem[previousPC] === 0x9508 && cpu.SP > this.startSP) this.returned = true;
        previousPC = cpu.pc;
      }
      if (this.entry && (site || !this.info.sites.length)) reason = 'entry';
      else if (this.breaks[cpu.pc]) reason = 'breakpoint';
      else if (this.mode === 'instruction') reason = 'step';
      else if (this.mode !== 'continue' && site && (!this.startSite || !sameLine(this.startSite, site))) {
        const sameFunction = this.startSite?.fn === site.fn;
        if (this.mode === 'step' || this.returned || (this.mode === 'over' && (!this.startSite || sameFunction))) {
          reason = 'step';
        }
      }
      return !!reason;
    });
    if (reason) return this.snapshot(reason);
  }

  snapshot(reason: AvrPause['reason'] = 'pause'): AvrPause {
    this.entry = false;
    const { cpu } = this.runner;
    const globals = this.info.globals.map(({ name, address, size }) => {
      let value = 0;
      for (let i = size - 1; i >= 0; i--) value = value * 256 + cpu.data[address + i];
      return { name, value, size };
    });
    return {
      reason, location: this.byPC[cpu.pc], pc: cpu.pc * 2, sp: cpu.SP, sreg: cpu.SREG,
      cycles: cpu.cycles, registers: Array.from(cpu.data.subarray(0, 32)), globals,
    };
  }
}
