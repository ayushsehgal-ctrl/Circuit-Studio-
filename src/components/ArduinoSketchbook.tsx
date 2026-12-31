import { useEffect, useRef, useState } from 'react';
import { sketchFilesError, type SketchFile } from '../../shared/arduinoSketch.mjs';
import type { ElectronDesktopAPI, SketchbookContents } from '../types/electron';
import { desktopError } from '../utils/desktopError';
import { IdeDialog } from './IdeDialog';

export function ArduinoSketchbook({ api, files, onOpen, onClose }: {
  api: ElectronDesktopAPI['sketchbook'];
  files: SketchFile[];
  onOpen: (sources: SketchFile[]) => void;
  onClose: () => void;
}) {
  const [book, setBook] = useState<SketchbookContents>();
  const [filter, setFilter] = useState('');
  const [name, setName] = useState(files[0].name.replace(/\.ino$/i, ''));
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    void api.list().then((result) => {
      if (!cancelled) setBook(result);
    }).catch((err) => {
      if (!cancelled) setError(desktopError(err));
    }).finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; mounted.current = false; };
  }, [api]);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setError('');
    setMessage('');
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setError(desktopError(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveCopy() {
    const base = name.trim();
    const copy = [{ name: `${base}.ino`, text: files[0].text }, ...files.slice(1)];
    const problem = sketchFilesError(copy);
    if (problem) throw new Error(problem);
    await api.save(copy);
    setFilter('');
    setBook(await api.list());
    setMessage(`Saved “${base}” to the sketchbook.`);
  }

  async function open(item: string) {
    const sources = await api.open(item);
    if (!mounted.current) return;
    onOpen(sources);
    onClose();
  }

  async function choose(reset = false) {
    const result = await api.choose(reset);
    if (result) {
      setFilter('');
      setBook(result);
    }
  }

  const matches = book?.names.filter((item) => item.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <IdeDialog title="Sketchbook" onClose={onClose}>
      <div className="modal-body ide-sketchbook" aria-busy={busy}>
        <code>{book?.dir}</code>
        <div className="ide-toolbar-group">
          <button className="btn small secondary" disabled={busy} onClick={() => void run(() => choose())}>Choose folder…</button>
          <button className="btn small secondary" disabled={busy || !book} onClick={() => void run(api.show)}>Show folder</button>
          <button className="btn small secondary" disabled={busy} onClick={() => void run(async () => setBook(await api.list()))}>Rescan</button>
          {!book?.isDefault && <button className="btn small secondary" disabled={busy} onClick={() => void run(() => choose(true))}>Use default</button>}
        </div>
        <form className="ide-side-search" onSubmit={(event) => { event.preventDefault(); void run(saveCopy); }}>
          <input value={name} aria-label="Sketchbook copy name" required maxLength={59} spellCheck={false}
            onChange={(e) => { setName(e.target.value); setError(''); setMessage(''); }} />
          <button className="btn small primary" disabled={busy || !book || !name.trim()}>Save a copy</button>
        </form>
        {error && <div className="ide-side-error" role="alert">{error}</div>}
        {message && <div role="status">{message}</div>}
        <div className="ide-side-search">
          <input type="search" aria-label="Find a sketch" placeholder="Find a sketch" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <div className="ide-example-list" aria-label="Saved sketches">
          {busy && <span className="muted">Reading sketchbook…</span>}
          {!busy && matches?.length === 0 && <span className="muted">{book?.names.length
            ? 'No matching sketches.' : 'Save a copy or choose a folder containing sketches such as Blink/Blink.ino.'}</span>}
          {matches?.map((item) => (
            <button key={item} className="ide-tab-btn" disabled={busy} onClick={() => void run(() => open(item))}>{item}</button>
          ))}
        </div>
      </div>
      <div className="modal-footer">Opening a sketch copies its files to this Arduino. Use Undo to restore the previous sketch.</div>
    </IdeDialog>
  );
}
