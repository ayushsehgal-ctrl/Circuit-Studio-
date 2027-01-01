import type { CircuitData, ComponentDefinition } from '../types/circuit';
import type { SimulationResult } from './dcSolver';
import { classifyComponent } from './netlist';

/** Educational overload model, not a thermal rating curve. Heat integrates
 * excess I² for LEDs or excess dissipated power for resistors, with cooling.
 * Failures belong to a run, never to an instance's persisted properties. */
export class Overload {
  readonly open = new Set<string>();
  private heat = new Map<string, number>();
  private parts = new Map<string, { kind: 'led' | 'resistor'; rating: number }>();

  configure(circuit: CircuitData, library: Record<string, ComponentDefinition>) {
    const previous = this.parts;
    this.parts = new Map();
    for (const inst of circuit.instances) {
      const def = library[inst.componentId];
      const kind = classifyComponent(def);
      if (kind !== 'led' && kind !== 'resistor') continue;
      const rating = kind === 'led' ? def.electricalLimits.maxCurrentMa : def.electricalLimits.powerRatingMw;
      if (rating) this.parts.set(inst.id, { kind, rating: rating / 1000 });
    }
    for (const [id, { kind }] of previous) {
      if (this.parts.get(id)?.kind !== kind) {
        this.heat.delete(id);
        this.open.delete(id);
      }
    }
  }

  advance(result: SimulationResult, stepMs: number) {
    if (stepMs <= 0 || !result.converged) return false;
    const count = this.open.size;
    for (const [id, { kind, rating }] of this.parts) {
      if (this.open.has(id)) continue;
      const { currentA, powerW, voltageV, ledJunction } = result.components[id];
      const stress = kind === 'led'
        ? Math.max(((ledJunction?.rmsCurrentA ?? currentA) / rating) ** 2, -voltageV / 5)
        : powerW / rating;
      const rate = stress > 1.01 ? Math.min(8, stress - 1) : -1;
      const energy = Math.max(0, (this.heat.get(id) ?? 0) + stepMs * rate);
      this.heat.set(id, energy);
      if (energy >= (kind === 'led' ? 1000 : 5000)) this.open.add(id);
    }
    return count !== this.open.size;
  }
}
