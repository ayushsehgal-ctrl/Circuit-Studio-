import { useEffect, useRef, useState } from 'react';
import { useCircuitStore } from '../store/useCircuitStore';
import { ChevronDownIcon, TerminalIcon } from './Icons';

export function SerialDock({
  onSendSerial,
}: {
  onSendSerial?: (instanceId: string, text: string) => void;
}) {
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const selectedInstanceId = useCircuitStore((s) => s.selectedInstanceId);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const serialLog = useCircuitStore((s) => s.serialLog);
  const serialOpen = useCircuitStore((s) => s.serialOpen);
  const setSerialOpen = useCircuitStore((s) => s.setSerialOpen);
  const clearSerialLog = useCircuitStore((s) => s.clearSerialLog);

  const [serialInput, setSerialInput] = useState('');
  const serialPreRef = useRef<HTMLPreElement | null>(null);

  const arduinoInstances = circuit.instances.filter((i) => {
    const d = library[i.componentId];
    return d?.model3D.builtinType === 'arduino-uno' || d?.id === 'builtin-arduino-uno';
  });

  const selectedIsArduino = arduinoInstances.some((i) => i.id === selectedInstanceId);
  const activeSerialTargetId = selectedIsArduino
    ? selectedInstanceId
    : arduinoInstances[0]?.id ?? null;

  useEffect(() => {
    if (serialPreRef.current) {
      serialPreRef.current.scrollTop = serialPreRef.current.scrollHeight;
    }
  }, [serialLog, serialOpen]);

  if (!serialOpen) return null;

  function handleSendSerial() {
    if (!activeSerialTargetId || !serialInput.trim() || !onSendSerial) return;
    onSendSerial(activeSerialTargetId, `${serialInput}\n`);
    setSerialInput('');
  }

  return (
    <section className="serial-dock" aria-label="Serial Monitor">
      <div className="serial-dock-header">
        <div className="serial-dock-title">
          <TerminalIcon size={12} />
          <span>Serial Monitor</span>
          <span className="serial-baud">9600 baud</span>
        </div>
        <div className="serial-dock-actions">
          <button
            className="btn tiny secondary"
            onClick={clearSerialLog}
            disabled={!serialLog}
          >
            Clear
          </button>
          <button
            className="cad-icon-btn sm"
            onClick={() => setSerialOpen(false)}
            title="Collapse Serial Monitor"
            aria-label="Collapse Serial Monitor"
          >
            <ChevronDownIcon size={13} />
          </button>
        </div>
      </div>

      <div className="serial-dock-body">
        <pre ref={serialPreRef} className="serial-output">
          {serialLog ||
            (simulationRunning
              ? 'Waiting for Serial output...'
              : 'Press Run to start Arduino Serial output.')}
        </pre>
        <div className="serial-input-row">
          <input
            value={serialInput}
            onChange={(e) => setSerialInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSendSerial();
            }}
            placeholder={
              activeSerialTargetId
                ? 'Send to Serial RX...'
                : 'Add an Arduino Uno to use Serial Monitor'
            }
            disabled={!simulationRunning || !activeSerialTargetId}
          />
          <button
            className="btn tiny primary"
            onClick={handleSendSerial}
            disabled={!simulationRunning || !activeSerialTargetId || !serialInput.trim()}
          >
            Send
          </button>
        </div>
      </div>
    </section>
  );
}
