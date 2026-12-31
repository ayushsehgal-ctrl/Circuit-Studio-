'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { sketchFilesError } = require('../shared/arduinoSketch.mjs');
const { readSketchFolder, writeSketchFolder } = require('./sketchFiles.cjs');

// Only a native directory picker can change the sketchbook. Its location is a
// profile preference, independent of project data and of CLI library storage.
function createSketchbook(profile) {
  const defaultDir = path.join(profile, 'Sketchbook');
  const preference = path.join(profile, 'sketchbook.json');

  async function directory() {
    try {
      const dir = JSON.parse(await fs.readFile(preference, 'utf8'));
      if (typeof dir === 'string' && path.isAbsolute(dir)) return dir;
    } catch (err) {
      if (err.code !== 'ENOENT' && !(err instanceof SyntaxError)) throw err;
    }
    await fs.mkdir(defaultDir, { recursive: true });
    return defaultDir;
  }

  async function select(folder) {
    if (folder) {
      const dir = await fs.realpath(folder);
      if (!(await fs.stat(dir)).isDirectory()) throw new Error('Choose a sketchbook folder.');
      await fs.writeFile(preference, JSON.stringify(dir));
    } else {
      await fs.rm(preference, { force: true });
    }
  }

  function validName(name) {
    return typeof name === 'string' && !sketchFilesError([{ name: `${name}.ino`, text: '' }]);
  }

  async function list() {
    const dir = await directory();
    const names = [];
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !validName(entry.name)) continue;
      const main = path.join(dir, entry.name, `${entry.name}.ino`);
      if ((await fs.lstat(main).catch(() => null))?.isFile()) names.push(entry.name);
    }
    return { dir, isDefault: dir === defaultDir, names: names.sort((a, b) => a.localeCompare(b)) };
  }

  async function open(name) {
    if (!validName(name)) throw new Error('Invalid sketch name.');
    const dir = path.join(await directory(), name);
    if (!(await fs.lstat(dir)).isDirectory()) throw new Error('Choose a sketch folder.');
    const files = await readSketchFolder(dir);
    if (files[0].name.toLowerCase() !== `${name.toLowerCase()}.ino`) {
      throw new Error(`Missing main file “${name}.ino”.`);
    }
    return files;
  }

  return { directory, select, list, open, save: async (files) => writeSketchFolder(await directory(), files) };
}

module.exports = { createSketchbook };
