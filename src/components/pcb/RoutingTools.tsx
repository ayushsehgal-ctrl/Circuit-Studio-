import { useEffect, useRef, useState } from 'react';
import type { Board } from '../../pcb/board';
import type { Report } from '../../pcb/drc';
import { runFileJob } from '../../pcb/fileJobs';
import { useCircuitStore } from '../../store/useCircuitStore';
import { ChevronDownIcon, ExportIcon, FolderOpenIcon, SparklesIcon } from '../Icons';
import { BoardDialog } from './BoardDialog';
import { boardFileName, fileError, openBoardFile, quantity, saveBoardFile } from './boardFiles';

const state = useCircuitStore.getState;

export function RoutingTools({ board, width, report, disabled, done }: {
  board: Board; width: number; report?: Report; disabled: boolean; done: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');
  const task = useRef<AbortController | null>(null);
  const api = window.electronAPI?.pcb;
  useEffect(() => () => { task.current?.abort(); }, [board]);

  function cancel() {
    task.current?.abort();
    setOpen(false);
  }

  async function run(action: 'auto' | 'dsn' | 'ses') {
    if (task.current) return;
    setMessage('');
    const current = state();
    const job = new AbortController();
    const { signal } = job;
    task.current = job;
    const { rules } = board.layout;
    try {
      let ses;
      if (action === 'ses') {
        setBusy('Opening SES…');
        ses = (await openBoardFile('ses'))?.text;
      } else {
        setBusy('Preparing DSN…');
        if (action === 'auto') {
          if (!api || !await api.available()) {
            signal.throwIfAborted();
            setMessage(api ? 'Freerouting CLI is unavailable.' : 'Use DSN and SES files to route in the browser.');
            setOpen(true);
            return;
          }
          if (report && !report.airwires.length) throw new Error('No unrouted connections.');
        }
        const dsn = await runFileJob('dsn', { board, width }, signal);
        signal.throwIfAborted();
        if (action === 'dsn') {
          const name = await saveBoardFile(new TextEncoder().encode(dsn), `${boardFileName()}.dsn`, 'text/plain');
          if (name && !signal.aborted) {
            current.setStatus({ type: 'success', text: `Exported ${name}.` });
            setOpen(false);
          }
          return;
        }
        setBusy('Freerouting…');
        const stop = () => void api!.cancel();
        signal.addEventListener('abort', stop, { once: true });
        try {
          ses = await api!.route({ dsn, edge: rules.edgeClearance, width: rules.minWidth, clearance: rules.clearance });
        } finally {
          signal.removeEventListener('abort', stop);
        }
      }
      if (ses == null || signal.aborted) return;
      setBusy('Reading routes…');
      const layout = await runFileJob('ses', { board, text: ses }, signal);
      if (signal.aborted || current.circuit !== state().circuit || current.library !== state().library
        || current.projectSession !== state().projectSession) return;
      if (current.updatePcb(layout)) {
        const tracks = quantity(layout.tracks.length - board.layout.tracks.length, 'track');
        const vias = quantity(layout.vias.length - board.layout.vias.length, 'via');
        current.setStatus({ type: 'success', text: `Imported ${tracks} and ${vias}. See DRC for remaining connections.` });
        setOpen(false);
        done();
      }
    } catch (e) {
      if (!signal.aborted) {
        setMessage(fileError(e));
        current.setStatus({ type: 'error', text: fileError(e) });
      }
    } finally {
      task.current = null;
      setBusy('');
    }
  }

  return <div className="pcb-group">
    {busy ? <><span role="status">{busy}</span><button className="btn" onClick={cancel}>Cancel routing</button></> : <>
      <button className="btn" disabled={disabled || !report} onClick={() => void run('auto')} title="Route open connections with Freerouting">
        <SparklesIcon />Auto-route</button>
      <button className="btn" disabled={disabled} aria-label="Routing files" title="Freerouting · Export DSN or import SES"
        aria-haspopup="dialog" onClick={() => { setMessage(''); setOpen(true); }}><ChevronDownIcon size={12} /></button>
    </>}
    {open && <BoardDialog title="Freerouting · Routing files" close={cancel}>
      {message && <p className="board-notice">{message}</p>}
      <p>Export this board, route the DSN in Freerouting, then import its SES on the same layout. Existing tracks and vias are protected.</p>
      <div className="board-options">
        <button className="btn primary" disabled={!!busy} onClick={() => void run('dsn')}><ExportIcon /> Export DSN</button>
        <button className="btn" disabled={!!busy} onClick={() => void run('ses')}><FolderOpenIcon /> Import SES</button>
        {busy && <span role="status">{busy}</span>}
      </div>
      {window.electronAPI?.isMac ? <p>The Mac installer includes Freerouting. On macOS 13 and 14, install a Java 25 or newer JDK to use Auto-route. On macOS 15 or later it runs natively.</p>
        : <p>For desktop Auto-route on Windows x64, run <code>npm run setup:router</code> in the project folder or set <code>FREEROUTING_CLI</code> to the full path of Freerouting CLI 2.6.0 before launching Circuit Studio.</p>}
    </BoardDialog>}
  </div>;
}
