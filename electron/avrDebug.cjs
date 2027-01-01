'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const { addAvrVariables } = require('./avrVariables.cjs');

// Keep these flags local to simulator builds. Link-time inlining can otherwise
// remove entire sketch tabs (and their line numbers) from the Uno's ELF.
const avrDebugFlags = ['--optimize-for-debug',
  '--build-property', 'compiler.cpp.extra_flags=-Og -g -fno-inline -fno-lto',
  '--build-property', 'compiler.c.extra_flags=-Og -g -fno-lto'];

function parseAvrListing(listing, sketchDir, files, sketchName) {
  const names = new Map(files.map(({ name, text }, i) => [name.toLowerCase(), {
    name: i === 0 ? sketchName : name, lineCount: text.split('\n').length,
  }]));
  const sites = [];
  const globals = [];
  let fn = '';
  let source;
  let site;
  for (const line of listing.split(/\r?\n/)) {
    // AVR ELF uses a 0x800000 offset to distinguish data from program memory.
    const object = /^([\da-f]+)\s+\w?\s*O\s+\.(?:bss|data|noinit)\s+([\da-f]+)\s+(.+)$/i.exec(line);
    if (object) {
      const address = parseInt(object[1], 16) - 0x800000;
      const size = parseInt(object[2], 16);
      if (size > 0 && size <= 4 && address >= 0x100 && address + size <= 0x900) {
        globals.push({ name: object[3], address, size });
      }
      continue;
    }
    const label = /^[\da-f]+ <(.+)>:$/i.exec(line);
    if (label) {
      fn = label[1];
      source = undefined;
      continue;
    }
    const location = /^(.+):(\d+)(?: \(discriminator \d+\))?$/.exec(line);
    if (location) {
      const file = names.get(path.win32.basename(location[1]).toLowerCase());
      const folder = path.win32.dirname(location[1]);
      const number = Number(location[2]);
      source = file && (folder === '.' || !path.win32.relative(sketchDir, folder)) && number > 0 && number <= file.lineCount
        ? { name: file.name, line: number, fn } : undefined;
      site = undefined;
      continue;
    }
    if (!source) continue;
    const op = /^\s*([\da-f]+):\s+((?:[\da-f]{2}\s+){2,4})/i.exec(line);
    if (!op) continue;
    const address = parseInt(op[1], 16);
    if (address >= 0x8000 || address % 2) continue;
    if (!site || site.end !== address) {
      site = { ...source, address, end: address };
      sites.push(site);
    }
    site.end = address + op[2].trim().split(/\s+/).length;
  }
  return { sites, globals };
}

async function readAvrDebugInfo(profile, board, buildDir, sketchDir, files, sketchName) {
  const tool = board?.tools_dependencies?.find((dep) => dep.name === 'avr-gcc' && dep.packager === 'arduino');
  if (!tool || !/^[\w][\w.+-]*$/.test(tool.version)) throw new Error('Install the Arduino AVR Boards toolchain to debug the Uno.');
  const exe = process.platform === 'win32' ? 'avr-objdump.exe' : 'avr-objdump';
  const bin = path.join(profile, 'data', 'packages', 'arduino', 'tools', 'avr-gcc', tool.version, 'bin', exe);
  const elf = path.join(buildDir, `${files[0].name}.elf`);
  const { stdout } = await promisify(execFile)(bin, ['-t', '-d', '-l', '-C', elf], {
    windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024,
  });
  const info = parseAvrListing(stdout, sketchDir, files, sketchName);
  try {
    const dwarf = await promisify(execFile)(bin, ['-Wi', '-Wo', elf], {
      windowsHide: true, timeout: 15000, maxBuffer: 12 * 1024 * 1024,
    });
    return addAvrVariables(info, dwarf.stdout);
  } catch {
    // Older toolchains or very large debug sections: keep breakpoints and raw SRAM globals.
    return info;
  }
}

module.exports = { avrDebugFlags, readAvrDebugInfo, parseAvrListing };
