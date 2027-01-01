import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { bounds, mm } from '../../pcb/geometry';
import type { PcbLayout } from '../../pcb/model';
import { quantity } from './boardFiles';
import './BoardDialog.css';

export function BoardDialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={ref} className="modal-card board-dialog" aria-label={title} onCancel={close} onKeyDown={(e) => e.stopPropagation()}>
    <header className="modal-header"><h3>{title}</h3>
      <button className="cad-icon-btn" aria-label="Close dialog" onClick={close}>×</button></header>
    <div className="modal-body">{children}</div>
  </dialog>;
}

export function BoardFacts({ layout, name, nets }: { layout: PcbLayout; name: string; nets: number }) {
  const { left, top, width, height } = bounds(layout.outline);
  const gap = Math.max(width, height) * 0.08;
  return <div className="board-facts">
    <svg aria-hidden="true" viewBox={`${left - gap} ${top - gap} ${width + 2 * gap} ${height + 2 * gap}`}>
      <path d={[layout.outline, ...layout.cutouts].map((points) => `M${points.map((p) => `${p.x} ${p.y}`).join(' ')}Z`).join(' ')}
        fillRule="evenodd" stroke="#8ac6a3" fill="#14554c" vectorEffect="non-scaling-stroke" />
      {layout.placements.map((p) => <circle key={p.instanceId} cx={p.x} cy={p.y} r={gap * 0.25} fill="#f4bf60" />)}
    </svg>
    <div><strong>{name}</strong>
      <p>{mm(width)} × {mm(height)} × {layout.thickness} mm · 2 layers</p>
      <p>{quantity(layout.placements.length, 'footprint')} · {quantity(nets, 'net')} · {quantity(layout.tracks.length, 'track')} · {quantity(layout.vias.length, 'via')}</p>
    </div>
  </div>;
}

export function ImportNotes({ layout }: { layout: PcbLayout }) {
  return layout.importNotes?.length ? <div className="board-notice">
    <strong>KiCad import notes</strong>
    <ul>{layout.importNotes.map((note) => <li key={note}>{note}</li>)}</ul>
  </div> : null;
}
