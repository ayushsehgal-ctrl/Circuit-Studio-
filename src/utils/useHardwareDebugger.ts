import { useEffect, useRef, useState } from 'react';
import type { SourceLine } from '../simulation/avrDebugger';
import { useCircuitStore } from '../store/useCircuitStore';
import type { ArduinoDesktopAPI, HardwareDebugAction, HardwareDebugSession, HardwarePause } from '../types/electron';
import { desktopError } from './desktopError';

/** The probe is owned by one open sketch, never by a saved project. */
export function useHardwareDebugger(api: ArduinoDesktopAPI | undefined, instanceId: string, jump: (line: SourceLine) => void) {
  const [session, setSession] = useState<HardwareDebugSession>();
  const activeId = useRef<number | undefined>(undefined);
  const setStatus = useCircuitStore((s) => s.setStatus);

  useEffect(() => {
    if (!api) return;
    const disconnect = () => {
      const id = activeId.current;
      activeId.current = undefined;
      if (id !== undefined) void api.debugControl(id, 'stop');
    };
    const unsubscribe = api.onDebugEvent((event) => {
      if (event.id !== activeId.current) return;
      if (event.status === 'closed') {
        activeId.current = undefined;
        setSession(undefined);
        setStatus({ type: event.error ? 'error' : 'info', text: event.error || 'Hardware debugger disconnected.' });
        return;
      }
      setSession(event);
      if (event.status === 'paused' && event.frames[0]?.location) jump(event.frames[0].location);
    });
    const unsubscribeStore = useCircuitStore.subscribe((state, previous) => {
      if (activeId.current === undefined) return;
      if (state.arduinoIdeInstanceId !== instanceId || (state.circuit !== previous.circuit &&
          state.circuit.instances.find((i) => i.id === instanceId)?.properties !==
          previous.circuit.instances.find((i) => i.id === instanceId)?.properties)) {
        disconnect();
        setSession(undefined);
      }
    });
    return () => { unsubscribe(); unsubscribeStore(); disconnect(); };
  }, [api, instanceId, jump, setStatus]);

  function connected(initial: HardwarePause) {
    activeId.current = initial.id;
    setSession(initial);
    if (initial.frames[0]?.location) jump(initial.frames[0].location);
  }

  async function control(action: HardwareDebugAction, points: SourceLine[]) {
    if (!session || !api) return;
    try {
      await api.debugControl(session.id, action, points);
    } catch (err) {
      if (activeId.current === session.id) setStatus({ type: 'error', text: desktopError(err) });
    }
  }

  return { session, connected, control };
}
