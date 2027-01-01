import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { createSerialMonitor } from '../../../electron/serialMonitor.cjs';
import { emptyReadings, receiveReadings } from '../boardReadings';

function loopback(port = 'COM5') {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(),
  });
  const events = { onData: vi.fn(), onClosed: vi.fn() };
  const spawnCli = vi.fn(() => child);
  const monitor = createSerialMonitor(spawnCli);
  monitor.start({ port }, events);
  return { child, monitor, spawnCli, ...events };
}

describe('serial port ownership', () => {
  it('forwards a Mac callout path intact and releases only that device for upload', async () => {
    const port = '/dev/cu.usbmodem2101';
    const { child, monitor, spawnCli } = loopback(port);
    expect(spawnCli).toHaveBeenCalledWith(expect.arrayContaining(['-p', port]));
    await monitor.stop('/dev/tty.usbmodem2101');
    expect(child.stdin.writableEnded).toBe(false);
    const closed = monitor.stop(port);
    expect(child.stdin.writableEnded).toBe(true);
    child.emit('close', 0);
    await closed;
  });

  it('decodes complete live samples across hardware chunks without changing a held reading', () => {
    const { child, onData } = loopback();
    let view = emptyReadings();
    onData.mockImplementation((chunk) => { view = receiveReadings(view, chunk, 1000); });
    child.stdout.write('A0: 51');
    expect(view.channels.size).toBe(0);
    child.stdout.write('2,D2=HIGH\r');
    const held = view;
    child.stdout.write('\n{"A0":511,"volts":2.51,"status":"ok"}\nD2:LOW\r\n');
    expect(held.channels.get('A0').samples).toEqual([512]);
    expect(view.channels.get('A0').samples).toEqual([512, 511]);
    expect(view.channels.get('D2').samples).toEqual([1, 0]);
    expect(view.channels.get('volts')).toEqual({ time: 1000, samples: [2.51] });
    expect(view.channels.has('status')).toBe(false);
    child.stdout.write('0'.repeat(4100));
    child.stdout.write('990\n12,14\n');
    expect(view.channels.get('ch1').samples).toEqual([12]);
    child.stdout.write('A0:42\n'.repeat(100));
    expect(view.channels.get('A0').samples).toHaveLength(80);
  });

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
