import init, { format } from '@wasm-fmt/clang-format/vite';

// The editor only starts this worker on an explicit Format Document request.
self.onmessage = async ({ data }: MessageEvent<{ source: string; name: string; tabSize: number }>) => {
  try {
    await init();
    const style = JSON.stringify({
      BasedOnStyle: 'LLVM',
      IndentWidth: data.tabSize,
      ColumnLimit: 0,
      AllowShortFunctionsOnASingleLine: 'Empty',
      // Arduino headers may depend on the order of includes.
      SortIncludes: 'Never',
    });
    self.postMessage({ text: format(data.source, data.name, style) });
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
};
