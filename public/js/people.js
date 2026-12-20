// SPP1 stores whole poses and keeps all parts of a person in a single draw.
// Geometry is shared across placements, with no per-tile face selection.
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Frustum,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  MeshBasicMaterial,
  Object3D,
  Vector3,
} from '../vendor/three.js';

export function decodePeople(bytes, poses, tier) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
  if (
    src.length < 8 ||
    view.getUint32(0, false) !== 0x53505031 ||
    view.getUint32(4, true) !== poses.length
  )
    throw Error('Invalid walker library');
  let cursor = 8;
  const models = poses.map((pose) => {
    const count = view.getUint32(cursor, true),
      length = view.getUint32(cursor + 4, true);
    const start = cursor + 8;
    cursor = start + count * 9 + length * 2;
    if (!count || count > 65535 || !length || length !== pose[tier] * 3 || cursor > src.length)
      throw Error('Invalid walker geometry');
    function decode() {
      let offset = start;
      const positions = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3);
      const indices = new Uint16Array(length);
      for (let c = 0; c < 3; c++) {
        let n = 0;
        for (let i = 0; i < count; i++) {
          n = (n + src[offset + i] + (src[offset + i + count] << 8)) & 65535;
          positions[3 * i + c] = ((n << 16) >> 16) * 0.0001;
        }
        offset += 2 * count;
      }
      for (let c = 0; c < 3; c++) {
        for (let i = 0; i < count; i++) colors[3 * i + c] = (src[offset + i] / 255) ** 2;
        offset += count;
      }
      let v = 0;
      for (let i = 0; i < length; i++) {
        v = (v + src[offset + i] + (src[offset + length + i] << 8)) & 65535;
        if (v >= count) throw Error('Walker index outside mesh');
        indices[i] = v;
      }
      return { positions, colors, indices };
    }
    return { decode };
  });
  if (cursor !== src.length) throw Error('Trailing walker data');
  return models;
}

// The campus shadow map cannot resolve the contact under an individual shoe.
// A feathered, depth-tested disc sits directly beneath each supported foot.
function footContacts(capacity) {
  const g = new BufferGeometry();
  const xyz = [0, 0.018, 0],
    rgba = [0.025, 0.022, 0.018, 0.51],
    idx = [];
  for (let i = 0; i <= 20; i++) {
    const a = i * Math.PI * 0.1;
    xyz.push(0.197 * Math.cos(a), 0.018, 0.31 * Math.sin(a));
    rgba.push(0.025, 0.022, 0.018, 0);
    if (i) idx.push(0, i + 1, i);
  }
  g.setAttribute('position', new BufferAttribute(new Float32Array(xyz), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(rgba), 4));
  g.setIndex(idx);
  const mat = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  const mesh = new InstancedMesh(g, mat, capacity);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.name = 'people/contact';
  return mesh;
}

export function createPeople({ world, compact, surfaceDetail, uniforms, invalidate, shadows }) {
  const stats = { instances: 0, mid: 0, near: 0, triangles: 0, errors: 0 };
  const ctrl = new AbortController();
  const frustum = new Frustum(),
    clip = new Matrix4(),
    object = new Object3D();
  const material = new MeshLambertMaterial({
    name: 'walkers',
    vertexColors: true,
    side: DoubleSide,
  });
  surfaceDetail(material, 'plain', uniforms);
  const state = {},
    retries = { index: 0, mid: 0, near: 0 };
  let poses, people, shadowTimer, contacts;
  const saving = !!navigator.connection?.saveData;

  async function load(tier) {
    if (state[tier]) return;
    state[tier] = {};
    try {
      const path = tier === 'index' ? 'people.json' : 'people-' + tier + '.bin';
      const reply = await fetch(new URL('../assets/' + path + '?v=42.1', import.meta.url), {
        signal: ctrl.signal,
        priority: 'low',
      });
      if (!reply.ok) throw Error('Missing ' + path);
      if (tier === 'index') {
        poses = await reply.json();
        if (ctrl.signal.aborted) return;
        people = poses.flatMap((p, index) =>
          p.instances.map(([x, y, z, yaw, scale]) => {
            object.position.set(x, y, z);
            object.rotation.y = yaw;
            object.scale.setScalar(scale);
            object.updateMatrix();
            return {
              index,
              matrix: object.matrix.clone(),
              feet: p.soles.map(([u, v]) =>
                object.matrix.clone().multiply(new Matrix4().makeTranslation(u, 0, v)),
              ),
              center: new Vector3(x, y + 0.84 * scale, z),
              distance: Infinity,
              near: false,
            };
          }),
        );
        stats.instances = people.length;
        contacts = footContacts(people.length * 2);
        world.add(contacts);
      } else {
        const raw = await new Response(
          reply.body.pipeThrough(new DecompressionStream('gzip')),
        ).arrayBuffer();
        if (ctrl.signal.aborted) return;
        state[tier].library = decodePeople(raw, poses, tier);
      }
      if (!ctrl.signal.aborted) invalidate();
    } catch (e) {
      if (!ctrl.signal.aborted) {
        stats.errors++;
        console.warn('Walker resources unavailable', tier, e);
        if (retries[tier] < 2)
          state[tier].retry = setTimeout(
            () => {
              delete state[tier];
              if (!ctrl.signal.aborted) invalidate();
            },
            2000 * 2 ** retries[tier]++,
          );
      }
    }
  }
  function batch(entry, index, tier) {
    if (entry.mesh) return entry.mesh;
    const { positions, colors, indices } = entry.decode();
    const geo = new BufferGeometry();
    geo.setIndex(new BufferAttribute(indices, 1));
    geo.setAttribute('position', new BufferAttribute(positions, 3));
    geo.setAttribute('color', new BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const mesh = new InstancedMesh(geo, material, poses[index].instances.length);
    mesh.name = 'people/' + tier + '/' + index;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.castShadow = mesh.receiveShadow = true;
    // Instances have already been culled individually. A cached bounding
    // sphere on this moving batch would hide the wrong group after a jump.
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.visible = false;
    world.add(mesh);
    entry.mesh = mesh;
    return mesh;
  }
  function update(camera, quality) {
    if (ctrl.signal.aborted) return;
    if (!people) {
      if (camera.position.y < 198) void load('index');
      return;
    }
    const zoom = Math.min(1.75, Math.max(0.85, 54 / camera.fov));
    const range = (compact ? 91 : 143) * (0.7 + 0.3 * quality) * zoom;
    const near = (compact ? 22 : 32) * Math.max(1, zoom);
    const maxNear = compact ? 4 : 7;
    frustum.setFromProjectionMatrix(
      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const visible = [];
    for (const person of people) {
      person.distance = camera.position.distanceTo(person.center);
      if (
        person.distance < range &&
        frustum.planes.every((p) => p.distanceToPoint(person.center) > -1.25)
      ) {
        person.rank = person.distance * (person.near ? 0.86 : 1);
        visible.push(person);
      }
    }
    if (visible.length) void load('mid');
    if (!state.mid?.library) return;
    visible.sort((a, b) => a.rank - b.rank);
    if (!saving && visible[0]?.rank < near * 1.5) void load('near');
    // LOD selection is atomic. The lower-resolution person stays complete
    // until the full pose, including its shoe and clothing details, is ready.
    for (const tier of ['mid', 'near']) {
      for (const entry of state[tier]?.library || []) entry.next = [];
    }
    stats.triangles = stats.mid = stats.near = 0;
    for (const actor of visible) {
      actor.near = !!state.near?.library && actor.rank < near && stats.near < maxNear;
      const tier = actor.near ? 'near' : 'mid';
      stats[tier]++;
      stats.triangles += poses[actor.index][tier];
      state[tier].library[actor.index].next.push(actor);
    }
    let changed = false;
    for (const tier of ['mid', 'near']) {
      for (const [i, entry] of (state[tier]?.library || []).entries()) {
        const row = entry.next;
        if (!row.length && !entry.mesh) continue;
        const mesh = batch(entry, i, tier);
        if (row.length === mesh.count && !row.some((a, j) => entry.previous[j] !== a)) continue;
        mesh.count = row.length;
        mesh.visible = !!mesh.count;
        row.forEach((a, j) => mesh.setMatrixAt(j, a.matrix));
        mesh.instanceMatrix.needsUpdate = true;
        entry.previous = row;
        changed = true;
      }
    }
    if (changed) {
      contacts.count = 0;
      for (const actor of visible) {
        if (actor.rank > 44) continue;
        for (const foot of actor.feet) contacts.setMatrixAt(contacts.count++, foot);
      }
      contacts.visible = !!contacts.count;
      contacts.instanceMatrix.needsUpdate = true;
    }
    if (changed && !shadowTimer)
      shadowTimer = setTimeout(() => {
        shadowTimer = undefined;
        if (!ctrl.signal.aborted) shadows();
      }, 180);
  }
  function dispose() {
    ctrl.abort();
    clearTimeout(shadowTimer);
    for (const tier of Object.values(state)) clearTimeout(tier.retry);
    for (const tier of ['mid', 'near'])
      for (const { mesh } of state[tier]?.library || []) {
        if (!mesh) continue;
        mesh.removeFromParent();
        mesh.geometry.dispose();
        mesh.dispose();
      }
    if (contacts) {
      contacts.removeFromParent();
      contacts.geometry.dispose();
      contacts.material.dispose();
      contacts.dispose();
    }
    material.dispose();
  }
  return { material, update, stats, dispose };
}
