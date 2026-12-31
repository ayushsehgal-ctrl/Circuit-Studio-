import { useEffect, useId, useRef, type ReactNode } from 'react';

export function IdeDialog({ title, children, onClose }: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} className="modal-card ide-dialog" aria-labelledby={id}
      onCancel={onClose} onKeyDown={(e) => e.stopPropagation()}>
      <div className="modal-header">
        <h3 id={id}>{title}</h3>
        <button className="icon-btn" aria-label={`Close ${title}`} onClick={onClose}>×</button>
      </div>
      {children}
    </dialog>
  );
}
