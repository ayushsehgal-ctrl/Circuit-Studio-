import { hash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { finished } from 'node:stream/promises';
import asar from '@electron/asar';
import JSZip from 'jszip';
import plist from 'plist';
import { buildIcns } from './generate-icon.mjs';
import { assets, electronVersion, loadAsset, macTool } from './release-assets.mjs';

const require = createRequire(import.meta.url);
const pkg = require('../package.json');
export const { appId, productName } = pkg.build;
export const version = pkg.version;
export const minOS = '13.0';

// Each fat_arch record describes one unchanged little-endian Mach-O image.
// Use 16 KiB alignment for both slices, including the Apple silicon binaries.
async function writeUniversal(file, x64, arm64) {
  const alignment = 14;
  const page = 2 ** alignment;
  const header = Buffer.alloc(page);
  header.writeUInt32BE(0xcafebabe);
  header.writeUInt32BE(2, 4);
  const pad = Buffer.alloc((page - x64.length % page) % page);
  function arch(at, cpu, image, offset) {
    if (image.readUInt32LE(0) !== 0xfeedfacf || image.readUInt32LE(4) !== cpu) {
      throw new Error(`Unexpected Mach-O architecture for ${file}`);
    }
    header.writeUInt32BE(cpu, at);
    header.writeUInt32BE(image.readUInt32LE(8), at + 4);
    header.writeUInt32BE(offset, at + 8);
    header.writeUInt32BE(image.length, at + 12);
    header.writeUInt32BE(alignment, at + 16);
  }
  arch(8, 0x01000007, x64, page);
  arch(28, 0x0100000c, arm64, page + x64.length + pad.length);
  await writeFile(file, [header, x64, pad, arm64], { mode: 0o755 });
}

// Only the main process's library ZIP importer needs Node packages at runtime.
// Vite already bundled the renderer, its workers, WebAssembly and examples.
async function packApplication(stage, archive) {
  const { name, description, author, main, type } = pkg;
  await cp('dist', path.join(stage, 'dist'), { recursive: true });
  for (const dir of ['electron', 'shared']) {
    await cp(dir, path.join(stage, dir), { recursive: true, filter: (file) => file === dir || /\.[cm]js$/.test(file) });
  }
  await writeFile(path.join(stage, 'package.json'), JSON.stringify({ name, productName, description, author, version, main, type }));

  const copied = new Set();
  async function copyModule(moduleName, from) {
    const manifest = require.resolve(`${moduleName}/package.json`, { paths: [from] });
    if (copied.has(manifest)) return;
    copied.add(manifest);
    const dir = path.dirname(manifest);
    const relative = path.relative(process.cwd(), dir);
    if (!relative.startsWith(`node_modules${path.sep}`)) throw new Error(`Install ${moduleName} with npm ci first.`);
    await cp(dir, path.join(stage, relative), {
      recursive: true,
      filter: (file) => !['node_modules', 'dist', 'vendor', 'doc', 'test.js'].includes(path.basename(file)) && !path.basename(file).startsWith('.'),
    });
    for (const dep of Object.keys(require(manifest).dependencies ?? {})) await copyModule(dep, dir);
  }
  await copyModule('jszip', process.cwd());
  await finished(await asar.createPackage(stage, archive));
  for (const file of [main, 'electron/preload.cjs', 'shared/arduinoSketch.mjs', 'dist/index.html', 'node_modules/jszip/lib/index.js']) {
    if (!asar.extractFile(archive, path.normalize(file)).length) throw new Error(`Missing ${file} from the application archive.`);
  }
  return { algorithm: 'SHA256', hash: hash('sha256', asar.getRawHeader(archive).headerString) };
}

function appInfo(data, integrity) {
  const info = plist.parse(data.toString('utf8'));
  const helper = info.CFBundleName !== 'Electron';
  const name = info.CFBundleName.replace(/^Electron/, productName);
  const kind = name.match(/\((\w+)\)$/)?.[1].toLowerCase();
  Object.assign(info, {
    CFBundleName: name, CFBundleDisplayName: name, CFBundleExecutable: name,
    CFBundleIdentifier: helper ? `${appId}.helper${kind ? `.${kind}` : ''}` : appId,
    CFBundleVersion: version, CFBundleShortVersionString: version,
    LSMinimumSystemVersion: minOS,
  });
  if (!helper) {
    const project = pkg.build.fileAssociations.find(({ ext }) => ext === 'csp');
    const uti = `${appId}.project`;
    info.CFBundleIconFile = 'icon.icns';
    info.ElectronAsarIntegrity = { 'Resources/app.asar': integrity };
    info.CFBundleDocumentTypes = [{
      CFBundleTypeName: project.name, CFBundleTypeRole: project.role, CFBundleTypeIconFile: info.CFBundleIconFile,
      CFBundleTypeExtensions: [project.ext], LSItemContentTypes: [uti], LSHandlerRank: 'Owner',
    }];
    info.UTExportedTypeDeclarations = [{
      UTTypeIdentifier: uti, UTTypeDescription: project.description, UTTypeConformsTo: ['public.data'],
      UTTypeTagSpecification: { 'public.filename-extension': [project.ext] },
    }];
    info.NSLocalNetworkUsageDescription = 'Discover Arduino boards on your local network.';
  }
  return plist.build(info);
}

async function addElectron(contents, integrity, executables, links) {
  const x64 = await JSZip.loadAsync(await loadAsset(assets.electron.x64));
  const arm64 = await JSZip.loadAsync(await loadAsset(assets.electron.arm64));
  const prefix = 'Electron.app/Contents/';
  for (const entry of new Set([...Object.keys(x64.files), ...Object.keys(arm64.files)])) {
    if (!entry.startsWith(prefix)) continue;
    const rel = entry.slice(prefix.length);
    if (rel === 'Resources/default_app.asar' || rel === 'Resources/electron.icns') continue;
    const file = path.join(contents, rel.replaceAll('Electron Helper', `${productName} Helper`).replace(/^MacOS\/Electron$/, `MacOS/${productName}`));
    const intel = x64.files[entry], apple = arm64.files[entry];
    const item = intel || apple;
    if (item.dir) {
      await mkdir(file, { recursive: true });
      continue;
    }
    await mkdir(path.dirname(file), { recursive: true });
    const data = await item.async('nodebuffer');
    if ((item.unixPermissions & 0o170000) === 0o120000) {
      links.set(file, data.toString('utf8'));
    } else if (item.unixPermissions & 0o111) {
      await writeUniversal(file, data, await apple.async('nodebuffer'));
      executables.push(file);
    } else {
      // V8 looks up its CPU-specific snapshot by filename. Every other
      // resource must agree across the two official Electron distributions.
      if (!/\/v8_context_snapshot\.(x86_64|arm64)\.bin$/.test(rel) &&
          (!intel || !apple || !data.equals(await apple.async('nodebuffer')))) {
        throw new Error(`Unrecognized architecture-specific Electron resource: ${entry}`);
      }
      await writeFile(file, entry.endsWith('.app/Contents/Info.plist') ? appInfo(data, integrity) : data);
    }
  }
  for (const [file, target] of links) {
    const dir = ['Current', 'Resources', 'Libraries', 'Helpers'].includes(path.basename(file));
    await symlink(path.normalize(target), file, dir ? 'dir' : 'file');
  }
  for (const file of links.keys()) await stat(file);
  for (const name of ['LICENSE', 'LICENSES.chromium.html']) {
    await writeFile(path.join(contents, 'Resources', name === 'LICENSE' ? 'LICENSE.electron.txt' : name),
      await x64.file(name).async('nodebuffer'));
  }
}

export async function buildBundle(root, stage) {
  if (require('electron/package.json').version !== electronVersion) throw new Error('Mac asset pins must match the installed Electron version.');
  const app = path.join(root, `${productName}.app`);
  const contents = path.join(app, 'Contents');
  const resources = path.join(contents, 'Resources');
  const executables = [];
  const links = new Map();
  await mkdir(resources, { recursive: true });
  const integrity = await packApplication(stage, path.join(resources, 'app.asar'));
  await writeFile(path.join(resources, 'icon.icns'), buildIcns());
  console.log(`Merging Electron ${electronVersion} for Intel and Apple silicon`);
  await addElectron(contents, integrity, executables, links);
  if (executables.length !== 14 || links.size !== 14) throw new Error('Unexpected Electron framework layout.');

  for (const [folder, name, source] of [['arduino-cli', 'arduino-cli', assets.arduino], ['freerouting', 'freerouting-cli', assets.router]]) {
    const dir = path.join(resources, folder);
    const file = path.join(dir, name);
    await mkdir(dir);
    await writeUniversal(file, await macTool(source.x64, name), await macTool(source.arm64, name));
    executables.push(file);
    const license = source.license ? await loadAsset(source.license) : await readFile('resources/arduino-cli/LICENSE.txt');
    await writeFile(path.join(dir, 'LICENSE.txt'), license);
  }
  await writeFile(path.join(resources, 'freerouting', 'freerouting.jar'), await loadAsset(assets.router.jar));
  const frameworks = path.join(contents, 'Frameworks');
  const nested = (await readdir(frameworks)).filter((name) => /\.(app|framework)$/.test(name)).map((name) => path.join(frameworks, name));
  return { app, executables, links, nested };
}
