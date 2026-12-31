import { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker.js?worker';

let initialized = false;

/**
 * Configures @monaco-editor/react to use the locally bundled `monaco-editor`
 * and local Vite web worker so the Arduino IDE works 100% offline with zero CDN fetches.
 */
export function ensureOfflineMonaco(): typeof monaco {
  if (!initialized) {
    initialized = true;
    const g = globalThis as unknown as {
      MonacoEnvironment?: { getWorker: (_moduleId: string, label: string) => Worker };
    };
    g.MonacoEnvironment = {
      getWorker() {
        return new editorWorker();
      },
    };
    loader.config({ monaco });
  }
  return monaco;
}
