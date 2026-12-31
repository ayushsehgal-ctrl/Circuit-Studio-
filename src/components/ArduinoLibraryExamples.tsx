import { useEffect, useRef, useState } from 'react';
import type { SketchFile } from '../../shared/arduinoSketch.mjs';
import type { ArduinoDesktopAPI, ArduinoLibraryExample } from '../types/electron';
import { desktopError } from '../utils/desktopError';
import { IdeDialog } from './IdeDialog';

export function ArduinoLibraryExamples({ api, fqbn, onOpen, onClose }: {
  api: ArduinoDesktopAPI;
  fqbn: string;
  onOpen: (files: SketchFile[]) => void;
  onClose: () => void;
}) {
  const mounted = useRef(false);
  const [examples, setExamples] = useState<ArduinoLibraryExample[] | null>(null);
  const [filter, setFilter] = useState('');
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    void api.libExamples(fqbn).then((items) => {
      if (!cancelled) setExamples(items);
    }).catch((err) => {
      if (!cancelled) setError(desktopError(err));
    });
    return () => { cancelled = true; mounted.current = false; };
  }, [api, fqbn]);

  async function open(id: string) {
    setOpening(true);
    try {
      const files = await api.openLibraryExample(fqbn, id);
      if (mounted.current) {
        onOpen(files);
        onClose();
      }
    } catch (err) {
      setError(desktopError(err));
      setOpening(false);
    }
  }

  const matches = examples?.filter((item) => item.id.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <IdeDialog title="Installed library examples" onClose={onClose}>
      <div className="ide-side-search">
        <input type="search" aria-label="Filter library examples" placeholder="Filter by library or sketch"
          value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <div className="modal-body ide-example-list">
        {error && <div className="ide-side-error" role="alert">{error}</div>}
        {!error && !examples && <span className="muted">Looking up examples for {fqbn}…</span>}
        {matches?.length === 0 && <span className="muted">{examples?.length ? 'No matching examples.' : `No examples installed for ${fqbn}.`}</span>}
        {matches?.map((item, index) => (
          <div key={item.id}>
            {matches[index - 1]?.library !== item.library && <strong>{item.library}</strong>}
            <button className="ide-tab-btn" disabled={opening} onClick={() => void open(item.id)}>{item.name}</button>
          </div>
        ))}
      </div>
      <div className="modal-footer">Open a copy on this Arduino. Use Undo to restore the previous sketch.</div>
    </IdeDialog>
  );
}
