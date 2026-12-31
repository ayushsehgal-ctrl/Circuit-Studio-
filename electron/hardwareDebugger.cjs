'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { createInterface } = require('node:readline');

// arduino-cli 1.6's interactive debugger supports GCC and OpenOCD. A positive
// `debug check` alone doesn't guarantee the installed tools or ELF are usable.
function checkDebugTools(config, buildDir) {
  if (config?.toolchain !== 'gcc' || config.server !== 'openocd') {
    throw new Error('This board needs a GCC and OpenOCD debug configuration.');
  }
  const fileExists = (file) => !!file && fs.statSync(file, { throwIfNoEntry: false })?.isFile();
  if (!config.executable || path.relative(buildDir, path.dirname(config.executable)) || !fileExists(config.executable)) {
    throw new Error('The board did not produce its configured debug image.');
  }
  const executable = (file) => fileExists(file) || (process.platform === 'win32' && fileExists(`${file}.exe`));
  if (!config.toolchain_path || !config.toolchain_prefix || !config.server_path ||
      !executable(path.join(config.toolchain_path, `${config.toolchain_prefix}-gdb`)) || !executable(config.server_path)) {
    throw new Error('Missing GDB or OpenOCD. Reinstall the board package in Boards Manager.');
  }
}

// GDB/MI represents records as name="value", tuples and lists. The latter can
// contain repeated names (e.g. stack=[frame={...},frame={...}]).
function miFields(text) {
  const tokens = text.match(/"(?:\\.|[^"\\])*"|[\w.-]+|[{}[\],=]/g) || [];
  let index = 0;
  function fields(end) {
    const list = end === ']';
    const result = list ? [] : Object.create(null);
    while (index < tokens.length && tokens[index] !== end) {
      const key = tokens[index + 1] === '=' ? tokens[index] : null;
      if (key) index += 2;
      const token = tokens[index++];
      let value;
      if (token === '{' || token === '[') value = fields(token === '{' ? '}' : ']');
      else if (token?.startsWith('"')) {
        try { value = JSON.parse(token); } catch { value = token.slice(1, -1); }
      } else value = token;
      if (list) result.push(value);
      else if (key) result[key] = value;
      if (tokens[index] === ',') index++;
    }
    index++;
    return result;
  }
  return fields();
}

const actions = new Map([
  ['continue', '-exec-continue'], ['step', '-exec-step'], ['over', '-exec-next'],
  ['out', '-exec-finish'], ['instruction', '-exec-step-instruction'], ['pause', '-exec-interrupt'],
]);

/** Communicate with the board package's GDB through arduino-cli debug. Only
 * fixed actions and source positions from this exact build cross the IPC API. */
function createHardwareDebugger({ child, id, files, sketchName, onOutput, onEvent, onClose }) {
  const sources = files.map((file, i) => ({
    staged: file.name, display: i === 0 ? sketchName : file.name, lines: file.text.split('\n').length,
  }));
  const pending = new Map();
  const breakpoints = new Map();
  let sequence = 0;
  let ready = false;
  let closed = false;
  let stopping = false;
  let running = false;
  let busy = false;
  let revision = 0;
  let connectionError = '';

  function send(command) {
    return new Promise((resolve, reject) => {
      if (closed || stopping) throw new Error('Debugger disconnected.');
      const token = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(token);
        reject(new Error('No response from the hardware debugger. Check the probe connection.'));
      }, 15000);
      pending.set(token, { resolve, reject, timer });
      child.stdin.write(`${token}${command}\n`);
    });
  }

  async function syncBreakpoints(points) {
    if (!Array.isArray(points) || points.length > 256) throw new Error('Use at most 256 hardware breakpoints.');
    const next = new Set(points.map((point) => {
      const source = sources.find((item) => item.display === point.name);
      if (!source || !Number.isSafeInteger(point.line) || point.line < 1 || point.line > source.lines) {
        throw new Error('Breakpoint outside the current sketch.');
      }
      return `${source.staged}:${point.line}`;
    }));
    for (const [key, number] of breakpoints) {
      if (next.has(key)) continue;
      await send(`-break-delete ${number}`);
      breakpoints.delete(key);
    }
    for (const key of next) {
      if (breakpoints.has(key)) continue;
      const { bkpt } = await send(`-break-insert "${key}"`);
      if (!/^\d+$/.test(bkpt?.number)) throw new Error(`Could not set breakpoint ${key}.`);
      breakpoints.set(key, bkpt.number);
    }
  }

  function frameInfo(frame) {
    const base = path.win32.basename(frame.file || frame.fullname || '');
    const source = sources.find((item) => item.staged.toLowerCase() === base.toLowerCase());
    const line = Number(frame.line) || 0;
    const location = source && Number.isSafeInteger(line) && line > 0 && line <= source.lines
      ? { name: source.display, line } : undefined;
    return { fn: frame.func || 'Unknown', file: source?.display || base, line, pc: frame.addr, location };
  }

  async function paused(reason, frame) {
    running = false;
    const current = ++revision;
    const [stack, locals] = await Promise.all([
      send('-stack-list-frames 0 15').catch(() => ({})),
      send('-stack-list-variables --simple-values').catch(() => ({})),
    ]);
    if (current !== revision || stopping || closed) return;
    const frames = (stack.stack?.length ? stack.stack : frame ? [frame] : []).map(frameInfo);
    return { id, status: 'paused', reason, frames, variables: locals.variables || [] };
  }

  function stop() {
    if (closed || stopping) return;
    stopping = true;
    // Closing input also tells the CLI to reap its GDB process.
    child.stdin.end('-gdb-exit\n');
    setTimeout(() => { if (!closed) child.kill(); }, 2500).unref();
  }

  function finish(error) {
    if (closed) return;
    closed = true;
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error(error || 'Debugger disconnected.'));
    }
    pending.clear();
    if (ready) onEvent({ id, status: 'closed', error });
    onClose();
  }

  function receive(line) {
    if (closed || stopping) return;
    const answer = /^(\d+)\^(\w+),?(.*)$/.exec(line);
    if (answer) {
      const token = Number(answer[1]);
      const request = pending.get(token);
      if (!request) return;
      pending.delete(token);
      clearTimeout(request.timer);
      const result = miFields(answer[3]);
      if (answer[2] === 'error') request.reject(new Error((!ready && connectionError) || result.msg || 'Debugger command failed.'));
      else request.resolve(result);
    } else if (ready && line.startsWith('*running')) {
      running = true;
      revision++;
      onEvent({ id, status: 'running' });
    } else if (ready && line.startsWith('*stopped')) {
      const event = miFields(line.slice(9));
      if (event.reason?.startsWith('exited')) return stop();
      void paused(event.reason || 'pause', event.frame).then((state) => { if (state) onEvent(state); });
    } else if (/^[~@&]"/.test(line)) {
      const output = miFields(`text=${line.slice(1)}`).text;
      if (!ready && /^Error:/i.test(output)) connectionError = output.trim();
      if (output) onOutput(output);
    }
  }

  createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', receive);
  child.stderr.setEncoding('utf8').on('data', (text) => { if (!stopping) onOutput(text); });
  child.stdin.on('error', () => stop());
  child.once('error', (err) => finish(err.message));
  child.once('close', (code) => finish(!stopping && code ? `Debugger exited with code ${code}.` : undefined));

  return {
    id, stop,
    async start() {
      const { value } = await send('-gdb-show mi-async');
      if (value !== 'on') throw new Error('This debugger does not support asynchronous control.');
      // CLI attaches to the already verified image. Halt before setup() so the
      // user can set breakpoints even when the board rebooted after upload.
      await send('-interpreter-exec console "monitor reset halt"');
      const { frame } = await send('-stack-info-frame');
      const initial = await paused('connected', frame);
      if (!initial) throw new Error('Debugger disconnected.');
      ready = true;
      return initial;
    },
    async control(action, points) {
      if (action === 'stop') return stop();
      if (!ready || !actions.has(action) || (action === 'pause') !== running) throw new Error('Debugger action unavailable.');
      if (busy) return;
      busy = true;
      try {
        if (!running) await syncBreakpoints(points);
        await send(actions.get(action));
      } finally {
        busy = false;
      }
    },
  };
}

module.exports = { createHardwareDebugger, checkDebugTools };
