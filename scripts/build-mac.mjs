import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import plist from 'plist';
import { appId, buildBundle, minOS, productName, version } from './mac-bundle.mjs';
import { assets, installFile, loadAsset } from './release-assets.mjs';

const native = process.platform === 'darwin';
if (!native && (process.platform !== 'win32' || process.arch !== 'x64')) {
  throw new Error('Build the universal installer on macOS or Windows x64.');
}
const arch = ['x86_64', 'arm64'];
const destination = '/Applications';
const filename = `Circuit-Studio-${version}-mac-universal.pkg`;
const work = await mkdtemp(path.join(os.tmpdir(), 'cs-mac-'));
const root = path.join(work, 'root');
const component = path.join(work, 'CircuitStudio.pkg');
const product = path.join(work, filename);
const run = (bin, ...args) => execFileSync(bin, args, { stdio: 'inherit', windowsHide: true });

async function nativePackage({ app, executables, nested }) {
  // Sign standalone Mach-O files first, then their containing bundles inside out.
  const sign = (file) => run('/usr/bin/codesign', '--force', '--sign', '-', '--timestamp=none', file);
  for (const file of executables) {
    if (!/\/MacOS\/|\.framework\/Versions\/A\/[^/]+$/.test(file)) sign(file);
  }
  nested.forEach(sign);
  sign(app);
  run('/usr/bin/codesign', '--verify', '--deep', '--strict', app);

  const rules = path.join(work, 'components.plist');
  const requirements = path.join(work, 'requirements.plist');
  await writeFile(rules, plist.build([{
    RootRelativeBundlePath: path.basename(app), BundleIsRelocatable: false, BundleIsVersionChecked: true,
    BundleHasStrictIdentifier: true, BundleOverwriteAction: 'upgrade',
  }]));
  await writeFile(requirements, plist.build({ arch, os: [minOS] }));
  run('/usr/bin/pkgbuild', '--root', root, '--component-plist', rules, '--identifier', appId,
    '--version', version, '--install-location', destination, component);
  run('/usr/bin/productbuild', '--product', requirements, '--package', component, product);
}

async function windowsTool(source, name) {
  const zip = await JSZip.loadAsync(await loadAsset(source));
  const file = path.join(work, name);
  await writeFile(file, await zip.file(Object.keys(zip.files).find((key) => path.posix.basename(key) === name)).async('nodebuffer'));
  return file;
}

async function crossPackage({ app, executables, links }) {
  const signer = await windowsTool(assets.codesign, 'rcodesign.exe');
  const installer = await windowsTool(assets.pkg, 'macospkg.exe');
  run(signer, 'sign', app);

  // Windows has no POSIX execute bit. Give exactly the merged Mach-O files
  // mode 0755 and check both modes and relative link targets in the receipt.
  const relative = (file) => `./${path.relative(root, file).split(path.sep).join('/')}`;
  const patterns = executables.map((file) => relative(file).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  run(installer, 'build', root, component, '--identifier', appId, '--version', version,
    '--install-location', destination, '--no-bundle-relocation', '--min-os-version', minOS,
    '--executable', `^(${patterns.join('|')})$`);
  run(installer, 'product', product, '--package', component, '--title', productName, '--identifier', appId,
    '--version', version, '--min-os-version', minOS, '--host-architectures', arch.join(','));

  const inspect = (command) => execFileSync(installer, [command, product, '--output', 'json'], { encoding: 'utf8' });
  const info = JSON.parse(inspect('info'));
  assert.equal(info.xar.tocDigestValid, true);
  assert.deepEqual(info.distribution.hostArchitectures, arch);
  assert.deepEqual(info.distribution.allowedOSVersions, [minOS]);
  assert.equal(info.packages[0].installLocation, destination);
  assert.equal(info.packages[0].identifier, appId);
  const entries = new Map(inspect('list').trim().split(/\r?\n/).map((line) => {
    const entry = JSON.parse(line);
    return [entry.path, entry];
  }));
  for (const file of executables) assert.equal(entries.get(relative(file))?.mode, '755', file);
  for (const [file, target] of links) assert.equal(entries.get(relative(file))?.target, target, file);
  assert.ok(entries.has(relative(path.join(app, 'Contents/Resources/app.asar'))));
}

try {
  const bundle = await buildBundle(root, path.join(work, 'stage'));
  console.log(`Ad-hoc signing ${productName} and packaging for macOS ${minOS}+`);
  if (native) await nativePackage(bundle);
  else await crossPackage(bundle);
  const data = await readFile(product);
  const output = path.resolve('release', filename);
  const digest = hash('sha256', data);
  await installFile(output, data);
  await installFile(`${output}.sha256`, `${digest}  ${filename}\n`);
  console.log(`Installer (unsigned, not notarized): ${output}\nSHA-256: ${digest}`);
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 3 });
}
