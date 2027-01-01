import type { SimulationResult } from './dcSolver';
import { sampleVoltage } from './probes';

export interface TraceRequest {
  inputs: (string | undefined)[];
  com?: string;
  intervalMs: number;
}
export interface TracePoint {
  ms: number;
  values: (number | null)[];
}
export const TRACE_LIMIT = 4096;
export const intervalFor = (timeDivMs: number) => Math.max(0.005, timeDivMs / 100);

/** Sample solved pins on the worker's electrical clock, not the UI frame rate.
 * Each batch is sent once; the renderer keeps only a few sweeps for triggering. */
export class TraceSampler {
  private pending: TracePoint[] = [];
  private nextMs = 0;
  private readonly request: TraceRequest;

  constructor(request: TraceRequest) {
    this.request = request;
  }

  untilSample(nowMs: number) {
    return this.nextMs > nowMs ? this.nextMs - nowMs : this.request.intervalMs;
  }

  observe(result: SimulationResult) {
    const ms = result.timeMs;
    if (ms + 0.000032 < this.nextMs) return; // half an AVR clock of rounding
    const { inputs, com, intervalMs } = this.request;
    this.pending.push({ ms, values: inputs.map((key) => sampleVoltage(result, key, com)) });
    this.nextMs = ms + intervalMs;
    if (this.pending.length >= 2 * TRACE_LIMIT) this.pending = this.pending.slice(-TRACE_LIMIT);
  }

  drain() {
    const points = this.pending;
    this.pending = [];
    return points.length > TRACE_LIMIT ? points.slice(-TRACE_LIMIT) : points;
  }
}

export type Trigger = 'free' | 'rising' | 'falling';

/** Select the most recent complete sweep with one fifth pre-trigger data. */
export function traceWindow(points: TracePoint[], span: number, trigger: Trigger, threshold: number, channel = 0) {
  let end = points.at(-1)?.ms ?? 0;
  let locked = false;
  if (trigger !== 'free') {
    for (let i = points.length - 1; i > 0; i--) {
      const p = points[i];
      if (p.ms > end - span * 0.8) continue;
      if (p.ms < points[0].ms + span * 0.2) break;
      const a = points[i - 1].values[channel], b = p.values[channel];
      if (a == null || b == null) continue;
      if (trigger === 'rising' ? a < threshold && b >= threshold : a >= threshold && b < threshold) {
        end = p.ms + span * 0.8;
        locked = true;
        break;
      }
    }
  }
  const start = Math.max(0, end - span);
  return { start, locked, points: points.filter((p) => p.ms >= start && p.ms <= end) };
}

export function channelStats(points: TracePoint[], channel: number, threshold: number) {
  let min = Infinity, max = -Infinity;
  let previous: number | null = null, firstRise = 0, lastRise = 0, lastFall = 0;
  let periods = 0, highMs = 0, edges = 0;
  for (const p of points) {
    const value = p.values[channel];
    if (value == null) {
      previous = null;
      firstRise = lastRise = periods = highMs = 0;
      continue;
    }
    min = Math.min(min, value);
    max = Math.max(max, value);
    if (previous !== null && (previous >= threshold) !== (value >= threshold)) {
      edges++;
      if (value < threshold) lastFall = p.ms;
      else {
        if (lastRise) {
          periods++;
          highMs += lastFall - lastRise;
        } else firstRise = p.ms;
        lastRise = p.ms;
      }
    }
    previous = value;
  }
  return {
    min, max, edges, last: previous,
    hz: periods ? periods * 1000 / (lastRise - firstRise) : null,
    duty: periods ? highMs * 100 / (lastRise - firstRise) : null,
  };
}
