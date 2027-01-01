export function downloadUint8Array(
  bytes: Uint8Array,
  fileName: string,
  mimeType = 'application/zip'
): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function readFileAsUint8Array(file: File): Promise<Uint8Array> {
  return file.arrayBuffer().then((buf) => new Uint8Array(buf));
}

export async function saveProjectExport(project: string, suffix: string, data: Uint8Array, mimeType: string) {
  const suggestedName = `${(project.trim() || 'circuit').replace(/[^a-zA-Z0-9_-]/g, '_')}-${suffix}`;
  if (window.electronAPI) return (await window.electronAPI.exportFile({ suggestedName, data }))?.name;
  downloadUint8Array(data, suggestedName, mimeType);
  return suggestedName;
}
