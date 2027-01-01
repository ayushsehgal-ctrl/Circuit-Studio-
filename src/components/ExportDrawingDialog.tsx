import { useEffect, useMemo, useRef, useState } from 'react';
import { useCircuitStore } from '../store/useCircuitStore';
import { saveProjectExport } from '../utils/download';
import { drawingTypes, exportDrawing, type DrawingFormat } from '../utils/drawingExport';
import type { Paper } from '../utils/drawingPdf';
import { drawingSource, sheetNames, type SheetMode } from '../utils/drawingSheet';
import { DrawingSelector, DrawingSheets } from './DrawingSheets';
import { useDrawingSheets } from './useDrawingSheets';
import { ExportIcon } from './Icons';
import { StudioDialog } from './StudioDialog';
import './ExportDrawingDialog.css';

export default function ExportDrawingDialog({ close }: { close: () => void }) {
  const project = useCircuitStore((s) => s.projectName);
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const [mode, setMode] = useState<SheetMode>(() => {
    const s = useCircuitStore.getState();
    return s.viewMode === 'pcb' ? 'pcb' : s.drawingMode;
  });
  const [format, setFormat] = useState<DrawingFormat>('pdf');
  const [dark, setDark] = useState(false);
  const [pins, setPins] = useState(true);
  const [numbers, setNumbers] = useState(true);
  const [silk, setSilk] = useState(true);
  const [paper, setPaper] = useState<Paper>('A4');
  const [pixels, setPixels] = useState(2400);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState('');
  const svg = useRef<SVGSVGElement>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const titles = useMemo(() => [`${project} · ${sheetNames[mode]}`], [project, mode]);
  const sources = useMemo(() => [drawingSource(circuit, library)], [circuit, library]);
  const { sheets, error: layoutError } = useDrawingSheets(sources, mode);
  const empty = !circuit.instances.length && !(mode === 'pcb' && circuit.pcb);
  const unplaced = mode === 'pcb' && !circuit.pcb;
  const missingWire = sheets && sheets[0].mode !== 'pcb' && circuit.wires.length !== Object.keys(sheets[0].routes).length;

  async function save() {
    if (!svg.current || busy) return;
    setError(''); setSaved(''); setBusy(true);
    const job = new AbortController();
    pending.current = job;
    try {
      const bytes = await exportDrawing(svg.current, format, paper, pixels, job.signal);
      job.signal.throwIfAborted();
      const name = await saveProjectExport(project, `${mode}.${format}`, bytes, drawingTypes[format]);
      if (name) setSaved(`Exported ${name}`);
    } catch (e) {
      if (!job.signal.aborted) setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }

  return <StudioDialog title="Export drawing" className="drawing-dialog" close={close}
    error={layoutError || error || (missingWire ? 'One or more wires have missing pins. Repair them before exporting.' : '')}
    footer={<>
      <span className="studio-hint" role="status">{saved || (unplaced && !empty ? 'Automatic PCB placement preview. Both copper layers shown from above.'
        : 'Full drawing · Excludes grid, selection and simulation overlays.')}</span>
      <button className="btn secondary" onClick={close}>{busy ? 'Cancel' : 'Close'}</button>
      <button className="btn primary" onClick={() => void save()} disabled={busy || empty || !sheets || missingWire}>
        <ExportIcon />{busy ? 'Exporting…' : `Export ${format.toUpperCase()}`}</button>
    </>}>
    <div className="drawing-content">
      <div className="drawing-main">
        <DrawingSelector mode={mode} change={(v) => { setMode(v); setSaved(''); setError(''); }} disabled={busy} />
        {empty ? <p className="empty-state">Place a part to export a drawing.</p>
          : sheets ? <DrawingSheets sheets={sheets} svgRef={svg} titles={titles} dark={dark} wireNumbers={numbers} pinNames={pins} silkscreen={silk} />
            : !layoutError && <p className="empty-state" role="status">Preparing drawing…</p>}
      </div>
      <fieldset disabled={busy} onChange={() => { setError(''); setSaved(''); }}>
        <label>Format<select data-initial-focus value={format} onChange={(e) => setFormat(e.target.value as DrawingFormat)}>
          <option value="pdf">PDF · Print</option><option value="png">PNG · Image</option><option value="svg">SVG · Vector</option>
        </select></label>
        {format === 'pdf' && <label>Paper<select value={paper} onChange={(e) => setPaper(e.target.value as Paper)}>
          <option>A4</option><option value="Letter">US Letter</option>
        </select></label>}
        {format === 'png' && <label>Long edge<select value={pixels} onChange={(e) => setPixels(+e.target.value)}>
          {[1200, 2400, 4096].map((n) => <option value={n} key={n}>{n} px</option>)}
        </select></label>}
        <p className="studio-muted">{format === 'pdf' ? 'One page at 300 dpi. Page orientation follows the drawing.' : format === 'svg'
          ? 'Scalable paths, labels and embedded symbol artwork.' : 'Lossless image with a solid background.'}</p>
        <h4>Appearance</h4>
        {mode === 'breadboard' && <label><input type="checkbox" checked={pins} onChange={(e) => setPins(e.target.checked)} />Pin names</label>}
        {mode === 'pcb' ? <label><input type="checkbox" checked={silk} onChange={(e) => setSilk(e.target.checked)} />Silkscreen</label>
          : <label><input type="checkbox" checked={numbers} onChange={(e) => setNumbers(e.target.checked)} />Wire numbers</label>}
        <label><input type="checkbox" checked={dark} onChange={(e) => setDark(e.target.checked)} />Dark background</label>
      </fieldset>
    </div>
  </StudioDialog>;
}
