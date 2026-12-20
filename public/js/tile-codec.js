// SCT3: difference-coded float32 bit patterns preserve the exact source
// positions across mesh and tile boundaries, including sub-mm metalwork.
export function decodeTile(buffer) {
  const src = new Uint8Array(buffer);
  const head = new DataView(src.buffer, src.byteOffset, src.byteLength);
  if (src.length < 12 || head.getUint32(0, true) !== 0x33544353) throw Error('Invalid campus tile');
  const count = head.getUint32(4, true),
    length = head.getUint32(8, true);
  if (
    !count ||
    !length ||
    length % 3 ||
    count > 108000 ||
    length > 108000 ||
    12 + count * 24 + length * 4 !== src.length
  )
    throw Error('Unexpected tile length');
  let offset = 12;
  function plane(out, start, stride, n, scale) {
    let previous = 0;
    for (let i = 0, j = start; i < n; i++, j += stride) {
      const p = offset + i;
      const d = src[p] | (src[p + n] << 8) | (src[p + 2 * n] << 16) | (src[p + 3 * n] << 24);
      previous = (previous + ((d >>> 1) ^ -(d & 1))) | 0;
      if (out === indices && (previous < 0 || previous >= count)) throw Error('Bad tile index');
      out[j] = previous * scale;
    }
    offset += n * 4;
  }
  const positions = new Float32Array(count * 3),
    uv = new Float32Array(count * 2);
  const colors = new Uint16Array(count * 3),
    kind = new Uint8Array(count);
  const indices = count < 65535 ? new Uint16Array(length) : new Uint32Array(length);
  const bits = new Int32Array(positions.buffer);
  for (let c = 0; c < 3; c++) plane(bits, c, 3, count, 1);
  for (let c = 0; c < 2; c++) plane(uv, c, 2, count, 1 / 128);
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < 3; c++)
      colors[3 * i + c] = Math.round(65535 * (src[offset + c * count + i] / 255) ** 2);
    kind[i] = src[offset + count * 3 + i];
    if (kind[i] > 10) throw Error('Bad tile material');
  }
  offset += count * 4;
  plane(indices, 0, 1, length, 1);
  // Accumulate area-weighted normals in the worker rather than stalling
  // the flight loop during a burst of uploads. Flat-lit faces retain the
  // derivatives of their precise position. Normals provide the shadow bias.
  const sum = new Float32Array(positions.length);
  for (let k = 0; k < length; k += 3) {
    const a = indices[k] * 3,
      b = indices[k + 1] * 3,
      c = indices[k + 2] * 3;
    const x = positions[b] - positions[a],
      y = positions[b + 1] - positions[a + 1],
      z = positions[b + 2] - positions[a + 2];
    const X = positions[c] - positions[a],
      Y = positions[c + 1] - positions[a + 1],
      Z = positions[c + 2] - positions[a + 2];
    const nx = y * Z - z * Y,
      ny = z * X - x * Z,
      nz = x * Y - y * X;
    for (let j = k; j < k + 3; ++j) {
      const at = indices[j] * 3;
      sum[at] += nx;
      sum[at + 1] += ny;
      sum[at + 2] += nz;
    }
  }
  const normal = new Int8Array(positions.length);
  for (let i = 0; i < sum.length; i += 3) {
    const x = sum[i],
      y = sum[i + 1],
      z = sum[i + 2],
      size = Math.sqrt(x * x + y * y + z * z);
    if (size === 0) {
      normal[i + 1] = 127;
      continue;
    }
    const s = 127 / size;
    normal[i] = Math.round(x * s);
    normal[i + 1] = Math.round(y * s);
    normal[i + 2] = Math.round(z * s);
  }
  return { positions, colors, uv, kind, indices, normal };
}
