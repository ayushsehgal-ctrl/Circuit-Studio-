import { hash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { list } from 'tar';

// Only packaging and explicit developer setup download release artifacts. The
// same digests apply to cached files, local archives and network downloads.
export const electronVersion = '45.8.3';
const github = (repo, tag) => `https://github.com/${repo}/releases/download/${tag}`;
const electron = github('electron/electron', `v${electronVersion}`);
const arduino = github('arduino/arduino-cli', 'v1.6.1');
const router = github('freerouting/freerouting', 'v2.6.0');
const cache = path.resolve(process.env.CIRCUIT_STUDIO_CACHE || 'node_modules/.cache/circuit-studio');

function asset(base, name, digest) {
  return { name, url: `${base}/${name}`, digest };
}

export const assets = {
  electron: {
    x64: asset(electron, `electron-v${electronVersion}-darwin-x64.zip`, 'f95e531c5e2c6ecc4f867b9b8f3e5d636115e4f4cd55b34acc74ff43e6119a5b'),
    arm64: asset(electron, `electron-v${electronVersion}-darwin-arm64.zip`, '84f1ec67f762bcdefc201c230cbbf289259e9e095ff7327094f6a3c9776a9cb2'),
  },
  arduino: {
    x64: asset(arduino, 'arduino-cli_1.6.1_macOS_64bit.tar.gz', 'b8573ef13a7bac853028d70dcb286df98ca925f5f747c03f3f3adebf012c8271'),
    arm64: asset(arduino, 'arduino-cli_1.6.1_macOS_ARM64.tar.gz', 'cd697d98d9ae4453e20d3858cb10526180a6cf1d56bf410894ffaee74a8e1c72'),
  },
  router: {
    windows: asset(router, 'freerouting-cli-2.6.0-windows-x64.zip', '2a93b1521468a2c8f27dadd2ac891b831448968e1ab8d5d3cf390d73b7fec263'),
    x64: asset(router, 'freerouting-cli-2.6.0-macos-x64.tar.gz', 'f10fc56f6a3683a1de179707713e6604da7422ab0b9d16ba53b10a4d7c763ee5'),
    arm64: asset(router, 'freerouting-cli-2.6.0-macos-arm64.tar.gz', '3ddca95100520dcb8390e88c6b35ea0609a33e58c4c1892cc78f37f7a645ff5e'),
    jar: asset(router, 'freerouting-2.6.0.jar', 'a2929fe37767a71d119f52ac99a1615a9aa2b0538742fa514ddafd72a7785729'),
    license: {
      name: 'freerouting-LICENSE.txt', url: 'https://raw.githubusercontent.com/freerouting/freerouting/v2.6.0/LICENSE',
      digest: 'e1c0ad728983d8a57335e52cf1064f1affd1d454173d8cebd3ed8b4a72b48704',
    },
  },
  codesign: asset(github('indygreg/apple-platform-rs', 'apple-codesign/0.29.0'),
    'apple-codesign-0.29.0-x86_64-pc-windows-msvc.zip', '54bb500e2da7a8de02fcae0f331d1cac6e6d7173b4281042ff9c528ba3159aaa'),
  pkg: asset(github('deploymenttheory/go-macos-pkg', 'v0.8.0'),
    'macospkg_0.8.0_windows_amd64.zip', 'fff977398b7c43f9e692ac19423fc1288af3aeb783e104ec6ce5fa6b3cb33460'),
};

export async function loadAsset({ name, url, digest }, localFile) {
  const file = localFile || path.join(cache, name);
  const download = !localFile && !existsSync(file);
  let data;
  if (download) {
    console.log(`Downloading ${name}`);
    const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
    if (!response.ok) throw new Error(`Download failed for ${name}: ${response.status} ${response.statusText}`);
    data = Buffer.from(await response.arrayBuffer());
  } else {
    data = await readFile(file);
  }
  if (hash('sha256', data) !== digest) throw new Error(`Unexpected SHA-256 for ${file}. Get a fresh copy from ${url}.`);
  if (download) {
    await mkdir(cache, { recursive: true });
    await installFile(file, data);
  }
  return data;
}

export async function installFile(file, data, mode = 0o644) {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(temp, data, { flag: 'wx', mode });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function macTool(source, name, localFile) {
  const chunks = [];
  const parser = list({ strict: true, onReadEntry(entry) {
    if (entry.type === 'File' && entry.path === name) entry.on('data', (chunk) => chunks.push(chunk));
  } });
  const data = await loadAsset(source, localFile);
  await new Promise((resolve, reject) => parser.once('error', reject).once('end', resolve).end(data));
  if (!chunks.length) throw new Error(`Missing ${name} in ${source.name}`);
  return Buffer.concat(chunks);
}
