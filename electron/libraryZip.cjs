'use strict';

const fs = require('node:fs/promises');
const { Readable } = require('node:stream');
const JSZip = require('jszip');

// Give the CLI a private copy containing only regular, portable paths. Repack
// instead of handing another ZIP reader the original (possibly normalized) names.
async function stageLibraryZip(source, destination) {
  const info = await fs.lstat(source);
  if (!/\.zip$/i.test(source) || !info.isFile() || info.size > 60 * 1024 * 1024) {
    throw new Error('Select a library ZIP file up to 60 MB.');
  }
  const archive = await JSZip.loadAsync(await fs.readFile(source));
  const entries = Object.values(archive.files);
  if (entries.length > 3000) throw new Error('The library ZIP contains too many entries.');
  const staged = new JSZip();
  const names = new Set();
  let size = 0;
  for (const entry of entries) {
    if (entry.dir) continue;
    const name = entry.unsafeOriginalName ?? entry.name;
    const parts = name.split('/');
    if (parts[0] === '__MACOSX') continue;
    if ((entry.unixPermissions & 0o170000) === 0o120000 || /[\\:*?"<>|\p{Cc}]/u.test(name)
        || parts.some((s) => !s || /[. ]$/.test(s) || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s))
        || names.has(name.toLowerCase())) {
      throw new Error(`Invalid library path: “${name}”.`);
    }
    names.add(name.toLowerCase());
    const chunks = [];
    for await (const chunk of new Readable().wrap(entry.nodeStream())) {
      size += chunk.length;
      if (size > 100 * 1024 * 1024) throw new Error('Uncompressed library exceeds 100 MB.');
      chunks.push(chunk);
    }
    staged.file(name, Buffer.concat(chunks));
  }
  if (![...names].some((name) => /\.h(pp)?$/.test(name))) throw new Error('No Arduino library headers in this ZIP.');
  await fs.writeFile(destination, await staged.generateAsync({ type: 'nodebuffer' }), { flag: 'wx' });
}

module.exports = { stageLibraryZip };
