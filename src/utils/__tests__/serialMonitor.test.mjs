import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { createSerialMonitor } from '../../../electron/serialMonitor.cjs';

function loopback() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(),
  });
  const events = { onData: vi.fn(), onClosed: vi.fn() };
  const monitor = createSerialMonitor(() => child);
  monitor.start({ port: 'COM5' }, events);
  return { child, monitor, ...events };
}

describe('serial port ownership', () => {
  it('preserves text across byte boundaries and waits for the monitor to release the upload port', async () => {
    const { child, monitor, onData, onClosed } = loopback();
    const line = '25 °C\r\n';
    await monitor.send(line);
    expect(child.stdin.read().toString()).toBe(line);
    for (const byte of Buffer.from(line)) child.stdout.write(Buffer.of(byte));
    await monitor.stop('COM6');
    expect(child.stdin.writableEnded).toBe(false);
    const released = vi.fn();
    const stopped = monitor.stop('COM5').then(released);
    expect(child.stdin.writableEnded).toBe(true);
    await Promise.resolve();
    expect(released).not.toHaveBeenCalled();
    child.stdout.write('stale');
    child.emit('close', 0);
    await stopped;
    expect(onData.mock.calls.flat().join('')).toBe(line);
    expect(onClosed).toHaveBeenCalledExactlyOnceWith(0);
  });

  it('handles a device disconnect during a write and reports the closure once', async () => {
    const { child, monitor, onClosed, onData } = loopback();
    child.stdin.emit('error', new Error('Broken pipe'));
    expect(await monitor.send('retry')).toEqual({ ok: false });
    child.emit('close', null);
    expect(onClosed).toHaveBeenCalledExactlyOnceWith(1);
    expect(onData).toHaveBeenCalledWith(expect.stringContaining('Broken pipe'));
  });
});
