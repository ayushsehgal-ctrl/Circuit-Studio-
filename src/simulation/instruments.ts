import type { ComponentInstanceProperties } from '../types/circuit';

export interface LabSource {
  pos: number; neg: number;
  setpoint: number;
  ohms: number;
  enabled: boolean;
  limitA?: number;
  phase?: number;
}

/** CV is a stiff Norton source. In CC the output floats at the load voltage.
 * The supply is one-quadrant: it does not sink a back-driving source. */
export type Regulation = 'CV' | 'CC' | 'Blocked';

export function benchSupply(pos: number, neg: number, props: ComponentInstanceProperties = {}): LabSource {
  return {
    pos, neg, enabled: props.outputEnabled !== false, ohms: 0.01,
    setpoint: props.setVoltageV ?? 5, limitA: (props.currentLimitMa ?? 100) / 1000,
  };
}

export function regulation(src: LabSource, voltageV: number, previous: Regulation): Regulation {
  if (!src.enabled || src.limitA === undefined) return 'CV';
  const amps = (src.setpoint - voltageV) / src.ohms;
  if (previous === 'CC') return amps >= src.limitA - 1e-7 ? 'CC' : 'CV';
  if (previous === 'Blocked') return amps <= 1e-7 ? 'Blocked' : 'CV';
  return amps > src.limitA + 1e-7 ? 'CC' : amps < -1e-7 ? 'Blocked' : 'CV';
}

/** Integrating phase avoids a discontinuity when frequency is adjusted live. */
export function generator(pos: number, neg: number, props: ComponentInstanceProperties = {},
  phase = 0, stepMs = 0): LabSource {
  const cycles = phase + (props.frequencyHz ?? 10) * stepMs / 1000;
  const next = cycles - Math.floor(cycles + 1e-12);
  const unit = props.waveform === 'square' ? (next + 1e-12 < (props.dutyPercent ?? 50) / 100 ? 1 : -1)
    : props.waveform === 'triangle' ? 1 - 4 * Math.abs(next - 0.5) : Math.sin(2 * Math.PI * next);
  return {
    pos, neg, setpoint: (props.offsetV ?? 2.5) + (props.amplitudeV ?? 2.5) * unit,
    ohms: 50, enabled: props.outputEnabled !== false, phase: Math.max(0, next),
  };
}
