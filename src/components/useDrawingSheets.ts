import { useEffect, useState } from 'react';
import { prepareSheets } from '../utils/drawingExport';
import type { DrawingSheet, DrawingSource, SheetMode } from '../utils/drawingSheet';

interface DrawingResult { sheets?: DrawingSheet[]; error?: string }

export function useDrawingSheets(sources: DrawingSource[], mode: SheetMode): DrawingResult {
  const [state, setState] = useState<DrawingResult & { sources: DrawingSource[]; mode: SheetMode }>();
  useEffect(() => {
    if (!sources.length) return;
    const controller = new AbortController();
    void prepareSheets(sources, mode, controller.signal).then((sheets) => {
      if (!controller.signal.aborted) setState({ sources, mode, sheets });
    }).catch((e) => {
      if (!controller.signal.aborted) setState({ sources, mode, error: e.message });
    });
    return () => controller.abort();
  }, [sources, mode]);
  return state?.sources === sources && state.mode === mode ? state : {};
}
