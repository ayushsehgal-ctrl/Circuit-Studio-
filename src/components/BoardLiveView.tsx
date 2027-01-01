import { useEffect, useState } from 'react';
import type { BoardReadings } from '../utils/boardReadings';

function reading(value: number) {
  return Number(value.toPrecision(7)).toString();
}

export function BoardLiveView({ readings, connected, desktop, port }: {
  readings: BoardReadings;
  connected: boolean;
  desktop: boolean;
  port: string;
}) {
  const [held, setHeld] = useState<BoardReadings>();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!connected || held) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [connected, held]);

  if (!readings.channels.size) {
    return <div className="ide-plotter-empty">
      {!desktop ? 'Open the desktop app to connect a real board.' : !connected ? 'Select the board port and baud rate, then click Connect.' : 'Waiting for readings…'}
      {' '}Print one line per sample, e.g. <code>A0:512,D2:HIGH</code>. Try the Board Readings example at 9600 baud.
    </div>;
  }
  const channels = (held ?? readings).channels;
  return <section className="board-readings" aria-label="Live board readings">
    <header>
      <strong role="status">{port} · {!connected ? 'Disconnected · last readings' : held ? 'Held' : 'Connected'}</strong>
      <span>Range over last 80 samples</span>
      <button className="btn tiny secondary" onClick={() => setHeld(held ? undefined : readings)} disabled={!connected && !held}>
        {held ? 'Release' : 'Hold readings'}
      </button>
    </header>
    <div className="board-channels">
      {Array.from(channels, ([name, { time, samples }]) => {
        const min = Math.min(...samples), max = Math.max(...samples);
        const points = samples.map((v, i) => `${i},${min === max ? 12 : 23 - 22 * (v - min) / (max - min)}`).join(' ');
        const stale = connected && !held && now - time >= 3000;
        return <div key={name} className="board-channel">
          <strong>{name}</strong>
          <b>{reading(samples.at(-1)!)}</b>
          <small>{stale ? `No update for ${Math.floor((now - time) / 1000)} s` : `${reading(min)} to ${reading(max)}`}</small>
          <svg viewBox={`0 0 ${Math.max(1, samples.length - 1)} 24`} preserveAspectRatio="none" aria-hidden="true">
            <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
          </svg>
        </div>;
      })}
    </div>
  </section>;
}
