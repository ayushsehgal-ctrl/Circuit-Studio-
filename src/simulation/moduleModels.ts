import type { ComponentSimResult } from './dcSolver';
import type { ComponentInstanceProperties } from '../types/circuit';
import type { Stamps } from './transistor';

type Reading = Pick<ComponentSimResult, 'voltageV' | 'currentA' | 'powerW' | 'statusText' | 'pinCurrents' | 'switchClosed'>;
type Pin = (id: string) => number;

/** Each module contributes its branches to the same network solve. A mode
 * change restamps the circuit before publishing readings or feeding GPIO. */
export interface ModuleModel {
  islands: number[][];
  stamp: (m: Stamps, mode: number) => void;
  mode?: (v: number[], previous: number) => number;
  read: (v: number[], mode: number) => Reading & { issue?: string };
}

export const RELAY_CONTACT_OHM = 0.05;
const RELAY_COIL_OHM = 70;
export const INPUT_PULLDOWN_OHM = 100_000;
const R_ON = 0.25;

// The unpowered meter sees the same resistive supply loads as the solver.
// The LDR is a divider, so it has no additional supply branch.
const TMP36 = { minV: 2.7, idleOhm: 100_000 };
const RANGEFINDER = { minV: 3.3, idleOhm: 1000 };
const RELAY = { minV: 4.5, idleOhm: 1e6 };
const DRIVER = { minV: 2.5, idleOhm: 1e6 };
export const MODULE_SUPPLIES = new Map<string, { minV: number; idleOhm?: number }>([
  ['temperature-sensor', TMP36], ['distance-sensor', RANGEFINDER], ['light-sensor', { minV: 0 }],
  ['relay', RELAY], ['motor-driver', DRIVER],
]);

/** Buffered sensors: high impedance when unpowered, otherwise a finite
 * output referenced to local ground. Source current comes from VCC;
 * a back-driven output sinks into GND instead of charging VCC. */
function analogSensor(pin: Pin, label: string, targetV: number, { minV, idleOhm }: typeof TMP36): ModuleModel {
  const supply = pin('vcc'), ground = pin('gnd'), out = pin('out');
  const resistance = 100;
  return {
    islands: [[supply, ground, out]],
    stamp(m, mode) {
      m.conductance(supply, ground, 1 / idleOhm);
      if (!mode) return;
      const rail = mode === 1 ? supply : ground;
      m.current(rail, out, targetV / resistance);
      m.controlled(out, rail, out, ground, 1 / resistance);
    },
    mode(v) {
      const supplyV = v[supply] - v[ground];
      if (supplyV < minV - 1e-4 || supplyV > 5.5001) return 0;
      return v[out] - v[ground] > targetV + 1e-7 ? 2 : 1;
    },
    read(v, mode) {
      const voltageV = v[supply] - v[ground];
      const outputV = v[out] - v[ground];
      const load = mode ? (targetV - outputV) / resistance : 0;
      const currentA = voltageV / idleOhm + Math.max(0, load);
      const issue = !mode && Math.abs(voltageV) > 0.01 ? `Use ${minV}–5.5 V on VCC.`
        : Math.abs(load) > 0.001 ? 'Sensor output exceeds 1 mA. Connect a high-impedance input.' : undefined;
      return {
        voltageV, currentA, powerW: voltageV * currentA - outputV * load,
        pinCurrents: { vcc: -currentA, gnd: currentA - load, out: load },
        statusText: mode ? `${label} · ${outputV.toFixed(3)} V` : 'Check supply', issue,
      };
    },
  };
}

export function thermometer(pin: Pin, temperatureC = 25) {
  return analogSensor(pin, `${temperatureC} °C`, 0.5 + 0.01 * temperatureC, TMP36);
}

export function rangefinder(pin: Pin, distanceCm = 100) {
  return analogSensor(pin, `${distanceCm} cm`, 0.01 * distanceCm, RANGEFINDER);
}

// Two passive branches: external loads, including the ADC input, act in
// parallel with the lower one. Both remain measurable with power removed.
export const LDR_PULLDOWN_OHM = 10000;
export function photoResistance(lux = 100) {
  return lux > 0 ? Math.min(1e6, 10000 * (100 / lux) ** 0.7) : 1e6;
}

export function lightSensor(pin: Pin, lux = 100): ModuleModel {
  const supply = pin('vcc'), ground = pin('gnd'), out = pin('out');
  const resistance = photoResistance(lux);
  return {
    islands: [[supply, ground, out]],
    stamp(m) {
      m.conductance(supply, out, 1 / resistance);
      m.conductance(out, ground, 1 / LDR_PULLDOWN_OHM);
    },
    read(v) {
      const voltageV = v[supply] - v[ground], outputV = v[out] - v[ground];
      const currentA = (voltageV - outputV) / resistance;
      const drain = outputV / LDR_PULLDOWN_OHM;
      return {
        voltageV, currentA, powerW: currentA ** 2 * resistance + drain ** 2 * LDR_PULLDOWN_OHM,
        pinCurrents: { vcc: -currentA, gnd: drain, out: currentA - drain },
        statusText: `${lux} lx · ${outputV.toFixed(3)} V`,
        issue: voltageV > 5.5001 || voltageV < -0.01 ? 'Use 0–5.5 V on VCC.' : undefined,
      };
    },
  };
}

/** Use a finite 1 mΩ contact at each stop so a tied wiper remains solvable. */
export function trackResistance({ resistanceOhm = 10000, wiperPercent = 50 }: ComponentInstanceProperties = {}) {
  const a = resistanceOhm * wiperPercent / 100;
  return [Math.max(0.001, a), Math.max(0.001, resistanceOhm - a)];
}

export function potentiometer(pin: Pin, props?: ComponentInstanceProperties): ModuleModel {
  const a = pin('a'), w = pin('w'), b = pin('b');
  const [ra, rb] = trackResistance(props);
  return {
    islands: [[a, w, b]],
    stamp(m) {
      m.conductance(a, w, 1 / ra);
      m.conductance(w, b, 1 / rb);
    },
    read(v) {
      const ia = (v[w] - v[a]) / ra, ib = (v[b] - v[w]) / rb;
      const powerW = ia ** 2 * ra + ib ** 2 * rb;
      return {
        voltageV: v[b] - v[a], currentA: ib, powerW,
        pinCurrents: { a: ia, w: ib - ia, b: -ib },
        statusText: `${props?.wiperPercent ?? 50}% · ${(v[w] - v[a]).toFixed(3)} V`,
        issue: powerW > 0.25 ? 'Potentiometer exceeds its 250 mW rating.' : undefined,
      };
    },
  };
}

/** Drive each motor lead from its selected rail, so VM supplies the load
 * current and a stalled/shorted output can put the bench supply into CC. */
export function motorDriver(pin: Pin): ModuleModel {
  const vm = pin('vm'), ground = pin('gnd'), en = pin('en'), a = pin('in1'), b = pin('in2');
  const x = pin('out1'), y = pin('out2');
  const rails = [[ground, ground], [ground, ground], [vm, ground], [ground, vm], [vm, vm]];
  return {
    islands: [[vm, ground, en, a, b, x, y]],
    stamp(m, mode) {
      m.conductance(vm, ground, 1 / DRIVER.idleOhm);
      for (const input of [en, a, b]) m.conductance(input, ground, 1 / INPUT_PULLDOWN_OHM);
      const [one, two] = rails[mode];
      m.conductance(x, one, mode ? 1 / R_ON : 1e-9);
      m.conductance(y, two, mode ? 1 / R_ON : 1e-9);
    },
    mode(v) {
      const high = (net: number) => v[net] - v[ground] >= 2;
      if (!high(en) || v[vm] <= v[ground]) return 0;
      return 1 + Number(high(a)) + 2 * Number(high(b));
    },
    read(v, mode) {
      const voltageV = v[vm] - v[ground];
      const [one, two] = rails[mode];
      const i1 = mode ? (v[one] - v[x]) / R_ON : 0;
      const i2 = mode ? (v[two] - v[y]) / R_ON : 0;
      const currentA = (one === vm ? i1 : 0) + (two === vm ? i2 : 0) + voltageV / DRIVER.idleOhm;
      const [enable, in1, in2] = [en, a, b].map((input) => (v[input] - v[ground]) / INPUT_PULLDOWN_OHM);
      const state = ['Coast', 'Brake', 'Forward', 'Reverse', 'Brake'][mode];
      const issue = voltageV < -0.1 || voltageV > 12 || (voltageV > 0.01 && voltageV < DRIVER.minV) ? 'Use 2.5–12 V on VM.'
        : Math.max(Math.abs(i1), Math.abs(i2)) > 1.5 ? 'Motor driver output exceeds 1.5 A.' : undefined;
      return {
        voltageV, currentA, powerW: R_ON * (i1 ** 2 + i2 ** 2) + voltageV ** 2 / DRIVER.idleOhm
          + INPUT_PULLDOWN_OHM * (enable ** 2 + in1 ** 2 + in2 ** 2),
        pinCurrents: { vm: -currentA, out1: i1, out2: i2, en: -enable, in1: -in1, in2: -in2,
          gnd: currentA + enable + in1 + in2 - i1 - i2 },
        statusText: `${state} · ${(v[x] - v[y]).toFixed(2)} V`, issue,
      };
    },
  };
}

export function relay(pin: Pin): ModuleModel {
  const supply = pin('vcc'), ground = pin('gnd'), input = pin('in');
  const common = pin('com'), closed = pin('nc'), open = pin('no');
  return {
    islands: [[supply, ground, input], [common, closed, open]],
    stamp(m, on) {
      m.conductance(input, ground, 1 / INPUT_PULLDOWN_OHM);
      m.conductance(supply, ground, 1 / (on ? RELAY_COIL_OHM : RELAY.idleOhm));
      m.conductance(common, on ? open : closed, 1 / RELAY_CONTACT_OHM);
      m.conductance(common, on ? closed : open, 1e-9);
    },
    mode(v, on) {
      return Number(v[input] - v[ground] >= 2.5 && v[supply] - v[ground] >= (on ? 3.5 : RELAY.minV));
    },
    read(v, on) {
      const voltageV = v[supply] - v[ground];
      const currentA = voltageV / (on ? RELAY_COIL_OHM : RELAY.idleOhm);
      const contact = (v[common] - v[on ? open : closed]) / RELAY_CONTACT_OHM;
      const control = (v[input] - v[ground]) / INPUT_PULLDOWN_OHM;
      const issue = voltageV < -0.1 || voltageV > 5.5 || (voltageV > 0.01 && voltageV < RELAY.minV) ? 'Use a 5 V relay supply.'
        : Math.abs(contact) > 2 || Math.abs(v[common] - v[on ? closed : open]) > 30 ? 'Contact rating exceeded (30 V / 2 A).' : undefined;
      return {
        voltageV, currentA, powerW: voltageV * currentA + contact ** 2 * RELAY_CONTACT_OHM + control ** 2 * INPUT_PULLDOWN_OHM,
        pinCurrents: { vcc: -currentA, gnd: currentA + control, in: -control, com: -contact, nc: on ? 0 : contact, no: on ? contact : 0 },
        switchClosed: !!on, statusText: `COM → ${on ? 'NO' : 'NC'} · ${(contact * 1000).toFixed(1)} mA`, issue,
      };
    },
  };
}
