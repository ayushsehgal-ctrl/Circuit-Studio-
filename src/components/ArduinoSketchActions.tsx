import { useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  MAX_SKETCH_FILE_BYTES,
  sketchSourceNames,
  type SketchFile,
} from '../../shared/arduinoSketch.mjs';
import { ARDUINO_EXAMPLES, BARE_MINIMUM_SKETCH } from '../data/arduinoExamples';
import { useCircuitStore } from '../store/useCircuitStore';
import { downloadUint8Array } from '../utils/download';
import { desktopError } from '../utils/desktopError';
import { ArduinoSketchbook } from './ArduinoSketchbook';

async function readBrowserSketch(selected: File[], folder: boolean): Promise<SketchFile[]> {
  const folderName = selected[0].webkitRelativePath.split('/')[0];
  const sources = new Map(selected
    .filter((file) => !folder || file.webkitRelativePath.split('/').length === 2)
    .map((file) => [file.name, file]));
  const names = folder ? sketchSourceNames(folderName, [...sources.keys()]) : [selected[0].name];
  if (!/\.ino$/i.test(names[0])) throw new Error('Select an .ino sketch.');
  return Promise.all(names.map(async (name) => {
    const file = sources.get(name)!;
    if (file.size > MAX_SKETCH_FILE_BYTES) throw new Error(`“${name}” exceeds 256 KB.`);
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    return { name, text };
  }));
}

export function ArduinoSketchActions({ files, onReplace, onExamples }: {
  files: SketchFile[];
  onReplace: (files: SketchFile[]) => void;
  onExamples: () => void;
}) {
  const inoInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [showBook, setShowBook] = useState(false);
  const setStatus = useCircuitStore((s) => s.setStatus);
  const desktop = window.electronAPI;
  const main = files[0];

  function showError(err: unknown) {
    setStatus({ type: 'error', text: desktopError(err) });
  }

  function loadExample(id: string) {
    if (id === 'installed') return onExamples();
    const example = ARDUINO_EXAMPLES.find((ex) => ex.id === id);
    if (!example) return;
    onReplace([{ name: example.fileName, text: example.code }, ...(example.files ?? [])]);
    setStatus({ type: 'info', text: example.description });
  }

  async function openSketch(folder: boolean) {
    if (!desktop) {
      (folder ? folderInput : inoInput).current?.click();
      return;
    }
    try {
      if (folder) {
        const sources = await desktop.openSketchFolderDialog();
        if (sources) onReplace(sources);
      } else {
        const file = await desktop.openInoDialog();
        if (file) onReplace([{ name: file.name, text: file.text }]);
      }
    } catch (err) {
      showError(err);
    }
  }

  async function openBrowserFiles(input: HTMLInputElement, folder: boolean) {
    const selected = Array.from(input.files ?? []);
    input.value = '';
    if (!selected.length) return;
    try {
      onReplace(await readBrowserSketch(selected, folder));
    } catch (err) {
      showError(err);
    }
  }

  async function saveSketch() {
    try {
      if (files.length === 1) {
        if (desktop) {
          const saved = await desktop.saveInoDialog({ suggestedName: main.name, text: main.text });
          if (!saved) return;
          if (saved.name !== main.name) onReplace([{ ...main, name: saved.name }]);
          setStatus({ type: 'success', text: `Saved “${saved.name}”.` });
        } else {
          downloadUint8Array(new TextEncoder().encode(main.text), main.name, 'text/plain');
          setStatus({ type: 'success', text: `Downloaded “${main.name}”.` });
        }
      } else if (desktop) {
        const saved = await desktop.exportSketchFolderDialog(files);
        if (saved) setStatus({ type: 'success', text: `Exported ${files.length} files to “${saved.filePath}”.` });
      } else {
        const folder = main.name.slice(0, -4);
        const zip = new JSZip();
        for (const file of files) zip.file(`${folder}/${file.name}`, file.text);
        downloadUint8Array(await zip.generateAsync({ type: 'uint8array' }), `${folder}.zip`);
        setStatus({ type: 'success', text: `Downloaded “${folder}.zip” with ${files.length} files.` });
      }
    } catch (err) {
      showError(err);
    }
  }

  return (
    <div className="ide-toolbar-group">
      <button className="btn small secondary" title="New empty sketch" onClick={() =>
        onReplace([{ name: 'Sketch.ino', text: BARE_MINIMUM_SKETCH }])
      }>
        New
      </button>
      <button className="btn small secondary" onClick={() => void openSketch(false)} title="Open a single .ino file">
        Open .ino
      </button>
      <button className="btn small secondary" onClick={() => void openSketch(true)} title="Open the source files in an Arduino sketch folder">
        Open folder
      </button>
      <button className="btn small secondary" onClick={() => void saveSketch()} title="Save all sketch files to disk">
        {files.length === 1 ? 'Save .ino' : desktop ? 'Export folder' : 'Export ZIP'}
      </button>
      {desktop && <button className="btn small secondary" onClick={() => setShowBook(true)}>Sketchbook…</button>}
      {desktop && showBook && <ArduinoSketchbook api={desktop.sketchbook} files={files} onOpen={onReplace} onClose={() => setShowBook(false)} />}
      <input hidden ref={inoInput} type="file" accept=".ino" onChange={(e) => void openBrowserFiles(e.target, false)} />
      <input hidden ref={folderInput} type="file" webkitdirectory="" multiple onChange={(e) => void openBrowserFiles(e.target, true)} />
      <select className="ide-select" aria-label="Load Arduino example" value="" onChange={(e) => loadExample(e.target.value)}>
        <option value="">Examples…</option>
        {ARDUINO_EXAMPLES.map((ex) => <option key={ex.id} value={ex.id}>{ex.name}</option>)}
        {desktop && <option value="installed">Installed library examples…</option>}
      </select>
    </div>
  );
}
