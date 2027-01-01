import { memo, useEffect, useState } from 'react';
import type { Comparison } from '../formats/projectJobs';
import type { VersionInfo } from '../storage/versions';
import type { DrawingSheet, SheetMode } from '../utils/drawingSheet';
import { compareVersions } from '../utils/projectVersions';
import type { VersionMarks } from '../utils/versionDiff';
import { DrawingSheets } from './DrawingSheets';
import { useDrawingSheets } from './useDrawingSheets';

function ChangeOutlines({ sheet, marks }: { sheet: DrawingSheet; marks: VersionMarks }) {
  if (sheet.mode === 'pcb') {
    const { layout, parts } = sheet.board;
    return <g fill="none" strokeWidth={0.48} strokeLinecap="round">
      {parts.map((p) => {
        const change = marks.placements.get(p.instanceId) ?? marks.parts.get(p.instanceId);
        const b = p.box;
        return change && <rect key={p.instanceId} data-change={change} strokeDasharray="1.2 0.6"
          x={(p.side === 'B.Cu' ? -b.right : b.left) - 0.4} y={b.top - 0.4} width={b.width + 0.8} height={b.height + 0.8}
          transform={`translate(${p.x} ${p.y}) rotate(${p.rotation})`} />;
      })}
      {layout.tracks.map((t) => marks.copper.has(t.id) && <line key={t.id} data-change={marks.copper.get(t.id)}
        x1={t.start.x} x2={t.end.x} y1={t.start.y} y2={t.end.y} strokeWidth={t.width + 0.4} opacity={0.8} />)}
      {layout.vias.map((v) => marks.copper.has(v.id) && <circle key={v.id} data-change={marks.copper.get(v.id)}
        cx={v.x} cy={v.y} r={v.diameter / 2 + 0.3} />)}
    </g>;
  }
  return <g fill="none" strokeWidth={0.85} strokeDasharray="2 1.25">
    {sheet.circuit.instances.map((p) => {
      if (!marks.parts.has(p.id)) return null;
      const { width, depth } = sheet.parts[p.componentId].dimensions;
      return <rect key={p.id} data-change={marks.parts.get(p.id)} rx={1.8} x={-width / 2 - 1.8} y={-depth / 2 - 1.8}
        width={width + 3.6} height={depth + 3.6} transform={`translate(${p.position.x} ${p.position.y}) rotate(${p.rotationDeg})`} />;
    })}
    {sheet.circuit.wires.map((w) => marks.wires.has(w.id) && <path key={w.id} data-change={marks.wires.get(w.id)}
      d={sheet.routes[w.id]?.svgPath} strokeWidth={1.6} opacity={0.8} />)}
  </g>;
}

const labels = { added: 'Added', removed: 'Removed', changed: 'Changed' };

function ComparedSheets({ data, mode, titles }: { data: Comparison; mode: SheetMode; titles: string[] }) {
  const { sheets, error } = useDrawingSheets(data.sources, mode);
  const groups = (Object.keys(labels) as (keyof typeof labels)[]).filter((key) => data.details[key].length);
  return <>
    {error ? <p className="studio-error" role="alert">{error}</p> : sheets ?
      <DrawingSheets sheets={sheets} dark titles={titles.map((name, i) =>
        mode === 'pcb' && !data.sources[i].circuit.pcb ? `${name} · Auto placement` : name)}
        annotation={(sheet) => <ChangeOutlines sheet={sheet} marks={data.marks} />} />
      : <p className="empty-state" role="status">Preparing drawings…</p>}
    <div className="version-changes" role="status">
      {groups.length ? groups.map((key) => <p key={key}>
        <strong data-change={key}>{labels[key]}</strong><span>{data.details[key].join(', ')}</span>
      </p>) : <p>No changes between these versions.</p>}
    </div>
  </>;
}

export const VersionComparison = memo(function VersionComparison({ from, to, mode }: {
  from: VersionInfo; to?: VersionInfo; mode: SheetMode;
}) {
  const [result, setResult] = useState<Comparison>();
  const [error, setError] = useState('');
  useEffect(() => {
    const job = new AbortController();
    void compareVersions(from, to, job.signal).then((comparison) => {
      if (!job.signal.aborted) setResult(comparison);
    }).catch((e) => { if (!job.signal.aborted) setError(e.message); });
    return () => job.abort();
  }, [from, to]);
  if (error) return <p className="studio-error" role="alert">{error}</p>;
  if (!result) return <p className="empty-state" role="status">Comparing projects…</p>;
  const caption = (v: VersionInfo) => `${v.title} · ${new Date(v.savedAt).toLocaleTimeString()}`;
  return <ComparedSheets data={result} mode={mode} titles={[caption(from), to ? caption(to) : 'Working copy']} />;
});
