'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { sketchFilesError } = require('../shared/arduinoSketch.mjs');
const { checkFqbn } = require('../shared/arduinoBoard.mjs');
const { avrDebugFlags, readAvrDebugInfo } = require('./avrDebug.cjs');
const { createHardwareDebugger, checkDebugTools } = require('./hardwareDebugger.cjs');
const { createSerialMonitor } = require('./serialMonitor.cjs');
const { boardIndexes } = require('./boardIndexes.cjs');
const { stageLibraryZip } = require('./libraryZip.cjs');
const { readSketchFolder, writeSketchFolder, exportBinaries } = require('./sketchFiles.cjs');

/**
 * Resolves the bundled arduino-cli binary path in both packaged Electron builds
 * (process.resourcesPath/arduino-cli) and local development (resources/arduino-cli).
 */
function resolveArduinoCliPath(app) {
  const exeName = process.platform === 'win32' ? 'arduino-cli.exe' : 'arduino-cli';
  const candidates = [];
  if (app && app.isPackaged && process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'arduino-cli', exeName));
  }
  candidates.push(path.resolve(__dirname, '..', 'resources', 'arduino-cli', exeName));
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

function getArduinoDataDir(app) {
  const base = app ? app.getPath('userData') : path.join(os.tmpdir(), 'circuit-studio');
  const dir = path.join(base, 'arduino-cli');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Parses gcc / arduino-cli compiler error lines into structured diagnostics.
 * Matches patterns like:
 *   C:\...\Sketch.ino:12:5: error: expected ';' before '}' token
 *   Sketch.ino:8:1: warning: unused variable 'x'
 */
function parseCompilerDiagnostics(rawOutput) {
  if (!rawOutput) return [];
  const lines = String(rawOutput).split(/\r?\n/);
  const diagnostics = [];
  const seen = new Set();
  const regex = /^(.*?):(\d+):(\d+):\s*(fatal error|error|warning|note):\s*(.+)$/i;
  const regexNoCol = /^(.*?):(\d+):\s*(fatal error|error|warning|note):\s*(.+)$/i;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    let file = '';
    let line = 1;
    let column = 1;
    let sevRaw = '';
    let message = '';

    const m = regex.exec(trimmed);
    if (m) {
      file = path.win32.basename(m[1].trim());
      line = Math.max(1, Number.parseInt(m[2], 10) || 1);
      column = Math.max(1, Number.parseInt(m[3], 10) || 1);
      sevRaw = m[4].toLowerCase();
      message = m[5].trim();
    } else {
      const m2 = regexNoCol.exec(trimmed);
      if (!m2) continue;
      file = path.win32.basename(m2[1].trim());
      line = Math.max(1, Number.parseInt(m2[2], 10) || 1);
      column = 1;
      sevRaw = m2[3].toLowerCase();
      message = m2[4].trim();
    }

    const severity =
      sevRaw === 'warning' ? 'warning' : sevRaw === 'note' ? 'info' : 'error';
    const key = `${file}:${line}:${column}:${severity}:${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    diagnostics.push({ file, line, column, severity, message });
  }
  return diagnostics;
}

function sanitizeSketchBaseName(name) {
  const raw = String(name || 'Sketch').replace(/\.ino$/i, '');
  const clean = raw.replace(/[^a-zA-Z0-9_]/g, '_').replace(/^_+/, '');
  if (!clean) return 'Sketch';
  return (/^[0-9]/.test(clean) ? `S_${clean}` : clean).slice(0, 48);
}

function createArduinoCliService(app) {
  if (process.type !== 'browser') {
    throw new Error('Arduino CLI is available only in the Electron main process.');
  }
  const monitor = createSerialMonitor(spawnCli);
  let avrInstallPromise = null;
  let activeBuild = null;
  let debuggerSession = null;
  let nextSessionId = 0;
  const indexes = boardIndexes(getArduinoDataDir(app));

  function cliPath() {
    return resolveArduinoCliPath(app);
  }

  function configDir() {
    return getArduinoDataDir(app);
  }

  function spawnCli(args, { localLibrary = false, debugHome } = {}) {
    const bin = cliPath();
    if (!fs.existsSync(bin)) {
      throw new Error(`Bundled arduino-cli binary not found at "${bin}".`);
    }

    const dir = configDir();
    const fullArgs = ['--config-dir', dir, '--no-color', ...indexes.args(), ...args];
    return spawn(bin, fullArgs, {
      windowsHide: true,
      cwd: debugHome,
      env: {
        ...process.env,
        ...(debugHome && { HOME: debugHome }),
        ARDUINO_DIRECTORIES_DATA: path.join(dir, 'data'),
        ARDUINO_DIRECTORIES_DOWNLOADS: path.join(dir, 'staging'),
        ARDUINO_DIRECTORIES_USER: path.join(dir, 'user'),
        // Scope local ZIP support to this single native file-picker operation.
        ARDUINO_LIBRARY_ENABLE_UNSAFE_INSTALL: String(localLibrary),
      },
    });
  }

  function runCli(args, { onOutput, timeoutMs = 300000, localLibrary = false } = {}) {
    return new Promise((resolve, reject) => {
      const child = spawnCli(args, { localLibrary });
      let stdout = '';
      let stderr = '';
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try {
            child.kill();
          } catch {
            // ignore
          }
          reject(new Error(`arduino-cli timed out after ${Math.round(timeoutMs / 1000)}s.`));
        }
      }, timeoutMs);

      child.stdout.setEncoding('utf8').on('data', (text) => {
        stdout += text;
        if (onOutput) onOutput(text);
      });

      child.stderr.setEncoding('utf8').on('data', (text) => {
        stderr += text;
        if (onOutput) onOutput(text);
      });

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          exitCode: code ?? 1,
          stdout,
          stderr,
        });
      });
    });
  }

  async function runCliJson(args, opts = {}) {
    const res = await runCli(['--json', ...args], opts);
    let json = null;
    try {
      json = JSON.parse(res.stdout);
    } catch {
      // Some commands return non-JSON on fatal error
    }
    return { ...res, json };
  }

  async function listInstalledCores() {
    const { json } = await runCliJson(['core', 'list']);
    const platforms = Array.isArray(json?.platforms)
      ? json.platforms
      : Array.isArray(json)
        ? json
        : [];
    return platforms.map((p) => ({
      id: p.id || '',
      installed: p.installed_version || p.installed || '',
      latest: p.latest_version || p.latest || '',
      name:
        (p.releases && p.latest_version && p.releases[p.latest_version]?.name) ||
        p.name ||
        p.id ||
        '',
    }));
  }

  async function isCoreInstalled(coreId) {
    try {
      const cores = await listInstalledCores();
      return cores.some((c) => c.id === coreId && Boolean(c.installed));
    } catch {
      return false;
    }
  }

  async function ensureCoreInstalled(coreId, onProgress) {
    if (await isCoreInstalled(coreId)) {
      return { ok: true, alreadyInstalled: true, log: '' };
    }
    if (coreId === 'arduino:avr' && avrInstallPromise) {
      return avrInstallPromise;
    }

    const runInstall = async () => {
      let log = '';
      const emit = (msg) => {
        log += msg;
        if (onProgress) onProgress(msg);
      };

      emit(`First-time setup: updating board index for ${coreId}...\n`);
      const upd = await runCli(['core', 'update-index'], {
        onOutput: (t) => emit(t),
        timeoutMs: 180000,
      });
      if (upd.exitCode !== 0) {
        return {
          ok: false,
          alreadyInstalled: false,
          log,
          error: upd.stderr || upd.stdout || 'Failed to update Arduino core index.',
        };
      }

      emit(`Installing ${coreId} toolchain and libraries...\n`);
      const inst = await runCli(['core', 'install', coreId], {
        onOutput: (t) => emit(t),
        timeoutMs: 360000,
      });
      if (inst.exitCode !== 0) {
        return {
          ok: false,
          alreadyInstalled: false,
          log,
          error: inst.stderr || inst.stdout || `Failed to install ${coreId}.`,
        };
      }
      emit(`${coreId} installed successfully.\n`);
      return { ok: true, alreadyInstalled: false, log };
    };

    if (coreId === 'arduino:avr') {
      avrInstallPromise = runInstall().finally(() => {
        avrInstallPromise = null;
      });
      return avrInstallPromise;
    }
    return runInstall();
  }

  async function getStatus() {
    const bin = cliPath();
    const exists = fs.existsSync(bin);
    let version = '';
    if (exists) {
      try {
        const res = await runCli(['version'], { timeoutMs: 10000 });
        version = res.stdout.trim();
      } catch {
        // ignore
      }
    }
    const avrInstalled = exists ? await isCoreInstalled('arduino:avr') : false;
    return {
      available: exists,
      version,
      avrInstalled,
    };
  }

  async function listPorts() {
    const { json } = await runCliJson(['board', 'list'], { timeoutMs: 20000 });
    const detected = Array.isArray(json?.detected_ports) ? json.detected_ports : [];
    return detected.map((entry) => {
      const port = entry.port || {};
      const matching = Array.isArray(entry.matching_boards)
        ? entry.matching_boards[0]
        : null;
      return {
        address: port.address || '',
        label: port.label || port.address || '',
        protocol: port.protocol || 'serial',
        protocolLabel: port.protocol_label || '',
        boardName: matching?.name || '',
        fqbn: matching?.fqbn || '',
      };
    }).filter((p) => p.address);
  }

  async function listBoards() {
    const { json } = await runCliJson(['board', 'listall'], { timeoutMs: 20000 });
    const rawBoards = Array.isArray(json?.boards) ? json.boards : [];
    const mapped = rawBoards
      .filter((b) => b && b.fqbn && b.name)
      .map((b) => ({ name: b.name, fqbn: b.fqbn }));

    if (mapped.length === 0) {
      return [
        { name: 'Arduino Uno', fqbn: 'arduino:avr:uno' },
        { name: 'Arduino Nano', fqbn: 'arduino:avr:nano' },
        { name: 'Arduino Mega or Mega 2560', fqbn: 'arduino:avr:mega' },
        { name: 'Arduino Leonardo', fqbn: 'arduino:avr:leonardo' },
      ];
    }
    return mapped;
  }

  async function boardDetails(fqbn) {
    checkFqbn(fqbn);
    const { json, stderr, exitCode } = await runCliJson(
      ['board', 'details', '--fqbn', fqbn, '--list-programmers'], { timeoutMs: 20000 }
    );
    if (exitCode || !json?.fqbn) {
      throw new Error(json?.error || stderr || 'Install this board package in Boards Manager to see its settings.');
    }
    return {
      name: json.name,
      version: json.version,
      options: (json.config_options ?? []).map((item) => ({
        key: item.option,
        label: item.option_label || item.option,
        values: item.values.map((v) => ({ id: v.value, label: v.value_label || v.value })),
        defaultValue: (item.values.find((v) => v.selected) ?? item.values[0])?.value,
      })),
      programmers: (json.programmers ?? []).map(({ id, name }) => ({ id, name })),
    };
  }

  async function checkProgrammer(fqbn, programmer) {
    if (!programmer || typeof programmer !== 'string') throw new Error('Select a programmer in Board tools.');
    const details = await boardDetails(fqbn);
    if (!details.programmers.some(({ id }) => id === programmer)) {
      throw new Error(`This programmer is unavailable for ${details.name}. Refresh the board list.`);
    }
  }

  function deviceArgs({ port, programmer }) {
    return [...(port ? ['--port', port] : []), ...(programmer ? ['--programmer', programmer] : [])];
  }

  async function debugCheck({ fqbn, port = '', programmer }) {
    checkFqbn(fqbn);
    if (typeof port !== 'string') throw new Error('Invalid debugger port.');
    if (programmer) await checkProgrammer(fqbn, programmer);
    const { json, stderr, exitCode } = await runCliJson([
      'debug', 'check', '--fqbn', fqbn, ...deviceArgs({ port, programmer }),
    ], { timeoutMs: 20000 });
    if (exitCode || typeof json?.debugging_supported !== 'boolean') {
      throw new Error(json?.error || stderr || 'Unable to check hardware debugger support.');
    }
    return json.debugging_supported;
  }

  async function debugControl(id, action, points) {
    if (!debuggerSession || debuggerSession.id !== id) {
      if (action === 'stop') return;
      throw new Error('This debugger session has ended.');
    }
    return debuggerSession.control(action, points);
  }

  // An IDE can close while core installation or compilation is in progress.
  // Discard later output and never begin a pending upload after that point.
  // Let an in-progress flash finish rather than interrupting a device write.
  function cancelBuild() {
    activeBuild?.abort();
  }

  async function withBuild(onProgress, run) {
    if (debuggerSession) throw new Error('Stop hardware debugging before building another sketch.');
    cancelBuild();
    const build = new AbortController();
    activeBuild = build;
    try {
      return await run((chunk) => {
        if (!build.signal.aborted) onProgress?.(chunk);
      }, build.signal);
    } catch (err) {
      if (!build.signal.aborted) throw err;
      return { ok: false, hex: null, stdout: '', stderr: '', diagnostics: [], summary: 'Build cancelled.' };
    } finally {
      if (activeBuild === build) activeBuild = null;
    }
  }

  function buildSketch(args, onProgress, destination = {}) {
    return withBuild(onProgress, (emit, signal) => stageAndBuild(args, emit, destination, signal));
  }

  async function stageAndBuild(
    { code, sketchName = 'Sketch.ino', sketchFiles = [], fqbn = 'arduino:avr:uno', warnings = 'none', verbose },
    onProgress,
    { device, chooseExportFolder, debugSimulator, onDebugEvent },
    signal
  ) {
    if (!Array.isArray(sketchFiles)) throw new Error('Invalid sketch files.');
    if (!['none', 'default', 'more', 'all'].includes(warnings)) throw new Error('Invalid compiler warning level.');
    const verbosity = verbose === true ? ['--verbose'] : [];
    const files = [{ name: sketchName, text: code }, ...sketchFiles];
    // Single-file projects historically allowed spaces and other display-only characters.
    if (files.length === 1 && typeof sketchName === 'string' && !/[\\/]/.test(sketchName)
        && sketchFilesError([{ name: sketchName, text: '' }])) {
      files[0].name = `${sanitizeSketchBaseName(sketchName)}.ino`;
    }
    const error = sketchFilesError(files);
    if (error) throw new Error(error);
    checkFqbn(fqbn);
    if (debugSimulator && fqbn !== 'arduino:avr:uno') throw new Error('Select Arduino Uno to debug in the simulator.');
    if (onDebugEvent) {
      if (!await debugCheck({ fqbn, ...device })) {
        throw new Error('Hardware debugging is unavailable for this board and programmer.');
      }
      signal.throwIfAborted();
    } else if (device?.programmer) {
      await checkProgrammer(fqbn, device.programmer);
      signal.throwIfAborted();
    }
    const coreId = fqbn.split(':', 2).join(':');
    const coreRes = await ensureCoreInstalled(coreId, onProgress);
    signal.throwIfAborted();
    if (!coreRes.ok) {
      return {
        ok: false,
        hex: null,
        stdout: coreRes.log,
        stderr: coreRes.error || `Failed to install ${coreId}.`,
        diagnostics: [],
        summary: `Core setup failed (${coreId}).`,
      };
    }

    // macOS exposes /var as a symlink to /private/var. Use the physical path
    // consistently for the CLI, ELF source locations and debugger images.
    const tempDir = process.platform === 'darwin' ? await fs.promises.realpath(os.tmpdir()) : os.tmpdir();
    const tempRoot = await fs.promises.mkdtemp(path.join(tempDir, 'cs-ino-'));
    const buildDir = path.join(tempRoot, '.build');
    const cleanUp = () => fs.promises.rm(tempRoot, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    let attached = false;

    try {
      const sketchDir = await writeSketchFolder(tempRoot, files);
      await fs.promises.mkdir(buildDir);

      signal.throwIfAborted();
      onProgress(`Compiling ${sketchName} for ${fqbn}...\n`);

      const res = await runCli(
        ['compile', '--fqbn', fqbn, '--warnings', warnings, ...verbosity,
          ...(debugSimulator ? avrDebugFlags : onDebugEvent ? ['--optimize-for-debug'] : []), '--output-dir', buildDir, sketchDir],
        {
          onOutput: onProgress,
          timeoutMs: 180000,
        }
      );

      signal.throwIfAborted();
      const combined = `${res.stdout}\n${res.stderr}`.trim();
      const diagnostics = parseCompilerDiagnostics(combined);
      for (const diagnostic of diagnostics) {
        if (diagnostic.file === files[0].name || diagnostic.file === `${files[0].name}.cpp`) {
          diagnostic.file = sketchName;
        }
      }

      if (res.exitCode !== 0) {
        return {
          ok: false,
          hex: null,
          stdout: res.stdout,
          stderr: res.stderr,
          diagnostics,
          summary:
            diagnostics.length > 0
              ? `Compilation failed with ${diagnostics.filter((d) => d.severity === 'error').length || diagnostics.length} error(s).`
              : 'Compilation failed.',
        };
      }

      if (chooseExportFolder) {
        const parent = await chooseExportFolder();
        signal.throwIfAborted();
        let summary = 'Binary export cancelled.';
        if (parent) {
          const { folder, count } = await exportBinaries(buildDir, parent, files[0].name);
          summary = `Exported ${count} firmware file(s) to “${folder}”.`;
        }
        onProgress(`${summary}\n`);
        return { ok: true, hex: null, stdout: res.stdout, stderr: res.stderr, diagnostics, summary };
      }

      // Locate generated .hex (prefer standard .ino.hex over .with_bootloader.hex)
      let hex = null;
      const outFiles = await fs.promises.readdir(buildDir);
      const primaryHex =
        outFiles.find((f) => f.endsWith('.ino.hex')) ||
        outFiles.find((f) => f.endsWith('.hex') && !f.includes('bootloader')) ||
        outFiles.find((f) => f.endsWith('.hex'));

      if (primaryHex) {
        hex = await fs.promises.readFile(path.join(buildDir, primaryHex), 'utf8');
      }

      signal.throwIfAborted();
      if (debugSimulator) {
        if (!hex) throw new Error('The Uno build did not produce Intel HEX.');
        const { json } = await runCliJson(['board', 'details', '--fqbn', fqbn]);
        signal.throwIfAborted();
        const debug = await readAvrDebugInfo(configDir(), json, buildDir, sketchDir, files, sketchName);
        signal.throwIfAborted();
        return { ok: true, hex, stdout: res.stdout, stderr: res.stderr, diagnostics, debug,
          summary: `Debug build ready for ${sketchName}.` };
      }
      if (device) {
        const targetArgs = ['--fqbn', fqbn, ...deviceArgs(device)];
        const inputArgs = ['--input-dir', buildDir, sketchDir];
        // Check that this core can actually launch the debugger before writing the board.
        if (onDebugEvent) {
          const info = await runCliJson(['debug', '--info', ...targetArgs, ...inputArgs], { timeoutMs: 20000 });
          if (info.exitCode) throw new Error(info.json?.error || info.stderr || 'Unable to read debug configuration.');
          checkDebugTools(info.json, buildDir);
          // GDB must enter async mode *before* the CLI attaches to the probe.
          // Give only this child a private home with a fixed startup script.
          await fs.promises.writeFile(path.join(tempRoot, '.gdbinit'), 'set mi-async on\nset confirm off\n', { flag: 'wx' });
          signal.throwIfAborted();
        }
        await monitor.stop(device.port);
        signal.throwIfAborted();
        const target = device.programmer ? `${device.port || 'USB'} via ${device.programmer}` : device.port;
        onProgress(`Uploading ${sketchName} to ${target}...\n`);
        const upload = await runCli(
          ['upload', ...targetArgs, '--verify', ...verbosity, ...inputArgs],
          { onOutput: onProgress, timeoutMs: 120000 }
        );
        const ok = upload.exitCode === 0;
        if (ok && onDebugEvent) {
          signal.throwIfAborted();
          onProgress(`Upload verified. Connecting debugger to ${target}...\n`);
          const session = createHardwareDebugger({
            child: spawnCli(['debug', ...targetArgs, '--interpreter', 'mi2', ...inputArgs], { debugHome: tempRoot }),
            id: ++nextSessionId, files, sketchName, onOutput: onProgress, onEvent: onDebugEvent,
            onClose: () => {
              if (debuggerSession === session) debuggerSession = null;
              void cleanUp();
            },
          });
          debuggerSession = session;
          // GDB needs the original staged sources and ELF until the child exits.
          attached = true;
          signal.addEventListener('abort', session.stop, { once: true });
          try {
            const hardwareDebug = await session.start();
            signal.throwIfAborted();
            return { ok, hex: null, stdout: res.stdout, stderr: res.stderr, diagnostics, hardwareDebug,
              summary: `Hardware debugger connected to ${target}.` };
          } catch (error) {
            session.stop();
            throw new Error(`Upload verified, but the debugger could not connect: ${error.message}`);
          } finally {
            signal.removeEventListener('abort', session.stop);
          }
        }
        return {
          ok,
          hex,
          stdout: `${res.stdout}\n${upload.stdout}`.trim(),
          stderr: `${res.stderr}\n${upload.stderr}`.trim(),
          diagnostics,
          summary: ok ? `Uploaded ${sketchName} to ${target}.` : `Upload to ${target} failed.`,
        };
      }

      return {
        ok: true,
        hex,
        stdout: res.stdout,
        stderr: res.stderr,
        diagnostics,
        summary: hex
          ? `Compiled ${sketchName} successfully.`
          : `Compiled ${sketchName} (no .hex artifact generated for ${fqbn}).`,
      };
    } finally {
      if (!attached) await cleanUp();
    }
  }

  // Only the explicit upload IPC handler can supply a device to the build step.
  function compileSketch(args, onProgress) {
    return buildSketch(args, onProgress);
  }

  function exportSketch(args, onProgress, chooseExportFolder) {
    return buildSketch(args, onProgress, { chooseExportFolder });
  }

  async function uploadSketch(args, onProgress, onDebugEvent) {
    const port = typeof args.port === 'string' ? args.port.trim() : '';
    if (!port && !(args.programmer && args.directUsb === true)) {
      return {
        ok: false,
        hex: null,
        stdout: '',
        stderr: 'Select a serial port before uploading.',
        diagnostics: [],
        summary: 'No serial port selected.',
      };
    }

    return buildSketch(args, onProgress, {
      device: { port, programmer: args.programmer },
      onDebugEvent: args.debug === true ? (onDebugEvent ?? (() => {})) : undefined,
    });
  }

  function burnBootloader({ fqbn, port, programmer, directUsb, verbose }, onProgress) {
    return withBuild(onProgress, async (emit, signal) => {
      if (typeof port !== 'string' || (!port.trim() && directUsb !== true)) throw new Error('No serial port selected.');
      await checkProgrammer(fqbn, programmer);
      signal.throwIfAborted();
      await monitor.stop(port.trim());
      signal.throwIfAborted();
      emit(`Burning bootloader for ${fqbn} via ${programmer}...\n`);
      const res = await runCli([
        'burn-bootloader', '--fqbn', fqbn, ...deviceArgs({ port: port.trim(), programmer }),
        '--verify', ...(verbose === true ? ['--verbose'] : []),
      ], { onOutput: emit, timeoutMs: 120000 });
      return { ok: res.exitCode === 0, output: `${res.stdout}\n${res.stderr}`.trim() };
    });
  }

  function startSerialMonitor(args, callbacks) {
    if (debuggerSession) throw new Error('Stop hardware debugging before opening Serial Monitor.');
    if (activeBuild) throw new Error('Wait for the build to finish before opening Serial Monitor.');
    return monitor.start(args, callbacks);
  }

  async function updateIndex(kind, onProgress) {
    const res = await runCli([kind, 'update-index'], { onOutput: onProgress, timeoutMs: 180000 });
    return { ok: res.exitCode === 0, output: `${res.stdout}\n${res.stderr}`.trim() };
  }

  async function libList() {
    const { json } = await runCliJson(['lib', 'list'], { timeoutMs: 30000 });
    const installed = Array.isArray(json?.installed_libraries)
      ? json.installed_libraries
      : [];
    return installed.map((entry) => {
      const lib = entry.library || entry;
      return {
        name: lib.name || '',
        version: lib.version || '',
        author: lib.author || '',
        sentence: lib.sentence || '',
        installed: true,
      };
    }).filter((l) => l.name);
  }

  async function installedExamples(fqbn) {
    checkFqbn(fqbn);
    const { json, stderr, exitCode } = await runCliJson(['lib', 'examples', '--fqbn', fqbn], { timeoutMs: 30000 });
    if (exitCode || !json) throw new Error(json?.error || stderr || 'Unable to list installed library examples.');
    const entries = new Map();
    for (const { library, examples } of json.examples ?? []) {
      if (!library?.install_dir || !library.name) continue;
      const base = path.join(library.install_dir, 'examples');
      for (const folder of examples ?? []) {
        const name = path.relative(base, folder).split(path.sep).join('/');
        if (!name || name.startsWith('..') || path.isAbsolute(name)) continue;
        const id = `${library.name}/${name}`;
        entries.set(id, { id, name, library: library.name, folder });
      }
    }
    return entries;
  }

  async function libExamples(fqbn) {
    const entries = await installedExamples(fqbn);
    return Array.from(entries.values(), ({ id, name, library }) => ({ id, name, library }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async function openLibraryExample(fqbn, id) {
    // Resolve an opaque choice against a fresh CLI list, never a renderer-supplied path.
    const example = (await installedExamples(fqbn)).get(id);
    if (!example) throw new Error('This example is no longer installed. Reopen the examples list.');
    const folder = await fs.promises.realpath(example.folder);
    const root = await fs.promises.realpath(configDir());
    const roots = [path.join(root, 'data', 'packages'), path.join(root, 'user', 'libraries')];
    if (!roots.some((dir) => folder.startsWith(dir + path.sep))) {
      throw new Error('This example is outside the Arduino library folders.');
    }
    return readSketchFolder(folder);
  }

  async function libSearch(query) {
    const args = ['lib', 'search'];
    if (query && String(query).trim()) {
      args.push('--', String(query).trim());
    }
    const { json, stderr } = await runCliJson(args, { timeoutMs: 60000 });
    const libs = Array.isArray(json?.libraries) ? json.libraries : [];
    const installedList = await libList().catch(() => []);
    const installedMap = new Map(installedList.map((l) => [l.name, l.version]));

    return {
      libraries: libs.slice(0, 60).map((lib) => ({
        name: lib.name || '',
        version: lib.latest?.version || '',
        installedVersion: installedMap.get(lib.name) || '',
        author: lib.latest?.author || '',
        sentence: lib.latest?.sentence || '',
        installed: installedMap.has(lib.name),
      })),
      error: json?.error || (libs.length === 0 && stderr ? stderr.trim() : ''),
    };
  }

  async function libInstall(name, onProgress) {
    const res = await runCli(['lib', 'install', '--', String(name)], {
      onOutput: onProgress,
      timeoutMs: 180000,
    });
    return {
      ok: res.exitCode === 0,
      output: `${res.stdout}\n${res.stderr}`.trim(),
    };
  }

  async function libInstallZip(source, onProgress) {
    const temp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cs-lib-'));
    try {
      const staged = path.join(temp, 'library.zip');
      await stageLibraryZip(source, staged);
      const result = await runCli(['lib', 'install', '--zip-path', '--no-overwrite', staged], {
        onOutput: onProgress, timeoutMs: 180000, localLibrary: true,
      });
      return { ok: result.exitCode === 0, output: `${result.stdout}\n${result.stderr}`.trim() };
    } finally {
      await fs.promises.rm(temp, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function libUninstall(name, onProgress) {
    const res = await runCli(['lib', 'uninstall', '--', String(name)], {
      onOutput: onProgress,
      timeoutMs: 60000,
    });
    return {
      ok: res.exitCode === 0,
      output: `${res.stdout}\n${res.stderr}`.trim(),
    };
  }

  async function coreSearch(query) {
    const args = ['core', 'search'];
    if (query && String(query).trim()) {
      args.push('--', String(query).trim());
    }
    const { json, stderr } = await runCliJson(args, { timeoutMs: 60000 });
    const platforms = Array.isArray(json?.platforms)
      ? json.platforms
      : Array.isArray(json)
        ? json
        : [];
    const installed = await listInstalledCores().catch(() => []);
    const installedMap = new Map(installed.map((c) => [c.id, c.installed]));

    return {
      cores: platforms.slice(0, 60).map((p) => {
        const latest = p.latest_version || p.latest || '';
        const name =
          (p.releases && latest && p.releases[latest]?.name) || p.name || p.id || '';
        return {
          id: p.id || '',
          name,
          latestVersion: latest,
          installedVersion: installedMap.get(p.id) || '',
          installed: Boolean(installedMap.get(p.id)),
        };
      }),
      error: json?.error || (platforms.length === 0 && stderr ? stderr.trim() : ''),
    };
  }

  async function coreInstall(id, onProgress) {
    await runCli(['core', 'update-index'], { onOutput: onProgress, timeoutMs: 180000 }).catch(
      () => {}
    );
    const res = await runCli(['core', 'install', '--', String(id)], {
      onOutput: onProgress,
      timeoutMs: 360000,
    });
    return {
      ok: res.exitCode === 0,
      output: `${res.stdout}\n${res.stderr}`.trim(),
    };
  }

  async function coreUninstall(id, onProgress) {
    const res = await runCli(['core', 'uninstall', '--', String(id)], {
      onOutput: onProgress,
      timeoutMs: 120000,
    });
    return {
      ok: res.exitCode === 0,
      output: `${res.stdout}\n${res.stderr}`.trim(),
    };
  }

  return {
    getStatus,
    ensureCoreInstalled,
    listInstalledCores,
    listPorts,
    listBoards,
    boardDetails,
    debugCheck,
    debugControl,
    stopDebugger: () => debuggerSession?.stop(),
    compileSketch,
    debugSimulator: (args, onProgress) => buildSketch(args, onProgress, { debugSimulator: true }),
    exportSketch,
    uploadSketch,
    burnBootloader,
    cancelBuild,
    startSerialMonitor,
    sendSerialMonitor: monitor.send,
    stopSerialMonitor: monitor.stop,
    getBoardUrls: indexes.list,
    setBoardUrls: indexes.save,
    coreUpdateIndex: (onProgress) => updateIndex('core', onProgress),
    libUpdateIndex: (onProgress) => updateIndex('lib', onProgress),
    libList,
    libExamples,
    openLibraryExample,
    libSearch,
    libInstall,
    libInstallZip,
    libUninstall,
    coreSearch,
    coreInstall,
    coreUninstall,
    parseCompilerDiagnostics,
  };
}

module.exports = {
  createArduinoCliService,
  parseCompilerDiagnostics,
  sanitizeSketchBaseName,
};
