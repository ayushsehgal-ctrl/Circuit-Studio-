'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {
  MAX_SKETCH_FILE_BYTES,
  sketchFilesError,
  sketchSourceNames,
} = require('../shared/arduinoSketch.mjs');

async function readSketchSource(filePath) {
  const name = path.basename(filePath);
  const info = await fs.lstat(filePath);
  if (!info.isFile()) throw new Error(`“${name}” is not a regular file.`);
  if (info.size > MAX_SKETCH_FILE_BYTES) throw new Error(`“${name}” exceeds 256 KB.`);
  const bytes = await fs.readFile(filePath);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`“${name}” is not UTF-8 text.`);
  }
}

async function readSketchFolder(folder) {
  const entries = await fs.readdir(folder, { withFileTypes: true });
  const names = sketchSourceNames(
    path.basename(folder),
    entries.filter((entry) => entry.isFile()).map((entry) => entry.name)
  );
  return Promise.all(names.map(async (name) => ({
    name,
    text: await readSketchSource(path.join(folder, name)),
  })));
}

// Both export and CLI staging create a new folder. Never mix in stale sources or
// overwrite files in an existing sketch, even when names differ only by case.
async function writeSketchFolder(parent, files) {
  const error = sketchFilesError(files);
  if (error) throw new Error(error);
  const folder = path.join(parent, files[0].name.slice(0, -4));
  try {
    await fs.mkdir(folder);
  } catch (err) {
    if (err.code === 'EEXIST') throw new Error(`“${folder}” already exists. Choose a different folder or rename the sketch.`);
    throw err;
  }
  for (const file of files) {
    await fs.writeFile(path.join(folder, file.name), file.text, { encoding: 'utf8', flag: 'wx' });
  }
  return folder;
}

// Keep all variants (including the bootloader) together, without overwriting a prior build.
async function exportBinaries(buildDir, parent, sketchName) {
  const base = sketchName.slice(0, -4);
  const entries = await fs.readdir(buildDir, { withFileTypes: true });
  const artifacts = entries.filter((entry) => entry.isFile() && /\.(hex|bin|elf|eep|uf2|s19|dfu)$/i.test(entry.name));
  if (!artifacts.length) throw new Error('The selected board produced no exportable firmware.');
  for (let attempt = 1; ; attempt++) {
    const folder = path.join(parent, `${base}-build${attempt === 1 ? '' : `-${attempt}`}`);
    try {
      await fs.mkdir(folder);
    } catch (err) {
      if (err.code === 'EEXIST') continue;
      throw err;
    }
    try {
      for (const { name } of artifacts) {
        await fs.copyFile(path.join(buildDir, name), path.join(folder, name), fs.constants.COPYFILE_EXCL);
      }
      return { folder, count: artifacts.length };
    } catch (err) {
      await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
  }
}

module.exports = { readSketchSource, readSketchFolder, writeSketchFolder, exportBinaries };
