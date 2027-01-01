import { useLayoutEffect, useRef, type ReactNode } from 'react';
import './StudioDialog.css';

/** Native modal focus, including return to the launching control. */
export function StudioDialog({ title, className, close, children, footer, error }: {
  title: string; className: string; close: () => void; children: ReactNode; footer: ReactNode; error?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => dialog.close();
  }, []);
  return <dialog className={`modal-card studio-dialog ${className}`} ref={ref} aria-label={title}
    onCancel={(e) => { e.preventDefault(); close(); }} onKeyDown={(e) => e.stopPropagation()}>
    <div className="modal-header"><h3>{title}</h3>
      <button className="icon-btn" aria-label={`Close ${title}`} onClick={close}>×</button>
    </div>
    {children}
    {error && <div role="alert" className="studio-error">{error}</div>}
    <div className="modal-footer">{footer}</div>
  </dialog>;
}
