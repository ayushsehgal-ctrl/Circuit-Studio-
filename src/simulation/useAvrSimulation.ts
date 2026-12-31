import { useCallback, useEffect, useRef } from 'react';
import { useCircuitStore } from '../store/useCircuitStore';
import { AvrWorkerClient } from './avrWorkerClient';

/**
 * Coordinates the avr8js Web Worker with the Zustand circuit store & DC solver.
 * - Loads/unloads .hex firmware for all Arduino Uno instances in the circuit.
 * - Starts/pauses/resets the worker in sync with Run / Pause / Reset / Stop controls.
 * - Feeds DC-solved digital input voltages (e.g. switches) back into the AVR GPIO ports.
 * - Streams Serial TX output into the store's Serial Monitor log.
 */
export function useAvrSimulation() {
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const simulationPaused = useCircuitStore((s) => s.simulationPaused);
  const simulationResult = useCircuitStore((s) => s.simulationResult);
  const simResetNonce = useCircuitStore((s) => s.simResetNonce);
  const debug = useCircuitStore((s) => s.simulationDebug);
  const breakpoints = debug?.breakpoints;
  const ideTarget = useCircuitStore((s) => s.arduinoIdeInstanceId);

  const applyArduinoSnapshots = useCircuitStore((s) => s.applyArduinoSnapshots);
  const appendSerialOutput = useCircuitStore((s) => s.appendSerialOutput);
  const setStatus = useCircuitStore((s) => s.setStatus);

  const clientRef = useRef<AvrWorkerClient | null>(null);
  const loadedFirmwareRef = useRef<Map<string, string>>(new Map());
  const lastInputsRef = useRef<Map<string, string>>(new Map());
  const active = simulationRunning || simulationPaused;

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
    const lastInputs = lastInputsRef.current;
    function currentRun() {
      const state = useCircuitStore.getState();
      return state.simResetNonce === simResetNonce && (state.simulationRunning || state.simulationPaused);
    }
    const client = new AvrWorkerClient({
      onState: (snapshots) => {
        if (currentRun()) applyArduinoSnapshots(snapshots);
      },
      onSerial: (instanceId, text) => {
        if (currentRun()) appendSerialOutput(instanceId, text);
      },
      onDebugPause: (snapshot) => {
        if (currentRun()) useCircuitStore.getState().pauseArduinoDebug(snapshot);
      },
      onError: (message) => {
        if (!currentRun()) return;
        if (useCircuitStore.getState().simulationDebug) useCircuitStore.getState().stopSimulation();
        setStatus({ type: 'error', text: `Arduino simulation error: ${message}` });
      },
    });
    clientRef.current = client;

    return () => {
      client.terminate();
      clientRef.current = null;
      loadedFirmware.clear();
      lastInputs.clear();
    };
  }, [active, simResetNonce, applyArduinoSnapshots, appendSerialOutput, setStatus]);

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
        lastInputsRef.current.delete(prevId);
      }
    }

    // Load new or changed firmware
    const digitalInputs = useCircuitStore.getState().simulationResult?.arduinoDigitalInputs;
    for (const [instId, hex] of currentFirmware.entries()) {
      if (loadedFirmwareRef.current.get(instId) !== hex) {
        client.send({
          type: 'load',
          instanceId: instId,
          hex,
          debug: debug?.instanceId === instId ? debug.info : undefined,
          inputs: digitalInputs?.[instId],
        });
        loadedFirmwareRef.current.set(instId, hex);
      }
    }
  }, [active, simResetNonce, circuit.instances, library, debug]);

  useEffect(() => {
    if (breakpoints) clientRef.current?.send({ type: 'breakpoints', points: breakpoints });
  }, [breakpoints, simResetNonce]);

  // Load the current firmware before resuming a newly created worker.
  useEffect(() => {
    clientRef.current?.send(simulationRunning ? { type: 'run', step: debug?.step } : { type: 'pause' });
  }, [simulationRunning, simResetNonce, debug?.step]);

  // Feed DC-solved external digital inputs (e.g. switches) back into AVR GPIO ports
  useEffect(() => {
    const client = clientRef.current;
    if (!client || !simulationResult) return;

    for (const [instId, inputs] of Object.entries(simulationResult.arduinoDigitalInputs)) {
      if (!loadedFirmwareRef.current.has(instId)) continue;
      const serialized = JSON.stringify(inputs);
      if (lastInputsRef.current.get(instId) !== serialized) {
        lastInputsRef.current.set(instId, serialized);
        client.send({ type: 'setInputs', instanceId: instId, inputs });
      }
    }
  }, [simulationResult]);

  const sendSerialText = useCallback((instanceId: string, text: string) => {
    const client = clientRef.current;
    if (!client || !text) return;
    client.send({ type: 'serialTx', instanceId, text });
  }, []);

  return { sendSerialText };
}
