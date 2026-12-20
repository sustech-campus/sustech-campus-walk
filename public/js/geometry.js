// A reversible filter for the indexed GLBs used by the scene.
// The GLB header, scene description, colors and padding stay byte-for-byte intact.
// Coordinates are stored as raw float32 bits in first-use order. A small table
// following the GLB restores the source vertex order, including X-coordinate ties.
const magic = 'SCG1';

export function primitives(bytes) {
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const length = header.getUint32(8, true);
  const jsonEnd = 20 + header.getUint32(12, true);
  if (header.getUint32(0, true) !== 0x46546c67 || length > bytes.length || jsonEnd + 8 > length)
    throw Error('Invalid campus geometry header');
  const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, jsonEnd)));
  const meshes = [];
  let tail = length;
  const used = new Set();
  function section(index, format, size) {
    const a = gltf.accessors[index];
    const view = gltf.bufferViews[a.bufferView];
    const start = jsonEnd + 8 + (view.byteOffset || 0);
    if (
      a.componentType !== format ||
      a.byteOffset ||
      view.byteStride ||
      used.has(a.bufferView) ||
      view.byteLength !== a.count * size ||
      start + view.byteLength > length
    )
      throw Error('Unsupported geometry layout');
    used.add(a.bufferView);
    return [start, a.count];
  }
  for (const mesh of gltf.meshes) {
    for (const p of mesh.primitives) {
      const [xyz, count] = section(p.attributes.POSITION, 5126, 12);
      const [faces, indices] = section(p.indices, 5123, 2);
      if (!count || count > 65535) throw Error('Unsupported vertex count');
      meshes.push({ xyz, count, faces, indices, correction: tail });
      tail += count * 2;
    }
  }
  return { length, meshes, tail };
}

// The exporter sorts positions lexicographically. Predict that order from X
// alone with three stable radix passes, leaving mostly zeros in the correction.
export function sortByX(x) {
  let a = new Uint16Array(x.length),
    b = new Uint16Array(x.length);
  const bins = new Uint32Array(2048);
  for (let i = 0; i < x.length; i++) a[i] = i;
  for (let shift = 0; shift < 32; shift += 11) {
    bins.fill(0);
    for (let i = 0; i < x.length; i++) {
      const v = x[i];
      bins[((v ^ ((v >> 31) | 0x80000000)) >>> shift) & 2047]++;
    }
    let end = 0;
    for (let i = 0; i < bins.length; i++) {
      end += bins[i];
      bins[i] = end;
    }
    for (let i = x.length - 1; i >= 0; i--) {
      const v = x[a[i]];
      const key = ((v ^ ((v >> 31) | 0x80000000)) >>> shift) & 2047;
      b[--bins[key]] = a[i];
    }
    [a, b] = [b, a];
  }
  return a;
}

export function decodeGeometry(input) {
  const data = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (new TextDecoder().decode(data.subarray(0, 4)) !== magic)
    throw Error('Unknown campus geometry version');
  const src = data.subarray(4);
  const { length, meshes, tail } = primitives(src);
  if (src.length !== tail) throw Error('Truncated campus geometry');
  const glb = new ArrayBuffer(length);
  new Uint8Array(glb).set(src.subarray(0, length));
  for (const { xyz, count, faces, indices, correction } of meshes) {
    const coords = new Int32Array(glb, xyz, count * 3);
    const order = new Uint16Array(count);
    const axis = new Int32Array(count);
    for (let k = 0; k < 3; k++) {
      const p = xyz + k * 4 * count;
      let bits = 0;
      for (let i = 0; i < count; i++) {
        const j = p + i;
        const d =
          src[j] | (src[j + count] << 8) | (src[j + 2 * count] << 16) | (src[j + 3 * count] << 24);
        bits = (bits + ((d >>> 1) ^ -(d & 1))) | 0;
        axis[i] = bits;
      }
      if (k === 0) {
        const rank = sortByX(axis);
        for (let i = 0; i < count; i++) {
          const j = correction + i;
          order[rank[i]] = i + (src[j] | (src[j + count] << 8));
        }
      }
      for (let i = 0; i < count; i++) coords[order[i] * 3 + k] = axis[i];
    }
    const triangles = new Uint16Array(glb, faces, indices);
    let next = 0;
    for (let i = 0; i < indices; i++) {
      const back = src[faces + i] | (src[faces + indices + i] << 8);
      triangles[i] = order[next - back];
      if (back === 0) next++;
    }
  }
  return glb;
}

export async function loadGeometry(name, progress, decode = decodeGeometry) {
  const response = await fetch(new URL('../assets/' + name + '.geo?v=42.1', import.meta.url), {
    priority: name === 'surround' ? 'low' : 'high',
  });
  if (!response.ok) throw Error('Missing geometry: ' + name);
  let body = response.body;
  const total = Number(response.headers.get('Content-Length'));
  if (progress && total) {
    let received = 0;
    body = body.pipeThrough(
      new TransformStream({
        transform(chunk, output) {
          received += chunk.byteLength;
          progress(Math.min(99, Math.round((100 * received) / total)));
          output.enqueue(chunk);
        },
      }),
    );
  }
  const inflated = body.pipeThrough(new DecompressionStream('gzip'));
  const glb = await decode(await new Response(inflated).arrayBuffer());
  progress?.(100);
  return glb;
}
