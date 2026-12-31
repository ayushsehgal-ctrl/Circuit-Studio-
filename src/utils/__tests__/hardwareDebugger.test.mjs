import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createHardwareDebugger } from '../../../electron/hardwareDebugger.cjs';

const main = { name: 'My old sketch.ino', line: 2 };
const other = { name: 'Led.cpp', line: 1 };

function probe() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
  });
  const messages = new EventEmitter();
  const commands = [];
  const session = createHardwareDebugger({
    child, id: 4, sketchName: main.name,
    files: [{ name: 'My_old_sketch.ino', text: '\nloop' }, { name: other.name, text: 'led' }],
    onOutput: (text) => messages.emit('log', text),
    onEvent: (event) => messages.emit('event', event),
    onClose: () => messages.emit('close'),
  });
  child.stdin.setEncoding('utf8').on('data', (line) => commands.push(line.trim()));
  const input = (line) => child.stdout.write(line + '\r\n');
  const reply = async (result) => {
    const token = commands.at(-1).match(/^\d+/)[0];
    input(token + '^' + result);
    await new Promise((done) => setImmediate(done));
  };
  async function connect() {
    const ready = session.start();
    await reply('done,value="on"');
    await reply('done');
    await reply('done,frame={func="setup"}');
    input('5^done,variables=[]');
    input('4^done,stack=[frame={func="setup",file="My_old_sketch.ino",line="2"}]');
    return ready;
  }
  return { child, session, messages, commands, input, reply, connect };
}

describe('hardware debug bridge', () => {
  it('correlates MI responses out of order and maps stopped frames and locals back to tabs', async () => {
    const { session, child, messages, commands, input, reply, connect } = probe();
    expect(await connect()).toMatchObject({ id: 4, status: 'paused', frames: [{ location: main }] });
    const resumed = session.control('continue', [other]);
    expect(commands.at(-1)).toContain('-break-insert "Led.cpp:1"');
    await reply('done,bkpt={number="7",addr="0x2140"}');
    const run = once(messages, 'event');
    input('7^running');
    input('*running,thread-id="all"');
    await resumed;
    expect((await run)[0]).toEqual({ id: 4, status: 'running' });
    const paused = once(messages, 'event');
    input('*stopped,reason="breakpoint-hit",bkptno="7"');
    input(String.raw`9^done,variables=[{name="state",type="bool",value="true"},{name="label",value="\"hi, there\""}]`);
    input(String.raw`8^done,stack=[frame={level="0",func="led",file="C:\\stage\\Led.cpp",line="1"},frame={level="1",func="loop",file="My_old_sketch.ino",line="2"}]`);
    expect((await paused)[0]).toMatchObject({
      reason: 'breakpoint-hit', frames: [{ location: other }, { location: main }],
      variables: [{ name: 'state', value: 'true' }, { name: 'label', value: '"hi, there"' }],
    });
    const step = session.control('step', []);
    expect(commands.at(-1)).toContain('-break-delete 7');
    await reply('done');
    expect(commands.at(-1)).toContain('-exec-step');
    await reply('running');
    await step;
    const closed = once(messages, 'close');
    session.stop();
    expect(commands.at(-1)).toBe('-gdb-exit');
    child.emit('close', 0);
    await closed;
  });

  it('only sends known actions and breakpoints within compiled sources, and rejects pending work on disconnection', async () => {
    const { session, commands, child, connect } = probe();
    await connect();
    const initial = commands.length;
    await expect(session.control('invalid', [])).rejects.toThrow(/unavailable/);
    await expect(session.control('pause', [])).rejects.toThrow(/unavailable/);
    await expect(session.control('over', [{ name: 'Other.ino', line: 1 }])).rejects.toThrow(/outside/);
    await expect(session.control('continue', [{ ...other, line: 2 }])).rejects.toThrow(/outside/);
    expect(commands).toHaveLength(initial);
    const result = session.control('continue', [main]);
    expect(commands.at(-1)).toContain('"My_old_sketch.ino:2"');
    child.emit('close', 1);
    await expect(result).rejects.toThrow(/exited/);
  });
});
