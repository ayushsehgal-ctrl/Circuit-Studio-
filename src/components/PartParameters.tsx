import { useEffect, useRef, useState } from 'react';
import type { BuiltinComponentType, ComponentInstance } from '../types/circuit';
import { useCircuitStore } from '../store/useCircuitStore';
import { useTutorialHint } from './tutorialHint';

/** Allow partial decimals and an empty field while typing, never publish an invalid value. */
export function NumericSetting({ label, value, min, max, step = 'any', change }: {
  label: string; value: number; min: number; max: number; step?: number | 'any'; change: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  return <label className="numeric-setting">{label}
    <input type="number" step={step} min={min} max={max} value={draft ?? value}
      onBlur={() => setDraft(undefined)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      onChange={(e) => {
        const n = e.target.valueAsNumber;
        setDraft(e.target.value);
        if (Number.isFinite(n) && n >= min && n <= max && n !== value) change(n);
      }} />
  </label>;
}

function LiveSetting({ id, label, value, min, max, logarithmic, change }: {
  id: string; label: string; value: number; min: number; max: number; change: (value: number) => void;
  logarithmic?: boolean;
}) {
  const reading = useCircuitStore((s) => s.simulationResult?.components[id]?.statusText);
  const begin = useCircuitStore((s) => s.beginTransaction);
  const commit = useCircuitStore((s) => s.commitTransaction);
  const dragging = useRef(false);
  function end() {
    if (dragging.current) commit();
    dragging.current = false;
  }
  useEffect(() => () => { if (dragging.current) commit(); }, [commit]);
  // Offset the log scale so each arrow key advances at least one lux near zero.
  const position = logarithmic ? Math.round(500 * Math.log1p(value / 100) / Math.log1p(max / 100)) : value;
  return <div className="live-setting">
    <NumericSetting label={label} value={value} min={min} max={max} change={change} />
    <input type="range" aria-label={`Adjust ${label}`} min={min} max={logarithmic ? 500 : max} value={position}
      aria-valuetext={String(value)}
      onPointerDown={() => { dragging.current = true; begin(); }}
      onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end} onBlur={end}
      onChange={(e) => {
        const n = e.target.valueAsNumber;
        change(logarithmic ? Math.round(100 * Math.expm1(Math.log1p(max / 100) * n / 500)) : n);
      }} />
    <div className="range-ends"><span>{min}</span><span>{max}</span></div>
    {reading && <output>{reading}</output>}
  </div>;
}

function PushButton({ id }: { id: string }) {
  const hold = useCircuitStore((s) => s.holdButton);
  const pressed = useCircuitStore((s) => Array.from(s.buttonHolds.values()).includes(id));
  return <div className="inspector-section">
    <button type="button" aria-label="Hold to press" aria-pressed={pressed}
      className={`btn small full-width ${pressed ? 'sim-run' : 'secondary'}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        hold(id, e.pointerId);
      }}
      onKeyDown={(e) => {
        if (e.key !== ' ' && e.key !== 'Enter') return;
        e.preventDefault();
        if (!e.repeat) hold(id, e.key);
      }}>
      {pressed ? 'Pressed' : 'Hold to press'}
    </button>
  </div>;
}

export function PartParameters({ kind, instance }: { kind?: BuiltinComponentType; instance: ComponentInstance }) {
  const { highlight } = useTutorialHint();
  const update = useCircuitStore((s) => s.updateInstanceProperties);
  const props = instance.properties ?? {};
  if (kind === 'distance-sensor') return <div className="inspector-section">
    <LiveSetting id={instance.id} label="Distance (cm)" value={props.distanceCm ?? 100} min={2} max={300}
      change={(distanceCm) => update(instance.id, { distanceCm })} />
  </div>;
  if (kind === 'light-sensor') return <div className="inspector-section">
    <LiveSetting id={instance.id} label="Light (lx)" value={props.illuminanceLux ?? 100} min={0} max={100000} logarithmic
      change={(illuminanceLux) => update(instance.id, { illuminanceLux })} />
  </div>;
  if (kind === 'temperature-sensor') return <div className="inspector-section">
    <LiveSetting id={instance.id} label="Temperature (°C)" value={props.temperatureC ?? 25} min={-40} max={125}
      change={(temperatureC) => update(instance.id, { temperatureC })} />
  </div>;
  if (kind === 'potentiometer') return <div className="inspector-section">
    <LiveSetting id={instance.id} label="Wiper (%)" value={props.wiperPercent ?? 50} min={0} max={100}
      change={(wiperPercent) => update(instance.id, { wiperPercent })} />
    <NumericSetting label="Track resistance (Ω)" value={props.resistanceOhm ?? 10000} min={1} max={1e6}
      change={(resistanceOhm) => update(instance.id, { resistanceOhm })} />
  </div>;
  if (kind === 'button') return <PushButton id={instance.id} />;
  const output = <label><input type="checkbox" checked={props.outputEnabled !== false}
    onChange={(e) => update(instance.id, { outputEnabled: e.target.checked })} /> Output enabled</label>;
  if (kind === 'bench-supply') return <div className="inspector-section source-settings">
    <NumericSetting label="Voltage (V)" min={0} max={30} value={props.setVoltageV ?? 5}
      change={(setVoltageV) => update(instance.id, { setVoltageV })} />
    <NumericSetting label="Limit (mA)" min={1} max={5000} value={props.currentLimitMa ?? 100}
      change={(currentLimitMa) => update(instance.id, { currentLimitMa })} />
    {output}
  </div>;
  if (kind === 'signal-generator') return <div className="inspector-section source-settings">
    <label className="numeric-setting">Waveform
      <select aria-label="Waveform" {...highlight('waveform', instance.id)} value={props.waveform ?? 'sine'}
        onChange={(e) => update(instance.id, { waveform: e.target.value as typeof props.waveform })}>
        <option value="sine">Sine</option><option value="square">Square</option><option value="triangle">Triangle</option>
      </select>
    </label>
    <NumericSetting label="Frequency (Hz)" min={0.1} max={1000} value={props.frequencyHz ?? 10}
      change={(frequencyHz) => update(instance.id, { frequencyHz })} />
    <NumericSetting label="Amplitude (V peak)" min={0} max={10} value={props.amplitudeV ?? 2.5}
      change={(amplitudeV) => update(instance.id, { amplitudeV })} />
    <NumericSetting label="DC offset (V)" min={-10} max={10} value={props.offsetV ?? 2.5}
      change={(offsetV) => update(instance.id, { offsetV })} />
    {props.waveform === 'square' && <NumericSetting label="Duty cycle (%)" min={1} max={99} value={props.dutyPercent ?? 50}
      change={(dutyPercent) => update(instance.id, { dutyPercent })} />}
    {output}
  </div>;
  if (kind === 'led') return <div className="inspector-section">
    <NumericSetting label="Built-in resistor (Ω)" value={props.seriesResistanceOhm ?? 0} min={0} max={1e6}
      change={(seriesResistanceOhm) => update(instance.id, { seriesResistanceOhm })} />
    <div className="muted">For the red LED on a 5 V Uno pin, use 220 Ω here or 0 with an external series resistor.</div>
  </div>;
  if (kind === 'transistor') return <div className="inspector-section">
    <label className="numeric-setting">Polarity
      <select aria-label="Polarity" value={props.polarity ?? 'npn'}
        onChange={(e) => update(instance.id, { polarity: e.target.value as 'npn' | 'pnp' })}>
        <option value="npn">NPN</option><option value="pnp">PNP</option>
      </select>
    </label>
    <NumericSetting label="Current gain (β)" value={props.gain ?? 100} min={1} max={1000}
      change={(gain) => update(instance.id, { gain })} />
  </div>;
  if (kind === 'diode') return <div className="inspector-section">
    <NumericSetting label="Forward voltage (V)" value={props.forwardVoltageV ?? 0.7} min={0.05} max={5}
      change={(forwardVoltageV) => update(instance.id, { forwardVoltageV })} />
  </div>;
  if (kind === 'capacitor') return <div className="inspector-section">
    <NumericSetting label="Capacitance (µF)" value={props.capacitanceUf ?? 100} min={0.001} max={1e6}
      change={(capacitanceUf) => update(instance.id, { capacitanceUf })} />
  </div>;
  return null;
}
