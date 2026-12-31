import { useState } from 'react';
import { DEFAULT_PREFERENCES, saveIdePreferences, type IdePreferences } from '../utils/idePreferences';
import { IdeDialog } from './IdeDialog';

export function ArduinoPreferences({ settings, onApply, onClose }: {
  settings: IdePreferences;
  onApply: (settings: IdePreferences) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(settings);
  const [error, setError] = useState('');
  const update = (patch: Partial<IdePreferences>) => setDraft({ ...draft, ...patch });

  function apply() {
    try {
      saveIdePreferences(draft);
      onApply(draft);
      onClose();
    } catch {
      setError('Could not save preferences to local storage.');
    }
  }

  return (
    <IdeDialog title="Arduino IDE preferences" onClose={onClose}>
      <div className="modal-body ide-settings">
        <strong>Editor</strong>
        <label>Font size
          <select className="ide-select" value={draft.fontSize} onChange={(e) => update({ fontSize: Number(e.target.value) })}>
            {Array.from({ length: 15 }, (_, i) => <option key={i} value={10 + i}>{10 + i} px</option>)}
          </select>
        </label>
        <label>Indentation
          <select className="ide-select" value={draft.tabSize} onChange={(e) => update({ tabSize: Number(e.target.value) as IdePreferences['tabSize'] })}>
            {[2, 4, 8].map((n) => <option key={n} value={n}>{n} spaces</option>)}
          </select>
        </label>
        <label>Show line numbers<input type="checkbox" checked={draft.lineNumbers} onChange={(e) => update({ lineNumbers: e.target.checked })} /></label>
        <label>Wrap long lines<input type="checkbox" checked={draft.wrap} onChange={(e) => update({ wrap: e.target.checked })} /></label>
        <label>Suggest completions while typing<input type="checkbox" checked={draft.suggestions} onChange={(e) => update({ suggestions: e.target.checked })} /></label>
        <strong>Build &amp; serial</strong>
        <label>Compiler warnings
          <select className="ide-select" value={draft.warnings} onChange={(e) => update({ warnings: e.target.value as IdePreferences['warnings'] })}>
            <option value="none">None</option><option value="default">Default</option>
            <option value="more">More</option><option value="all">All</option>
          </select>
        </label>
        <label>Verbose compile and upload<input type="checkbox" checked={draft.verbose} onChange={(e) => update({ verbose: e.target.checked })} /></label>
        <label>Serial input line ending
          <select className="ide-select" value={draft.lineEnding} onChange={(e) => update({ lineEnding: e.target.value as IdePreferences['lineEnding'] })}>
            <option value="none">None</option><option value="lf">Newline (LF)</option>
            <option value="cr">Carriage return (CR)</option><option value="crlf">Both (CR + LF)</option>
          </select>
        </label>
        {error && <div className="ide-side-error" role="alert">{error}</div>}
      </div>
      <div className="modal-footer">
        <button className="btn secondary" onClick={() => setDraft(DEFAULT_PREFERENCES)}>Restore defaults</button>
        <div className="toolbar-spacer" />
        <button className="btn secondary" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={apply}>Apply</button>
      </div>
    </IdeDialog>
  );
}
