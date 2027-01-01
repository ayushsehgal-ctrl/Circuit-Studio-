import { parsePlotterLine } from './serialPlotter';

export interface BoardReading {
  time: number;
  samples: number[];
}

export interface BoardReadings {
  channels: Map<string, BoardReading>;
  // null discards the rest of an oversized line, including partial numbers.
  pending: string | null;
}

export function emptyReadings(): BoardReadings {
  return { channels: new Map(), pending: '' };
}

/** Hardware chunks can split a label, a number or even CRLF. Only complete
 * lines can update a reading. Retain 80 points for each of 32 recent labels. */
export function receiveReadings(previous: BoardReadings, chunk: string, time: number): BoardReadings {
  const lines = chunk.split(/\r\n|\r|\n/);
  let pending = previous.pending;
  const channels = new Map(previous.channels);
  for (let i = 0; i < lines.length; i++) {
    if (pending !== null) pending = pending.length + lines[i].length > 4096 ? null : pending + lines[i];
    if (i === lines.length - 1) break;
    const sample = pending && !pending.startsWith('[') ? parsePlotterLine(pending) : null;
    pending = '';
    if (!sample) continue;
    for (const [name, value] of Object.entries(sample.values)) {
      if (name.length > 64) continue;
      const last = channels.get(name);
      if (!last && channels.size >= 32) {
        let oldest = name, age = -1;
        for (const [key, reading] of channels) {
          if (time - reading.time > age) { oldest = key; age = time - reading.time; }
        }
        channels.delete(oldest);
      }
      channels.set(name, { time, samples: [...(last?.samples.slice(-79) ?? []), value] });
    }
  }
  return { channels, pending };
}
