import { memo, useEffect, useMemo, useState } from 'react';
import { branchCurrent, channels, PROBE_COLORS, probeKey, sampleVoltage, type Instrument, type MeterMode, type ProbeId } from '../simulation/probes';
import { useCircuitStore } from '../store/useCircuitStore';
import { useSimulationCircuit } from '../simulation/useAvrSimulation';
import { WaveIcon } from './Icons';
import { TraceView } from './TraceView';
import { useTutorialHint } from './tutorialHint';
import './InstrumentDock.css';

const ProbeStrip = memo(function ProbeStrip({ panel }: { panel: Instrument }) {
  const { highlight } = useTutorialHint();
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const probes = useCircuitStore((s) => s.probes);
  const picking = useCircuitStore((s) => s.pickingProbe);
  const pick = useCircuitStore((s) => s.pickProbe);
  const setProbe = useCircuitStore((s) => s.setProbe);
  const pins = useMemo(() => circuit.instances.flatMap((inst) => (library[inst.componentId]?.pins ?? []).map((pin) => ({
    ref: { instanceId: inst.id, pinId: pin.id }, label: `${inst.label} ${pin.name}`,
  }))), [circuit, library]);
  const renderProbe = (id: ProbeId) => {
    const armed = picking === id;
    const value = pins.findIndex(({ ref }) => probeKey(ref) === probeKey(probes[id]));
    return <div key={id} className="instrument-probe">
      <button type="button" aria-pressed={armed} aria-label={`Place probe ${id}`} title={`Click, then choose a pin or PCB pad for ${id}`}
        onClick={() => pick(armed ? null : id)}>
        <b className="probe-tag" style={{ background: PROBE_COLORS[id] }}>{id === 'COM' ? '−' : id}</b>
        {id === 'COM' ? 'COM' : armed ? 'Pick…' : 'Pick'}
      </button>
      <select aria-label={`Probe ${id}`} value={value} {...((id === 'COM' || id === 'A') && highlight('probes'))}
        onChange={(e) => setProbe(id, pins[Number(e.target.value)]?.ref)}>
        <option value={-1}>{id === 'COM' && panel !== 'meter' ? 'Local 0 V' : 'No pin'}</option>
        {pins.map(({ label }, i) => <option key={i} value={i}>{label}</option>)}
      </select>
    </div>;
  };
  return <div className="instrument-leads">
    {channels(panel).map(renderProbe)}
    {renderProbe('COM')}
    <button className="btn small secondary" onClick={() => setProbe(null)}>Clear probes</button>
    {picking && <span role="status">Click a pin or PCB pad for {picking} · Esc cancels</span>}
  </div>;
});

function Resistance() {
  const circuit = useSimulationCircuit();
  const library = useCircuitStore((s) => s.library);
  const probes = useCircuitStore((s) => s.probes);
  const [reading, setReading] = useState<{ circuit: typeof circuit; probes: typeof probes; ohms: number | null }>();
  useEffect(() => {
    const worker = new Worker(new URL('../simulation/ohmmeterWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => setReading({ circuit, probes, ohms: data });
    worker.postMessage([circuit, library, probes]);
    return () => worker.terminate();
  }, [circuit, library, probes]);
  const ohms = reading?.circuit === circuit && reading.probes === probes ? reading.ohms : null;
  return <>
    <output>{ohms === null ? '—' : !Number.isFinite(ohms) ? 'OL' : ohms >= 1000 ? `${(ohms / 1000).toFixed(3)} kΩ` : `${ohms.toFixed(2)} Ω`}</output>
    <span>{ohms === Infinity ? 'Open circuit' : ohms !== null && ohms < 30 ? 'Continuity · under 30 Ω' : 'Passive network · sources disconnected'}</span>
  </>;
}

function Multimeter() {
  const { highlight } = useTutorialHint();
  const probes = useCircuitStore((s) => s.probes);
  const result = useCircuitStore((s) => s.simulationResult);
  const mode = useCircuitStore((s) => s.meterMode);
  const setMode = useCircuitStore((s) => s.setMeterMode);
  const voltage = mode === 'V';
  const ready = probes.A && probes.COM;
  const value = !ready || !result ? null : voltage ? sampleVoltage(result, probeKey(probes.A), probeKey(probes.COM))
    : branchCurrent(result, probes);
  const message = !ready ? 'Pick A and COM on pins or PCB pads, or use the pin lists.'
    : mode === 'Ω' ? 'Stop the simulation to test passive resistance.'
    : !result ? 'Run the simulation to measure.' : !result.converged ? 'Unstable solution'
    : voltage ? value === null ? 'No shared reference' : 'A relative to COM'
    : value === null ? 'Place the probes on the two terminals of one component.' : 'Current entering the A terminal';
  return <div className="meter-reading">
    <select aria-label="Multimeter mode" {...highlight('meter')} value={mode} onChange={(e) => setMode(e.target.value as MeterMode)}>
      <option value="V">Voltage · V</option><option value="mA">Branch current · mA</option><option value="Ω">Resistance · Ω</option>
    </select>
    {ready && !result && mode === 'Ω' ? <Resistance /> : <>
      <output aria-live="off" aria-label="Meter reading">{value === null || mode === 'Ω' ? '—'
        : voltage ? `${value.toFixed(3)} V` : `${(value * 1000).toFixed(3)} mA`}</output>
      <span>{message}</span>
    </>}
  </div>;
}

export function InstrumentDock({ panel }: { panel: Instrument }) {
  const { highlight } = useTutorialHint();
  const set = useCircuitStore((s) => s.setInstrument);
  const add = useCircuitStore((s) => s.addInstance);
  const library = useCircuitStore((s) => s.library);
  return <section className="instrument-dock" aria-label="Virtual instruments">
    <header>
      <WaveIcon size={17} />
      <button className="btn small" {...(panel !== 'meter' && highlight('meter'))} aria-pressed={panel === 'meter'} onClick={() => set('meter')}>Multimeter</button>
      <button className="btn small" {...highlight('scope')} aria-pressed={panel === 'scope'} onClick={() => set('scope')}>Oscilloscope</button>
      <button className="btn small" aria-pressed={panel === 'logic'} onClick={() => set('logic')}>Logic analyser</button>
      <div className="instrument-actions">
        {['bench-supply', 'signal-generator'].map((kind) => {
          const def = library[`builtin-${kind}`];
          return def && <button key={kind} className="btn small secondary" onClick={() => add(def.id)} title={`Place ${def.name}`}>+ {def.name}</button>;
        })}
        <button className="btn small" aria-label="Close instruments" onClick={() => set(null)}>×</button>
      </div>
    </header>
    <ProbeStrip panel={panel} />
    {panel === 'meter' ? <Multimeter /> : <TraceView panel={panel} key={panel} />}
  </section>;
}
