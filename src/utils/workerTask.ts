/** Disposable workers let a closed dialog cancel even a CPU-bound operation. */
export function workerTask<T>(worker: Worker, message: unknown, signal: AbortSignal, transfer: Transferable[] = []): Promise<T> {
  let abort: () => void;
  return new Promise<T>((resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.throwIfAborted();
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data.result);
    worker.onerror = (e) => reject(new Error(e.message || 'Background operation failed.'));
    worker.onmessageerror = () => reject(new Error('Could not read the background result.'));
    worker.postMessage(message, transfer);
  }).finally(() => {
    worker.terminate();
    signal.removeEventListener('abort', abort);
  });
}
