export interface PlotterSample {
  /** Series name -> numeric value */
  values: Record<string, number>;
}

/**
 * Parses a single line of Arduino Serial Plotter output.
 * Supports:
 * - "42.5" -> { ch1: 42.5 }
 * - "10, 20, 30" or "10\t20\t30" -> { ch1: 10, ch2: 20, ch3: 30 }
 * - "sin:12.3,cos:45.6" or "temp:24.1 hum:51.2" -> { sin: 12.3, cos: 45.6 }
 * Returns null if the line contains no valid numeric tokens.
 */
export function parsePlotterLine(rawLine: string): PlotterSample | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;

  const values: Record<string, number> = Object.create(null);
  if (trimmed.startsWith('{')) {
    try {
      for (const [key, value] of Object.entries(JSON.parse(trimmed))) {
        if (key && typeof value === 'number' && Number.isFinite(value)) values[key] = value;
      }
    } catch { return null; }
    return Object.keys(values).length ? { values } : null;
  }
  const tokens = trimmed.replace(/([:=])\s+/g, '$1').split(/[\s,;]+/).filter(Boolean);
  if (tokens.length === 0) return null;

  let channelIdx = 1;
  let found = 0;

  for (const tok of tokens) {
    const colonIdx = tok.search(/[:=]/);
    if (colonIdx > 0 && colonIdx < tok.length - 1) {
      const label = tok.slice(0, colonIdx).trim();
      const numStr = tok.slice(colonIdx + 1).trim();
      const num = numStr === 'HIGH' ? 1 : numStr === 'LOW' ? 0 : Number(numStr);
      if (label && Number.isFinite(num)) {
        values[label] = num;
        found += 1;
        continue;
      }
    }

    const num = Number(tok);
    if (Number.isFinite(num)) {
      values[`ch${channelIdx}`] = num;
      channelIdx += 1;
      found += 1;
    }
  }

  return found > 0 ? { values } : null;
}

/**
 * Parses a multi-line serial log into a bounded array of plotter samples
 * and ordered series keys.
 */
export function parseSerialLogForPlotter(
  log: string,
  maxSamples = 160
): { seriesNames: string[]; samples: PlotterSample[] } {
  // Serial chunks frequently end halfway through a number. Only plot complete
  // lines and derive the legend from the visible time window.
  const lines = log.split(/\r\n|\r|\n/);
  const samples: PlotterSample[] = [];
  const seriesSet = new Set<string>();

  for (let i = lines.length - 2; i >= 0 && samples.length < maxSamples; i--) {
    const parsed = parsePlotterLine(lines[i]);
    if (parsed) samples.push(parsed);
  }
  samples.reverse();
  for (const sample of samples) {
    for (const k of Object.keys(sample.values)) seriesSet.add(k);
  }

  return {
    seriesNames: Array.from(seriesSet),
    samples,
  };
}
