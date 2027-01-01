import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useCircuitStore } from '../store/useCircuitStore';
import { searchCommands, shortcutFromEvent, shortcutHelp, shortcutLabel, useShortcuts } from '../store/useShortcuts';
import { commands, type CommandId } from '../utils/commands';
import { ResetIcon, SearchIcon, SlidersIcon } from './Icons';

export function CommandDialog({ editing, run, close }: {
  editing: boolean;
  run: (id: CommandId) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const listId = useId();
  const { keys, overrides, assign, resetAll } = useShortcuts();
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState<CommandId | null>(null);
  const [recording, setRecording] = useState<CommandId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const matches = searchCommands(keys, query).filter((id) => editing || id !== 'palette');
  const available = useCircuitStore(useShallow((s) => editing ? [] : matches.filter((id) => commands[id].enabled(s))));
  const active = highlight && available.includes(highlight) ? highlight : available[0];
  const title = editing ? 'Keyboard shortcuts' : 'Command palette';

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    search.current?.focus();
    return () => el.close();
  }, []);

  useLayoutEffect(() => {
    dialog.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active, query]);

  function navigate(e: KeyboardEvent<HTMLInputElement>) {
    if (editing || !active || e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      run(active);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = available.indexOf(active) + (e.key === 'ArrowDown' ? 1 : -1);
      setHighlight(available[(next + available.length) % available.length]);
    }
  }

  function record(e: KeyboardEvent<HTMLButtonElement>, id: CommandId) {
    if (recording !== id || e.key === 'Tab') return;
    e.preventDefault();
    if (e.key === 'Escape') {
      setRecording(null);
      setError(null);
      return;
    }
    if (e.repeat || ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
    const stroke = shortcutFromEvent(e);
    const message = stroke ? assign(id, stroke) : shortcutLabel(shortcutHelp);
    setError(message);
    if (!message) setRecording(null);
  }

  return (
    <dialog ref={dialog} className="modal-card command-dialog" aria-label={title} onCancel={close}
      onKeyDown={(e) => e.stopPropagation()}>
      <div className="command-header">
        <SearchIcon size={16} />
        <input ref={search} autoComplete="off" spellCheck={false} value={query}
          role={editing ? 'searchbox' : 'combobox'} aria-expanded={editing ? undefined : true}
          aria-controls={listId} aria-autocomplete={editing ? undefined : 'list'}
          aria-activedescendant={active ? `${listId}-${active}` : undefined}
          aria-label={editing ? 'Search shortcuts' : 'Search commands'}
          placeholder={editing ? 'Find a command or shortcut…' : 'Search commands…'}
          onChange={(e) => { setQuery(e.target.value); setHighlight(null); setError(null); }} onKeyDown={navigate} />
        <button className="icon-btn" aria-label={`Close ${title}`} onClick={close}>×</button>
      </div>
      {editing && <div className="command-strip">
        <strong>Keyboard shortcuts</strong>
        <button className="btn small" disabled={!Object.keys(overrides).length} onClick={() => setError(resetAll())}>Reset all</button>
      </div>}
      <div id={listId} className="command-list" role={editing ? 'group' : 'listbox'} aria-label={title}>
        {matches.map((id) => {
          const { name, group } = commands[id];
          const binding = shortcutLabel(keys[id].join(' / '));
          const label = <><span className="command-group">{group}</span><span className="command-name">{name}</span></>;
          if (editing) return (
            <div className="command-row" key={id}>
              {label}
              <button className="btn shortcut-key" aria-label={`Edit shortcut for ${name}`} aria-pressed={recording === id}
                onClick={(e) => { e.currentTarget.focus(); setRecording(recording === id ? null : id); setError(null); }}
                onKeyDown={(e) => record(e, id)} onBlur={() => setRecording(null)}>
                {recording === id ? 'Press keys…' : binding || 'Set keys'}
              </button>
              <button className="cad-icon-btn" title="Clear shortcut" disabled={!binding} aria-label={`Clear shortcut for ${name}`}
                onClick={() => setError(assign(id, ''))}>×</button>
              <button className="cad-icon-btn" title="Restore default" disabled={overrides[id] === undefined}
                aria-label={`Reset shortcut for ${name}`} onClick={() => setError(assign(id, null))}><ResetIcon size={13} /></button>
            </div>
          );
          return (
            <button className="command-row" key={id} id={`${listId}-${id}`} role="option" tabIndex={-1}
              aria-selected={active === id} disabled={!available.includes(id)}
              onMouseMove={() => setHighlight(id)} onMouseDown={(e) => e.preventDefault()} onClick={() => run(id)}>
              {label}{binding && <kbd>{binding}</kbd>}
            </button>
          );
        })}
        {!matches.length && <p role="status">No matching commands.</p>}
      </div>
      {error && <div className="shortcut-error" role="alert">{error}</div>}
      <div className="command-strip">
        {editing ? <>
          <span>{recording ? 'Press the new shortcut or Esc to cancel.' : 'Click a binding to change it. Saved on this device.'}</span>
          <button className="btn small" onClick={() => run('palette')}>Commands</button>
        </> : <>
          <span>↑ ↓ Navigate · Enter Run · Esc Close</span>
          <button className="btn small" onClick={() => run('shortcuts')}><SlidersIcon size={13} /> Keyboard shortcuts</button>
        </>}
      </div>
    </dialog>
  );
}
