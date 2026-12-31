'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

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
      file = path.basename(m[1].trim());
      line = Math.max(1, Number.parseInt(m[2], 10) || 1);
      column = Math.max(1, Number.parseInt(m[3], 10) || 1);
      sevRaw = m[4].toLowerCase();
      message = m[5].trim();
    } else {
      const m2 = regexNoCol.exec(trimmed);
      if (!m2) continue;
      file = path.basename(m2[1].trim());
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
  return /^[0-9]/.test(clean) ? `S_${clean}` : clean.slice(0, 48);
}

function createArduinoCliService(app) {
  let monitorProc = null;
  let monitorPort = null;
  let avrInstallPromise = null;

  function cliPath() {
    return resolveArduinoCliPath(app);
  }

  function configDir() {
    return getArduinoDataDir(app);
  }

  function runCli(args, { onOutput, timeoutMs = 300000 } = {}) {
    const bin = cliPath();
    if (!fs.existsSync(bin)) {
      return Promise.reject(
        new Error(`Bundled arduino-cli binary not found at "${bin}".`)
      );
    }

    const dir = configDir();
    const fullArgs = ['--config-dir', dir, '--no-color', ...args];

    return new Promise((resolve, reject) => {
      const child = spawn(bin, fullArgs, {
        windowsHide: true,
        env: {
          ...process.env,
          ARDUINO_DIRECTORIES_DATA: path.join(dir, 'data'),
          ARDUINO_DIRECTORIES_DOWNLOADS: path.join(dir, 'staging'),
          ARDUINO_DIRECTORIES_USER: path.join(dir, 'user'),
        },
      });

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

      child.stdout.on('data', (chunk) => {
        const text = chunk.toString('utf8');
        stdout += text;
        if (onOutput) onOutput(text);
      });

      child.stderr.on('data', (chunk) => {
        const text = chunk.toString('utf8');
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
    const res = await runCli([...args, '--json'], opts);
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

      emit(`Installing ${coreId} core (AVR toolchain & libraries)...\n`);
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

  async function compileSketch({ code, sketchName, fqbn = 'arduino:avr:uno' }, onProgress) {
    const parts = String(fqbn).split(':');
    const coreId = parts.length >= 2 ? `${parts[0]}:${parts[1]}` : 'arduino:avr';
    const coreRes = await ensureCoreInstalled(coreId, onProgress);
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

    const baseName = sanitizeSketchBaseName(sketchName);
    const tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cs-ino-'));
    const sketchDir = path.join(tempRoot, baseName);
    const buildDir = path.join(tempRoot, 'build');
    const inoFile = path.join(sketchDir, `${baseName}.ino`);

    try {
      await fs.promises.mkdir(sketchDir, { recursive: true });
      await fs.promises.mkdir(buildDir, { recursive: true });
      await fs.promises.writeFile(inoFile, String(code ?? ''), 'utf8');

      if (onProgress) {
        onProgress(`Compiling ${baseName}.ino for ${fqbn}...\n`);
      }

      const res = await runCli(
        ['compile', '--fqbn', fqbn, '--output-dir', buildDir, sketchDir],
        {
          onOutput: onProgress,
          timeoutMs: 180000,
        }
      );

      const combined = `${res.stdout}\n${res.stderr}`.trim();
      const diagnostics = parseCompilerDiagnostics(combined);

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

      return {
        ok: true,
        hex,
        stdout: res.stdout,
        stderr: res.stderr,
        diagnostics,
        summary: hex
          ? `Compiled ${baseName}.ino successfully.`
          : `Compiled ${baseName}.ino (no .hex artifact generated for ${fqbn}).`,
      };
    } finally {
      await fs.promises.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
    }
  }

  async function uploadSketch(
    { code, sketchName, fqbn = 'arduino:avr:uno', port },
    onProgress
  ) {
    if (!port || typeof port !== 'string') {
      return {
        ok: false,
        hex: null,
        stdout: '',
        stderr: 'Select a serial port before uploading.',
        diagnostics: [],
        summary: 'No serial port selected.',
      };
    }

    // Release active serial monitor on the target port so avrdude can open it
    if (monitorProc && (!monitorPort || monitorPort === port)) {
      stopSerialMonitor();
    }

    const parts = String(fqbn).split(':');
    const coreId = parts.length >= 2 ? `${parts[0]}:${parts[1]}` : 'arduino:avr';
    const coreRes = await ensureCoreInstalled(coreId, onProgress);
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

    const baseName = sanitizeSketchBaseName(sketchName);
    const tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cs-ino-up-'));
    const sketchDir = path.join(tempRoot, baseName);
    const buildDir = path.join(tempRoot, 'build');
    const inoFile = path.join(sketchDir, `${baseName}.ino`);

    try {
      await fs.promises.mkdir(sketchDir, { recursive: true });
      await fs.promises.mkdir(buildDir, { recursive: true });
      await fs.promises.writeFile(inoFile, String(code ?? ''), 'utf8');

      if (onProgress) {
        onProgress(`Compiling & uploading ${baseName}.ino to ${fqbn} on ${port}...\n`);
      }

      const compileRes = await runCli(
        ['compile', '--fqbn', fqbn, '--output-dir', buildDir, sketchDir],
        { onOutput: onProgress, timeoutMs: 180000 }
      );

      const compileCombined = `${compileRes.stdout}\n${compileRes.stderr}`.trim();
      const diagnostics = parseCompilerDiagnostics(compileCombined);
      if (compileRes.exitCode !== 0) {
        return {
          ok: false,
          hex: null,
          stdout: compileRes.stdout,
          stderr: compileRes.stderr,
          diagnostics,
          summary: 'Compilation failed before upload.',
        };
      }

      let hex = null;
      const outFiles = await fs.promises.readdir(buildDir);
      const primaryHex =
        outFiles.find((f) => f.endsWith('.ino.hex')) ||
        outFiles.find((f) => f.endsWith('.hex') && !f.includes('bootloader')) ||
        outFiles.find((f) => f.endsWith('.hex'));
      if (primaryHex) {
        hex = await fs.promises.readFile(path.join(buildDir, primaryHex), 'utf8');
      }

      const uploadRes = await runCli(
        ['upload', '--fqbn', fqbn, '--port', port, '--input-dir', buildDir],
        { onOutput: onProgress, timeoutMs: 120000 }
      );

      const ok = uploadRes.exitCode === 0;
      return {
        ok,
        hex,
        stdout: `${compileRes.stdout}\n${uploadRes.stdout}`.trim(),
        stderr: `${compileRes.stderr}\n${uploadRes.stderr}`.trim(),
        diagnostics,
        summary: ok
          ? `Uploaded ${baseName}.ino to ${port}.`
          : `Upload to ${port} failed.`,
      };
    } finally {
      await fs.promises.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
    }
  }

  function startSerialMonitor({ port, baud = 9600, fqbn }, { onData, onClosed }) {
    stopSerialMonitor();
    if (!port) {
      throw new Error('Select a serial port to open Serial Monitor.');
    }
    const bin = cliPath();
    if (!fs.existsSync(bin)) {
      throw new Error('Bundled arduino-cli binary not found.');
    }

    const dir = configDir();
    const args = [
      '--config-dir',
      dir,
      '--no-color',
      'monitor',
      '-p',
      port,
      '-c',
      `baudrate=${Number(baud) || 9600}`,
      '-q',
    ];
    if (fqbn) {
      args.push('-b', fqbn);
    }

    const child = spawn(bin, args, {
      windowsHide: true,
      env: {
        ...process.env,
        ARDUINO_DIRECTORIES_DATA: path.join(dir, 'data'),
        ARDUINO_DIRECTORIES_DOWNLOADS: path.join(dir, 'staging'),
        ARDUINO_DIRECTORIES_USER: path.join(dir, 'user'),
      },
    });

    monitorProc = child;
    monitorPort = port;

    child.stdout.on('data', (chunk) => {
      if (onData) onData(chunk.toString('utf8'));
    });
    child.stderr.on('data', (chunk) => {
      if (onData) onData(chunk.toString('utf8'));
    });
    child.on('close', (code) => {
      if (monitorProc === child) {
        monitorProc = null;
        monitorPort = null;
      }
      if (onClosed) onClosed(code ?? 0);
    });
    child.on('error', (err) => {
      if (monitorProc === child) {
        monitorProc = null;
        monitorPort = null;
      }
      if (onData) onData(`\n[Serial Monitor error: ${err.message}]\n`);
      if (onClosed) onClosed(1);
    });

    return { ok: true, port, baud: Number(baud) || 9600 };
  }

  function sendSerialMonitor(text) {
    if (!monitorProc || !monitorProc.stdin || monitorProc.killed) {
      return { ok: false };
    }
    monitorProc.stdin.write(String(text));
    return { ok: true };
  }

  function stopSerialMonitor() {
    if (monitorProc) {
      try {
        monitorProc.kill();
      } catch {
        // ignore
      }
      monitorProc = null;
      monitorPort = null;
    }
    return { ok: true };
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

  async function libSearch(query) {
    const args = ['lib', 'search'];
    if (query && String(query).trim()) {
      args.push(String(query).trim());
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
      error: libs.length === 0 && stderr ? stderr.trim() : '',
    };
  }

  async function libInstall(name, onProgress) {
    const res = await runCli(['lib', 'install', String(name)], {
      onOutput: onProgress,
      timeoutMs: 180000,
    });
    return {
      ok: res.exitCode === 0,
      output: `${res.stdout}\n${res.stderr}`.trim(),
    };
  }

  async function libUninstall(name, onProgress) {
    const res = await runCli(['lib', 'uninstall', String(name)], {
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
      args.push(String(query).trim());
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
      error: platforms.length === 0 && stderr ? stderr.trim() : '',
    };
  }

  async function coreInstall(id, onProgress) {
    await runCli(['core', 'update-index'], { onOutput: onProgress, timeoutMs: 180000 }).catch(
      () => {}
    );
    const res = await runCli(['core', 'install', String(id)], {
      onOutput: onProgress,
      timeoutMs: 360000,
    });
    return {
      ok: res.exitCode === 0,
      output: `${res.stdout}\n${res.stderr}`.trim(),
    };
  }

  async function coreUninstall(id, onProgress) {
    const res = await runCli(['core', 'uninstall', String(id)], {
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
    compileSketch,
    uploadSketch,
    startSerialMonitor,
    sendSerialMonitor,
    stopSerialMonitor,
    libList,
    libSearch,
    libInstall,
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
