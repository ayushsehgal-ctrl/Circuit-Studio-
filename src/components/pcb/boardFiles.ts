import { MAX_BOARD_BYTES } from '../../pcb/sexpr';
import { useCircuitStore } from '../../store/useCircuitStore';
import { downloadUint8Array } from '../../utils/download';

export async function openBoardFile(type: 'kicad_pcb' | 'ses') {
  const api = window.electronAPI?.pcb;
  if (api) return api.open(type);
  const file = await new Promise<File | null>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = `.${type}`;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
  if (!file) return null;
  if (file.size > MAX_BOARD_BYTES) throw new Error('Board file exceeds 16 MB.');
  return { name: file.name, text: await file.text() };
}

export function boardFileName() {
  return (useCircuitStore.getState().projectName.trim() || 'board').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 90);
}

export function quantity(count: number, unit: string) {
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

export async function saveBoardFile(data: Uint8Array, suggestedName: string, mime: string) {
  const api = window.electronAPI?.pcb;
  if (api) return (await api.save({ suggestedName, data }))?.name;
  downloadUint8Array(data, suggestedName, mime);
  return suggestedName;
}

export function fileError(err: unknown) {
  return (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': Error: /, '');
}
