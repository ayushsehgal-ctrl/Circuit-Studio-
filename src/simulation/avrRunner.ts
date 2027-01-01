import {
  AVRADC,
  AVRIOPort,
  AVRTimer,
  AVRUSART,
  CPU,
  PinState,
  adcConfig,
  avrInstruction,
  portBConfig,
  portCConfig,
  portDConfig,
  timer0Config,
  timer1Config,
  timer2Config,
  usart0Config,
} from 'avr8js';
import {
  ARDUINO_PIN_BY_ID,
  ARDUINO_UNO_PIN_MAP,
  type ArduinoPinDrive,
  type ArduinoPinSnapshot,
  type AvrPortName,
} from './arduinoPinMap';
import { parseIntelHex } from './intelHex';

export const ARDUINO_UNO_FREQ_HZ = 16_000_000;
const CYCLES_PER_US = ARDUINO_UNO_FREQ_HZ / 1_000_000;
const ATMEGA328P_SRAM_BYTES = 2048;

interface PinDutyAccumulator {
  lastCycle: number;
  lastHigh: boolean;
  highCycles: number;
  transitions: number;
  riseCycle?: number;
  servoPeriod?: boolean;
  servoPulseUs?: number;
}

/**
 * Runs a single ATmega328P (Arduino Uno) firmware image using avr8js.
 * Pure TypeScript (no DOM dependencies) — executes in both Web Workers and Vitest.
 */
export class AvrRunner {
  readonly cpu: CPU;
  readonly portB: AVRIOPort;
  readonly portC: AVRIOPort;
  readonly portD: AVRIOPort;
  readonly timer0: AVRTimer;
  readonly timer1: AVRTimer;
  readonly timer2: AVRTimer;
  readonly usart: AVRUSART;
  readonly adc: AVRADC;

  private readonly progMem: Uint16Array;
  private readonly portsByName: Record<AvrPortName, AVRIOPort>;
  private readonly dutyAcc: Record<string, PinDutyAccumulator> = {};
  private readonly rxQueue: number[] = [];
  private readonly serialDecoder = new TextDecoder();
  private windowStartCycle = 0;
  private serialBuffer = '';

  onSerialOutput: ((text: string) => void) | null = null;
  onPullUpsChanged?: () => void;

  constructor(hexText: string) {
    const parsed = parseIntelHex(hexText);
    this.progMem = parsed.progMem;
    this.cpu = new CPU(this.progMem, ATMEGA328P_SRAM_BYTES);

    this.portB = new AVRIOPort(this.cpu, portBConfig);
    this.portC = new AVRIOPort(this.cpu, portCConfig);
    this.portD = new AVRIOPort(this.cpu, portDConfig);
    this.portsByName = {
      B: this.portB,
      C: this.portC,
      D: this.portD,
    };

    this.timer0 = new AVRTimer(this.cpu, timer0Config);
    this.timer1 = new AVRTimer(this.cpu, timer1Config);
    this.timer2 = new AVRTimer(this.cpu, timer2Config);
    this.usart = new AVRUSART(this.cpu, usart0Config, ARDUINO_UNO_FREQ_HZ);
    this.adc = new AVRADC(this.cpu, adcConfig);

    // Capture Serial TX bytes
    this.usart.onByteTransmit = (byte) => {
      const ch = byte < 0x80 ? String.fromCharCode(byte)
        : this.serialDecoder.decode(Uint8Array.of(byte), { stream: true });
      this.serialBuffer += ch;
      if (ch && this.onSerialOutput) {
        this.onSerialOutput(ch);
      }
    };

    // Feed queued Serial RX bytes as USART finishes receiving each byte
    this.usart.onRxComplete = () => {
      this.pumpSerialRx();
    };

    // Initialize duty-cycle trackers and hook GPIO port listeners
    for (const mapping of ARDUINO_UNO_PIN_MAP) {
      this.dutyAcc[mapping.pinId] = {
        lastCycle: 0,
        lastHigh: false,
        highCycles: 0,
        transitions: 0,
      };
    }

    const attachPortTracker = (portName: AvrPortName, port: AVRIOPort) => {
      const pinsOnPort = ARDUINO_UNO_PIN_MAP.filter((p) => p.port === portName);
      let pullUps = 0;
      port.addListener((value) => {
        const now = this.cpu.cycles;
        for (const mapping of pinsOnPort) {
          const acc = this.dutyAcc[mapping.pinId];
          const state = port.pinState(mapping.bit);
          const isHigh = state === PinState.High;
          if (now > acc.lastCycle) {
            if (acc.lastHigh) {
              acc.highCycles += now - acc.lastCycle;
            }
            acc.lastCycle = now;
          }
          if (isHigh !== acc.lastHigh) {
            // A high pulse can straddle two snapshots. Time edges on the AVR
            // clock and require a servo frame, excluding fast analogWrite PWM.
            if (isHigh) {
              const period = acc.riseCycle === undefined ? 0 : (now - acc.riseCycle) / CYCLES_PER_US;
              acc.servoPeriod = period >= 15_000 && period <= 25_000;
              acc.riseCycle = now;
              if (!acc.servoPeriod) acc.servoPulseUs = undefined;
            } else if (acc.servoPeriod && acc.riseCycle !== undefined) {
              const us = Math.round((now - acc.riseCycle) / CYCLES_PER_US);
              acc.servoPulseUs = us >= 500 && us <= 2500 ? us : undefined;
            }
            acc.lastHigh = isHigh;
            acc.transitions += 1;
          }
          if (state === PinState.Input || state === PinState.InputPullUp) {
            acc.riseCycle = undefined;
            acc.servoPulseUs = undefined;
          }
        }
        // PORT bits only enable pull-ups on inputs. PWM and other output
        // edges must not trigger an extra circuit solve on every transition.
        const next = value & ~this.cpu.data[port.portConfig.DDR];
        if (next !== pullUps) {
          pullUps = next;
          this.onPullUpsChanged?.();
        }
      });
    };

    attachPortTracker('B', this.portB);
    attachPortTracker('C', this.portC);
    attachPortTracker('D', this.portD);
  }

  /**
   * Resets CPU, SRAM, timers, USART, and duty-cycle accumulators.
   */
  reset(): void {
    this.cpu.data.fill(0);
    this.cpu.cycles = 0;
    this.cpu.reset();
    this.timer0.reset();
    this.timer1.reset();
    this.timer2.reset();
    this.usart.reset();
    this.rxQueue.length = 0;
    this.serialDecoder.decode();
    this.serialBuffer = '';
    this.windowStartCycle = 0;
    for (const mapping of ARDUINO_UNO_PIN_MAP) {
      this.dutyAcc[mapping.pinId] = {
        lastCycle: 0,
        lastHigh: false,
        highCycles: 0,
        transitions: 0,
      };
    }
  }

  /**
   * Sets external digital input levels (e.g. from switches / external pull resistors in the DC solver).
   */
  setExternalInputs(inputs: Record<string, boolean>, voltages?: Record<string, number>): void {
    for (const [pinId, high] of Object.entries(inputs)) {
      const mapping = ARDUINO_PIN_BY_ID[pinId];
      if (!mapping) continue;
      this.portsByName[mapping.port].setPin(mapping.bit, high);
      if (voltages && mapping.port === 'C') {
        this.adc.channelValues[mapping.bit] = Math.min(5, Math.max(0, voltages[pinId] - voltages.gnd1));
      }
    }
  }

  /**
   * Queues text to be received by the Arduino via USART0 RX.
   */
  queueSerialRx(text: string): void {
    for (const byte of new TextEncoder().encode(text)) this.rxQueue.push(byte);
    this.pumpSerialRx();
  }

  private pumpSerialRx(): void {
    if (this.rxQueue.length === 0) return;
    // Keep the first byte queued until Serial.begin() enables RX.
    if (this.usart.writeByte(this.rxQueue[0])) this.rxQueue.shift();
  }

  /**
   * Executes the AVR CPU for the requested number of clock cycles.
   */
  stepCycles(cyclesToRun: number, shouldPause?: () => boolean): void {
    if (cyclesToRun <= 0) return;
    const targetCycles = this.cpu.cycles + cyclesToRun;
    while (this.cpu.cycles < targetCycles) {
      avrInstruction(this.cpu);
      this.cpu.tick();
      if (shouldPause?.()) break;
    }
    // Keep RX flowing if firmware enabled RXEN after bytes were queued
    if (this.rxQueue.length > 0 && !this.usart.rxBusy) {
      this.pumpSerialRx();
    }
  }

  /**
   * Drains and returns any serial output accumulated since the last call.
   */
  drainSerialOutput(): string {
    const out = this.serialBuffer;
    this.serialBuffer = '';
    return out;
  }

  /**
   * Samples all Arduino Uno GPIO pin states and PWM duty cycles over the window
   * since the previous snapshot. Substeps can read instantaneous levels
   * without closing the PWM window used by the UI and servo meters.
   */
  captureSnapshot(closeWindow = true): ArduinoPinSnapshot {
    const now = this.cpu.cycles;
    const windowCycles = Math.max(1, now - this.windowStartCycle);
    const pins: Record<string, ArduinoPinDrive> = {};

    for (const mapping of ARDUINO_UNO_PIN_MAP) {
      const port = this.portsByName[mapping.port];
      const state = port.pinState(mapping.bit);
      const acc = this.dutyAcc[mapping.pinId];

      // Close out current window interval up to `now`
      if (now > acc.lastCycle) {
        if (acc.lastHigh) {
          acc.highCycles += now - acc.lastCycle;
        }
        acc.lastCycle = now;
      }

      const rawDuty = Math.min(1, Math.max(0, acc.highCycles / windowCycles));
      const hadPwmToggle = acc.transitions >= 2 && rawDuty > 0.005 && rawDuty < 0.995;

      if (state === PinState.Input) {
        pins[mapping.pinId] = { mode: 'input', duty: 0, high: false };
      } else if (state === PinState.InputPullUp) {
        pins[mapping.pinId] = { mode: 'input-pullup', duty: 1, high: true };
      } else if (closeWindow && hadPwmToggle) {
        pins[mapping.pinId] = {
          mode: 'pwm',
          duty: rawDuty,
          high: state === PinState.High,
        };
      } else {
        const isHigh = state === PinState.High;
        pins[mapping.pinId] = {
          mode: 'output',
          duty: isHigh ? 1 : 0,
          high: isHigh,
        };
      }

      // Drop the command if the transmitter stops sending frames.
      if (acc.servoPulseUs !== undefined && acc.riseCycle !== undefined &&
          now - acc.riseCycle < 50_000 * CYCLES_PER_US) {
        pins[mapping.pinId].servoPulseUs = acc.servoPulseUs;
      }

      // Reset only the windowed duty measurement, not servo edge timing.
      if (closeWindow) {
        acc.highCycles = 0;
        acc.transitions = 0;
      }
      acc.lastCycle = now;
      acc.lastHigh = state === PinState.High;
    }

    if (closeWindow) this.windowStartCycle = now;

    return {
      pins,
      cycles: now,
      simTimeMs: (now / ARDUINO_UNO_FREQ_HZ) * 1000,
    };
  }
}
