// Forward-mode BJT. A piecewise-linear base junction draws real current;
// collector current is limited by both beta * Ib and the saturation load line.
const VBE = 0.68;
const RBE = 25;
const VCE_SAT = 0.15;
const RCE_SAT = 0.5;

export interface Transistor {
  b: number; c: number; e: number;
  sign: 1 | -1;
  gain: number;
}

export type Region = 'Cutoff' | 'Blocked' | 'Active' | 'Saturated';

export interface Stamps {
  conductance: (a: number, b: number, g: number) => void;
  current: (from: number, to: number, amps: number) => void;
  controlled: (from: number, to: number, plus: number, minus: number, gm: number) => void;
}

export function stampTransistor({ b, c, e, sign, gain }: Transistor, region: Region, m: Stamps) {
  if (region === 'Cutoff') m.conductance(b, e, 1e-9);
  else {
    m.conductance(b, e, 1 / RBE);
    m.current(e, b, sign * VBE / RBE);
  }
  if (region === 'Active') {
    m.controlled(c, e, b, e, gain / RBE);
    m.current(e, c, sign * VBE * gain / RBE);
  } else if (region === 'Saturated') {
    m.conductance(c, e, 1 / RCE_SAT);
    m.current(e, c, sign * VCE_SAT / RCE_SAT);
  } else m.conductance(c, e, 1e-9);
}

export function transistorReading({ b, c, e, sign, gain }: Transistor, voltages: number[], region: Region) {
  const vbe = sign * (voltages[b] - voltages[e]);
  const vce = sign * (voltages[c] - voltages[e]);
  const ib = Math.max(0, (vbe - VBE) / RBE);
  const saturation = (vce - VCE_SAT) / RCE_SAT;
  let next: Region;
  // An active trial current can pull Vce negative. Test saturation first
  // before deciding that the collector is actually reverse biased.
  if (vbe < VBE - 1e-7 || (region === 'Cutoff' && ib < 1e-10)) next = 'Cutoff';
  else if (saturation <= 0 && region !== 'Active') next = 'Blocked';
  else if (saturation < gain * ib) next = 'Saturated';
  else next = 'Active';
  const ic = Math.max(0, Math.min(saturation, gain * ib));
  return {
    region: next, voltageV: sign * vce, currentA: sign * ic, powerW: vce * ic + vbe * ib,
    pinCurrents: { collector: -sign * ic, base: -sign * ib, emitter: sign * (ib + ic) },
  };
}
