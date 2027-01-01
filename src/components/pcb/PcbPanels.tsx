import { useState } from 'react';
import { footprintFor, headerFootprint, type Board, type BoardPad, type BoardPart } from '../../pcb/board';
import type { BoardTarget, Report, Violation } from '../../pcb/drc';
import { bounds, drillShape, mm } from '../../pcb/geometry';
import { layerColor, layers, otherLayer, rectangle, type DesignRules, type Layer, type Pad, type PcbLayout, type Track, type Via } from '../../pcb/model';
import { useCircuitStore } from '../../store/useCircuitStore';
import type { ComponentDefinition } from '../../types/circuit';
import { BoardIcon, RotateIcon, SearchIcon, TraceIcon, TrashIcon } from '../Icons';
import { useTutorialHint } from '../tutorialHint';
import { quantity } from './boardFiles';

type Change = (patch: Partial<PcbLayout>) => void;

export function Dimension({ label, value, change, min = 0.01, max = 1000, step = 0.1, suffix = 'mm' }: {
  label: string; value: number; change: (n: number) => void; min?: number; max?: number; step?: number; suffix?: string;
}) {
  const { highlight } = useTutorialHint();
  return <label className="pcb-field"><span>{label}</span><span>
    {/* Use the saved value as the spinner's step base; a native min of 0.01
        would mark even 0.25 invalid at a 0.05 step. Enforce both bounds on commit. */}
    <input type="number" aria-label={label} key={value} aria-valuemin={min} max={max} step={step} defaultValue={mm(value)}
      {...(label === ruleNames.minWidth && highlight('pcb'))}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') e.currentTarget.value = String(mm(value));
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
      }}
      onBlur={({ currentTarget: el }) => {
        const n = el.valueAsNumber;
        el.value = String(mm(value));
        if (n >= min && n <= max && mm(n) !== mm(value)) change(mm(n));
      }} />{suffix}
  </span></label>;
}

export function LayerButtons({ layer, change, locked }: { layer: Layer; change: (l: Layer) => void; locked: boolean }) {
  return <div className="pcb-layer-pick" role="group" aria-label="Routing layer">
    {layers.map((side) => <button key={side} className="btn small" aria-pressed={side === layer} disabled={locked && side !== layer}
      onClick={() => change(side)} title={locked ? 'Place a via to change layers' : `${side === 'F.Cu' ? 'Front' : 'Back'} copper`}>
      <i style={{ background: layerColor[side] }} />{side}</button>)}
  </div>;
}

export function Navigator({ board, activeNet, partId, select, airwires, showAirwires, silkscreen, showSilk }: {
  board: Board; activeNet?: string; partId?: string; select: (target: BoardTarget | null) => void;
  airwires: boolean; showAirwires: (value: boolean) => void; silkscreen: boolean; showSilk: (value: boolean) => void;
}) {
  const { highlight } = useTutorialHint();
  const [filter, setFilter] = useState('');
  const matches = (s: string) => s.toLowerCase().includes(filter.trim().toLowerCase());
  const parts = board.parts.filter((p) => matches(`${p.label} ${p.name} ${p.footprint.name}`));
  const nets = [...board.nets.values()].filter((n) => matches(n.name) || n.pads.some((p) => matches(p.label)));
  return <aside className="pcb-navigator" aria-label="PCB navigator">
    <div className="pcb-heading"><BoardIcon size={16} /> PCB layout</div>
    <div className="pcb-layer-options">
      <label><input type="checkbox" checked={airwires} onChange={(e) => showAirwires(e.target.checked)} /> Airwires</label>
      <label><input type="checkbox" checked={silkscreen} onChange={(e) => showSilk(e.target.checked)} /> Silkscreen</label>
    </div>
    <label className="pcb-filter"><SearchIcon /><input type="search" aria-label="Find PCB item" placeholder="Find part or net"
      value={filter} onChange={(e) => setFilter(e.target.value)} /></label>
    <div className="pcb-scroll">
      <h3>Footprints <span>{parts.length}</span></h3>
      {parts.map((p) => <button key={p.instanceId} {...highlight('footprint', p.label)} className="pcb-item" aria-pressed={p.instanceId === partId}
        title={`${p.label} · ${p.name} · ${p.footprint.name}`} onClick={() => select({ kind: 'part', id: p.instanceId })}>
        <b>{p.label}</b><span>{p.name}</span></button>)}
      {!board.parts.length && <p>Add components in the schematic, or import a KiCad board.</p>}
      <h3>Nets <span>{nets.length}</span></h3>
      {nets.map((n) => <button key={n.id} className="pcb-item pcb-net" title={`${n.name}: ${n.pads.map((p) => p.label).join(', ')}`}
        aria-pressed={activeNet === n.id} onClick={() => select({ kind: 'net', id: n.id })}>
        <TraceIcon size={13} /><span>{n.name}</span><small>{n.pads.length}</small></button>)}
      {!board.nets.size && <p>Wire pins or name nets in the schematic to connect pads.</p>}
      {filter && !parts.length && !nets.length && <p>No matching parts or nets.</p>}
    </div>
    <button className="btn small pcb-schematic" {...highlight('schematic')} onClick={() => useCircuitStore.getState().setDrawingMode('schematic')}>
      Open schematic</button>
  </aside>;
}

const ruleNames: Record<keyof DesignRules, string> = {
  clearance: 'Copper clearance', edgeClearance: 'Edge clearance', minWidth: 'Min. track width', minDrill: 'Min. drill', minRing: 'Min. annular ring',
};

function PatternPicker({ part, def, patch }: { part: BoardPart; def: ComponentDefinition; patch: (data: Partial<BoardPart>) => void }) {
  const standard = footprintFor(def);
  const choices = [standard, ...[2.54, 5.08, 7.62, 10.16].map((pitch) => headerFootprint(def, pitch))];
  if (def.pins.length === 2) choices.push({ name: 'SMD · 0805', pads: def.pins.map((pin, i) => ({
    pinId: pin.id, x: i ? 1 : -1, y: 0, width: 1.1, height: 1.4, rotation: 0, radius: 0.16, layer: 'F.Cu', drill: 0,
  })) });
  const index = choices.findIndex((fp) => fp.name === part.footprint.name);
  return <select aria-label="Footprint pattern" value={index} disabled={standard.pads.some((p) => p.layer === 'hole')}
    onChange={(e) => patch({ footprint: choices[Number(e.target.value)] })}>
    {index === -1 && <option value={-1}>{part.footprint.name}</option>}
    {choices.map((fp, i) => <option key={i} value={i}>{fp.name}{!i && ' (default)'}</option>)}
  </select>;
}

function PadEditor({ part, pad, patch }: { part: BoardPart; pad: BoardPad; patch: (data: Partial<BoardPart>) => void }) {
  const local = part.footprint.pads.find((p) => p.pinId === pad.pinId)!;
  function update(data: Partial<Pad>) {
    const next = { ...local, ...data };
    next.radius = Math.min(next.width, next.height) * (local.radius / Math.min(local.width, local.height));
    if (next.layer === 'hole') {
      const { width, height, radius } = drillShape(next);
      Object.assign(next, { width, height, radius });
    }
    patch({ footprint: { name: 'Custom pads', pads: part.footprint.pads.map((p) => p === local ? next : p) } });
  }
  return <div className="pcb-pair">
    <Dimension label="Pad X" min={-1000} value={local.x} change={(x) => update({ x })} />
    <Dimension label="Pad Y" min={-1000} value={local.y} change={(y) => update({ y })} />
    {pad.layer !== 'hole' && <>
      <Dimension label="Pad width" value={local.width} change={(width) => update({ width })} />
      <Dimension label="Pad height" value={local.height} change={(height) => update({ height })} />
    </>}
    {pad.drill > 0 && <Dimension label="Drill" value={local.drill} max={local.slot?.length} change={(drill) => update({ drill })} />}
    {local.slot && <Dimension label="Slot length" value={local.slot.length} min={local.drill}
      change={(length) => update({ slot: { axis: local.slot!.axis, length } })} />}
  </div>;
}

export function Properties({ board, part, pad, track, via, activeNet, commit, patch, remove, select, route }: {
  board: Board; part?: BoardPart; pad?: BoardPad; track?: Track; via?: Via; activeNet?: string;
  commit: Change; patch: (data: Partial<BoardPart>) => void; remove: () => void;
  select: (target: BoardTarget | null) => void; route: (pad: BoardPad) => void;
}) {
  const { layout } = board;
  const def = useCircuitStore((s) => part ? s.library[s.circuit.instances.find((p) => p.id === part.instanceId)?.componentId ?? ''] : null);
  const box = bounds(layout.outline);
  const net = board.nets.get(activeNet ?? '');
  const sized = layout.outline.length === 4 && layout.outline.every((p) => (p.x === 0 || p.x === box.width) && (p.y === 0 || p.y === box.height));
  function editVia(values: Partial<Via>) {
    commit({ vias: layout.vias.map((v) => v === via ? { ...v, ...values } : v) });
  }
  return <div className="pcb-scroll">
    {(part || track || via || net) && <section>
      <h3>{pad ? 'Pad' : part ? 'Footprint' : track ? 'Track' : via ? 'Through via' : 'Net'}
        <button className="icon-btn" aria-label="Clear PCB selection" onClick={() => select(null)}>×</button></h3>
      {part && def && <>
        <strong>{pad?.label ?? `${part.label} · ${part.name}`}</strong>
        {pad ? <>
          <span className="pcb-note">{pad.layer === 'hole' ? 'Non-plated hole' : pad.layer === 'both' ? 'Plated through hole' : pad.layer} · local offset</span>
          <PadEditor part={part} pad={pad} patch={patch} />
          {pad.required && <button className="btn small primary" onClick={() => route(pad)}><TraceIcon /> Route from pad</button>}
          <button className="btn small" onClick={() => select({ kind: 'part', id: part.instanceId })}>Edit {part.label} footprint</button>
        </> : <>
          <PatternPicker part={part} def={def} patch={patch} />
          <div className="pcb-pair">
            <Dimension label="X" min={-10000} max={10000} value={part.x} change={(x) => patch({ x })} />
            <Dimension label="Y" min={-10000} max={10000} value={part.y} change={(y) => patch({ y })} />
            <Dimension label="Rotation" step={90} min={-360} max={360} suffix="°" value={part.rotation} change={(rotation) => patch({ rotation })} />
            <button className="btn small" onClick={() => patch({ rotation: (part.rotation + 90) % 360 })}><RotateIcon /> Rotate</button>
          </div>
          <button className="btn small" onClick={() => patch({ side: otherLayer(part.side) })}>Flip to {otherLayer(part.side)}</button>
          <details><summary>{quantity(part.footprint.pads.length, 'pad')}</summary>
            {board.pads.filter((p) => p.ref.instanceId === part.instanceId).map((p) =>
              <button className="pcb-item" key={p.id} onClick={() => select({ kind: 'pad', id: p.id })}><span>{p.label}</span></button>)}
          </details>
        </>}
      </>}
      {track && <>
        <span>{track.layer} · {Math.hypot(track.start.x - track.end.x, track.start.y - track.end.y).toFixed(2)} mm</span>
        <Dimension label="Track width" value={track.width} change={(width) => commit({ tracks: layout.tracks.map((t) => t === track ? { ...t, width } : t) })} />
        <button className="btn small" onClick={() => commit({ tracks: layout.tracks.map((t) => t === track ? { ...t, layer: otherLayer(t.layer) } : t) })}>
          Move to {otherLayer(track.layer)}</button>
      </>}
      {via && <div className="pcb-pair">
        <Dimension label="Via X" min={-1000} value={via.x} change={(x) => editVia({ x })} />
        <Dimension label="Via Y" min={-1000} value={via.y} change={(y) => editVia({ y })} />
        <Dimension label="Diameter" value={via.diameter} change={(diameter) => editVia({ diameter })} />
        <Dimension label="Drill" value={via.drill} change={(drill) => editVia({ drill })} />
      </div>}
      {(track || via) && <button className="btn small danger" onClick={remove}><TrashIcon />Delete {track ? 'track' : 'via'}</button>}
      {net && <><strong>{net.name} · {quantity(net.pads.length, 'pad')}</strong>
        {net.pads.map((p) => <button key={p.id} className="pcb-item" onClick={() => select({ kind: 'pad', id: p.id })}>
          <span>{p.label}</span><small>{p.layer}</small></button>)}
      </>}
    </section>}
    <section>
      <h3>Board <span>2 layers</span></h3>
      {sized ? <div className="pcb-pair">
        <Dimension label="Board width" min={1} max={10000} value={box.width} change={(w) => commit({ outline: rectangle(w, box.height) })} />
        <Dimension label="Board height" min={1} max={10000} value={box.height} change={(h) => commit({ outline: rectangle(box.width, h) })} />
      </div> : <span>{mm(box.width)} × {mm(box.height)} mm · custom profile</span>}
      <Dimension label="Thickness" min={0.1} max={20} value={layout.thickness} change={(thickness) => commit({ thickness })} />
      <span className="pcb-note">{quantity(layout.tracks.length, 'track')} · {quantity(layout.vias.length, 'via')}</span>
      {!!(layout.tracks.length || layout.vias.length) && <button className="btn small" onClick={() => { select(null); commit({ tracks: [], vias: [] }); }}>
        <TrashIcon size={12} /> Clear tracks and vias</button>}
      {layout.importNotes?.map((note) => <span className="pcb-note" key={note}>{note}</span>)}
    </section>
    <section>
      <h3>Design rules <span>mm</span></h3>
      {(Object.keys(ruleNames) as (keyof DesignRules)[]).map((key) => <Dimension key={key} label={ruleNames[key]}
        step={0.05} value={layout.rules[key]} max={100} change={(n) => commit({ rules: { ...layout.rules, [key]: n } })} />)}
    </section>
  </div>;
}

export function DesignChecks({ report, show }: { report?: Report; show: (issue: Violation) => void }) {
  return <div className="pcb-scroll" aria-label="PCB design rule check">
    <section>
      <h3>Design rule check</h3>
      {!report ? <span>Checking copper…</span> : report.count ? <>
        <strong>{quantity(report.count, 'issue')} · {report.airwires.length} unrouted</strong>
        <span className="pcb-note">Select an issue to locate it. Checks update with every edit.</span>
      </> : <strong className="pcb-ok">No design rule violations.</strong>}
    </section>
    {report?.issues.map((issue, i) => <button key={i} className="pcb-problem" data-rule={issue.code} onClick={() => show(issue)}>
      <b>{issue.code}</b>{issue.message}</button>)}
    {report && report.count > report.issues.length && <p>Showing the first {report.issues.length} issues.</p>}
  </div>;
}
