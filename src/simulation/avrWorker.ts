/// <reference lib="webworker" />

import type {
  ArduinoPinSnapshot,
  AvrWorkerCommand,
  AvrWorkerEvent,
} from './arduinoPinMap';
import { ARDUINO_UNO_FREQ_HZ, AvrRunner } from './avrRunner';

interface RunnerEntry {
  runner: AvrRunner;
  pendingInputs: Record<string, boolean>;
}

const runners = new Map<string, RunnerEntry>();
let running = false;
let loopTimer: ReturnType<typeof setTimeout> | null = null;
let lastTickWallMs = 0;

// Tick every ~25 ms (~40 Hz UI update cadence) and cap elapsed wall time per tick to avoid spiral-of-death
const TICK_INTERVAL_MS = 25;
const MAX_STEP_WALL_MS = 50;

function post(event: AvrWorkerEvent): void {
  self.postMessage(event);
}

function emitAllSnapshots(): void {
  const snapshots: Record<string, ArduinoPinSnapshot> = {};
  for (const [id, entry] of runners.entries()) {
    snapshots[id] = entry.runner.captureSnapshot();
  }
  post({ type: 'state', snapshots });
}

function stopLoop(): void {
  if (loopTimer !== null) {
    clearTimeout(loopTimer);
    loopTimer = null;
  }
}

function scheduleNextTick(): void {
  if (!running) return;
  loopTimer = setTimeout(runTick, TICK_INTERVAL_MS);
}

function runTick(): void {
  loopTimer = null;
  if (!running) return;

  const now = performance.now();
  const elapsedMs = Math.min(MAX_STEP_WALL_MS, Math.max(1, now - lastTickWallMs));
  lastTickWallMs = now;

  const cyclesThisTick = Math.round((ARDUINO_UNO_FREQ_HZ * elapsedMs) / 1000);
  const snapshots: Record<string, ArduinoPinSnapshot> = {};

  for (const [instanceId, entry] of runners.entries()) {
    try {
      entry.runner.stepCycles(cyclesThisTick);
      const serialText = entry.runner.drainSerialOutput();
      if (serialText.length > 0) {
        post({ type: 'serial', instanceId, text: serialText });
      }
      snapshots[instanceId] = entry.runner.captureSnapshot();
    } catch (err) {
      running = false;
      post({
        type: 'error',
        instanceId,
        message: err instanceof Error ? err.message : String(err),
      });
      return;
    }
  }

  if (Object.keys(snapshots).length > 0) {
    post({ type: 'state', snapshots });
  }

  scheduleNextTick();
}

self.onmessage = (event: MessageEvent<AvrWorkerCommand>) => {
  const msg = event.data;
  switch (msg.type) {
    case 'load': {
      try {
        const runner = new AvrRunner(msg.hex);
        if (msg.inputs) {
          runner.setExternalInputs(msg.inputs);
        }
        runners.set(msg.instanceId, {
          runner,
          pendingInputs: msg.inputs ? { ...msg.inputs } : {},
        });
        emitAllSnapshots();
      } catch (err) {
        post({
          type: 'error',
          instanceId: msg.instanceId,
          message: err instanceof Error ? err.message : String(err),
        });
      }
      break;
    }

    case 'unload': {
      runners.delete(msg.instanceId);
      emitAllSnapshots();
      break;
    }

    case 'run': {
      if (!running) {
        running = true;
        lastTickWallMs = performance.now();
        scheduleNextTick();
      }
      break;
    }

    case 'pause': {
      running = false;
      stopLoop();
      break;
    }

    case 'reset': {
      if (msg.instanceId) {
        const entry = runners.get(msg.instanceId);
        if (entry) {
          entry.runner.reset();
          entry.runner.setExternalInputs(entry.pendingInputs);
        }
      } else {
        for (const entry of runners.values()) {
          entry.runner.reset();
          entry.runner.setExternalInputs(entry.pendingInputs);
        }
      }
      lastTickWallMs = performance.now();
      emitAllSnapshots();
      break;
    }

    case 'setInputs': {
      const entry = runners.get(msg.instanceId);
      if (entry) {
        entry.pendingInputs = { ...entry.pendingInputs, ...msg.inputs };
        entry.runner.setExternalInputs(msg.inputs);
      }
      break;
    }

    case 'serialTx': {
      const entry = runners.get(msg.instanceId);
      if (entry) {
        entry.runner.queueSerialRx(msg.text);
      }
      break;
    }

    case 'dispose': {
      running = false;
      stopLoop();
      runners.clear();
      break;
    }
  }
};
