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

interface Scalar {
  name: string;
  size: number;
  format?: 'signed' | 'unsigned' | 'float' | 'bool';
}

export interface AvrDebugInfo {
  sites: AvrSite[];
  globals: Array<Scalar & { address: number }>;
  locals?: Array<Scalar & { fn: string; id: number;
    ranges: Array<{ start: number; end: number; base: 'register' | 'sp' | 'y'; offset: number }>;
  }>;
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
  variables: WatchVariable[];
}

export interface WatchVariable {
  key: string;
  name: string;
  scope: string;
  value?: string;
}

function scalarValue(data: DataView, address: number, { size, format }: Scalar) {
  if (format === 'float') return String(data.getFloat32(address, true));
  if (format === 'bool') return data.getUint8(address) ? 'true' : 'false';
  let value = 0;
  for (let i = size - 1; i >= 0; i--) value = value * 256 + data.getUint8(address + i);
  if (format === 'signed' && value >= 2 ** (8 * size - 1)) value -= 2 ** (8 * size);
  return String(value);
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
    const data = new DataView(cpu.data.buffer, cpu.data.byteOffset, cpu.data.byteLength);
    const pc = cpu.pc * 2;
    const variables: WatchVariable[] = [];
    for (const local of this.info.locals ?? []) {
      const loc = local.ranges.find((r) => r.start <= pc && pc < r.end);
      if (!loc) continue;
      const base = loc.base === 'register' ? 0 : loc.base === 'sp' ? cpu.SP : data.getUint16(28, true);
      const address = base + loc.offset;
      if (address < (loc.base === 'register' ? 0 : 0x100) || address + local.size > data.byteLength) continue;
      variables.push({ key: `local:${local.id}`, name: local.name, scope: local.fn,
        value: scalarValue(data, address, local) });
    }
    const globals = this.info.globals.map((global) => {
      const { name, address, size } = global;
      variables.push({ key: `global:${address}`, name, scope: global.format ? 'global' : 'raw unsigned',
        value: scalarValue(data, address, global) });
      return { name, value: Number(scalarValue(data, address, { name, size })), size };
    });
    return {
      reason, location: this.byPC[cpu.pc], pc, sp: cpu.SP, sreg: cpu.SREG,
      cycles: cpu.cycles, registers: Array.from(cpu.data.subarray(0, 32)), globals, variables,
    };
  }
}
