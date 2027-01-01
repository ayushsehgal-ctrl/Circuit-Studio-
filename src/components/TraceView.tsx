import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { channels, PROBE_COLORS, type Instrument, type ProbeId } from '../simulation/probes';
import { channelStats, intervalFor, traceWindow, type TracePoint, type Trigger } from '../simulation/trace';
import { useCircuitStore } from '../store/useCircuitStore';
import { useTutorialHint } from './tutorialHint';

const TIME_DIVS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500];
const LEFT = 48, RIGHT = 12, BOTTOM = 19, TOP = 9;

function sweepRange(stats: ReturnType<typeof channelStats>[], scale: number) {
  const min = Math.min(0, ...stats.map((s) => s.min));
  const max = Math.max(0, ...stats.map((s) => s.max));
  if (scale) return { min: -scale * 3, max: scale * 3 };
  const target = Math.max(0.1, (max - min) / 5);
  const unit = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 2.5, 5, 10].find((n) => n * unit >= target)! * unit;
  const middle = Math.round((min + max) / (2 * step)) * step;
  return { min: middle - 3.1 * step, max: middle + 3.1 * step };
}

/** Render one sweep per worker frame. Draw gaps at missing reference points
 * instead of connecting two measurements with a misleading diagonal. */
function paint(canvas: HTMLCanvasElement, points: TracePoint[], ids: ProbeId[], start: number, span: number,
  range: { min: number; max: number }, trigger: boolean, cursor: number | null, digital: boolean, level: number) {
  const context = canvas.getContext('2d');
  if (!context) return;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  const w = width - LEFT - RIGHT, h = height - TOP - BOTTOM;
  if (w < 1 || h < 1) return;
  if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
  if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
  const x = (ms: number) => LEFT + (ms - start) * w / span;
  const y = (v: number) => TOP + (range.max - v) * h / (range.max - range.min);
  const line = (x1: number, y1: number, x2: number, y2: number, color: string) => {
    context.strokeStyle = color;
    context.beginPath();
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    context.stroke();
  };
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  context.font = '11px ui-monospace, monospace';
  context.fillStyle = '#b6bdc6';
  for (let i = 0; i <= 10; i++) {
    const px = LEFT + i * w / 10;
    line(px, TOP, px, TOP + h, trigger && i === 2 ? '#d4a44f' : '#2b3844');
    if (i % 5 === 0) {
      context.textAlign = i === 0 ? 'left' : i === 10 ? 'right' : 'center';
      context.fillText(`${(start + i * span / 10).toFixed(2)} ms`, px, height - 4);
    }
  }
  context.textAlign = 'right';
  const rows = digital ? ids.length : 6;
  for (let j = 0; j <= rows; j++) {
    const py = TOP + j * h / rows;
    line(LEFT, py, LEFT + w, py, '#2b3844');
    if (digital) {
      if (j < rows) {
        context.fillStyle = PROBE_COLORS[ids[j]];
        context.fillText(ids[j], LEFT - 12, py + h / (rows * 2) + 4);
      }
    } else if (j % 2 === 0) context.fillText(`${Number((range.max - j * (range.max - range.min) / 6).toFixed(2))} V`, LEFT - 6, py + 4);
  }
  if (!digital) line(LEFT, y(0), LEFT + w, y(0), '#60738a');
  context.save();
  context.beginPath();
  context.rect(LEFT, TOP, w, h);
  context.clip();
  context.lineWidth = 1.7;
  ids.forEach((id, index) => {
    context.strokeStyle = PROBE_COLORS[id];
    context.setLineDash(!digital && index ? [6, 2] : []);
    context.beginPath();
    let lastY: number | null = null;
    for (const point of points) {
      const v = point.values[index];
      if (v == null) { lastY = null; continue; }
      const py = digital ? TOP + (index + (v >= level ? 0.16 : 0.84)) * h / rows : y(v);
      const px = x(point.ms);
      if (lastY === null) context.moveTo(px, py);
      else {
        if (digital && lastY !== py) context.lineTo(px, lastY);
        context.lineTo(px, py);
      }
      lastY = py;
    }
    context.stroke();
  });
  context.restore();
  if (cursor !== null) line(x(cursor), TOP, x(cursor), TOP + h, '#ffffff');
}

export function TraceView({ panel }: { panel: Instrument }) {
  const { highlight } = useTutorialHint();
  const digital = panel === 'logic';
  const probes = useCircuitStore((s) => s.probes);
  const live = useCircuitStore((s) => s.tracePoints);
  const active = useCircuitStore((s) => !!s.simulationResult);
  const timeDiv = useCircuitStore((s) => s.timeDivMs);
  const setTimeDiv = useCircuitStore((s) => s.setTimeDiv);
  const run = useCircuitStore((s) => s.simResetNonce);
  const [held, setHeld] = useState<{ points: TracePoint[]; run: number; probes: typeof probes } | null>(null);
  const [threshold, setThreshold] = useState('2.5');
  const [trigger, setTrigger] = useState<Trigger>('free');
  const [triggerChannel, setTriggerChannel] = useState(0);
  const [scale, setScale] = useState(0);
  const [cursor, setCursor] = useState<number | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ids = useMemo(() => channels(panel), [panel]);
  const frozen = held?.run === run && held.probes === probes;
  const source = frozen ? held.points : live;
  const level = Number(threshold);
  const span = 10 * timeDiv;
  const { points, start, locked } = useMemo(() => traceWindow(source, span, trigger, level, triggerChannel),
    [source, span, trigger, level, triggerChannel]);
  const stats = useMemo(() => ids.map((_, i) => channelStats(points, i, level)), [ids, points, level]);
  const at = cursor === null ? null : points.reduce<TracePoint | null>((best, p) =>
    !best || Math.abs(p.ms - start - span * cursor) < Math.abs(best.ms - start - span * cursor) ? p : best, null);

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const draw = () => paint(element, points, ids, start, span, sweepRange(stats, scale), locked, at?.ms ?? null, digital, level);
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [points, ids, start, span, stats, scale, locked, at, digital, level]);

  const hint = !ids.some((id) => probes[id]) ? 'Pick a channel, then click a pin.'
    : !active ? 'Run to capture signals.' : !points.length ? 'Waiting for samples…'
    : stats.every((s) => !Number.isFinite(s.max)) ? 'No shared reference or stable signal.' : null;
  return <>
    <div className="trace-settings">
      <label>Time <select aria-label="Time per division" {...highlight('time')} value={timeDiv} onChange={(e) => setTimeDiv(Number(e.target.value))}>
        {TIME_DIVS.map((t) => <option key={t} value={t}>{t} ms/div</option>)}
      </select></label>
      {!digital && <label>Scale <select aria-label="Volts per division" value={scale} onChange={(e) => setScale(Number(e.target.value))}>
        <option value="0">Auto</option>
        {[0.1, 0.5, 1, 2, 5, 10].map((v) => <option key={v} value={v}>{v} V/div</option>)}
      </select></label>}
      <label>Trigger <select aria-label="Trigger channel" value={triggerChannel} onChange={(e) => setTriggerChannel(Number(e.target.value))}>
        {ids.map((id, i) => <option key={id} value={i}>{id}</option>)}
      </select></label>
      <label><select aria-label="Trigger edge" value={trigger} onChange={(e) => setTrigger(e.target.value as Trigger)}>
        <option value="free">Free run</option><option value="rising">Rising</option><option value="falling">Falling</option>
      </select></label>
      <label>Level <input aria-label="Threshold in volts" type="number" step="0.1" value={threshold}
        onBlur={() => { if (!threshold) setThreshold('2.5'); }} onChange={(e) => setThreshold(e.target.value)} /> V</label>
      <button className="btn small secondary" disabled={!source.length} aria-pressed={frozen}
        onClick={() => setHeld(frozen ? null : { points: live, run, probes })}>{frozen ? 'Release trace' : 'Hold trace'}</button>
      <span>{trigger === 'free' ? '' : locked ? 'Locked · ' : 'Waiting · '}{Number((1000 / intervalFor(timeDiv)).toFixed())} Sa/s</span>
    </div>
    <div className="trace-display">
      <canvas ref={canvas} tabIndex={0} aria-label={`${digital ? 'Logic levels' : 'Voltage'} over time. Use Left and Right to inspect the trace.`}
        onPointerMove={(e) => setCursor(Math.min(1, Math.max(0, (e.nativeEvent.offsetX - LEFT) / (e.currentTarget.clientWidth - LEFT - RIGHT))))}
        onPointerLeave={() => setCursor(null)} onBlur={() => setCursor(null)} onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
          e.preventDefault();
          setCursor(Math.max(0, Math.min(1, (cursor ?? 0.5) + (e.key === 'ArrowLeft' ? -1 : 1) / 1000)));
        }} />
      {hint && <span>{hint}</span>}
    </div>
    <div className="trace-stats">
      {at && <span>{at.ms.toFixed(3)} ms</span>}
      {ids.map((id, i) => {
        if (!probes[id]) return null;
        const s = stats[i], volts = at ? at.values[i] : s.last;
        return <div key={id} data-channel={id}>
          <b className="probe-tag" style={{ background: PROBE_COLORS[id] }}>{id}</b>
          <span>{volts == null ? '—' : digital ? volts >= level ? 'HIGH' : 'LOW' : `${volts.toFixed(2)} V`}</span>
          {digital ? <span>{s.edges} edges</span> : Number.isFinite(s.max) && <span>{(s.max - s.min).toFixed(2)} Vpp</span>}
          {s.hz !== null && <span>{s.hz.toFixed(1)} Hz</span>}
          {digital && s.duty !== null && <span>{s.duty.toFixed(1)}%</span>}
        </div>;
      })}
    </div>
  </>;
}
