import { useEffect, useRef, useState } from 'react';
import { runFileJob } from '../../pcb/fileJobs';
import type { KicadProject } from '../../pcb/kicad';
import { useCircuitStore } from '../../store/useCircuitStore';
import { saveProjectCsp } from '../../utils/projectFiles';
import { FolderOpenIcon } from '../Icons';
import { BoardDialog, BoardFacts, ImportNotes } from './BoardDialog';
import { fileError, openBoardFile, quantity } from './boardFiles';

export function ImportKicad({ disabled }: { disabled: boolean }) {
  const [file, setFile] = useState('');
  const [project, setProject] = useState<KicadProject>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dirty = useCircuitStore((s) => s.editRevision !== s.savedRevision);
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => { task.current?.abort(); }, []);

  function close() {
    task.current?.abort();
    task.current = null;
    setProject(undefined);
    setError('');
    setFile('');
    setSaving(false);
  }

  async function choose() {
    if (task.current) return;
    const job = new AbortController();
    task.current = job;
    try {
      const input = await openBoardFile('kicad_pcb');
      if (job.signal.aborted) return;
      if (!input) return close();
      setFile(input.name);
      const parsed = await runFileJob('kicad', input.text, job.signal);
      if (!job.signal.aborted) setProject(parsed);
    } catch (e) {
      if (!job.signal.aborted) setError(fileError(e));
    }
  }

  async function load(save: boolean) {
    const current = task.current;
    if (!current || !project || saving) return;
    if (save) {
      setSaving(true);
      const saved = await saveProjectCsp();
      if (current.signal.aborted) return;
      setSaving(false);
      if (!saved) return;
    }
    const state = useCircuitStore.getState();
    const projectName = file.replace(/\.kicad_pcb$/i, '').trim().slice(0, 120) || 'KiCad board';
    state.loadProject({ projectName, components: project.components, circuit: project.circuit,
      assets: [], imported: true, createdAt: new Date().toISOString() });
    state.setStatus({ type: 'success', text: `Imported ${file} · ${quantity(project.netCount, 'net')}. Save as a Circuit Studio project (.csp).` });
  }

  return <>
    <button className="btn" aria-haspopup="dialog" title="Open a .kicad_pcb as a new project" disabled={disabled}
      onClick={() => void choose()}><FolderOpenIcon />Import KiCad</button>
    {(file || error) && <BoardDialog title="Import KiCad PCB" close={close}>
      {error ? <p role="alert">{error}</p> : project ? <>
        <BoardFacts layout={project.circuit.pcb} nets={project.netCount} name={file} />
        <p>Open as a new project with linked schematic pin blocks. KiCad artwork, external 3D models and project-specific rules are not included.</p>
        <ImportNotes layout={project.circuit.pcb} />
        {dirty && <p className="board-notice">The current project has unsaved changes.</p>}
      </> : <p role="status">Reading {file}…</p>}
      <div className="board-options end">
        <button className="btn" onClick={close}>{error ? 'Close' : 'Cancel'}</button>
        {project && dirty && <button className="btn" disabled={saving} onClick={() => void load(false)}>Discard and import</button>}
        {project && <button className="btn primary" disabled={saving} onClick={() => void load(dirty)}>
          {saving ? 'Saving…' : dirty ? 'Save and import' : 'Import board'}</button>}
      </div>
    </BoardDialog>}
  </>;
}
