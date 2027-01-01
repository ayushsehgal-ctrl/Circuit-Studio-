import { useEffect, useRef, useState } from 'react';
import { formatBytes } from '../schemas/validation';
import type { VersionInfo } from '../storage/versions';
import { getPersistenceBackend, useCircuitStore } from '../store/useCircuitStore';
import type { SheetMode } from '../utils/drawingSheet';
import { createCheckpoint, restoreVersion } from '../utils/projectVersions';
import { DrawingSelector } from './DrawingSheets';
import { HistoryIcon } from './Icons';
import { StudioDialog } from './StudioDialog';
import { VersionComparison } from './VersionComparison';
import './VersionDialog.css';

const kind = { save: 'Save', checkpoint: 'Checkpoint', backup: 'Backup' };
const when = (v: VersionInfo) => new Date(v.savedAt).toLocaleString();

export default function VersionDialog({ close }: { close: () => void }) {
  const projectId = useCircuitStore((s) => s.projectId);
  const revision = useCircuitStore((s) => s.editRevision);
  const [scope, setScope] = useState(projectId);
  const [entries, setEntries] = useState<VersionInfo[]>();
  const [selected, setSelected] = useState('');
  const [compareId, setCompareId] = useState('');
  const [name, setName] = useState('');
  const [mode, setMode] = useState<SheetMode>(() => {
    const state = useCircuitStore.getState();
    return state.viewMode === 'pcb' ? 'pcb' : state.drawingMode;
  });
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const job = useRef<AbortController | null>(null);
  const db = getPersistenceBackend();
  useEffect(() => {
    let active = true;
    void db.listVersions().then((list) => { if (active) setEntries(list); })
      .catch((e) => { if (active) setError(e.message); });
    return () => { active = false; job.current?.abort(); };
  }, [db]);

  const projects = new Map<string, VersionInfo>();
  for (const v of entries ?? []) if (v.projectId !== projectId && !projects.has(v.projectId)) projects.set(v.projectId, v);
  const list = entries?.filter((v) => v.projectId === scope) ?? [];
  const from = list.find((v) => v.id === selected) ?? list[0];
  const to = list.find((v) => v.id === compareId && v !== from);

  function select(id: string) {
    setSelected(id);
    if (!id || id === compareId) setCompareId('');
    setMessage(''); setError(''); setDeleting(false);
  }

  async function run(action: 'create' | 'restore' | 'delete') {
    if (busy) return;
    const controller = new AbortController();
    const { signal } = controller;
    job.current = controller;
    setBusy(true); setError(''); setDeleting(false);
    try {
      if (action === 'restore') {
        setMessage('Saving the working copy before restoring…');
        await restoreVersion(from, signal);
        return; // Project replacement closes the dialog.
      }
      if (action === 'create') {
        setMessage('Creating checkpoint…');
        const v = await createCheckpoint(name, signal);
        signal.throwIfAborted();
        setEntries([v, ...(entries ?? [])]);
        setScope(projectId); setName(''); setCompareId(''); select(v.id);
        setMessage(`Created “${v.title}” on this device.`);
      } else {
        await db.deleteVersion(from);
        signal.throwIfAborted();
        setEntries(entries?.filter((v) => v !== from));
        if (list.length === 1) setScope(projectId);
        select(''); setMessage('Deleted local version.');
      }
    } catch (e) {
      if (!signal.aborted) { setMessage(''); setError(e instanceof Error ? e.message : String(e)); }
    } finally { if (!signal.aborted) setBusy(false); }
  }

  return <StudioDialog title="Version history" className="version-dialog" close={close} error={error}
    footer={deleting ? <>
      <span className="studio-hint">Permanently delete “{from.title}” from local history?</span>
      <button className="btn secondary" onClick={() => setDeleting(false)}>Cancel</button>
      <button className="btn danger" onClick={() => void run('delete')}>Confirm deletion</button>
    </> : <>
      <span className="studio-hint" role="status">{message || (from ? 'Restore backs up the working copy first. Save the restored project to write it to disk.'
        : 'Versions are stored on this device. Save a project file to share your work.')}</span>
      {from && <button className="btn secondary" disabled={busy} onClick={() => setDeleting(true)}>Delete version</button>}
      <button className="btn secondary" onClick={close}>{busy ? 'Cancel' : 'Close'}</button>
      <button className="btn primary" disabled={!from || busy} onClick={() => void run('restore')}><HistoryIcon />Restore version</button>
    </>}>
    <form className="version-create studio-line" onSubmit={(e) => { e.preventDefault(); void run('create'); }}>
      <input placeholder="Name this point in the working copy…" aria-label="Checkpoint name" data-initial-focus value={name}
        maxLength={100} onChange={(e) => setName(e.target.value)} disabled={busy || deleting} />
      <button className="btn primary" disabled={!entries || !name.trim() || busy || deleting}>Create checkpoint</button>
    </form>
    <div className="version-content">
      <div className="version-panel">
        <select aria-label="Project history" value={scope} disabled={busy || deleting} onChange={(e) => { setScope(e.target.value); select(''); }}>
          <option value={projectId}>Current project</option>
          {Array.from(projects.values(), (v) => <option key={v.projectId} value={v.projectId}>{v.projectName} · {when(v)}</option>)}
        </select>
        <div className="version-list" role="group" aria-label="Saved versions">
          {list.map((v) => <button key={v.id} disabled={busy || deleting} aria-pressed={v === from} onClick={() => select(v.id)}>
            <span>{kind[v.kind]} · {formatBytes(v.bytes)}</span>
            <strong>{v.title}</strong>
            <time dateTime={v.savedAt}>{when(v)}</time>
            <span>{v.parts} parts · {v.wires} wires</span>
          </button>)}
          {!list.length && <p className="empty-state">{entries ? 'No saved versions' : error ? 'History unavailable' : 'Reading history…'}</p>}
        </div>
        <p className="studio-muted">Up to 20 automatic versions or 100 MB per project. Named checkpoints stay until deleted.</p>
      </div>
      <div className="version-preview">
        {from ? <>
          <div className="studio-heading">
            <DrawingSelector mode={mode} change={setMode} />
            <label>Compare with <select aria-label="Compare with" value={to?.id ?? ''} disabled={busy || deleting}
              onChange={(e) => setCompareId(e.target.value)}>
              <option value="">Working copy</option>
              {list.filter((v) => v !== from).map((v) => <option key={v.id} value={v.id}>{v.title} · {when(v)}</option>)}
            </select></label>
          </div>
          <VersionComparison key={`${from.id}:${to?.id ?? revision}`} from={from} to={to} mode={mode} />
        </> : <div className="version-empty">
          <HistoryIcon size={30} /><h3>Compare your next edit</h3>
          <p>Name a checkpoint above or save a .csp file. Return here to see what moved, compare wiring or restore an earlier design.</p>
        </div>}
      </div>
    </div>
  </StudioDialog>;
}
