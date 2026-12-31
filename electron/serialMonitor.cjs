'use strict';

const { checkFqbn } = require('../shared/arduinoBoard.mjs');

/** One CLI monitor owns the port until it has actually exited. Closing stdin
 * lets the CLI release its serial helper before the uploader acquires the port. */
function createSerialMonitor(spawnCli) {
  let active;

  function start({ port, baud = 9600, fqbn }, { onData, onClosed }) {
    if (active) throw new Error('Disconnect the current Serial Monitor before reconnecting.');
    if (typeof port !== 'string' || !port.trim()) throw new Error('Select a serial port to open Serial Monitor.');
    if (!Number.isSafeInteger(baud) || baud <= 0) throw new Error('Select a valid baud rate.');
    if (fqbn) checkFqbn(fqbn);

    const child = spawnCli(['monitor', '-p', port, '-c', `baudrate=${baud}`, '-q', ...(fqbn ? ['-b', fqbn] : [])]);
    const session = { child, port, stopping: false, failed: false };
    active = session;
    const output = (text) => {
      if (active === session && !session.stopping) onData(text);
    };
    const error = (err) => {
      if (active !== session || session.stopping || session.failed) return;
      session.failed = true;
      output(`\n[Serial Monitor error: ${err.message}]\n`);
      child.kill();
    };
    // Serial reads can split a UTF-8 character across several chunks.
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', output).on('error', error);
    }
    child.stdin.on('error', error);
    child.on('error', error);
    session.closed = new Promise((resolve) => {
      child.once('close', (code) => {
        clearTimeout(session.timer);
        active = undefined;
        resolve();
        onClosed(session.stopping ? 0 : session.failed ? 1 : code ?? 1);
      });
    });
    return { ok: true, port, baud };
  }

  async function stop(port) {
    const session = active;
    if (session && (port === undefined || port === session.port)) {
      if (!session.stopping) {
        session.stopping = true;
        session.timer = setTimeout(() => session.child.kill(), 1500).unref();
        session.child.stdin.end();
      }
      await session.closed;
    }
    return { ok: true };
  }

  function send(text) {
    const session = active;
    if (!session || session.stopping || session.failed || !session.child.stdin.writable) return { ok: false };
    return new Promise((resolve) => {
      session.child.stdin.write(String(text), (err) => resolve({ ok: !err }));
    });
  }

  return { start, stop, send };
}

module.exports = { createSerialMonitor };
