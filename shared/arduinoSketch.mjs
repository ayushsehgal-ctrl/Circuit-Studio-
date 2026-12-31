// Pure rules shared by the editor, project reader and Electron's filesystem boundary.
export const MAX_SKETCH_FILE_BYTES = 256 * 1024;
export const MAX_SKETCH_FILES = 32;
export const SKETCH_SOURCE = /\.(ino|h|hpp|c|cpp)$/i;

const encoder = new TextEncoder();
const reservedDevice = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])\./i;

export function sketchTextError(name, text) {
  if (typeof text !== 'string' || text.length > MAX_SKETCH_FILE_BYTES
      || encoder.encode(text).length > MAX_SKETCH_FILE_BYTES) {
    return `“${name}” must contain at most 256 KB of UTF-8 text.`;
  }
  return null;
}

/** The first file is the main .ino. A sketch contains only flat, portable names. */
export function sketchFilesError(files) {
  if (!Array.isArray(files) || !files.length || files.length > MAX_SKETCH_FILES) {
    return `A sketch needs a main .ino and can contain up to ${MAX_SKETCH_FILES} files.`;
  }

  const names = new Set();
  for (const file of files) {
    const name = file?.name;
    if (typeof name !== 'string' || name.length > 63 || !/^[a-z0-9_][a-z0-9_.-]*$/i.test(name)
        || name.includes('..') || reservedDevice.test(name)) {
      return 'Use a file name of up to 63 letters, digits, dots, underscores or hyphens. Avoid paths and reserved device names.';
    }
    if (!names.size && !/\.ino$/i.test(name)) return 'The main sketch must end in .ino.';
    if (!SKETCH_SOURCE.test(name)) return 'Use an .ino, .h, .hpp, .c or .cpp file.';
    const key = name.toLowerCase();
    if (names.has(key)) return `The sketch already contains “${name}”.`;
    if (key === `${files[0].name.toLowerCase()}.cpp`) {
      return `Arduino generates “${name}”. Choose a different name.`;
    }
    const error = sketchTextError(name, file.text);
    if (error) return error;
    names.add(key);
  }
  return null;
}

/** Match Arduino's folder convention, allowing a single unambiguous .ino in a renamed folder. */
export function sketchSourceNames(folderName, names) {
  const sources = names.filter((name) => SKETCH_SOURCE.test(name));
  const inos = sources.filter((name) => /\.ino$/i.test(name));
  if (!inos.length) throw new Error('No .ino file found in this folder.');
  const primary = inos.length === 1 ? inos[0]
    : inos.find((name) => name.toLowerCase() === `${folderName}.ino`.toLowerCase());
  if (!primary) throw new Error(`Multiple .ino files found. Name the main file “${folderName}.ino”.`);
  sources.splice(sources.indexOf(primary), 1);
  const ordered = [primary, ...sources.sort()];
  const error = sketchFilesError(ordered.map((name) => ({ name, text: '' })));
  if (error) throw new Error(error);
  return ordered;
}
