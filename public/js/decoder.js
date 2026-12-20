import { groupIndices } from './clusters.js';
import { decodeGeometry, loadGeometry } from './geometry.js';
import { decodeTile } from './tile-codec.js';

// DecompressionStream is native. Move the order recovery / vertex expansion
// off the input thread. A CSP-restricted worker may fail even after creation.
export function decoder() {
  let worker,
    responsive = false,
    disposed = false,
    next = 0;
  const groups = new WeakMap();
  const pending = new Map();
  function stopWorker() {
    worker?.terminate();
    worker = undefined;
    for (const job of pending.values()) job.reject(Error('Mesh worker stopped'));
    pending.clear();
  }
  try {
    worker = new Worker(new URL('./decode-worker.js?v=42.1', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { id, value, error, clusters } }) => {
      const job = pending.get(id);
      if (!job) return;
      pending.delete(id);
      if (!error) responsive = true;
      if (clusters) groups.set(value, clusters);
      if (error) job.reject(Error(error));
      else job.resolve(value);
    };
    worker.onmessageerror = worker.onerror = stopWorker;
  } catch {
    stopWorker();
  }
  return {
    groups,
    async decode(buffer, tile = false, name) {
      let transferred = false;
      const fallback = async () => {
        if (tile) return decodeTile(buffer);
        // A worker dying after taking ownership can retry a named shell
        // from the browser cache. Local tiles always retain their buffer.
        const bytes =
          transferred && !buffer.byteLength ? await loadGeometry(name) : decodeGeometry(buffer);
        groups.set(bytes, groupIndices(bytes, name === 'surround', true));
        return bytes;
      };
      if (!worker) return fallback();
      const id = next++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        // Copying the unpacked campus to a worker stalls input for tens of
        // milliseconds. Transfer only large, independently recoverable files
        // after a successful decode has verified worker availability.
        transferred =
          responsive &&
          !tile &&
          buffer instanceof ArrayBuffer &&
          (name === 'regions/shell' || name === 'surround');
        worker.postMessage({ id, buffer, tile, name }, transferred ? [buffer] : []);
      }).catch((e) => {
        pending.delete(id);
        if (!worker && !disposed) return fallback();
        throw e;
      });
    },
    stop() {
      disposed = true;
      stopWorker();
    },
  };
}
