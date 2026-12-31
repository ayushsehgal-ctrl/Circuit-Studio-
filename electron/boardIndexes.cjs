'use strict';

const fs = require('node:fs');
const path = require('node:path');

function normalizeBoardUrls(urls) {
  if (!Array.isArray(urls) || urls.length > 32) throw new Error('Enter up to 32 board index URLs.');
  const result = new Set();
  for (const [i, value] of urls.entries()) {
    const raw = typeof value === 'string' ? value.trim() : '';
    const url = URL.canParse(raw) ? new URL(raw) : null;
    if (!url || !/^https?:\/\//i.test(raw) || url.username || url.password || url.hash
        || /[\s,\\]/.test(raw) || url.href.length > 2048) {
      throw new Error(`URL ${i + 1}: enter a complete HTTP or HTTPS URL without credentials, spaces or commas.`);
    }
    result.add(url.href);
  }
  return [...result];
}

// Isolated from the system Arduino installation and from project data.
function boardIndexes(dir) {
  const file = path.join(dir, 'board-urls.json');
  let urls = [];
  try {
    urls = normalizeBoardUrls(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    // Missing or invalid preferences must not block use of the official index.
  }
  return {
    list: () => [...urls],
    save(input) {
      const next = normalizeBoardUrls(input);
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2));
      fs.renameSync(`${file}.tmp`, file);
      urls = next;
      return [...urls];
    },
    args: () => urls.length ? ['--additional-urls', urls.join(',')] : [],
  };
}

module.exports = { boardIndexes };
