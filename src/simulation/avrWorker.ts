/// <reference lib="webworker" />

import type { AvrWorkerCommand, AvrWorkerEvent, SimulationFrame } from './arduinoPinMap';
import { CircuitEngine } from './circuitEngine';

const engine = new CircuitEngine();
let version = 0;
let lastFrame: SimulationFrame | undefined;
let speed = 1;
let running = false;
let loopTimer: ReturnType<typeof setTimeout> | undefined;
let lastTickWallMs = 0;

// Batch results for the UI. Falling behind slows the clock instead of taking
// electrically inaccurate large steps or blocking edits and Pause indefinitely.
const TICK_INTERVAL_MS = 25;
const MAX_STEP_WALL_MS = 50;

function post(event: AvrWorkerEvent) {
  self.postMessage(event);
}

function publish(frame: SimulationFrame) {
  lastFrame = { snapshots: frame.snapshots, result: frame.result };
  post({ type: 'state', version, frame });
}

function fail(error: unknown) {
  running = false;
  clearTimeout(loopTimer);
  post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
}

function runTick() {
  if (!running) return;
  const now = performance.now();
  const elapsed = Math.min(MAX_STEP_WALL_MS, Math.max(1, now - lastTickWallMs));
  lastTickWallMs = now;
  try {
    const { frame, paused } = engine.advance(elapsed * speed, now + TICK_INTERVAL_MS);
    for (const [instanceId, runner] of engine.runners) {
      const text = runner.drainSerialOutput();
      if (text) post({ type: 'serial', instanceId, text });
    }
    publish(frame);
    if (paused) {
      running = false;
      post({ type: 'debug-pause', snapshot: paused });
    } else {
      loopTimer = setTimeout(runTick, Math.max(1, TICK_INTERVAL_MS - (performance.now() - now)));
    }
  } catch (err) { fail(err); }
}

// Loading the optional engine or measuring a GLB may yield to the event loop.
// Keep commands ordered, and never tick a half-reconfigured workbench.
let commands = Promise.resolve();
self.onmessage = ({ data: msg }: MessageEvent<AvrWorkerCommand>) => {
  commands = commands.then(async () => {
    switch (msg.type) {
      case 'load': engine.load(msg.instanceId, msg.hex, msg.debug); break;
      case 'unload': engine.unload(msg.instanceId); break;
      case 'circuit': {
        clearTimeout(loopTimer);
        const started = performance.now();
        const frame = await engine.configureRun(msg.circuit, msg.library, msg.models);
        version = msg.version;
        publish(frame);
        if (running) {
          const elapsed = started - lastTickWallMs;
          lastTickWallMs = performance.now() - elapsed;
          loopTimer = setTimeout(runTick, Math.max(1, TICK_INTERVAL_MS - elapsed));
        }
        break;
      }
      case 'speed': speed = msg.speed; break;
      case 'trace':
        version = msg.version;
        engine.setTrace(msg.request);
        // If a paused edit and probe move overlapped, republish the accepted
        // operating point under the new version without taking another step.
        if (lastFrame) publish(lastFrame);
        break;
      case 'run': {
        if (!running) {
          engine.target?.debugger.resume(msg.step ?? 'continue');
          running = true;
          lastTickWallMs = performance.now();
          loopTimer = setTimeout(runTick, TICK_INTERVAL_MS);
        }
        break;
      }
      case 'pause': {
        if (running && engine.target) post({ type: 'debug-pause', snapshot: engine.target.debugger.snapshot() });
        running = false;
        clearTimeout(loopTimer);
        break;
      }
      case 'breakpoints': engine.target?.debugger.setBreakpoints(msg.points); break;
      case 'serialTx': engine.runners.get(msg.instanceId)?.queueSerialRx(msg.text); break;
      case 'dispose': engine.releaseMechanics(); self.close(); break;
    }
  }).catch(fail);
};
