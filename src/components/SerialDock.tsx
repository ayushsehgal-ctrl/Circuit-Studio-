import { useEffect, useRef, useState } from 'react';
import { useCircuitStore } from '../store/useCircuitStore';
import { LINE_ENDINGS, readIdePreferences } from '../utils/idePreferences';
import { ChevronDownIcon, TerminalIcon } from './Icons';
import { useTutorialHint } from './tutorialHint';

export function SerialDock({
  onSendSerial,
}: {
  onSendSerial?: (instanceId: string, text: string) => void;
}) {
  const { highlight } = useTutorialHint();
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const selectedInstanceId = useCircuitStore((s) => s.selectedInstanceId);
  const selectInstance = useCircuitStore((s) => s.selectInstance);
  const simulationRunning = useCircuitStore((s) => s.simulationRunning);
  const serialOpen = useCircuitStore((s) => s.serialOpen);
  const setSerialOpen = useCircuitStore((s) => s.setSerialOpen);
  const clearSerialLog = useCircuitStore((s) => s.clearSerialLog);

  const [serialInput, setSerialInput] = useState('');
  const [preferences] = useState(readIdePreferences);
  const serialPreRef = useRef<HTMLPreElement | null>(null);

  const arduinoInstances = circuit.instances.filter((i) => {
    const d = library[i.componentId];
    return d?.model3D.builtinType === 'arduino-uno' || d?.id === 'builtin-arduino-uno';
  });

  const target = arduinoInstances.find((i) => i.id === selectedInstanceId) ?? arduinoInstances[0];
  const canSend = simulationRunning && !!target?.properties?.firmwareHex;
  const serialLog = useCircuitStore((s) => target && s.serialLogs.get(target.id));

  useEffect(() => {
    if (serialPreRef.current) {
      serialPreRef.current.scrollTop = serialPreRef.current.scrollHeight;
    }
  }, [serialLog, serialOpen]);

  if (!serialOpen) return null;

  function handleSendSerial() {
    if (!canSend || !serialInput || !onSendSerial) return;
    onSendSerial(target.id, serialInput + LINE_ENDINGS[preferences.lineEnding]);
    setSerialInput('');
  }

  return (
    <section className="serial-dock" aria-label="Serial Monitor">
      <div className="serial-dock-header">
        <div className="serial-dock-title">
          <TerminalIcon size={12} />
          <span>Serial Monitor</span>
          {arduinoInstances.length > 1 ? (
            <select
              className="ide-select compact" aria-label="Simulated Arduino"
              value={target.id} onChange={(e) => selectInstance(e.target.value)}
            >
              {arduinoInstances.map((board) => <option key={board.id} value={board.id}>{board.label}</option>)}
            </select>
          ) : <span className="serial-baud">{target?.label}</span>}
        </div>
        <div className="serial-dock-actions">
          <button
            className="btn tiny secondary"
            onClick={() => clearSerialLog(target.id)}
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
            {...highlight('serial-input')}
            value={serialInput}
            onChange={(e) => setSerialInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSendSerial();
            }}
            placeholder={
              target
                ? `Send to ${target.label} Serial RX…`
                : 'Add an Arduino Uno to use Serial Monitor'
            }
            aria-label="Send to simulated Arduino"
            disabled={!canSend}
          />
          <button
            className="btn tiny primary"
            onClick={handleSendSerial}
            disabled={!canSend || !serialInput}
          >
            Send
          </button>
        </div>
      </div>
    </section>
  );
}
