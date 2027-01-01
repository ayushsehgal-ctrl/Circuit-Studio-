import type { CircuitData, ComponentDefinition, PinRef } from '../types/circuit';
import { DEFAULT_MOTOR_RESISTANCE_OHM, solveLinearSystem, SWITCH_CLOSED_RESISTANCE_OHM, type SimulationResult } from './dcSolver';
import { buildNetlist, pinKey } from './netlist';
import {
  INPUT_PULLDOWN_OHM, LDR_PULLDOWN_OHM, MODULE_SUPPLIES, photoResistance, RELAY_CONTACT_OHM, trackResistance,
} from './moduleModels';

export const PROBE_IDS = ['A', 'B', 'C', 'D', 'COM'] as const;
export type ProbeId = typeof PROBE_IDS[number];
export type Probes = Partial<Record<ProbeId, PinRef>>;
export type Instrument = 'meter' | 'scope' | 'logic';
export type MeterMode = 'V' | 'mA' | 'Ω';
export const PROBE_COLORS = { A: '#ff8088', B: '#61d9fb', C: '#ffc869', D: '#9ce38a', COM: '#d4d4dc' };

export function channels(panel: Instrument) {
  return PROBE_IDS.slice(0, panel === 'meter' ? 1 : panel === 'scope' ? 2 : 4);
}

export function markers(panel: Instrument | null, probes: Probes, instanceId: string) {
  if (!panel) return [];
  return channels(panel).concat('COM').flatMap((id) => {
    const ref = probes[id];
    return ref?.instanceId === instanceId ? [{ id, pinId: ref.pinId, color: PROBE_COLORS[id] }] : [];
  });
}

export function probeKey(probe?: PinRef) {
  return probe && pinKey(probe.instanceId, probe.pinId);
}

/** Scope channels default to the solver's local reference. Explicit COM is
 * differential. Missing, isolated and unconverged samples are gaps, not zeros. */
export function sampleVoltage(result: SimulationResult, signal?: string, com?: string): number | null {
  if (!result.converged || !signal || result.pinVoltages[signal] === undefined) return null;
  if (!com) return result.pinVoltages[signal];
  if (result.pinIslands[signal] !== result.pinIslands[com]) return null;
  return result.pinVoltages[signal] - result.pinVoltages[com];
}

/** Non-invasive branch current. Positive current flows into the red probe's
 * terminal. The solver reports supplies in the opposite (delivering) sense. */
export function branchCurrent(result: SimulationResult, probes: Probes) {
  const { A, COM } = probes;
  if (!result.converged || !A || !COM || A.instanceId !== COM.instanceId || A.pinId === COM.pinId) return null;
  const part = result.components[A.instanceId];
  if (!part?.simulated || part.statusText === 'SHORT CIRCUIT' || Object.keys(part.pinVoltages).length !== 2
    || part.pinVoltages[A.pinId] === undefined || part.pinVoltages[COM.pinId] === undefined) return null;
  const source = ['battery', 'signal-generator', 'bench-supply'].includes(part.kind);
  const first = ['pos', 'anode', 'p1'].includes(A.pinId);
  return (first === source ? -1 : 1) * part.currentA;
}

/** Unpowered resistance test: open sources, capacitors and semiconductors.
 * Inject a unit current through the connected passive network. With COM as
 * the reference, the solved potential at A is the equivalent resistance. */
export function passiveResistance(circuit: CircuitData, library: Record<string, ComponentDefinition>, probes: Probes) {
  if (!probes.A || !probes.COM) return null;
  const { kindMap, root, pins } = buildNetlist(circuit, library);
  if (!pins.has(probeKey(probes.A)!) || !pins.has(probeKey(probes.COM)!)) return null;
  const high = root(probes.A), low = root(probes.COM);
  if (high === low) return 0;
  const graph = new Map<string, Map<string, number>>();
  const branch = (instanceId: string, a: string, b: string, ohms: number) => {
    const one = root({ instanceId, pinId: a }), two = root({ instanceId, pinId: b });
    if (one === two) return;
    for (const [from, to] of [[one, two], [two, one]]) {
      const edges = graph.get(from) ?? new Map<string, number>();
      edges.set(to, (edges.get(to) ?? 0) + 1 / Math.max(ohms, 1e-3));
      graph.set(from, edges);
    }
  };
  for (const { id, componentId, properties } of circuit.instances) {
    const kind = kindMap.get(id);
    const r = library[componentId]?.electricalLimits.resistanceOhm;
    if (kind === 'resistor') branch(id, 'p1', 'p2', properties?.resistanceOhm ?? r ?? 220);
    if ((kind === 'switch' || kind === 'button') && properties?.closed) branch(id, 'p1', 'p2', SWITCH_CLOSED_RESISTANCE_OHM);
    if (kind === 'dc-motor') branch(id, 'pos', 'neg', r ?? DEFAULT_MOTOR_RESISTANCE_OHM);
    const load = kind && MODULE_SUPPLIES.get(kind)?.idleOhm;
    if (load) branch(id, kind === 'motor-driver' ? 'vm' : 'vcc', 'gnd', load);
    if (kind === 'relay') {
      branch(id, 'com', 'nc', RELAY_CONTACT_OHM);
      branch(id, 'in', 'gnd', INPUT_PULLDOWN_OHM);
    }
    if (kind === 'motor-driver') {
      for (const input of ['en', 'in1', 'in2']) branch(id, input, 'gnd', INPUT_PULLDOWN_OHM);
    }
    if (kind === 'light-sensor') {
      branch(id, 'vcc', 'out', photoResistance(properties?.illuminanceLux));
      branch(id, 'out', 'gnd', LDR_PULLDOWN_OHM);
    }
    if (kind === 'potentiometer') {
      const [a, b] = trackResistance(properties);
      branch(id, 'a', 'w', a);
      branch(id, 'w', 'b', b);
    }
  }
  const nodes = new Map([[high, 0]]);
  let path = false;
  for (const key of nodes.keys()) {
    for (const neighbor of graph.get(key)?.keys() ?? []) {
      if (neighbor === low) path = true;
      else if (!nodes.has(neighbor)) nodes.set(neighbor, nodes.size);
    }
  }
  if (!path) return Infinity;
  const matrix = Array.from({ length: nodes.size }, () => new Array<number>(nodes.size).fill(0));
  for (const [key, i] of nodes) {
    for (const [neighbor, g] of graph.get(key)!) {
      matrix[i][i] += g;
      if (neighbor !== low) matrix[i][nodes.get(neighbor)!] -= g;
    }
  }
  return solveLinearSystem(matrix, matrix.map((_, i) => i === 0 ? 1 : 0))?.[0] ?? null;
}
