// Only the identity-transform, indexed triangle format written by export_map
// and regions.js. Keep the worker's storage, including padded ushort colors.
// A general-purpose glTF parser copies every buffer view on the main thread.
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshBasicMaterial,
  Sphere,
  Vector3,
} from '../vendor/three.js';

const types = { 5121: Uint8Array, 5123: Uint16Array, 5126: Float32Array };
const widths = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const semantics = { POSITION: 'position', COLOR_0: 'color', TEXCOORD_0: 'uv' };
export function campusScene(buffer) {
  const length = new DataView(buffer).getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, length)));
  const start = 28 + length;
  const scene = new Group(),
    associations = new WeakMap();
  const materials = json.materials.map(
    (m) =>
      new MeshBasicMaterial({
        name: m.name,
        color: new Color().fromArray(m.pbrMetallicRoughness.baseColorFactor),
      }),
  );
  function attribute(id) {
    const a = json.accessors[id],
      v = json.bufferViews[a.bufferView],
      T = types[a.componentType];
    const width = widths[a.type],
      stride = v.byteStride ? v.byteStride / T.BYTES_PER_ELEMENT : width;
    if (!width || a.byteOffset || v.byteLength !== stride * T.BYTES_PER_ELEMENT * a.count)
      throw Error('Unexpected attribute layout');
    const data = new T(buffer, start + (v.byteOffset || 0), stride * a.count);
    return stride === width
      ? new BufferAttribute(data, width, !!a.normalized)
      : new InterleavedBufferAttribute(
          new InterleavedBuffer(data, stride),
          width,
          0,
          !!a.normalized,
        );
  }
  json.meshes.forEach((m, meshes) =>
    m.primitives.forEach((p, primitives) => {
      const g = new BufferGeometry();
      for (const [name, id] of Object.entries(p.attributes))
        g.setAttribute(semantics[name] || name.toLowerCase(), attribute(id));
      g.setIndex(attribute(p.indices));
      const a = json.accessors[p.attributes.POSITION];
      g.boundingBox = new Box3(new Vector3().fromArray(a.min), new Vector3().fromArray(a.max));
      g.boundingSphere = g.boundingBox.getBoundingSphere(new Sphere());
      const mesh = new Mesh(g, materials[p.material]);
      associations.set(mesh, { meshes, primitives });
      scene.add(mesh);
    }),
  );
  return { scene, parser: { json, associations } };
}
