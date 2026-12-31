import type { editor, languages, Position } from 'monaco-editor';
import type { SketchFile } from '../../shared/arduinoSketch.mjs';
import { sketchTextError } from '../../shared/arduinoSketch.mjs';
import FormatWorker from './arduinoFormat.worker?worker';
import { callAtCursor, includeAtCursor, sketchSymbols, type SketchSymbol } from './arduinoSymbols';
import { ensureOfflineMonaco } from './monacoSetup';

const monaco = ensureOfflineMonaco();
const kinds = monaco.languages.CompletionItemKind;
const completionKinds = {
  function: kinds.Function, constant: kinds.Constant, type: kinds.Class,
  keyword: kinds.Keyword, variable: kinds.Variable,
};

export function sketchModelPath(id: string, name: string) {
  return `inmemory:///sketch/${id}/${encodeURIComponent(name)}`;
}

export function formatDocument(editor: editor.IStandaloneCodeEditor) {
  editor.focus();
  return editor.getAction('editor.action.formatDocument')?.run();
}

/** Scope all providers to one mounted sketch. Index even its unopened source tabs. */
export function installArduinoLanguage(
  editor: editor.IStandaloneCodeEditor,
  id: string,
  getFiles: () => SketchFile[],
  jump: (target: { name: string; line: number; column: number }) => void,
  reportError: (message: string) => void,
) {
  const selector = { language: 'cpp', scheme: 'inmemory' };
  const uriFor = (name: string) => monaco.Uri.parse(sketchModelPath(id, name));
  // Editing one tab replaces that file object; reuse the other tabs' declarations.
  const parsed = new WeakMap<SketchFile, SketchSymbol[]>();
  let cached: { files: SketchFile[]; index: Map<string, SketchSymbol> } | undefined;
  function symbols() {
    const files = getFiles();
    if (files !== cached?.files) cached = { files, index: sketchSymbols(files, parsed) };
    return cached.index;
  }

  function symbolAt(model: editor.ITextModel, position: Position) {
    const word = model.getWordAtPosition(position);
    if (!word || model !== editor.getModel()) return;
    const before = model.getLineContent(position.lineNumber).slice(0, word.startColumn - 1);
    const prefix = /\b(\w+\.)$/.exec(before)?.[1] ?? '';
    return symbols().get(prefix + word.word);
  }

  const completions = monaco.languages.registerCompletionItemProvider(selector, {
    triggerCharacters: ['.', '"', '<'],
    provideCompletionItems(model, position) {
      if (model !== editor.getModel()) return;
      const line = model.getLineContent(position.lineNumber);
      const include = includeAtCursor(line, position.column);
      if (include) {
        const range = new monaco.Range(position.lineNumber, include.start, position.lineNumber, include.end);
        const headers = getFiles().filter((f) => /\.h(pp)?$/i.test(f.name)).map((f) => f.name);
        return { suggestions: [...new Set([...headers, 'Arduino.h', 'Wire.h', 'SPI.h', 'EEPROM.h', 'SoftwareSerial.h'])]
          .map((name) => ({ label: name, insertText: name + include.suffix, kind: kinds.File, range })) };
      }
      const word = model.getWordUntilPosition(position);
      const before = line.slice(0, word.startColumn - 1);
      const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, position.column);
      const prefix = /\b(\w+\.)$/.exec(before)?.[1] ?? '';
      const suggestions: languages.CompletionItem[] = [];
      for (const symbol of symbols().values()) {
        if (prefix ? !symbol.name.startsWith(prefix) : symbol.name.includes('.')) continue;
        const name = symbol.name.slice(prefix.length);
        suggestions.push({
          label: name, insertText: name, range,
          kind: completionKinds[symbol.kind],
          detail: symbol.source ? `${symbol.detail}  ·  ${symbol.source.name}` : symbol.detail,
          sortText: (symbol.source ? '0' : '1') + name,
        });
      }
      return { suggestions };
    },
  });
  const hints = monaco.languages.registerSignatureHelpProvider(selector, {
    signatureHelpTriggerCharacters: ['(', ','],
    provideSignatureHelp(model, position) {
      if (model !== editor.getModel()) return;
      const call = callAtCursor(model.getValueInRange(new monaco.Range(
        Math.max(1, position.lineNumber - 16), 1, position.lineNumber, position.column,
      )));
      const symbol = call && symbols().get(call.name);
      if (!call || !symbol?.parameters?.length) return;
      return {
        value: {
          signatures: [{ label: symbol.detail, parameters: symbol.parameters.map((label) => ({ label })) }],
          activeSignature: 0, activeParameter: Math.min(call.parameter, symbol.parameters.length - 1),
        },
        dispose() {},
      };
    },
  });
  const hovers = monaco.languages.registerHoverProvider(selector, {
    provideHover(model, position) {
      const symbol = symbolAt(model, position);
      if (!symbol) return;
      const source = symbol.source ? `\n${symbol.source.name}:${symbol.source.line}` : '';
      return { contents: [{ value: '```cpp\n' + symbol.detail + '\n```' + source }] };
    },
  });
  const definitions = monaco.languages.registerDefinitionProvider(selector, {
    provideDefinition(model, position) {
      if (model !== editor.getModel()) return;
      const include = includeAtCursor(model.getLineContent(position.lineNumber), position.column);
      if (include) {
        const file = getFiles().find((f) => f.name.toLowerCase() === include.name.toLowerCase());
        if (file) return { uri: uriFor(file.name), range: new monaco.Range(1, 1, 1, 1) };
        return;
      }
      const target = symbolAt(model, position);
      if (!target?.source) return;
      const { name, line, column } = target.source;
      return { uri: uriFor(name), range: new monaco.Range(line, column, line, column + target.name.length) };
    },
  });
  const opener = monaco.editor.registerEditorOpener({
    openCodeEditor(source, uri, position) {
      if (source !== editor) return false;
      const file = getFiles().find((f) => uriFor(f.name).toString() === uri.toString());
      if (!file) return false;
      const start = position && 'startLineNumber' in position
        ? { lineNumber: position.startLineNumber, column: position.startColumn } : position;
      jump({ name: file.name, line: start?.lineNumber ?? 1, column: start?.column ?? 1 });
      return true;
    },
  });
  let cancelFormat: (() => void) | undefined;
  const formatting = monaco.languages.registerDocumentFormattingEditProvider(selector, {
    displayName: 'clang-format',
    provideDocumentFormattingEdits(model, options, token) {
      if (model !== editor.getModel() || token.isCancellationRequested) return;
      cancelFormat?.();
      const name = model.uri.path.split('/').pop()!;
      const version = model.getVersionId();
      const worker = new FormatWorker();
      return new Promise<languages.TextEdit[]>((resolve) => {
        const finish = (text?: string, error?: string) => {
          worker.terminate();
          subscription.dispose();
          cancelFormat = undefined;
          if (error) reportError(`Format failed: ${error}`);
          if (text === undefined || model.isDisposed() || model !== editor.getModel()
              || version !== model.getVersionId() || text === model.getValue()) return resolve([]);
          resolve([{ range: model.getFullModelRange(), text }]);
        };
        cancelFormat = () => finish();
        const subscription = token.onCancellationRequested(cancelFormat);
        worker.onerror = (e) => finish(undefined, e.message || 'Could not start clang-format.');
        worker.onmessage = ({ data }) => {
          const error = data.error || sketchTextError(name, data.text);
          if (error) finish(undefined, error);
          else finish(data.text);
        };
        worker.postMessage({ source: model.getValue(), name, tabSize: options.tabSize });
      });
    },
  });
  const shortcut = editor.addAction({
    id: 'arduino.format', label: 'Auto Format',
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyT],
    run: formatDocument,
  });
  return () => {
    cancelFormat?.();
    for (const provider of [completions, hints, hovers, definitions, opener, formatting, shortcut]) provider.dispose();
  };
}
