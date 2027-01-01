import { useEffect, useId, useRef, useState } from 'react';
import Editor from '@monaco-editor/react';
import type { editor as MonacoEditor } from 'monaco-editor';
import {
  MAX_SKETCH_FILES,
  sketchFilesError,
  sketchTextError,
  type SketchFile,
} from '../../shared/arduinoSketch.mjs';
import { useCircuitStore } from '../store/useCircuitStore';
import { shortcutLabel } from '../store/useShortcuts';
import type { SourceLine } from '../simulation/avrDebugger';
import type { CompilerDiagnostic } from '../types/electron';
import type { IdePreferences } from '../utils/idePreferences';
import { formatDocument, installArduinoLanguage, sketchModelPath } from '../utils/arduinoLanguage';
import { ensureOfflineMonaco } from '../utils/monacoSetup';
import { FilePlusIcon, TrashIcon } from './Icons';

const monaco = ensureOfflineMonaco();

export interface SketchSelection {
  name: string;
  line?: number;
  column?: number;
}

function FileNameDialog({
  files, renameIndex, onApply, onCancel,
}: {
  files: SketchFile[];
  renameIndex: number | null;
  onApply: (files: SketchFile[], name: string) => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const initialName = renameIndex === null ? '' : files[renameIndex].name;
  const [name, setName] = useState(initialName);
  const [error, setError] = useState('');

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    input.current?.setSelectionRange(0, Math.max(0, initialName.lastIndexOf('.')));
    return () => el.close();
  }, [initialName]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const nextName = name.trim();
    if (nextName === initialName && renameIndex !== null) return onCancel();
    const next = renameIndex === null
      ? [...files, { name: nextName, text: '' }]
      : files.map((file, index) => index === renameIndex ? { ...file, name: nextName } : file);
    const message = sketchFilesError(next);
    if (message) {
      setError(message);
      input.current?.focus();
      return;
    }
    onApply(next, nextName);
  }

  return (
    <dialog
      ref={dialog}
      className="modal-card ide-file-dialog"
      aria-labelledby="sketch-file-title"
      onCancel={onCancel}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form onSubmit={submit}>
        <div className="modal-header">
          <h3 id="sketch-file-title">{renameIndex === null ? 'Add sketch file' : 'Rename sketch file'}</h3>
        </div>
        <div className="modal-body">
          <div className="form-row">
            <label htmlFor="sketch-file-name">File name</label>
            <input
              id="sketch-file-name"
              ref={input}
              value={name}
              onChange={(e) => { setName(e.target.value); setError(''); }}
              aria-describedby="sketch-file-hint"
              aria-invalid={!!error}
              spellCheck={false}
              placeholder="e.g. Pins.h"
              required
            />
          </div>
          <div id="sketch-file-hint" className={error ? 'ide-side-error' : 'muted'} role={error ? 'alert' : undefined}>
            {error || (renameIndex === 0 ? 'The main sketch must end in .ino.' : 'Use .ino, .h, .hpp, .c or .cpp.')}
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn secondary" type="button" onClick={onCancel}>Cancel</button>
          <button className="btn primary" type="submit">{renameIndex === null ? 'Add file' : 'Rename'}</button>
        </div>
      </form>
    </dialog>
  );
}

export function ArduinoSketchEditor({
  files, selection, diagnostics, isLight, preferences, onSelect, onChange, breakpoints, pausedAt, onBreakpoint,
}: {
  files: SketchFile[];
  selection: SketchSelection;
  diagnostics: CompilerDiagnostic[];
  isLight: boolean;
  preferences: IdePreferences;
  onSelect: (selection: SketchSelection) => void;
  onChange: (files: SketchFile[], selectName?: string) => void;
  breakpoints: SourceLine[];
  pausedAt?: SourceLine;
  onBreakpoint?: (point: SourceLine) => void;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const models = useRef(new Map<string, MonacoEditor.ITextModel>());
  const sources = useRef(files);
  const [editor, setEditor] = useState<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const [dialog, setDialog] = useState<'add' | 'rename' | null>(null);
  const setStatus = useCircuitStore((s) => s.setStatus);
  const index = Math.max(0, files.findIndex((f) => f.name === selection.name));
  const active = files[index];

  useEffect(() => { sources.current = files; }, [files]);
  useEffect(() => {
    if (editor) return installArduinoLanguage(editor, id, () => sources.current, onSelect,
      (text) => setStatus({ type: 'error', text }));
  }, [editor, id, onSelect, setStatus]);

  // Monaco React switches models by path and restores each cursor, scroll position
  // and undo stack. It disposes only the visible model when the editor closes.
  useEffect(() => {
    const owned = models.current;
    return () => {
      for (const model of owned.values()) model.dispose();
      owned.clear();
    };
  }, []);

  useEffect(() => {
    const model = editor?.getModel();
    if (!model) return;
    models.current.set(active.name, model);
    for (const [name, cached] of models.current) {
      const source = files.find((file) => file.name === name);
      if (!source) {
        cached.dispose();
        models.current.delete(name);
      } else if (cached !== model && cached.getValue() !== source.text) {
        // Circuit undo/redo can change a file while its tab is in the background.
        cached.setValue(source.text);
      }
    }
  }, [editor, files, active.name]);

  useEffect(() => {
    const model = editor?.getModel();
    if (!model) return;
    const markers = diagnostics.filter((d) => d.file === active.name).map((d) => ({
      startLineNumber: d.line,
      startColumn: d.column,
      endLineNumber: d.line,
      endColumn: Math.max(d.column + 1, model.getLineMaxColumn(Math.min(d.line, model.getLineCount()))),
      message: d.message,
      severity: d.severity === 'error' ? monaco.MarkerSeverity.Error
        : d.severity === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Info,
    }));
    monaco.editor.setModelMarkers(model, 'arduino-cli', markers);
    return () => {
      if (!model.isDisposed()) monaco.editor.setModelMarkers(model, 'arduino-cli', []);
    };
  }, [editor, active.name, diagnostics]);

  useEffect(() => {
    if (!editor || !onBreakpoint) return;
    const toggle = (line: number) => onBreakpoint({ name: active.name, line });
    const mouse = editor.onMouseDown(({ target, event }) => {
      if (event.leftButton && target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN && target.position) {
        toggle(target.position.lineNumber);
      }
    });
    const shortcut = editor.addAction({
      id: 'arduino.breakpoint', label: 'Toggle Breakpoint', keybindings: [monaco.KeyCode.F9],
      run: () => toggle(editor.getPosition()!.lineNumber),
    });
    return () => { mouse.dispose(); shortcut.dispose(); };
  }, [editor, active.name, onBreakpoint]);

  useEffect(() => {
    const model = editor?.getModel();
    if (!model) return;
    const decorations: MonacoEditor.IModelDeltaDecoration[] = breakpoints.filter((point) => point.name === active.name)
      .map(({ line }) => ({
        range: new monaco.Range(line, 1, line, 1),
        options: { glyphMarginClassName: 'ide-breakpoint', glyphMarginHoverMessage: { value: 'Remove breakpoint (F9)' } },
      }));
    if (pausedAt?.name === active.name) {
      decorations.push({
        range: new monaco.Range(pausedAt.line, 1, pausedAt.line, 1),
        options: { isWholeLine: true, className: 'ide-paused-line' },
      });
    }
    const ids = model.deltaDecorations([], decorations);
    return () => { if (!model.isDisposed()) model.deltaDecorations(ids, []); };
  }, [editor, active.name, breakpoints, pausedAt]);

  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (editor && selection.name === active.name && selection.line) {
      editor.setPosition({ lineNumber: selection.line, column: selection.column ?? 1 });
      editor.revealLineInCenter(selection.line);
      editor.focus();
    }
  }, [editor, selection, active.name, index]);

  function edit(text: string) {
    if (text === active.text) return;
    const error = sketchTextError(active.name, text);
    if (error) {
      editor?.setValue(active.text);
      setStatus({ type: 'error', text: error });
      return;
    }
    onChange(files.map((file) => file === active ? { ...file, text } : file));
  }

  function tabKey(e: React.KeyboardEvent) {
    let target = index;
    switch (e.key) {
      case 'ArrowLeft': target = (index + files.length - 1) % files.length; break;
      case 'ArrowRight': target = (index + 1) % files.length; break;
      case 'Home': target = 0; break;
      case 'End': target = files.length - 1; break;
      case 'F2': e.preventDefault(); setDialog('rename'); return;
      default: return;
    }
    e.preventDefault();
    onSelect({ name: files[target].name });
    (list.current?.children[target] as HTMLButtonElement)?.focus();
  }

  function removeFile() {
    if (index === 0) return;
    onChange(files.filter((file) => file !== active), files[index - 1].name);
    setStatus({ type: 'info', text: `Removed “${active.name}” from this sketch. Use Undo to restore it.` });
  }

  return (
    <div className="ide-source">
      <div className="ide-file-bar">
        <div className="ide-files" ref={list} role="tablist" aria-label="Sketch files" onKeyDown={tabKey}>
          {files.map((file, i) => {
            const errors = diagnostics.filter((d) => d.file === file.name && d.severity === 'error').length;
            return (
              <button
                key={file.name}
                id={`${id}-tab-${i}`}
                role="tab"
                aria-controls={`${id}-editor`}
                aria-selected={index === i}
                tabIndex={index === i ? 0 : -1}
                title={i ? file.name : `${file.name} (main sketch)`}
                onClick={() => onSelect({ name: file.name })}
                onDoubleClick={() => setDialog('rename')}
              >
                <span>{file.name}</span>
                {errors > 0 && <span className="ide-tab-count err" aria-label={`${errors} errors`}>{errors}</span>}
              </button>
            );
          })}
        </div>
        <button
          className="cad-icon-btn" aria-label="Add sketch file" title="Add sketch file"
          disabled={files.length >= MAX_SKETCH_FILES} onClick={() => setDialog('add')}
        >
          <FilePlusIcon />
        </button>
        <div className="toolbar-spacer" />
        <button
          className="ide-tab-btn" title={shortcutLabel('Auto format active file (Ctrl+T)')} disabled={!editor}
          onClick={() => editor && void formatDocument(editor)}
        >Format</button>
        <button className="ide-tab-btn" title="Rename active file (F2)" onClick={() => setDialog('rename')}>Rename</button>
        <button
          className="cad-icon-btn danger-hover" aria-label="Delete sketch file"
          title={index ? `Remove ${active.name} from this sketch` : 'The main sketch is required'}
          disabled={index === 0} onClick={removeFile}
        >
          <TrashIcon />
        </button>
      </div>
      <div className="ide-editor-host" role="tabpanel" id={`${id}-editor`} aria-labelledby={`${id}-tab-${index}`}>
        <Editor
          height="100%"
          language="cpp"
          theme={isLight ? 'vs' : 'vs-dark'}
          path={sketchModelPath(id, active.name)}
          value={active.text}
          onChange={(value) => edit(value ?? '')}
          onMount={(mounted) => setEditor(mounted)}
          options={{
            ariaLabel: `Code editor: ${active.name}`,
            minimap: { enabled: false },
            glyphMargin: !!onBreakpoint,
            fontSize: preferences.fontSize,
            lineNumbers: preferences.lineNumbers ? 'on' : 'off',
            tabSize: preferences.tabSize,
            insertSpaces: true,
            detectIndentation: false,
            quickSuggestions: preferences.suggestions,
            suggestOnTriggerCharacters: preferences.suggestions,
            automaticLayout: true,
            scrollBeyondLastLine: false,
            wordWrap: preferences.wrap ? 'on' : 'off',
            renderWhitespace: 'selection',
          }}
        />
      </div>
      {dialog && (
        <FileNameDialog
          files={files}
          renameIndex={dialog === 'rename' ? index : null}
          onCancel={() => setDialog(null)}
          onApply={(next, name) => {
            setDialog(null);
            onChange(next, name);
            editor?.focus();
          }}
        />
      )}
    </div>
  );
}
