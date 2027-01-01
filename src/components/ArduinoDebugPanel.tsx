import { sameLine, type DebugStep, type SourceLine, type WatchVariable } from '../simulation/avrDebugger';
import { useCircuitStore, type SimulationDebug } from '../store/useCircuitStore';
import type { HardwareDebugAction, HardwareDebugSession } from '../types/electron';

function hex(value: number, digits = 2) {
  return `0x${value.toString(16).toUpperCase().padStart(digits, '0')}`;
}

function DebugControls({ paused, onRun, onPause, onStop, onRestart, canStepOut }: {
  paused: boolean;
  onRun: (step: DebugStep) => void;
  onPause: () => void;
  onStop: () => void;
  onRestart?: () => void;
  canStepOut: boolean;
}) {
  return (
    <div className="ide-debug-controls">
      {paused
        ? <button className="btn small primary" onClick={() => onRun('continue')}>Continue</button>
        : <button className="btn small primary" onClick={onPause}>Pause debugger</button>}
      <button className="btn small secondary" onClick={onStop}>Stop debugging</button>
      {paused && <>
        <button className="btn small secondary" onClick={() => onRun('step')}>Step into</button>
        <button className="btn small secondary" onClick={() => onRun('over')}>Step over</button>
        <button className="btn small secondary" disabled={!canStepOut} onClick={() => onRun('out')}>Step out</button>
        <button className="btn small secondary" onClick={() => onRun('instruction')}>Instruction</button>
      </>}
      {onRestart && <button className="btn small secondary" onClick={onRestart}>Restart</button>}
    </div>
  );
}

interface DebugNavigation {
  onJump: (source: SourceLine) => void;
  onRemove: (source: SourceLine) => void;
}

export interface WatchList {
  items: Omit<WatchVariable, 'value'>[];
  onChange: (items: WatchList['items']) => void;
}

function VariableWatch({ list, available }: { list: WatchList; available?: WatchVariable[] }) {
  const choices = available?.filter((v) => !list.items.some((w) => w.key === v.key));
  return <section className="ide-watch" aria-label="Variable watch">
    <strong className="ide-tools-heading">Watch ({list.items.length})</strong>
    <select aria-label="Add variable to watch" className="ide-select" value="" disabled={!choices?.length}
      onChange={(e) => {
        const match = choices?.find((v) => v.key === e.target.value);
        if (match) list.onChange([...list.items, { key: match.key, name: match.name, scope: match.scope }]);
      }}>
      <option value="" disabled>{!available ? 'Pause to inspect values' : choices?.length ? 'Add variable…' : 'No more variables in scope'}</option>
      {choices?.map((v) => <option key={v.key} value={v.key}>{v.name} · {v.scope}</option>)}
    </select>
    {list.items.map(({ key, name, scope }) => {
      const match = available?.find((v) => v.key === key && v.name === name && v.scope === scope);
      return <div className="ide-debug-point" key={key}>
        <code title={scope}>{name} = <strong>{!available ? 'Running…' : match?.value ?? 'Unavailable / out of scope'}</strong></code>
        <button className="icon-btn" aria-label={`Remove watch ${name}`} onClick={() => list.onChange(list.items.filter((w) => w.key !== key))}>×</button>
      </div>;
    })}
  </section>;
}

function Breakpoints({ points, sites, onJump, onRemove }: DebugNavigation & {
  points: SourceLine[];
  sites?: SourceLine[];
}) {
  return <>
    <strong className="ide-tools-heading">Breakpoints ({points.length})</strong>
    {points.map((point) => {
      const available = !sites || sites.some((site) => sameLine(point, site));
      const label = `${point.name}:${point.line}`;
      return <div key={label} className="ide-debug-point">
        <button className="ide-tab-btn" onClick={() => onJump(point)}>{label}{!available && ' · no instruction'}</button>
        <button className="icon-btn" aria-label={`Remove breakpoint ${label}`} onClick={() => onRemove(point)}>×</button>
      </div>;
    })}
    <span className="muted">Click the gutter or press F9 to toggle a breakpoint. Editing stops debugging.</span>
  </>;
}

export function ArduinoHardwareDebugPanel({ session, breakpoints, onControl, onJump, onRemove, watches }: DebugNavigation & {
  watches: WatchList;
  session: HardwareDebugSession;
  breakpoints: SourceLine[];
  onControl: (action: HardwareDebugAction) => void;
}) {
  const paused = session.status === 'paused' ? session : undefined;
  const current = paused?.frames[0];
  return <>
    <div className="ide-side-header">Hardware debugger</div>
    <div className="ide-side-list ide-board-tools ide-debug-panel">
      <div role="status" className="ide-debug-status">
        {paused ? `Paused · ${paused.reason}` : 'Running…'}
        {current?.pc && <code>PC {current.pc} · {current.fn}</code>}
      </div>
      <DebugControls paused={!!paused} onRun={onControl} onPause={() => onControl('pause')}
        onStop={() => onControl('stop')} canStepOut={(paused?.frames.length ?? 0) > 1} />
      <VariableWatch list={watches} available={paused?.variables.map(({ name, value }) => ({
        key: `frame:${current?.fn}:${name}`, name, value, scope: current?.fn ?? 'local',
      }))} />
      <Breakpoints points={breakpoints} onJump={onJump} onRemove={onRemove} />
      {!paused && <span className="muted">Breakpoint changes apply when you next resume.</span>}
      {paused && <>
        <details open>
          <summary>Call stack</summary>
          {paused.frames.map(({ location, fn, file, line, pc }, index) => {
            const label = `${fn} · ${file && line ? `${file}:${line}` : pc ?? 'unknown'}`;
            return location
              ? <button className="ide-tab-btn" key={index} onClick={() => onJump(location)}>{label}</button>
              : <code key={index}>{label}</code>;
          })}
        </details>
        <details open>
          <summary>Local variables</summary>
          {paused.variables.map(({ name, type, value }, index) => (
            <code key={index}>{name}: {value ?? type ?? 'unavailable'}</code>
          ))}
          {!paused.variables.length && <span className="muted">No locals in this frame.</span>}
        </details>
      </>}
    </div>
  </>;
}

export function ArduinoDebugPanel({ session, onJump, onRemove, watches }: DebugNavigation & {
  session: SimulationDebug;
  watches: WatchList;
}) {
  const start = useCircuitStore((s) => s.startSimulation);
  const stop = useCircuitStore((s) => s.stopSimulation);
  const restart = useCircuitStore((s) => s.resetSimulation);
  const pause = useCircuitStore((s) => s.pauseSimulation);
  const pins = useCircuitStore((s) => session.paused ? s.arduinoSnapshots[session.instanceId]?.pins : undefined);
  const { paused, breakpoints, info } = session;
  const current = paused?.location;
  return (
    <>
      <div className="ide-side-header">Uno debugger</div>
      <div className="ide-side-list ide-board-tools ide-debug-panel">
        <div role="status" className="ide-debug-status">
          {paused ? `Paused · ${paused.reason}` : 'Running…'}
          {current && <button className="ide-tab-btn" onClick={() => onJump(current)}>
            {current.name}:{current.line} · {current.fn}
          </button>}
          {paused && !current && <span>Outside mapped sketch lines</span>}
        </div>
        <DebugControls paused={!!paused} onRun={start} onPause={pause} onRestart={restart}
          onStop={stop} canStepOut={!!current} />
        {paused && <code>PC {hex(paused.pc, 4)} · SP {hex(paused.sp, 4)}<br />
          {paused.cycles.toLocaleString()} cycles · {(paused.cycles / 16000).toFixed(3)} ms</code>}
        <VariableWatch list={watches} available={paused?.variables} />
        <Breakpoints points={breakpoints} sites={info.sites} onJump={onJump} onRemove={onRemove} />
        {paused && <>
          <details open>
            <summary>Global values · unsigned</summary>
            {paused.globals.map(({ name, value, size }, index) => (
              <code key={index}>{name}: {value} ({hex(value, size * 2)})</code>
            ))}
            {!paused.globals.length && <span className="muted">No scalar globals in this build.</span>}
          </details>
          <details>
            <summary>Registers</summary>
            <code>SREG {hex(paused.sreg)}</code>
            <div className="ide-debug-controls">
              {paused.registers.map((value, index) => <code key={index}>R{index} {hex(value)}</code>)}
            </div>
          </details>
          {pins && <details>
            <summary>GPIO outputs</summary>
            {Object.entries(pins).filter(([, pin]) => pin.mode === 'output' || pin.mode === 'pwm').map(([id, pin]) => (
              <code key={id}>{id.toUpperCase()} {pin.high ? 'HIGH' : 'LOW'}</code>
            ))}
          </details>}
        </>}
      </div>
    </>
  );
}
