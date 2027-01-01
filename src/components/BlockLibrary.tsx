import { useRef, useState } from 'react';
import type { BlockInfo } from '../storage/persistence';
import { getPersistenceBackend, useCircuitStore } from '../store/useCircuitStore';
import { downloadUint8Array, readFileAsUint8Array } from '../utils/download';

export function BlockLibrary() {
  const blocks = useCircuitStore((s) => s.blocks);
  const save = useCircuitStore((s) => s.saveBlock);
  const insert = useCircuitStore((s) => s.insertBlock);
  const remove = useCircuitStore((s) => s.deleteBlock);
  const hasSelection = useCircuitStore((s) => Boolean(s.selectedInstanceId || s.selectedWireId));
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const picker = useRef<HTMLInputElement>(null);

  async function run(operation: () => Promise<void>) {
    setError('');
    setBusy(true);
    try {
      await operation();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function add(bytes?: Uint8Array) {
    await save(name, bytes);
    setName('');
  }

  async function exportBlock(block: BlockInfo) {
    const data = await getPersistenceBackend().getBlock(block.id);
    if (!data) throw new Error('This block is no longer available.');
    const suggestedName = `${block.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.csp`;
    if (window.electronAPI) {
      await window.electronAPI.saveCspDialog({ data, filePath: null, suggestedName, forceDialog: true });
    } else downloadUint8Array(data, suggestedName);
  }

  return (
    <>
      <form className="sidebar-actions cad-form" onSubmit={(e) => { e.preventDefault(); void run(() => add()); }}>
        <label className="form-row">Block name
          <input value={name} placeholder="e.g. Status light" disabled={busy} onChange={(e) => setName(e.target.value)} maxLength={120} />
        </label>
        <button className="btn small primary" disabled={!name.trim() || !hasSelection || busy}>Save selection as block</button>
        <button type="button" className="btn small secondary" disabled={busy} onClick={() => {
          if (!window.electronAPI) return picker.current?.click();
          void run(async () => {
            const file = await window.electronAPI!.openCspDialog();
            if (file) await add(file.data);
          });
        }}>Import block (.csp)</button>
        <input hidden type="file" ref={picker} accept=".csp,.zip" onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void run(async () => add(await readFileAsUint8Array(file)));
        }} />
        {busy && <span role="status">Working…</span>}
        {error && <span role="alert">{error}</span>}
      </form>
      <div className="library-list">
        <p className="muted">Saved on this device. Place a block as an independent group, or export it to share.</p>
        {blocks.map((block) => (
          <div className="library-item" key={block.id}>
            <div className="library-item-name">{block.name}</div>
            <span className="library-item-meta">{block.parts} parts · {block.wires} wires</span>
            <div className="library-item-actions">
              <button className="btn tiny primary" disabled={busy} title={`Place ${block.name}`} onClick={() => void run(() => insert(block.id))}>Place</button>
              <button className="btn tiny secondary" disabled={busy} title="Export block as .csp" onClick={() => void run(() => exportBlock(block))}>.csp</button>
              <button className="btn tiny danger" disabled={busy} aria-label={`Delete block ${block.name}`}
                onClick={() => void run(() => remove(block.id))}>Delete</button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
