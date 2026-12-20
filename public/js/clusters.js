// Build spatial clusters inside each existing material batch, with no
// extra requests or draw calls. The worker keeps glTF's vertex order.
import { primitives } from './geometry.js?v=42.1';
// Match indexed BufferGeometry.computeVertexNormals() including its face
// order, float32 accumulation and treatment of zero-area triangles. Doing
// this here avoids walking a million vertices in style() on the flight thread.
function normals(p, ix) {
  const n = new Float32Array(p.length);
  for (let j = 0; j < ix.length; j += 3) {
    const a = ix[j] * 3,
      b = ix[j + 1] * 3,
      c = ix[j + 2] * 3;
    const x = p[c] - p[b],
      y = p[c + 1] - p[b + 1],
      z = p[c + 2] - p[b + 2];
    const u = p[a] - p[b],
      v = p[a + 1] - p[b + 1],
      w = p[a + 2] - p[b + 2];
    const nx = y * w - z * v,
      ny = z * u - x * w,
      nz = x * v - y * u;
    for (let k = j; k < j + 3; k++) {
      const at = ix[k] * 3;
      n[at] += nx;
      n[at + 1] += ny;
      n[at + 2] += nz;
    }
  }
  for (let j = 0; j < n.length; j += 3) {
    const x = n[j],
      y = n[j + 1],
      z = n[j + 2];
    const scale = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
    n[j] *= scale;
    n[j + 1] *= scale;
    n[j + 2] *= scale;
  }
  return n;
}

export function groupIndices(glb, city, withNormals = false) {
  const { meshes } = primitives(new Uint8Array(glb));
  const step = city ? 194 : 42;
  return meshes.map(({ xyz, count, faces, indices }) => {
    if (!withNormals && indices < 1700) return null;
    const p = new Float32Array(glb, xyz, count * 3),
      ix = new Uint16Array(glb, faces, indices);
    const normal = withNormals ? normals(p, ix) : null;
    if (indices < 1700) return { normal };
    const map = new Map(),
      ids = new Uint16Array(indices / 3),
      rows = [];
    let previous, entry;
    for (let i = 0; i < indices; i += 3) {
      const a = ix[i] * 3,
        b = ix[i + 1] * 3,
        c = ix[i + 2] * 3;
      const cell =
        Math.floor((p[a] + p[b] + p[c]) / (3 * step)) * 8192 +
        Math.floor((p[a + 2] + p[b + 2] + p[c + 2]) / (3 * step));
      // Consecutive triangles on a facade often share the same grid cell.
      if (cell !== previous) {
        entry = map.get(cell);
        previous = cell;
      }
      if (!entry) {
        entry = {
          slot: rows.length,
          at: 0,
          size: 0,
          x: Infinity,
          y: Infinity,
          z: Infinity,
          X: -Infinity,
          Y: -Infinity,
          Z: -Infinity,
        };
        rows.push(entry);
        map.set(cell, entry);
      }
      ids[i / 3] = entry.slot;
      entry.size += 3;
      entry.x = Math.min(entry.x, p[a], p[b], p[c]);
      entry.X = Math.max(entry.X, p[a], p[b], p[c]);
      entry.y = Math.min(entry.y, p[a + 1], p[b + 1], p[c + 1]);
      entry.Y = Math.max(entry.Y, p[a + 1], p[b + 1], p[c + 1]);
      entry.z = Math.min(entry.z, p[a + 2], p[b + 2], p[c + 2]);
      entry.Z = Math.max(entry.Z, p[a + 2], p[b + 2], p[c + 2]);
    }
    if (rows.length <= 2 || rows.length > 65535) return normal ? { normal } : null;
    const bounds = new Float32Array(rows.length * 6);
    const sorted = new Uint16Array(indices);
    let end = 0;
    for (const r of rows) {
      r.at = end;
      const i = r.slot * 6;
      bounds[i] = end;
      bounds[i + 1] = r.size;
      bounds[i + 2] = (r.x + r.X) * 0.5;
      bounds[i + 3] = (r.y + r.Y) * 0.5;
      bounds[i + 4] = (r.z + r.Z) * 0.5;
      bounds[i + 5] = Math.hypot(r.X - r.x, r.Y - r.y, r.Z - r.z) * 0.5 + 0.04;
      end += r.size;
    }
    for (let i = 0; i < indices; i += 3) {
      const row = rows[ids[i / 3]],
        j = row.at;
      sorted[j] = ix[i];
      sorted[j + 1] = ix[i + 1];
      sorted[j + 2] = ix[i + 2];
      row.at += 3;
    }
    return { bounds, sorted, normal };
  });
}
