import path from 'node:path';
import JSZip from 'jszip';
import router from '../electron/freerouting.cjs';
import { assets, installFile, loadAsset, macTool } from './release-assets.mjs';

const [, , target, localFile] = process.argv;
const mac = process.platform === 'darwin' && ['x64', 'arm64'].includes(process.arch);
if (!mac && (target === 'mac' || process.platform !== 'win32' || process.arch !== 'x64')) {
  throw new Error('Choose Windows x64 or an Apple silicon or Intel Mac.');
}
if (target === 'mac') {
  const cli = path.resolve('resources/arduino-cli/arduino-cli');
  await installFile(cli, await macTool(assets.arduino[process.arch], 'arduino-cli'), 0o755);
  console.log(`Installed for desktop development: ${cli}`);
}
const { installPath } = router;
console.log('Freerouting CLI 2.6.0 (GPL-3.0) · https://github.com/freerouting/freerouting/tree/v2.6.0');
if (!mac) {
  const zip = await JSZip.loadAsync(await loadAsset(assets.router.windows, localFile));
  await installFile(installPath, await zip.file('freerouting-cli.exe').async('nodebuffer'), 0o755);
} else if (installPath.endsWith('.jar')) {
  await installFile(installPath, await loadAsset(assets.router.jar, localFile));
  console.log('Auto-route on macOS 13 and 14 needs a Java 25 or newer JDK.');
} else {
  await installFile(installPath, await macTool(assets.router[process.arch], 'freerouting-cli', localFile), 0o755);
}
console.log(`Installed: ${installPath}`);
