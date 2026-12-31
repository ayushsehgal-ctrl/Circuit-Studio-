import type {
  ArduinoPinSnapshot,
  AvrWorkerCommand,
  AvrWorkerEvent,
} from './arduinoPinMap';
import type { AvrPause } from './avrDebugger';

export interface AvrWorkerCallbacks {
  onState: (snapshots: Record<string, ArduinoPinSnapshot>) => void;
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
          this.callbacks.onState(msg.snapshots);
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

  terminate(): void {
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
      this.worker = null;
    }
  }
}
