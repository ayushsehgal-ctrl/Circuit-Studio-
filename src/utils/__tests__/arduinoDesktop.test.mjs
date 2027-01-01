import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { stageLibraryZip } from '../../../electron/libraryZip.cjs';
import { parseCompilerDiagnostics } from '../../../electron/arduinoCli.cjs';
import { parseAvrListing } from '../../../electron/avrDebug.cjs';
import { boardIndexes } from '../../../electron/boardIndexes.cjs';
import { createSketchbook } from '../../../electron/sketchbook.cjs';
import { exportBinaries, readSketchFolder, writeSketchFolder } from '../../../electron/sketchFiles.cjs';
import { MAX_SKETCH_FILE_BYTES } from '../../../shared/arduinoSketch.mjs';

describe('Arduino sketch folders', () => {
  let parent;

  beforeEach(async () => {
    parent = await mkdtemp(join(tmpdir(), 'cs-sketch-test-'));
  });

  afterEach(async () => {
    await rm(parent, { recursive: true, force: true });
  });

  it('stages every source in an Arduino-named folder and selects the correct primary .ino on import', async () => {
    const files = [
      { name: 'Main.ino', text: '#include "Led.h"\nvoid loop() { blink(); }' },
      { name: 'Extra.ino', text: 'void setup() {}' },
      { name: 'Led.cpp', text: '// LED — D13\r\nvoid blink() {}' },
      { name: 'Led.h', text: 'void blink();\n' },
    ];
    const dir = await writeSketchFolder(parent, files);
    expect(dir).toBe(join(parent, 'Main'));
    await writeFile(join(dir, 'Main.ino.hex'), ':00000001FF');
    await mkdir(join(dir, 'build'));
    await writeFile(join(dir, 'build', 'Generated.cpp'), '');
    await expect(writeSketchFolder(parent, [{ name: 'Main.ino', text: '' }])).rejects.toThrow(/already exists/);
    expect(await readSketchFolder(dir)).toEqual(files);
  });

  it('validates the complete set of names before writing any source', async () => {
    const main = { name: 'Main.ino', text: '' };
    await expect(writeSketchFolder(parent, [main, { name: '../Other.h', text: '' }])).rejects.toThrow();
    await expect(writeSketchFolder(parent, [main, { name: 'main.ino', text: '' }])).rejects.toThrow();
    expect(await readdir(parent)).toEqual([]);
  });

  it('keeps sketchbook copies independent, reopens the selected location and protects existing sources', async () => {
    const book = createSketchbook(parent);
    const files = [{ name: 'First.ino', text: 'void setup() {}' }, { name: 'Led.h', text: '#pragma once' }];
    await book.save(files);
    await expect(book.save([{ name: 'First.ino', text: 'replacement' }])).rejects.toThrow(/already exists/);
    const alternate = await mkdtemp(join(parent, 'other-'));
    await book.select(alternate);
    await mkdir(join(alternate, 'libraries'));
    await book.save([{ name: 'Other.ino', text: '' }]);
    expect((await createSketchbook(parent).list()).names).toEqual(['Other']);
    await expect(book.open('../Sketchbook/First')).rejects.toThrow(/Invalid/);
    await book.select(null);
    expect((await book.list()).names).toEqual(['First']);
    expect(await book.open('First')).toEqual(files);
  });

  it('exports firmware variants and keeps earlier outputs intact', async () => {
    const build = await mkdtemp(join(parent, 'build'));
    await writeFile(join(build, 'src.cpp'), 'source');
    await expect(exportBinaries(build, parent, 'Blink.ino')).rejects.toThrow(/no exportable/);
    await writeFile(join(build, 'Blink.ino.bin'), Buffer.from([0, 128, 255]));
    await writeFile(join(build, 'Blink.ino.with_bootloader.hex'), 'HEX');
    const first = await exportBinaries(build, parent, 'Blink.ino');
    await writeFile(join(build, 'Blink.ino.bin'), 'new');
    const second = await exportBinaries(build, parent, 'Blink.ino');
    expect(first.folder).not.toBe(second.folder);
    expect(await readdir(first.folder)).toEqual(['Blink.ino.bin', 'Blink.ino.with_bootloader.hex']);
    expect(await readFile(join(first.folder, 'Blink.ino.bin'))).toEqual(Buffer.from([0, 128, 255]));
  });

  it('loads extra package indexes per profile, deduplicates URLs and rejects invalid replacements', () => {
    const a = 'https://example.com/package_a_index.json';
    const b = 'http://localhost:8080/package_b_index.json';
    const indexes = boardIndexes(parent);
    expect(indexes.args()).toEqual([]);
    expect(indexes.save([a, b, a])).toEqual([a, b]);
    for (const url of ['file:///data.json', 'https://user@example.com/', `${a},${b}`, '--help']) {
      expect(() => indexes.save([url])).toThrow(/URL/);
    }
    expect(boardIndexes(parent).args()).toEqual(['--additional-urls', `${a},${b}`]);
    indexes.save([]);
    expect(boardIndexes(parent).list()).toEqual([]);
  });

  it('stages a selected library ZIP privately and rejects traversal, links and unrelated archives', async () => {
    const source = join(parent, 'lib.zip');
    const staged = join(parent, 'staged.zip');
    const pack = async (zip) => {
      await writeFile(source, await zip.generateAsync({ type: 'nodebuffer', platform: 'UNIX', compression: 'DEFLATE' }));
      return stageLibraryZip(source, staged);
    };
    await expect(pack(new JSZip().file('lib/../other.h', ''))).rejects.toThrow(/Invalid library path/);
    await expect(pack(new JSZip().file('lib/link.h', '../file', { unixPermissions: 0o120777 }))).rejects.toThrow(/Invalid library path/);
    await expect(pack(new JSZip().file('manifest.json', '{}'))).rejects.toThrow(/no Arduino library headers/i);
    const header = 'constexpr int value = 9;';
    await pack(new JSZip().file('Test/src/Test.h', header));
    const result = await JSZip.loadAsync(await readFile(staged));
    expect(await result.file('Test/src/Test.h').async('string')).toBe(header);
  });

  it('rejects missing or ambiguous primary files and oversized source imports', async () => {
    await writeFile(join(parent, 'Empty.h'), '');
    await expect(readSketchFolder(parent)).rejects.toThrow(/No .ino/);
    await writeFile(join(parent, 'One.ino'), '');
    await writeFile(join(parent, 'Two.ino'), '');
    await expect(readSketchFolder(parent)).rejects.toThrow(/Multiple .ino/);
    await rm(join(parent, 'Two.ino'));
    await writeFile(join(parent, 'Big.cpp'), Buffer.alloc(MAX_SKETCH_FILE_BYTES + 1));
    await expect(readSketchFolder(parent)).rejects.toThrow(/Big.cpp.*256 KB/);
  });
});

it('keeps the file and location for each distinct compiler message, including errors without a column', () => {
  const output = String.raw`C:\Work\My Sketch\Pins.h:4:7: fatal error: missing header
C:\Work\My Sketch\Pins.h:4:7: fatal error: missing header
/tmp/Main/Pins.cpp:4:7: error: missing header
Report.ino:8: warning: unused variable`;
  expect(parseCompilerDiagnostics(output)).toEqual([
    { file: 'Pins.h', line: 4, column: 7, severity: 'error', message: 'missing header' },
    { file: 'Pins.cpp', line: 4, column: 7, severity: 'error', message: 'missing header' },
    { file: 'Report.ino', line: 8, column: 1, severity: 'warning', message: 'unused variable' },
  ]);
});

it('maps ELF instructions to real sketch tabs, separating library paths, SRAM and legacy display names', () => {
  const listing = String.raw`008001b8 g     O .bss 00000004 count
0080011a g     O .bss 0000009d Serial
0000084a <setup>:
C:\Build\My_Sketch/My_Sketch.ino:2
 84a: 61 e0         ldi r22, 1
 84c: 0e 94 60 02   call 0x4c0
C:\Core\Led.cpp:1
 850: 08 95         ret
00000852 <setLed(bool)>:
C:\Build\My_Sketch/Led.cpp:1 (discriminator 4)
 852: 81 11         cpse r24, r1`;
  const files = [{ name: 'My_Sketch.ino', text: '\nline' }, { name: 'Led.cpp', text: 'line' }];
  const windows = parseAvrListing(listing, 'C:\\Build\\My_Sketch', files, 'My Sketch.ino');
  const sketch = '/private/var/folders/cs-ino-1/My_Sketch';
  const mac = listing.replaceAll('C:\\Build\\My_Sketch', sketch).replace('C:\\Core\\', '/Users/me/Library/Application Support/Arduino/');
  expect(parseAvrListing(mac, sketch, files, 'My Sketch.ino')).toEqual(windows);
  expect(windows).toEqual({
    sites: [
      { name: 'My Sketch.ino', line: 2, fn: 'setup', address: 0x84a, end: 0x850 },
      { name: 'Led.cpp', line: 1, fn: 'setLed(bool)', address: 0x852, end: 0x854 },
    ],
    globals: [{ name: 'count', address: 0x1b8, size: 4 }],
  });
});
