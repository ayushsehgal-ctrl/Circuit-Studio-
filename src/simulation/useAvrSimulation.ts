import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useCircuitStore } from '../store/useCircuitStore';
import { AvrWorkerClient } from './avrWorkerClient';
import { channels, probeKey } from './probes';
import { intervalFor } from './trace';

/** Project the live contacts into the worker and unpowered meter only. */
export function useSimulationCircuit() {
  const circuit = useCircuitStore((s) => s.circuit);
  const { instances, wires, netLabels, buses } = circuit;
  const library = useCircuitStore((s) => s.library);
  const holds = useCircuitStore((s) => s.buttonHolds);
  return useMemo(() => {
    const pressed = new Set(holds.values());
    // PCB-only edits need neither a worker message nor a new solver topology.
    const parts = !holds.size ? instances : instances.map((inst) => library[inst.componentId]?.model3D.builtinType === 'button'
      ? { ...inst, properties: { closed: pressed.has(inst.id) } } : inst);
    return { instances: parts, wires, netLabels, buses };
  }, [instances, wires, netLabels, buses, holds, library]);
}

/**
 * Coordinates the shared transient/avr8js worker with the circuit store.
 * - Loads/unloads .hex firmware for all Arduino Uno instances in the circuit.
 * - Starts/pauses/resets the worker in sync with Run / Pause / Reset / Stop controls.
 * - Sends one electrical configuration per edit; input feedback stays in the worker.
 * - Streams Serial TX output into the store's Serial Monitor log.
 */
export function useAvrSimulation() {
  const circuit = useSimulationCircuit();
  const library = useCircuitStore((s) => s.library);
  const assets = useCircuitStore((s) => s.assets);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationPaused = useCircuitStore((s) => s.simulationPaused);
  const speed = useCircuitStore((s) => s.simulationSpeed);
  const panel = useCircuitStore((s) => s.instrument);
  const probes = useCircuitStore((s) => s.probes);
  const timeDiv = useCircuitStore((s) => s.timeDivMs);
  const simResetNonce = useCircuitStore((s) => s.simResetNonce);
  const debug = useCircuitStore((s) => s.simulationDebug);
  const breakpoints = debug?.breakpoints;
  const ideTarget = useCircuitStore((s) => s.arduinoIdeInstanceId);

  const applySimulationFrame = useCircuitStore((s) => s.applySimulationFrame);
  const appendSerialOutput = useCircuitStore((s) => s.appendSerialOutput);
  const setStatus = useCircuitStore((s) => s.setStatus);

  const clientRef = useRef<AvrWorkerClient | null>(null);
  const loadedFirmwareRef = useRef<Map<string, string>>(new Map());
  const version = useRef(0);
  const active = simulationRunning || simulationPaused;

  // Release even outside the canvas, on another view or after losing focus.
  useEffect(() => {
    const release = useCircuitStore.getState().releaseButton;
    const pointer = (e: PointerEvent) => release(e.pointerId);
    const key = (e: KeyboardEvent) => release(e.key);
    const blur = () => release();
    window.addEventListener('pointerup', pointer, true);
    window.addEventListener('pointercancel', pointer, true);
    window.addEventListener('keyup', key, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointerup', pointer, true);
      window.removeEventListener('pointercancel', pointer, true);
      window.removeEventListener('keyup', key, true);
      window.removeEventListener('blur', blur);
    };
  }, []);

  useEffect(() => {
    if (!debug) return;
    const target = circuit.instances.find((i) => i.id === debug.instanceId);
    if (!target || ideTarget !== debug.instanceId || target.properties !== debug.source) {
      useCircuitStore.getState().stopSimulation();
    }
  }, [debug, circuit.instances, ideTarget]);

  // One worker per run, kept through pause/resume. Stop, reset and project
  // replacement retire it, even when the next sketch has the same instance ID.
  useEffect(() => {
    if (!active) return;
    const loadedFirmware = loadedFirmwareRef.current;
    function currentRun() {
      const state = useCircuitStore.getState();
      return state.simResetNonce === simResetNonce && (state.simulationRunning || state.simulationPaused);
    }
    const client = new AvrWorkerClient({
      onState: (frame, revision) => {
        if (currentRun() && revision === version.current) applySimulationFrame(frame);
      },
      onSerial: (instanceId, text) => {
        if (currentRun()) appendSerialOutput(instanceId, text);
      },
      onDebugPause: (snapshot) => {
        if (currentRun()) useCircuitStore.getState().pauseArduinoDebug(snapshot);
      },
      onError: (message) => {
        if (!currentRun()) return;
        useCircuitStore.getState().stopSimulation();
        setStatus({ type: 'error', text: `Simulation error: ${message}` });
      },
    });
    clientRef.current = client;

    return () => {
      client.terminate();
      clientRef.current = null;
      loadedFirmware.clear();
    };
  }, [active, simResetNonce, applySimulationFrame, appendSerialOutput, setStatus]);

  // Sync loaded .hex firmware per Arduino Uno instance
  useEffect(() => {
    const client = clientRef.current;
    if (!client) return;

    const currentFirmware = new Map<string, string>();
    for (const inst of circuit.instances) {
      const def = library[inst.componentId];
      const isUno =
        def?.model3D.builtinType === 'arduino-uno' ||
        def?.id === 'builtin-arduino-uno';
      if (debug?.instanceId === inst.id) {
        currentFirmware.set(inst.id, debug.hex);
      } else if (isUno && inst.properties?.firmwareHex) {
        currentFirmware.set(inst.id, inst.properties.firmwareHex);
      }
    }

    // Unload removed or cleared instances
    for (const prevId of Array.from(loadedFirmwareRef.current.keys())) {
      if (!currentFirmware.has(prevId)) {
        client.send({ type: 'unload', instanceId: prevId });
        loadedFirmwareRef.current.delete(prevId);
      }
    }

    // Load new or changed firmware
    for (const [instId, hex] of currentFirmware.entries()) {
      if (loadedFirmwareRef.current.get(instId) !== hex) {
        client.send({
          type: 'load',
          instanceId: instId,
          hex,
          debug: debug?.instanceId === instId ? debug.info : undefined,
        });
        loadedFirmwareRef.current.set(instId, hex);
      }
    }
  }, [active, simResetNonce, circuit.instances, library, debug]);

  useEffect(() => {
    if (!active) return;
    const inputs = panel && panel !== 'meter' ? channels(panel).map((id) => probeKey(probes[id])) : [];
    const request = inputs.some(Boolean) ? { inputs, com: probeKey(probes.COM), intervalMs: intervalFor(timeDiv) } : undefined;
    clientRef.current?.send({ type: 'trace', version: ++version.current, request });
  }, [active, simResetNonce, panel, probes, timeDiv]);

  useEffect(() => {
    if (!active) return;
    clientRef.current?.configure(circuit, library, assets, ++version.current);
  }, [active, simResetNonce, circuit, library, assets]);

  useEffect(() => {
    clientRef.current?.send({ type: 'speed', speed });
  }, [active, simResetNonce, speed]);

  useEffect(() => {
    if (breakpoints) clientRef.current?.send({ type: 'breakpoints', points: breakpoints });
  }, [breakpoints, simResetNonce]);

  // Load the current firmware before resuming a newly created worker.
  useEffect(() => {
    clientRef.current?.send(simulationRunning ? { type: 'run', step: debug?.step } : { type: 'pause' });
  }, [simulationRunning, simResetNonce, debug?.step]);

  const sendSerialText = useCallback((instanceId: string, text: string) => {
    const client = clientRef.current;
    if (!client || !text) return;
    client.send({ type: 'serialTx', instanceId, text });
  }, []);

  return { sendSerialText };
}
