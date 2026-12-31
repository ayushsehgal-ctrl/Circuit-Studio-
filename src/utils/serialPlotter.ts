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

  const tokens = trimmed.split(/[\s,;]+/).filter(Boolean);
  if (tokens.length === 0) return null;

  const values: Record<string, number> = {};
  let channelIdx = 1;
  let found = 0;

  for (const tok of tokens) {
    const colonIdx = tok.indexOf(':');
    if (colonIdx > 0 && colonIdx < tok.length - 1) {
      const label = tok.slice(0, colonIdx).trim();
      const numStr = tok.slice(colonIdx + 1).trim();
      const num = Number(numStr);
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
  const lines = log.split(/\r?\n/);
  const samples: PlotterSample[] = [];
  const seriesSet = new Set<string>();

  for (const line of lines) {
    const parsed = parsePlotterLine(line);
    if (!parsed) continue;
    for (const k of Object.keys(parsed.values)) {
      seriesSet.add(k);
    }
    samples.push(parsed);
  }

  const bounded =
    samples.length > maxSamples ? samples.slice(samples.length - maxSamples) : samples;

  return {
    seriesNames: Array.from(seriesSet),
    samples: bounded,
  };
}
