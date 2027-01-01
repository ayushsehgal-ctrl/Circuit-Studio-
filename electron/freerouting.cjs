'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');

// The 2.6.0 native Mac binaries target macOS 15 (Darwin 24). On 13/14
// the same release provides its headless CLI as a Java class in the JAR.
function routerPath(resources, platform = process.platform, release = os.release()) {
  if (platform === 'darwin') {
    const base = resources ? path.join(resources, 'freerouting') : path.join(os.homedir(), 'Library',
      'Application Support', 'Circuit Studio', 'tools', 'freerouting-2.6.0');
    return path.join(base, Number.parseInt(release, 10) >= 24 ? 'freerouting-cli' : 'freerouting.jar');
  }
  return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'),
    'Circuit Studio', 'tools', 'freerouting-2.6.0', 'freerouting-cli.exe');
}

const installPath = routerPath();
const defaultPath = path.isAbsolute(process.env.FREEROUTING_CLI || '') ? process.env.FREEROUTING_CLI
  : routerPath(process.defaultApp ? undefined : process.resourcesPath);
const limit = 16 * 1024 * 1024;

// The renderer can only supply a design and numeric constraints. Each job gets
// isolated settings, filenames and logs, including when two app profiles run.
function createRouter(executable = defaultPath) {
  let active;

  async function command() {
    try {
      if (!(await fs.stat(executable)).isFile()) return null;
      if (!executable.endsWith('.jar')) {
        await fs.access(executable, fs.constants.X_OK);
        return { bin: executable, args: [] };
      }
      // Finder launches don't read a user's shell PATH. Ask macOS for an
      // installed runtime, avoiding the system Java stub when none is present.
      const home = process.platform === 'darwin'
        ? (await promisify(execFile)('/usr/libexec/java_home', ['-F', '-v', '25+'], { timeout: 5000 })).stdout.trim()
        : process.env.JAVA_HOME;
      if (!home || !path.isAbsolute(home)) return null;
      const bin = path.join(home, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
      await fs.access(bin, fs.constants.X_OK);
      return { bin, args: ['-Djava.awt.headless=true', '-cp', executable, 'app.freerouting.cli.FreeroutingCli'] };
    } catch {
      return null;
    }
  }

  function cancel() {
    if (!active) return;
    active.cancelled = true;
    active.child?.kill();
  }

  async function route({ dsn, edge, width, clearance }) {
    if (active) throw new Error('Freerouting is already running.');
    if (typeof dsn !== 'string' || !dsn.startsWith('(pcb CircuitStudio.dsn\n') || Buffer.byteLength(dsn) > limit
      || ![edge, width, clearance].every((v) => Number.isFinite(v) && v >= 0.001 && v <= 1000)) {
      throw new Error('Invalid router input.');
    }
    const job = { cancelled: false };
    active = job;
    let dir;
    try {
      const cli = await command();
      if (!cli) throw new Error('Freerouting CLI unavailable. See PCB → Routing files for setup.');
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'circuit-route-'));
      await fs.writeFile(path.join(dir, 'board.dsn'), dsn);
      if (job.cancelled) return null;
      const args = ['--usage_and_diagnostic_data.disable_analytics=true', '--user_data_path=.',
        '--logging.file.enabled=false', '--router.max_threads=2', '--router.autorouter.max_passes=10',
        '--router.optimizer.enabled=false', `--router.neck_width_um=${Math.ceil(width * 1000)}`,
        `--router.copper_to_edge_clearance_um=${Math.ceil(edge * 1000) + 3}`,
        `--router.hole_clearance_um=${Math.ceil(clearance * 1000)}`,
        '-de', 'board.dsn', '-do', 'board.ses'];
      const child = job.child = spawn(cli.bin, [...cli.args, ...args], { cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '';
      const collect = (data) => { output = (output + data.toString()).slice(-2048); };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);
      let timedOut = false;
      const timeout = setTimeout(() => { timedOut = true; child.kill(); }, 120_000);
      const code = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', resolve);
      }).finally(() => clearTimeout(timeout));
      if (job.cancelled) return null;
      if (timedOut) throw new Error('Freerouting exceeded two minutes. Use DSN export for a longer run.');
      const file = path.join(dir, 'board.ses');
      const stat = await fs.stat(file).catch(() => null);
      if (code !== 0 || !stat?.size) {
        const detail = output.split(/\r?\n/).find((line) => line.includes('ERROR')) || output.trim().split(/\r?\n/).at(-1);
        throw new Error(`Freerouting failed: ${detail?.slice(0, 240) || `exit ${code}`}`);
      }
      if (stat.size > limit) throw new Error('Router session exceeds 16 MB.');
      const ses = await fs.readFile(file, 'utf8');
      return job.cancelled ? null : ses;
    } finally {
      active = undefined;
      if (dir) await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }
  return { route, cancel, available: async () => Boolean(await command()) };
}

module.exports = { createRouter, installPath, routerPath };
