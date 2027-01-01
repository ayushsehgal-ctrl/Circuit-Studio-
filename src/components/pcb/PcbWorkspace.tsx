import { useEffect, useMemo, useState } from 'react';
import { netId, resolveBoard, type Board, type BoardPad } from '../../pcb/board';
import type { BoardTarget, Report } from '../../pcb/drc';
import type { Layer, PcbLayout, Placement } from '../../pcb/model';
import { bendPoints, extendRoute, viaSize, type Bend, type Route } from '../../pcb/route';
import { useCircuitStore } from '../../store/useCircuitStore';
import { shortcutFromEvent, shortcutOwner, useShortcuts } from '../../store/useShortcuts';
import type { Vec2 } from '../../types/circuit';
import { ExportIcon, PointerIcon, TraceIcon } from '../Icons';
import { ExportPcb } from './ExportPcb';
import PcbCanvas from './PcbCanvas';
import { ImportKicad } from './ImportKicad';
import { DesignChecks, Dimension, LayerButtons, Navigator, Properties } from './PcbPanels';
import { RoutingTools } from './RoutingTools';
import './PcbWorkspace.css';

const state = useCircuitStore.getState;

function useDesignChecks(board: Board) {
  const [result, setResult] = useState<{ board: Board; report: Report }>();
  useEffect(() => {
    const worker = new Worker(new URL('../../pcb/checkWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<Report>) => setResult({ board, report: data });
    worker.onerror = () => state().setStatus({ type: 'error', text: 'PCB design checks failed.' });
    worker.postMessage(board);
    return () => worker.terminate();
  }, [board]);
  return result?.board === board ? result.report : undefined;
}

function initialSelection(board: Board): BoardTarget | null {
  const { selectedInstanceId, selectedWireId, circuit } = state();
  if (selectedInstanceId) return { kind: 'part', id: selectedInstanceId };
  const wire = circuit.wires.find((w) => w.id === selectedWireId);
  const net = wire && (netId(board, wire.from) ?? netId(board, wire.to));
  return net ? { kind: 'net', id: net } : null;
}

export default function PcbWorkspace() {
  const circuit = useCircuitStore((s) => s.circuit);
  const library = useCircuitStore((s) => s.library);
  const left = useCircuitStore((s) => s.libraryOpen);
  const right = useCircuitStore((s) => s.inspectorOpen);
  const fit = useCircuitStore((s) => s.fitViewNonce);
  const picking = useCircuitStore((s) => s.pickingProbe);
  const board = useMemo(() => resolveBoard(circuit, library), [circuit, library]);
  const { layout } = board;
  const report = useDesignChecks(board);
  const [selected, setSelected] = useState<BoardTarget | null>(() => initialSelection(board));
  const [checks, setChecks] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [focus, setFocus] = useState<{ at: Vec2; fit: number }>();
  const [airwires, showAirwires] = useState(true);
  const [silkscreen, showSilk] = useState(true);
  const [grid, setGrid] = useState(0.5);
  const [side, setSide] = useState<Layer>('F.Cu');
  const [width, setWidth] = useState(Math.max(0.25, layout.rules.minWidth));
  const [bend, setBend] = useState<Bend>('45°');
  const [routing, setRouting] = useState(false);
  const [viaMode, setViaMode] = useState(false);
  const [drawing, setDrawing] = useState<{ board: Board; route: Route }>();
  const draft = drawing?.board === board ? drawing.route : undefined;
  const layer = draft?.layer ?? side;
  const pad = selected?.kind === 'pad' ? board.pads.find((p) => p.id === selected.id) : undefined;
  const partId = selected?.kind === 'part' ? selected.id : pad?.ref.instanceId;
  const part = board.parts.find((p) => p.instanceId === partId);
  const track = selected?.kind === 'track' ? layout.tracks.find((t) => t.id === selected.id) : undefined;
  const via = selected?.kind === 'via' ? layout.vias.find((v) => v.id === selected.id) : undefined;
  const anchor = draft?.net ?? track?.net ?? via?.net;
  const activeNet = anchor ? netId(board, anchor) : selected?.kind === 'net' ? selected.id : pad?.netId;

  function select(target: BoardTarget | null) {
    setFocus(undefined);
    setSelected(target);
    setChecks(false);
    const id = target?.kind === 'part' ? target.id : target?.kind === 'pad'
      ? board.pads.find((p) => p.id === target.id)?.ref.instanceId : null;
    state().selectInstance(id ?? null);
  }
  function commit(data: Partial<PcbLayout>) {
    if (state().circuit === circuit) state().updatePcb({ ...layout, ...data });
  }
  function move(id: string, patch: Partial<Placement>) {
    commit({ placements: layout.placements.map((p) => p.instanceId === id ? { ...p, ...patch } : p) });
  }
  function remove() {
    if (track) commit({ tracks: layout.tracks.filter((t) => t !== track) });
    else if (via) commit({ vias: layout.vias.filter((v) => v !== via) });
    else return;
    select(null);
  }
  function cancel() {
    if (picking) state().pickProbe(null);
    setDrawing(undefined);
    setViaMode(false);
    setRouting(false);
  }
  function escape() {
    if (picking) return state().pickProbe(null);
    cancel();
    select(null);
  }
  function enableRouting() {
    if (picking) state().pickProbe(null);
    setRouting(true);
  }
  function finish(route: Route) {
    if (route.tracks.length || route.vias.length) {
      commit({ tracks: [...layout.tracks, ...route.tracks], vias: [...layout.vias, ...route.vias] });
    }
    setSide(route.layer);
    setDrawing(undefined);
    setViaMode(false);
  }
  function start(p: BoardPad) {
    enableRouting();
    setViaMode(false);
    select({ kind: 'pad', id: p.id });
    setDrawing({ board, route: { net: p.ref, layer: p.layer === 'F.Cu' || p.layer === 'B.Cu' ? p.layer : side,
      cursor: { x: p.x, y: p.y }, tracks: [], vias: [] } });
  }
  function step(p: Vec2, target: BoardTarget | null, invert: boolean) {
    const pin = target?.kind === 'pad' && board.pads.find((v) => v.id === target.id);
    const line = target?.kind === 'track' && layout.tracks.find((v) => v.id === target.id);
    const hole = target?.kind === 'via' && layout.vias.find((v) => v.id === target.id);
    const terminal = pin ? pin.ref : line ? line.net : hole ? hole.net : undefined;
    const warn = (text: string) => state().setStatus({ type: 'warning', text });
    if (!draft) {
      if (pin && pin.required) return start(pin);
      if (terminal && (line || hole)) {
        setDrawing({ board, route: { net: terminal, layer: line ? line.layer : side, cursor: p, tracks: [], vias: [] } });
        return;
      }
      return warn('Start at a connected pad, track or via. Wire new nets in the schematic.');
    }
    if (terminal && viaMode) return warn('Place the via away from existing pads, tracks and vias.');
    if (terminal && (netId(board, terminal) !== activeNet || (pin && pin.layer === 'hole'))) {
      return warn('Choose a pad or track on the same net.');
    }
    if ((pin && pin.layer !== 'both' && pin.layer !== layer) || (line && line.layer !== layer)) {
      return warn('Place a via to change layers before finishing here.');
    }
    const path = bendPoints(draft.cursor, p, bend, invert);
    const route = extendRoute(draft, path, width, viaMode ? viaSize(layout) : undefined);
    if (terminal) finish(route);
    else { setViaMode(false); setDrawing({ board, route }); }
  }
  function toggleChecks() {
    state().setInspectorOpen(true);
    setChecks(!right || !checks);
  }

  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null;
      if (e.defaultPrevented || e.repeat || e.isComposing || el?.closest('input,select,textarea,[contenteditable]')
        || document.querySelector('dialog[open], .modal-backdrop')) return;
      const key = shortcutFromEvent(e);
      const id = shortcutOwner(useShortcuts.getState().keys, key);
      if (id === 'cancelWire') escape();
      else if (picking) return;
      else if (draft && key === 'V' && !id) setViaMode(!viaMode);
      else if (key === 'X' && !id && !draft) enableRouting();
      else if (!draft && id === 'delete') remove();
      else if (!draft && (id === 'rotate' || id === 'rotateBack') && part) {
        move(part.instanceId, { rotation: (part.rotation + (id === 'rotate' ? 90 : 270)) % 360 });
      } else return;
      e.preventDefault();
    }
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  });

  return <main className="pcb-workspace">
    <div className="pcb-actions">
      <div className="pcb-group">
        <button className="btn" onClick={cancel} aria-pressed={!routing}><PointerIcon />Select</button>
        <button className="btn" onClick={enableRouting} aria-pressed={routing} title="Route a track (X)"><TraceIcon />Route</button>
        {draft && <>
          <button className="btn" aria-pressed={viaMode} onClick={() => setViaMode(!viaMode)} title="Via and switch layer (V)">Via</button>
          <button className="btn" onClick={() => finish(draft)}>Finish</button>
        </>}
      </div>
      <LayerButtons layer={layer} change={setSide} locked={!!draft} />
      <Dimension label="Width" value={width} step={0.05} max={100} change={setWidth} />
      {routing && <select aria-label="Track bend" value={bend} onChange={(e) => setBend(e.target.value as Bend)}>
        <option>45°</option><option>90°</option><option>Free</option>
      </select>}
      <label className="pcb-grid-select">Grid <select aria-label="PCB grid" value={grid} onChange={(e) => setGrid(Number(e.target.value))}>
        {[0.1, 0.25, 0.5, 1, 1.27, 2.54].map((n) => <option key={n} value={n}>{n} mm</option>)}
      </select></label>
      <div className="toolbar-spacer" />
      <RoutingTools {...{ board, width, report }} disabled={!!draft} done={() => { cancel(); select(null); }} />
      <button className="btn" aria-label="Design rule check" onClick={toggleChecks} aria-pressed={right && checks}>
        DRC <b className={report?.count ? 'pcb-warn' : 'pcb-ok'}>{report?.count ?? '…'}</b></button>
      <ImportKicad disabled={!!draft} />
      <button className="btn" aria-haspopup="dialog" disabled={!!draft || !report} onClick={() => setExporting(true)}
        title="Gerber, Excellon drill and 3D board files"><ExportIcon />Export PCB</button>
    </div>
    {exporting && report && <ExportPcb {...{ board, report }} close={() => setExporting(false)}
      review={() => { setExporting(false); state().setInspectorOpen(true); setChecks(true); }} />}
    <div className="pcb-body">
      {left && <Navigator {...{ board, activeNet, partId, select, airwires, showAirwires, silkscreen, showSilk }} />}
      <div className="pcb-center">
        <PcbCanvas key={fit} {...{ board, activeNet, selected, partId, layer, report, draft, airwires, silkscreen, grid, width, bend, routing }}
          focus={focus?.fit === fit ? focus.at : undefined}
          via={viaMode && !!draft} onSelect={select} onMove={move} onStep={step} onCancel={escape}
          onProbe={picking ? (p) => state().setProbe(picking, p.ref) : undefined}
          onFit={() => { setFocus(undefined); state().triggerFitView(); }} />
        <div className="pcb-hint">
          <span>{picking ? `Pick a pad for ${picking}. Readings use schematic connections. Esc cancels.`
            : routing ? draft ? viaMode ? 'Click to place a via and switch layers.' : 'Click for a corner or finish on the same net. Shift swaps the bend. Esc cancels.'
            : 'Click a connected pad, track or via to start. Esc cancels.' : 'Drag to move or pan · Wheel to zoom · R to rotate · X to route'}</span>
          <button onClick={toggleChecks} className={report?.airwires.length ? 'pcb-warn' : 'pcb-ok'}>
            {report ? `${report.airwires.length} unrouted` : 'Checking…'}</button>
        </div>
      </div>
      {right && <aside className="pcb-inspector" aria-label="PCB properties">
        <div className="pcb-tabs">
          <button aria-pressed={!checks} onClick={() => setChecks(false)}>Properties</button>
          <button aria-pressed={checks} onClick={() => setChecks(true)}>Checks {report?.count ?? '…'}</button>
        </div>
        {checks ? <DesignChecks report={report} show={(issue) => {
          select(issue.target ?? null);
          state().triggerFitView();
          setFocus(issue.at && { at: issue.at, fit: state().fitViewNonce });
          setChecks(true);
        }} /> : <Properties {...{ board, part, pad, track, via, activeNet, commit, remove, select }}
          patch={(patch) => part && move(part.instanceId, patch)} route={start} />}
      </aside>}
    </div>
  </main>;
}
