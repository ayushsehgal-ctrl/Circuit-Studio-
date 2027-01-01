import type {
  SimulationFrame,
  AvrWorkerCommand,
  AvrWorkerEvent,
} from './arduinoPinMap';
import type { AvrPause } from './avrDebugger';
import type { AssetBinary, CircuitData, ComponentDefinition, Model3DDefinition } from '../types/circuit';

export interface AvrWorkerCallbacks {
  onState: (frame: SimulationFrame, version: number) => void;
  onSerial: (instanceId: string, text: string) => void;
  onError: (message: string, instanceId?: string) => void;
  onDebugPause: (snapshot: AvrPause) => void;
}

/**
 * Thin browser-side client around the avr8js Web Worker.
 * Gracefully no-ops in non-Worker environments (e.g. Vitest node tests).
 */
export class AvrWorkerClient {
  private worker: Worker | null = null;
  private callbacks: AvrWorkerCallbacks;
  private sentModels = new Map<string, { model: Model3DDefinition; data: Uint8Array }>();

  constructor(callbacks: AvrWorkerCallbacks) {
    this.callbacks = callbacks;
  }

  private ensureWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    if (!this.worker) {
      this.worker = new Worker(new URL('./avrWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (event: MessageEvent<AvrWorkerEvent>) => {
        const msg = event.data;
        if (msg.type === 'state') {
          this.callbacks.onState(msg.frame, msg.version);
        } else if (msg.type === 'serial') {
          this.callbacks.onSerial(msg.instanceId, msg.text);
        } else if (msg.type === 'debug-pause') {
          this.callbacks.onDebugPause(msg.snapshot);
        } else if (msg.type === 'error') {
          this.callbacks.onError(msg.message, msg.instanceId);
        }
      };
      this.worker.onerror = (err) => {
        this.callbacks.onError(err.message || 'AVR Worker error');
      };
    }
    return this.worker;
  }

  send(cmd: AvrWorkerCommand): void {
    const w = this.ensureWorker();
    if (!w) return;
    w.postMessage(cmd);
  }

  /** GLBs are needed once per active rig definition, not once per instance
   * or slider event. Clone only changed data, leaving editor assets intact. */
  configure(circuit: CircuitData, library: Record<string, ComponentDefinition>, assets: Record<string, AssetBinary>, version: number) {
    const instances = circuit.instances.map((inst) => ({ ...inst, properties: inst.properties && {
      ...inst.properties, sketchCode: undefined, sketchFiles: undefined, firmwareHex: undefined,
    } }));
    const used = new Set(instances.map((inst) => inst.componentId));
    const definitions = Object.fromEntries(Object.entries(library).filter(([id]) => used.has(id))
      .map(([id, def]) => [id, { ...def, symbol2D: { ...def.symbol2D, svgContent: undefined } }]));
    const models = new Map<string, Uint8Array>();
    const active = new Map<string, { model: Model3DDefinition; data: Uint8Array }>();
    for (const { componentId, properties, label } of instances) {
      const model = library[componentId]?.model3D;
      if (!properties?.physics?.enabled || !model?.servoRig || active.has(componentId)) continue;
      const data = model.assetId && assets[model.assetId]?.data;
      if (!data) return this.callbacks.onError(`Missing 3D model for ${label}.`);
      const previous = this.sentModels.get(componentId);
      if (previous?.model !== model || previous.data !== data) models.set(componentId, data);
      active.set(componentId, { model, data });
    }
    this.sentModels = active;
    this.send({ type: 'circuit', version, circuit: { ...circuit, instances }, library: definitions,
      models: models.size ? models : undefined });
  }

  terminate(): void {
    this.sentModels.clear();
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
      this.worker = null;
    }
  }
}
