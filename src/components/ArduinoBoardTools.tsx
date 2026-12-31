import { useEffect, useState } from 'react';
import { boardId, boardOptions, withBoardOption } from '../../shared/arduinoBoard.mjs';
import type { ArduinoBoardDetails, ArduinoDesktopAPI, ArduinoProgrammer } from '../types/electron';
import { desktopError } from '../utils/desktopError';
import { IdeDialog } from './IdeDialog';

function HardwareDebuggerAction({ api, fqbn, programmer, port, disabled, onStart }: {
  api: ArduinoDesktopAPI;
  fqbn: string;
  programmer: string;
  port: string;
  disabled: boolean;
  onStart: () => void;
}) {
  const [supported, setSupported] = useState<boolean>();
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    void api.debugCheck({ fqbn, programmer, port }).then((value) => {
      if (!cancelled) setSupported(value);
    }).catch((err) => {
      if (!cancelled) setError(desktopError(err));
    });
    return () => { cancelled = true; };
  }, [api, fqbn, programmer, port]);

  return <>
    <strong className="ide-tools-heading">Hardware debugger</strong>
    <span role="status" className={error ? 'ide-side-error' : 'muted'}>
      {error || (supported === undefined ? 'Checking support…' : !supported
        ? 'Unavailable for this board and programmer.' : disabled && !port
        ? 'Select a port or a direct USB programmer.' : `Upload a debug build to ${port || 'USB'} and pause at reset.`)}
    </span>
    {supported && <button className="btn small secondary" disabled={disabled} onClick={onStart}>Upload and debug</button>}
  </>;
}

export function ArduinoBoardTools({ api, fqbn, port, disabled, onChange, onClose, onExport, onUpload, onBurn, onDebug, onHardwareDebug }: {
  api: ArduinoDesktopAPI;
  fqbn: string;
  port: string;
  disabled: boolean;
  onChange: (fqbn: string) => void;
  onClose: () => void;
  onExport: () => void;
  onUpload: (device: ArduinoProgrammer) => void;
  onBurn: (device: ArduinoProgrammer) => void;
  onDebug: () => void;
  onHardwareDebug: (device?: ArduinoProgrammer) => void;
}) {
  const target = boardId(fqbn);
  const selected = boardOptions(fqbn);
  const [details, setDetails] = useState<ArduinoBoardDetails>();
  const [error, setError] = useState('');
  const [programmer, setProgrammer] = useState('');
  const [directUsb, setDirectUsb] = useState(false);
  const [burnDialog, setBurnDialog] = useState(false);
  const chosen = details?.programmers.find((item) => item.id === programmer);
  const canProgram = !disabled && chosen && (directUsb || !!port);
  useEffect(() => {
    let cancelled = false;
    void api.boardDetails(target).then((data) => {
      if (!cancelled) setDetails(data);
    }).catch((err) => {
      if (!cancelled) setError(desktopError(err));
    });
    return () => { cancelled = true; };
  }, [api, target]);

  return (
    <>
      <div className="ide-side-header">
        <span>Board tools</span>
        <button className="icon-btn" aria-label="Close board tools" onClick={onClose}>×</button>
      </div>
      <div className="ide-side-list ide-board-tools">
        <strong>{details ? `${details.name} · ${details.version}` : target}</strong>
        <code>{fqbn}</code>
        {!details && !error && <div className="muted">Reading board settings…</div>}
        {error && <div className="ide-side-error" role="alert">{error}</div>}
        {details?.options.map((option) => {
          const value = selected.get(option.key) ?? option.defaultValue;
          return (
            <label key={option.key}>{option.label}
              <select className="ide-select" aria-label={option.label} value={value} disabled={disabled}
                onChange={(e) => {
                  try {
                    const next = e.target.value === option.defaultValue ? '' : e.target.value;
                    onChange(withBoardOption(fqbn, option.key, next));
                    setError('');
                  } catch (err) { setError(String(err)); }
                }}>
                {!option.values.some((v) => v.id === value) && <option value={value}>{value} (unavailable)</option>}
                {option.values.map((v) => <option value={v.id} key={v.id}>{v.label}</option>)}
              </select>
            </label>
          );
        })}
        {selected.size > 0 && (
          <button className="btn small secondary" disabled={disabled} onClick={() => onChange(target)}>Reset board options</button>
        )}
        <button className="btn small secondary" disabled={disabled} onClick={onExport}>Export compiled binaries…</button>
        {fqbn === 'arduino:avr:uno' &&
          <button className="btn small secondary" disabled={disabled} onClick={onDebug}>Debug in simulator</button>}
        {!!details?.programmers.length && <>
          <strong className="ide-tools-heading">External programmer</strong>
          <select className="ide-select" aria-label="Programmer" value={programmer} disabled={disabled}
            onChange={(e) => { setProgrammer(e.target.value); setDirectUsb(false); }}>
            <option value="">Select programmer…</option>
            {details.programmers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {chosen && <>
            <select className="ide-select" aria-label="Programmer connection" disabled={disabled}
              value={directUsb ? 'usb' : 'serial'} onChange={(e) => setDirectUsb(e.target.value === 'usb')}>
              <option value="serial">{port ? `Serial · ${port}` : 'Select a serial port above'}</option>
              <option value="usb">Direct USB (no serial port)</option>
            </select>
            <button className="btn small secondary" disabled={!canProgram}
              onClick={() => onUpload({ programmer, directUsb })}>Upload using programmer</button>
            <button className="btn small secondary" disabled={!canProgram} onClick={() => setBurnDialog(true)}>Burn bootloader…</button>
            {burnDialog && <IdeDialog title="Burn bootloader" onClose={() => setBurnDialog(false)}>
              <div className="modal-body">
                This erases the sketch on {details.name} and writes its bootloader using {chosen.name} ({directUsb ? 'USB' : port}).
              </div>
              <div className="modal-footer">
                <button className="btn secondary" onClick={() => setBurnDialog(false)}>Cancel</button>
                <button className="btn danger" disabled={!canProgram} onClick={() => {
                  setBurnDialog(false);
                  onBurn({ programmer, directUsb });
                }}>Burn bootloader</button>
              </div>
            </IdeDialog>}
          </>}
        </>}
        {details && <HardwareDebuggerAction key={`${fqbn}/${programmer}/${directUsb ? 'usb' : port}`}
          api={api} fqbn={fqbn} programmer={programmer} port={directUsb ? '' : port}
          disabled={disabled || (chosen ? !canProgram : !port)}
          onStart={() => onHardwareDebug(chosen ? { programmer, directUsb } : undefined)} />}
      </div>
    </>
  );
}
