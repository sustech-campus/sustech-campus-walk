import { groupIndices } from './clusters.js?v=42.1';
import { decodeGeometry } from './geometry.js?v=42.1';
import { decodeTile } from './tile-codec.js?v=42.1';
self.onmessage = ({ data: { id, buffer, tile, name } }) => {
  try {
    const value = tile ? decodeTile(buffer) : decodeGeometry(buffer);
    const clusters = !tile ? groupIndices(value, name === 'surround', true) : null;
    const transfer = tile ? Object.values(value).map((a) => a.buffer) : [value];
    if (clusters)
      for (const c of clusters) {
        if (c?.normal) transfer.push(c.normal.buffer);
        if (c?.sorted) transfer.push(c.sorted.buffer, c.bounds.buffer);
      }
    self.postMessage({ id, value, clusters }, transfer);
  } catch (e) {
    self.postMessage({ id, error: String(e) });
  }
};
