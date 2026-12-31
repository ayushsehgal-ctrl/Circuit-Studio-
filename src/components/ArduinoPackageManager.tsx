import { useEffect, useState } from 'react';
import type { ArduinoCommandResult, ArduinoDesktopAPI } from '../types/electron';
import { desktopError } from '../utils/desktopError';
import { IdeDialog } from './IdeDialog';

interface PackageRow {
  id: string;
  name: string;
  version?: string;
  installed: boolean;
  installedVersion?: string;
  description?: string;
  author?: string;
}

async function findPackages(api: ArduinoDesktopAPI, boards: boolean, query: string): Promise<PackageRow[]> {
  if (boards) {
    if (!query) return (await api.coreList()).map((c) => ({
      id: c.id, name: c.name || c.id, installed: !!c.installed, version: c.latest, installedVersion: c.installed,
    }));
    const result = await api.coreSearch(query);
    if (result.error) throw new Error(result.error);
    return result.cores.map((c) => ({ ...c, version: c.latestVersion }));
  }
  const result = query ? await api.libSearch(query) : { libraries: await api.libList(), error: '' };
  if (result.error) throw new Error(result.error);
  return result.libraries.map((lib) => ({ ...lib, id: lib.name, description: lib.sentence }));
}

function BoardUrlsDialog({ api, urls, onClose, onSave }: {
  api: ArduinoDesktopAPI;
  urls: string[];
  onClose: () => void;
  onSave: () => void;
}) {
  const [text, setText] = useState(urls.join('\n'));
  const [error, setError] = useState('');
  async function save() {
    try {
      await api.setBoardUrls(text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
      onSave();
    } catch (err) { setError(desktopError(err)); }
  }

  return (
    <IdeDialog title="Additional Boards Manager URLs" onClose={onClose}>
      <div className="modal-body">
        <label htmlFor="ide-board-urls">Board package indexes, one URL per line</label>
        <textarea id="ide-board-urls" rows={6} spellCheck={false} placeholder="https://example.org/package_index.json"
          value={text} onChange={(e) => { setText(e.target.value); setError(''); }} aria-invalid={!!error} />
        <span className="muted">The Arduino index is included by default. After saving, use Update index to download package lists.</span>
        {error && <div className="ide-side-error" role="alert">{error}</div>}
      </div>
      <div className="modal-footer">
        <button className="btn secondary" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={() => void save()}>Save URLs</button>
      </div>
    </IdeDialog>
  );
}

export function ArduinoPackageManager({ api, boards, disabled, onClose, onCommand, onExamples }: {
  api: ArduinoDesktopAPI;
  boards: boolean;
  disabled: boolean;
  onClose: () => void;
  onExamples: () => void;
  onCommand: (run: () => Promise<ArduinoCommandResult | null>, success: string) => Promise<boolean>;
}) {
  const title = boards ? 'Boards Manager' : 'Library Manager';
  const [input, setInput] = useState('');
  const [search, setSearch] = useState({ query: '' });
  const [rows, setRows] = useState<PackageRow[] | null>(null);
  const [error, setError] = useState('');
  const [urls, setUrls] = useState<string[] | null>(null);
  const busy = disabled || !rows;

  useEffect(() => {
    let cancelled = false;
    void findPackages(api, boards, search.query).then((result) => {
      if (!cancelled) setRows(result);
    }).catch((err) => {
      if (cancelled) return;
      setError(desktopError(err));
      setRows([]);
    });
    return () => { cancelled = true; };
  }, [api, boards, search]);

  function reload(query = input.trim()) {
    setError('');
    setRows(null);
    setSearch({ query });
  }

  async function run(command: () => Promise<ArduinoCommandResult | null>, success: string) {
    if (await onCommand(command, success)) reload(search.query);
  }

  function changePackage(item: PackageRow, remove: boolean) {
    const install = boards ? api.coreInstall : api.libInstall;
    const uninstall = boards ? api.coreUninstall : api.libUninstall;
    void run(() => remove ? uninstall(item.id) : install(item.id), `${remove ? 'Removed' : 'Installed'} “${item.name}”.`);
  }

  return (
    <>
      <div className="ide-side-header">
        <span>{title}</span>
        <button className="icon-btn" aria-label={`Close ${title}`} onClick={onClose}>×</button>
      </div>
      <form className="ide-side-search" onSubmit={(e) => { e.preventDefault(); if (!busy) reload(); }}>
        <input type="search" value={input} onChange={(e) => setInput(e.target.value)}
          aria-label={boards ? 'Search board packages' : 'Search libraries'}
          placeholder={boards ? 'Search cores (e.g. avr, esp32)' : 'Search libraries (blank = installed)'} />
        <button className="btn tiny primary" disabled={busy}>Go</button>
      </form>
      <div className="ide-side-actions">
        {boards ? (
          <button className="btn tiny secondary" disabled={busy} onClick={() =>
            void api.getBoardUrls().then(setUrls).catch((err) => setError(desktopError(err)))
          }>Additional URLs…</button>
        ) : (
          <button className="btn tiny secondary" disabled={busy} onClick={async () => {
            if (await onCommand(api.libInstallZip, 'Installed library from ZIP.')) {
              setInput('');
              reload('');
            }
          }}>Install ZIP…</button>
        )}
        <button className="btn tiny secondary" disabled={busy} onClick={() =>
          void run(boards ? api.coreUpdateIndex : api.libUpdateIndex, `${boards ? 'Board' : 'Library'} index updated.`)
        }>Update index</button>
        {!boards && <button className="btn tiny secondary" disabled={busy} onClick={onExamples}>Library examples…</button>}
      </div>
      {urls && <BoardUrlsDialog api={api} urls={urls} onClose={() => setUrls(null)} onSave={() => {
        setUrls(null);
        reload(search.query);
      }} />}
      <div className="ide-side-list" aria-busy={busy}>
        {error && <div className="ide-side-error" role="alert">{error}</div>}
        {!rows && <span className="muted">Loading…</span>}
        {rows?.length === 0 && !error && (
          <span className="muted">{search.query ? 'No matching packages. Try updating the index.'
            : boards ? 'No board packages installed. Verify an Uno sketch to install Arduino AVR Boards.'
              : 'No libraries installed yet. Search above to install.'}</span>
        )}
        {rows?.map((item) => (
          <div key={item.id} className="ide-pkg-item">
            <div className="ide-pkg-head">
              <strong>{item.name}</strong><span className="ide-pkg-ver">{item.installedVersion || item.version}</span>
            </div>
            <div className="ide-pkg-desc">{boards ? item.id : item.description}</div>
            <div className="ide-pkg-foot">
              <span className="muted">{item.author || (item.installed ? 'Installed' : 'Not installed')}</span>
              {item.installedVersion && item.version && item.version !== item.installedVersion && (
                <button className="btn tiny primary" disabled={busy} onClick={() => changePackage(item, false)}>Install {item.version}</button>
              )}
              <button className={`btn tiny ${item.installed ? 'danger' : 'primary'}`} disabled={busy}
                onClick={() => changePackage(item, item.installed)}>{item.installed ? 'Remove' : 'Install'}</button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
