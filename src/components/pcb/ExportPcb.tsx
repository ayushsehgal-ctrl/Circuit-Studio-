import { useEffect, useMemo, useRef, useState } from 'react';
import { mimeTypeForModelFormat } from '../../formats/zipSecurity';
import type { Board } from '../../pcb/board';
import type { Report } from '../../pcb/drc';
import { drillCounts, type DrillType } from '../../pcb/drill';
import { runFileJob } from '../../pcb/fileJobs';
import { defaultPlot, type PlotSettings } from '../../pcb/gerber';
import { formatBytes } from '../../schemas/validation';
import { useCircuitStore } from '../../store/useCircuitStore';
import { ExportIcon } from '../Icons';
import { BoardDialog, BoardFacts, ImportNotes } from './BoardDialog';
import { BoardModelPreview } from './BoardModelPreview';
import { boardFileName, fileError, quantity, saveBoardFile } from './boardFiles';
import { Dimension } from './PcbPanels';

type Format = 'zip' | DrillType | 'glb' | 'stl';

function useModel(board: Board, format: Format, settings: PlotSettings, components: boolean) {
  const job = useMemo(() => ({ board, format, settings, components }), [board, format, settings, components]);
  const [result, setResult] = useState<{ job: typeof job; bytes?: Uint8Array; error?: string }>();
  useEffect(() => {
    if (job.format !== 'glb' && job.format !== 'stl') return;
    const task = new AbortController();
    const file = job.format === 'glb' ? runFileJob('glb', job, task.signal) : runFileJob('stl', job.board, task.signal);
    void file.then((bytes) => {
      if (!task.signal.aborted) setResult({ job, bytes });
    }, (e) => {
      if (!task.signal.aborted) setResult({ job, error: fileError(e) });
    });
    return () => task.abort();
  }, [job]);
  return result?.job === job ? result : undefined;
}

interface Props {
  board: Board;
  report: Report;
  review: () => void;
  close: () => void;
}

export function ExportPcb({ board, report, review, close }: Props) {
  const [format, setFormat] = useState<Format>('zip');
  const [settings, setSettings] = useState(defaultPlot);
  const [components, setComponents] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => { task.current?.abort(); }, [board]);
  const name = boardFileName();
  const counts = drillCounts(board);
  const model = useModel(board, format, settings, components);
  const isModel = format === 'glb' || format === 'stl';
  const drill = format === 'PTH' || format === 'NPTH';

  async function save() {
    if (task.current) return;
    const job = new AbortController();
    task.current = job;
    setError('');
    setBusy(true);
    try {
      let data: Uint8Array, filename: string, mime: string;
      if (isModel) {
        if (!model?.bytes) return;
        data = model.bytes;
        filename = `${name}.${format}`;
        mime = mimeTypeForModelFormat(format);
      } else if (drill) {
        data = await runFileJob('drill', { board, type: format }, job.signal);
        filename = `${name}-${format}.drl`;
        mime = 'text/plain';
      } else {
        data = await runFileJob('fabrication', { board, settings, name, issues: report.count, unrouted: report.airwires.length }, job.signal);
        filename = `${name}-Gerber.zip`;
        mime = 'application/zip';
      }
      job.signal.throwIfAborted();
      const saved = await saveBoardFile(data, filename, mime);
      if (saved && !job.signal.aborted) {
        useCircuitStore.getState().setStatus({ type: 'success', text: `Exported ${saved}.` });
        close();
      }
    } catch (e) {
      if (!job.signal.aborted) setError(fileError(e));
    } finally {
      task.current = null;
      setBusy(false);
    }
  }

  return <BoardDialog title="Export PCB" close={close}>
    <BoardFacts layout={board.layout} name={name} nets={board.nets.size} />
    {report.count ? <div className="board-options board-notice">
      <strong>{quantity(report.count, 'DRC issue')} · {report.airwires.length} unrouted</strong>
      <button className="btn" disabled={busy} onClick={review}>Review checks</button>
    </div> : <strong className="pcb-ok">No design rule violations.</strong>}
    <ImportNotes layout={board.layout} />
    <label className="board-format">Format
      <select aria-label="Export format" value={format} disabled={busy}
        onChange={(e) => { setFormat(e.target.value as Format); setError(''); }}>
        <option value="zip">Gerber + drill (.zip)</option>
        <option value="PTH" disabled={!counts.PTH}>Plated drill (.drl) · {counts.PTH}</option>
        <option value="NPTH" disabled={!counts.NPTH}>Non-plated drill (.drl) · {counts.NPTH}</option>
        <option value="glb">3D assembly (.glb)</option>
        <option value="stl">3D bare board (.stl)</option>
      </select>
    </label>
    {isModel ? <>
      {format === 'glb' ? <>
        <p>Color model in metres with copper, mask and silkscreen textures. Drag to orbit and scroll to zoom.</p>
        <label className="board-assembly"><input type="checkbox" checked={components} disabled={busy}
          onChange={(e) => setComponents(e.target.checked)} /> Include simplified component bodies and headers</label>
      </> : <p>Binary STL in millimetres, Z up. The board profile includes cutouts, drills and slots.</p>}
      {model?.bytes ? <BoardModelPreview bytes={model.bytes} format={format} /> : !model &&
        <div className="model-stage-wrapper board-model" role="status">Building model…</div>}
    </> : format === 'zip' ? <>
      <p>Front and back copper, solder mask, paste where used, board profile and separate plated and non-plated drill files.</p>
      <fieldset className="board-plot" disabled={busy}>
        <Dimension label="Mask expansion per side" min={0} max={0.5} step={0.01} value={settings.maskMargin}
          change={(maskMargin) => setSettings({ ...settings, maskMargin })} />
        <label><input type="checkbox" checked={settings.tentVias}
          onChange={(e) => setSettings({ ...settings, tentVias: e.target.checked })} /> Cover vias with solder mask</label>
        <label><input type="checkbox" checked={settings.silkscreen}
          onChange={(e) => setSettings({ ...settings, silkscreen: e.target.checked })} /> Generate silkscreen outlines and references</label>
      </fieldset>
    </> : <p>Metric Excellon · {format === 'PTH' ? 'through pads and vias' : 'non-plated mounting holes'}.
      Slots use G85. The origin is the lower left of the Gerber profile bounds.</p>}
    {(error || model?.error) && <p role="alert">{error || model?.error}</p>}
    <div className="board-options end">
      {model?.bytes && <span className="board-size">{name}.{format} · {formatBytes(model.bytes.byteLength)}</span>}
      {busy && <span role="status">Preparing export…</span>}
      <button className="btn" onClick={close}>Cancel</button>
      <button className="btn primary" disabled={busy || (isModel && !model?.bytes)} onClick={() => void save()}>
        <ExportIcon />Export {drill ? 'DRL' : format.toUpperCase()}</button>
    </div>
  </BoardDialog>;
}
