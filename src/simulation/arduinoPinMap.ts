import type { AvrDebugInfo, AvrPause, DebugStep, SourceLine } from './avrDebugger';
import type { CircuitData, ComponentDefinition } from '../types/circuit';
import type { SimulationResult } from './dcSolver';
import type { TracePoint, TraceRequest } from './trace';

export type AvrPortName = 'B' | 'C' | 'D';

export interface ArduinoPinMapping {
  pinId: string;
  label: string;
  port: AvrPortName;
  bit: number;
  pwmCapable: boolean;
}

/**
 * Mapping between Circuit Studio Arduino Uno pin IDs and ATmega328P GPIO ports.
 */
export const ARDUINO_UNO_PIN_MAP: ArduinoPinMapping[] = [
  { pinId: 'd0', label: 'D0/RX', port: 'D', bit: 0, pwmCapable: false },
  { pinId: 'd1', label: 'D1/TX', port: 'D', bit: 1, pwmCapable: false },
  { pinId: 'd2', label: 'D2', port: 'D', bit: 2, pwmCapable: false },
  { pinId: 'd3', label: 'D3~', port: 'D', bit: 3, pwmCapable: true },
  { pinId: 'd4', label: 'D4', port: 'D', bit: 4, pwmCapable: false },
  { pinId: 'd5', label: 'D5~', port: 'D', bit: 5, pwmCapable: true },
  { pinId: 'd6', label: 'D6~', port: 'D', bit: 6, pwmCapable: true },
  { pinId: 'd7', label: 'D7', port: 'D', bit: 7, pwmCapable: false },
  { pinId: 'd8', label: 'D8', port: 'B', bit: 0, pwmCapable: false },
  { pinId: 'd9', label: 'D9~', port: 'B', bit: 1, pwmCapable: true },
  { pinId: 'd10', label: 'D10~', port: 'B', bit: 2, pwmCapable: true },
  { pinId: 'd11', label: 'D11~', port: 'B', bit: 3, pwmCapable: true },
  { pinId: 'd12', label: 'D12', port: 'B', bit: 4, pwmCapable: false },
  { pinId: 'd13', label: 'D13', port: 'B', bit: 5, pwmCapable: false },
  { pinId: 'a0', label: 'A0', port: 'C', bit: 0, pwmCapable: false },
  { pinId: 'a1', label: 'A1', port: 'C', bit: 1, pwmCapable: false },
  { pinId: 'a2', label: 'A2', port: 'C', bit: 2, pwmCapable: false },
  { pinId: 'a3', label: 'A3', port: 'C', bit: 3, pwmCapable: false },
  { pinId: 'a4', label: 'A4', port: 'C', bit: 4, pwmCapable: false },
  { pinId: 'a5', label: 'A5', port: 'C', bit: 5, pwmCapable: false },
];

export const ARDUINO_PIN_BY_ID: Record<string, ArduinoPinMapping> = Object.fromEntries(
  ARDUINO_UNO_PIN_MAP.map((p) => [p.pinId, p])
);

export type ArduinoPinMode = 'input' | 'input-pullup' | 'output' | 'pwm';

export interface ArduinoPinDrive {
  mode: ArduinoPinMode;
  /** Digital output level when mode === 'output' (0 or 1); or average duty cycle [0..1] when mode === 'pwm' */
  duty: number;
  /** Instantaneous high state at snapshot end */
  high: boolean;
  /** Last complete high pulse of a repeating ~50 Hz servo signal, in microseconds. */
  servoPulseUs?: number;
}

/**
 * Snapshot of all GPIO pin states for a single Arduino Uno instance.
 * Keys are Circuit Studio pinIds (e.g. 'd13', 'd9', 'd2', 'a0').
 */
export interface ArduinoPinSnapshot {
  pins: Record<string, ArduinoPinDrive>;
  cycles: number;
  simTimeMs: number;
}

/**
 * Messages sent from Main Thread -> AVR Simulation Worker.
 */
export type AvrWorkerCommand =
  | { type: 'circuit'; circuit: CircuitData; library: Record<string, ComponentDefinition>; version: number;
      models?: Map<string, Uint8Array> }
  | { type: 'speed'; speed: number }
  | { type: 'trace'; request?: TraceRequest; version: number }
  | {
      type: 'load';
      instanceId: string;
      hex: string;
      debug?: AvrDebugInfo;
    }
  | { type: 'unload'; instanceId: string }
  | { type: 'run'; step?: DebugStep }
  | { type: 'breakpoints'; points: SourceLine[] }
  | { type: 'pause' }
  | { type: 'serialTx'; instanceId: string; text: string }
  | { type: 'dispose' };

/**
 * Messages sent from AVR Simulation Worker -> Main Thread.
 */
export interface SimulationFrame {
  snapshots: Record<string, ArduinoPinSnapshot>;
  result: SimulationResult;
  samples?: TracePoint[];
}

export type AvrWorkerEvent =
  | { type: 'debug-pause'; snapshot: AvrPause }
  | { type: 'state'; version: number; frame: SimulationFrame }
  | {
      type: 'serial';
      instanceId: string;
      text: string;
    }
  | {
      type: 'error';
      instanceId?: string;
      message: string;
    };
