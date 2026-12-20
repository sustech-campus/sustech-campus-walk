// GR02 holds the actual planted points. Each UG01 layer adds whole blades,
// leafy twigs or flowers from the Surface master, without replacing the
// coarser silhouettes as the camera approaches.
import {
  BufferAttribute,
  BufferGeometry,
  Box3,
  Matrix4,
  Frustum,
  DoubleSide,
  DynamicDrawUsage,
  InstancedMesh,
  InstancedBufferAttribute,
  Mesh,
  MeshLambertMaterial,
  Object3D,
  Vector3,
} from '../vendor/three.js';

const cell = 160,
  subcell = 8;
const names = ['草叶', '新梢', '花序'];
const category = (species) => (species < 4 || species === 14 ? 0 : species < 9 ? 1 : 2);
const byScore = (a, b) => a.score - b.score;

// Triangle budgets per independent layer, shared across all species in each
// family. Keep a flower allowance even in hedges with thousands of shoots.
const desktop = [
  [149000, 121000, 490000],
  [156000, 243000, 266000],
  [34000, 36000, 42500],
];
const handheld = [
  [18500, 9300],
  [22500, 7200],
  [11000, 4200],
];

// Material programs are cached by instancing and per-instance colour as
// well as by shader. Compile one detached proxy per shared program, without
// traversing the planted school or allocating any real placement buffers.
export async function warmVegetation(prewarm, material, instanced = true) {
  if (!prewarm) return;
  const geometry = new BufferGeometry();
  const proxy = instanced ? new InstancedMesh(geometry, material, 1) : new Mesh(geometry, material);
  if (instanced) proxy.setColorAt(0, material.color);
  proxy.receiveShadow = true;
  try {
    await prewarm(proxy);
  } catch {
    // A failed background warm-up must not lose the ordinary render path.
  } finally {
    if (instanced) proxy.dispose();
    geometry.dispose();
  }
}

// Runtime decoders share one frame budget. Decoding only complete plants
// prevents a cancellation during a turn from publishing a partial model.
// The synchronous path is used by the offline geometry checks.
export function finishPlant(job) {
  let step;
  do step = job.next();
  while (!step.done);
  return step.value;
}

let nextFrame,
  deadline = 0;
export async function preparePlant(job, signal) {
  while (true) {
    signal.throwIfAborted();
    if (performance.now() >= deadline) {
      if (!nextFrame)
        nextFrame = new Promise((resolve) => {
          // A throttled or hidden tab must not hold the promise indefinitely.
          let frame;
          function resume() {
            clearTimeout(timer);
            cancelAnimationFrame(frame);
            nextFrame = null;
            deadline = performance.now() + 2.1;
            resolve();
          }
          const timer = setTimeout(resume, 80);
          frame = requestAnimationFrame(resume);
        });
      await nextFrame;
      continue;
    }
    const step = job.next();
    if (step.done) return step.value;
  }
}

// Same area-weighted accumulation as BufferGeometry.computeVertexNormals,
// with regular cancellation points even on the largest leaf tiers.
export function* vertexNormals(p, index) {
  const n = new Float32Array(p.length);
  for (let i = 0; i < index.length; i += 3) {
    const a = 3 * index[i],
      b = 3 * index[i + 1],
      c = 3 * index[i + 2];
    const ux = p[c] - p[b],
      uy = p[c + 1] - p[b + 1],
      uz = p[c + 2] - p[b + 2];
    const vx = p[a] - p[b],
      vy = p[a + 1] - p[b + 1],
      vz = p[a + 2] - p[b + 2];
    const x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx;
    n[a] += x;
    n[a + 1] += y;
    n[a + 2] += z;
    n[b] += x;
    n[b + 1] += y;
    n[b + 2] += z;
    n[c] += x;
    n[c + 1] += y;
    n[c + 2] += z;
    if ((i & 4095) === 0) yield;
  }
  for (let i = 0; i < n.length; i += 3) {
    const inv = 1 / (Math.sqrt(n[i] ** 2 + n[i + 1] ** 2 + n[i + 2] ** 2) || 1);
    n[i] *= inv;
    n[i + 1] *= inv;
    n[i + 2] *= inv;
    if ((i & 8191) === 0) yield;
  }
  return n;
}

export function decodeUnderstory(buffer, budgets = desktop) {
  return finishPlant(decodePrototypes(buffer, budgets));
}

function* decodePrototypes(buffer, budgets) {
  const view = new DataView(buffer);
  if (view.getUint32(0) !== 0x55473031) throw Error('Invalid ground foliage library');
  const entries = [];
  let offset = 8;
  for (let i = 0; i < view.getUint32(4, true); i++) {
    const species = view.getUint8(offset),
      layer = view.getUint8(offset + 1),
      vertices = view.getUint16(offset + 2, true),
      triangles = view.getUint16(offset + 4, true);
    if (!vertices || !triangles || species > 14 || layer >= budgets[0].length)
      throw Error('Invalid plant prototype');
    offset += 6;
    const position = new Int16Array(buffer, offset, vertices * 3);
    offset += vertices * 6;
    const faces = new Uint16Array(buffer, offset, triangles * 3);
    offset += triangles * 6;
    const tint = new Uint8Array(buffer, offset, vertices * 3);
    offset += vertices * 3 + (vertices & 1);
    const p = new Float32Array(position.length);
    const c = new Float32Array(tint.length);
    const index = new Uint16Array(faces.length);
    for (let j = 0; j < 3; j++) {
      for (let v = 0; v < vertices; v++) {
        p[3 * v + j] = position[j * vertices + v] / 20000;
        c[3 * v + j] = (tint[j * vertices + v] / 255) ** 2;
        if ((v & 8191) === 8191) yield;
      }
      for (let t = 0; t < triangles; t++) index[3 * t + j] = faces[j * triangles + t];
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(p, 3));
    g.setAttribute('color', new BufferAttribute(c, 3));
    g.setIndex(new BufferAttribute(index, 1));
    const normals = yield* vertexNormals(p, index);
    g.setAttribute('normal', new BufferAttribute(normals, 3));
    // Keep the blade's fold, with enough diffuse sky fill to stand in for
    // the translucent part of the two-sided leaf material in the master.
    const kind = category(species);
    const normal = g.attributes.normal;
    for (let j = 0; j < vertices; j++) {
      const side = normal.getY(j) < 0 ? -1 : 1;
      normal.setXYZ(
        j,
        normal.getX(j) * side,
        normal.getY(j) * side + (kind ? 0.32 : 0.7),
        normal.getZ(j) * side,
      );
      // The mobile and desktop paths both lack inter-leaf occlusion.
      // Preserve the baked hue, shading just the sheaths and stem bases.
      const lift = Math.min(1, Math.max(0, p[3 * j + 1] * (kind ? 16 : 24)));
      const occlusion = kind === 2 ? 0.8 + 0.2 * lift : 0.48 + 0.52 * lift;
      for (let k = 0; k < 3; ++k) c[3 * j + k] *= occlusion;
      if ((j & 4095) === 4095) yield;
    }
    g.normalizeNormals();
    entries.push({ g, species, kind, layer, triangles });
    yield;
  }
  if (offset !== buffer.byteLength) throw Error('Unexpected foliage data');
  return entries;
}

// The dense UG01 lawn clump has 3,274 additional blades. Beyond a few
// metres the bends are subpixel but removing the blades loses the entire
// silhouette. Use the original tips, root colours and inclination with
// a single triangle per strip. Keep the small broadleaf rosettes intact.
function bladeSilhouettes(g, thin) {
  const { position, color, normal } = g.attributes;
  const faces = g.index.array;
  const indices = [];
  const p = position.clone();
  let i = 0;
  while (i < faces.length) {
    const start = i;
    const root = faces[start];
    let tip = root;
    do {
      tip = Math.max(tip, faces[i], faces[i + 1], faces[i + 2]);
      i += 3;
    } while (i < faces.length && faces[i] <= tip);
    if (tip - root !== 6 && tip - root !== 8) {
      for (let j = start; j < i; j++) indices.push(faces[j]);
      continue;
    }
    // The densest source patches approach 3,500 blades per square metre.
    // Past the close view, spread coverage across the field by drawing
    // one broader strip per five blades from the most expensive layer.
    if (thin && Math.imul(root, 0x9e3779b1) >>> 0 > 0x33333333) continue;
    // Include the blade's widest section. Nine-vertex stems in particular
    // have a narrow foot below ground and a broader pair above the soil.
    const k = tip - root === 8 ? root + 2 : root;
    for (const axis of [0, 2]) {
      const base = root * 3 + axis;
      const half =
        (position.array[3 * k + axis] - position.array[3 * k + 3 + axis]) * (thin ? 1.64 : 0.76);
      const centre = (position.array[base] + position.array[base + 3]) * 0.5;
      p.array[base] = centre + half;
      p.array[base + 3] = centre - half;
    }
    indices.push(root, root + 1, tip);
  }
  const result = new BufferGeometry();
  result.setAttribute('position', p);
  result.setAttribute('color', color);
  result.setAttribute('normal', normal);
  result.setIndex(indices);
  return result;
}

function* decode(buffer, tx, tz) {
  const n = new DataView(buffer).getUint32(4, true);
  if (
    buffer.byteLength !== 8 + n * 12 ||
    new TextDecoder().decode(new Uint8Array(buffer, 0, 4)) !== 'GR02'
  )
    throw Error('Invalid understorey tile');
  const pos = new Uint16Array(buffer, 8, n * 3),
    attributes = new Uint8Array(buffer, 8 + n * 6);
  // Ordered by eight-metre square. Never rescan a whole dense courtyard while moving.
  const buckets = new Map();
  for (let i = 0; i < n; i++) {
    const x = Math.min(19, Math.floor(pos[i] / 400)),
      z = Math.min(19, Math.floor(pos[n + i] / 400));
    const key = z * 20 + x;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = []));
    b.push(i);
    if ((i & 4095) === 4095) yield;
  }
  return { tx, tz, n, pos, attributes, buckets, size: buffer.byteLength };
}

export function floorPlants({ group, mobile, invalidate, fetchAsset }) {
  const material = new MeshLambertMaterial({
    name: '坡向草簇与枝梢',
    side: DoubleSide,
    vertexColors: true,
  });
  // Register only after animate() has installed the final shader hooks.
  let ready;
  function warm(prewarm) {
    ready = warmVegetation(prewarm, material);
  }
  const budgets = mobile ? handheld : desktop;
  const batches = [];
  const layers = budgets[0].map(() => []);
  const histogram = new Uint32Array(96);
  const cache = new Map(),
    pending = new Map(),
    cooldown = new Map();
  const transform = new Object3D();
  const volume = new Box3(),
    clip = new Matrix4(),
    view = new Frustum();
  const right = new Vector3(),
    up = new Vector3(),
    front = new Vector3();
  const assets = new AbortController();
  const loadedGarden = new Vector3(Infinity, Infinity, Infinity);
  let cells = null,
    moved = true,
    last = null,
    destroyed = false;
  const requested = new Set();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let revealUntil = 0;
  const pool = [];

  function addBatch(g, kind, layer, species) {
    const triangles = g.index.count / 3;
    const limit = Math.floor(budgets[kind][layer] / triangles);
    const mesh = new InstancedMesh(g, material, limit);
    const born = new InstancedBufferAttribute(new Float32Array(limit), 1).setUsage(
      DynamicDrawUsage,
    );
    g.setAttribute('plantedAt', born);
    mesh.name = names[kind] + ' · ' + species + '/' + layer;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.setColorAt(0, material.color);
    mesh.instanceColor.setUsage(DynamicDrawUsage);
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    group.add(mesh);
    const batch = { mesh, triangles, kind, layer, born: performance.now() };
    batches.push(batch);
    return batch;
  }

  function* prepareLibrary(library) {
    const entries = yield* decodePrototypes(library, budgets);
    // Only publish a complete species table. That keeps rank-selection
    // valid even during a long decode or if a camera move interrupts it.
    for (const row of entries) {
      const { g, species, kind, layer } = row;
      const batch = (row.batch = addBatch(g, kind, layer, species));
      if (!kind && !mobile && layer) {
        batch.far = addBatch(bladeSilhouettes(g, layer === 2), kind, layer, species);
        batch.far.mesh.name += ' · 叶形';
      }
      yield;
    }
    const now = performance.now();
    for (const { batch, species, layer } of entries) {
      batch.born = now;
      layers[layer][species] = batch;
    }
  }

  async function request(name) {
    if (requested.has(name) || cooldown.get(name) > performance.now()) return;
    requested.add(name);
    try {
      if (name === 'index') {
        const response = await fetch(new URL('../assets/trees/ground/index.txt', import.meta.url), {
          signal: assets.signal,
        });
        if (!response.ok) throw Error('Missing ground cell list');
        const text = await response.text();
        if (destroyed) return;
        cells = new Set(text.trim().split(/\s+/));
      } else {
        const library = await fetchAsset(name, assets.signal);
        await ready;
        if (destroyed) return;
        await preparePlant(prepareLibrary(library), assets.signal);
        if (destroyed) return;
      }
      moved = true;
      invalidate();
    } catch {
      // Hardscape, turf and coarse hedges stay visible during a failed fetch.
      requested.delete(name);
      cooldown.set(name, performance.now() + 30000);
    }
  }

  async function load(key, tx, tz) {
    const controller = new AbortController();
    pending.set(key, controller);
    try {
      const bytes = await fetchAsset('ground/' + key + '.bin', controller.signal);
      if (destroyed || controller.signal.aborted) return;
      const tile = await preparePlant(decode(bytes, tx, tz), controller.signal);
      if (destroyed || controller.signal.aborted) return;
      tile.arrival = performance.now();
      cache.set(key, tile);
      while (cache.size > (mobile ? 4 : 7)) cache.delete(cache.keys().next().value);
      moved = true;
      invalidate();
    } catch (error) {
      if (!controller.signal.aborted) cooldown.set(key, performance.now() + 30000);
    } finally {
      if (pending.get(key) === controller) pending.delete(key);
    }
  }

  function update(camera, quality, hedges) {
    const { x, y, z } = camera.position;
    if (y > 113 || quality < 0.18 || navigator.connection?.saveData || destroyed) {
      for (const { mesh } of batches) mesh.visible = false;
      for (const c of pending.values()) c.abort();
      pending.clear();
      cache.clear();
      last = null;
      return;
    }
    if (!cells) {
      request('index');
      return;
    }
    const now = performance.now();
    if (revealUntil > now) invalidate();
    // New detail tiles can briefly put the loader back into a waiting
    // state. Keep the established border on screen during small movements.
    if (hedges) loadedGarden.copy(camera.position);
    else hedges = loadedGarden.distanceToSquared(camera.position) < 25;
    const range = (mobile ? 12 : 24) * (0.58 + 0.42 * quality);
    if (
      !moved &&
      last &&
      last.hedges === hedges &&
      Math.abs(last.view - camera.fov * camera.aspect) < 1 &&
      Math.hypot(x - last.x, y - last.y, z - last.z) < 0.29 &&
      Math.abs(quality - last.quality) < 0.075 &&
      Math.abs(camera.quaternion.dot(last.direction)) > 0.9997
    )
      return;
    moved = false;
    last = {
      x,
      y,
      z,
      quality,
      hedges,
      view: camera.fov * camera.aspect,
      direction: camera.quaternion.clone(),
    };
    const wanted = new Map();
    const lead = range + 10;
    view.setFromProjectionMatrix(
      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    for (let a = Math.floor((x - lead) / cell); a <= Math.floor((x + lead) / cell); a++)
      for (let b = Math.floor((z - lead) / cell); b <= Math.floor((z + lead) / cell); b++) {
        const key = a + '_' + b;
        if (!cells.has(key)) continue;
        // Test only the reachable portion of each 160 m ground cell. Include
        // a margin for whole plants, camera rotation and wind displacement.
        volume.min.set(
          Math.max(x - lead, a * cell) - 3,
          y - lead,
          Math.max(z - lead, b * cell) - 3,
        );
        volume.max.set(
          Math.min(x + lead, (a + 1) * cell) + 3,
          y + lead,
          Math.min(z + lead, (b + 1) * cell) + 3,
        );
        if (view.intersectsBox(volume)) wanted.set(key, [a, b]);
      }
    for (const [key, c] of pending) {
      if (!wanted.has(key)) {
        pending.delete(key);
        c.abort();
      }
    }
    const jobs = [...wanted].sort(
      ([, a], [, b]) =>
        Math.hypot((a[0] + 0.5) * cell - x, (a[1] + 0.5) * cell - z) -
        Math.hypot((b[0] + 0.5) * cell - x, (b[1] + 0.5) * cell - z),
    );
    for (const [key, [a, b]] of jobs) {
      if (cache.has(key)) {
        const tile = cache.get(key);
        cache.delete(key);
        cache.set(key, tile);
      } else if (
        !pending.has(key) &&
        pending.size < 2 &&
        !(cooldown.get(key) > performance.now())
      ) {
        load(key, a, b);
      }
    }

    const choices = [[], [], []];
    let used = 0;
    camera.getWorldDirection(front);
    right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const vertical = Math.tan((Math.PI * camera.fov) / 360);
    const horizontal = vertical * camera.aspect;
    let closest = Infinity;
    for (const [key, tile] of cache) {
      if (!wanted.has(key)) continue;
      // A new building packet may be pending while we fly along an already
      // established garden. Retain the loaded plants until the tile retires.
      if (hedges && !tile.garden) tile.garden = now;
      const { n, tx, tz, pos, buckets, attributes } = tile;
      const cx = x - tx * cell,
        cz = z - tz * cell;
      for (
        let a = Math.max(0, Math.floor((cx - range) / subcell));
        a <= Math.min(19, Math.floor((cx + range) / subcell));
        a++
      )
        for (
          let b = Math.max(0, Math.floor((cz - range) / subcell));
          b <= Math.min(19, Math.floor((cz + range) / subcell));
          b++
        ) {
          const ids = buckets.get(b * 20 + a);
          if (!ids) continue;
          for (const i of ids) {
            const dx = pos[i] / 50 - cx,
              dz = pos[i + n] / 50 - cz,
              dy = pos[i + n * 2] / 200 - y;
            const d2 = dx * dx + dy * dy + dz * dz;
            if (d2 > range * range) continue;
            const species = attributes[i];
            const kind = category(species);
            // Width 1 is reserved for plants covered by later paving.
            if (kind ? !tile.garden : attributes[n + i] === 1) continue;
            const along = dx * front.x + dy * front.y + dz * front.z;
            const radius = kind ? 0.54 : 1.36 * (attributes[n + i] / 72) + 0.32;
            const outside = Math.max(
              Math.abs(dx * right.x + dy * right.y + dz * right.z) - horizontal * along,
              Math.abs(dx * up.x + dy * up.y + dz * up.z) - vertical * along,
            );
            if (along < -radius || outside > radius * 1.5) continue;
            const d = Math.sqrt(d2);
            closest = Math.min(closest, d);
            if (!layers[0].length) continue;
            // Stable irregular density at the far side of a dense border.
            const jitter = (Math.imul(1103515245, i + 517) >>> 0) / 4294967296;
            // A few centimetres of a tuft crossing the frustum margin
            // should not outrank the visible grass across the whole field.
            const edge = Math.max(0, outside) / radius;
            const score =
              d * (kind ? 0.61 + 0.58 * jitter : 0.69 + 0.43 * jitter) +
              edge * edge * (kind ? 2 : 9);
            if (score < range) {
              // Reuse candidate records across flight frames in dense beds.
              const c = (pool[used++] ??= {});
              c.tile = tile;
              c.i = i;
              c.species = species;
              c.d = d;
              c.score = score;
              choices[kind].push(c);
            }
          }
        }
    }
    if (closest < Infinity && !layers[0].length) request('understory.bin');
    if (!mobile && closest < 21 && layers[0].length && !layers[2].length)
      request('understory-hd.bin');

    for (const { mesh } of batches) mesh.count = 0;
    const capacity = mobile ? 0.42 + 0.58 * quality : quality * quality;
    for (let kind = 0; kind < choices.length; kind++) {
      const list = choices[kind];
      if (!list.length) continue;
      // A densely planted planter can have ten thousand shoots in view.
      // Only sort through the first bucket exceeding the triangle budget.
      if (list.length > 750) {
        histogram.fill(0);
        const unit = histogram.length / range;
        for (const c of list)
          histogram[Math.floor(c.score * unit)] += layers[0][c.species].triangles;
        let remaining = budgets[kind][0] * capacity;
        let bin = 0;
        while (bin < histogram.length && remaining >= 0) remaining -= histogram[bin++];
        let count = 0;
        for (const c of list) if (c.score * unit < bin) list[count++] = c;
        list.length = count;
      }
      list.sort(byScore);
      // Successive layers stop at a nearer rank/distance. All distant
      // silhouettes share their roots and tips with the dense strips.
      let end = list.length;
      let previous = range;
      for (let layer = 0; layer < layers.length && layers[layer].length; layer++) {
        const budget = Math.floor(budgets[kind][layer] * capacity);
        let extent = Math.min(previous, range * (mobile ? [1, 0.52] : [1, 0.9, 0.81])[layer]);
        let spent = 0;
        let full = 0;
        // A budget-limited transition follows the next plant's distance.
        // When two patches swap rank, both pass through zero extra growth.
        for (let j = 0; j < end; j++) {
          const c = list[j];
          const batch = layers[layer][c.species];
          if (
            batch?.far &&
            (j > full || c.score > 4.1 || spent + batch.triangles > budget * 0.52)
          ) {
            spent += batch.far.triangles;
          } else {
            spent += batch?.triangles ?? 0;
            full = j + 1;
          }
          if (spent > budget || c.score >= extent) {
            extent = Math.min(extent, c.score);
            end = j;
            break;
          }
        }
        previous = extent;
        for (let j = 0; j < end; j++) {
          const {
            tile: { tx, tz, n, pos, attributes: a, arrival, garden },
            i,
            d,
            score,
            species,
          } = list[j];
          const batch = layers[layer][species];
          if (!batch) continue;
          const silhouette = batch.far && j >= full;
          const { mesh } = silhouette ? batch.far : batch;
          const falloff = Math.max(
            0,
            Math.min(1, (range - d) / 2.7, (extent - score) / ((kind ? 0.1 : 0.16) * extent)),
          );
          if (falloff < 0.025) continue;
          const growth = falloff * falloff * (3 - 2 * falloff);
          const w = (a[n + i] / 72) * (kind ? growth : 1);
          const h = (a[2 * n + i] / 120) * growth;
          transform.scale.set(w, h, w);
          transform.position.set(
            tx * cell + pos[i] / 50,
            pos[2 * n + i] / 200,
            tz * cell + pos[n + i] / 50,
          );
          transform.rotation.set(
            (a[3 * n + i] - 64) / 60,
            a[5 * n + i] * 0.024543693,
            -(a[4 * n + i] - 64) / 60,
            'YZX',
          );
          transform.updateMatrix();
          const slot = mesh.count++;
          mesh.setMatrixAt(slot, transform.matrix);
          const born = reduced.matches ? 0 : Math.max(arrival, batch.born, kind ? garden : 0);
          mesh.geometry.attributes.plantedAt.setX(
            slot,
            born ? born * 0.001 + (0.075 * ((i * 13) % 37)) / 36 : 0,
          );
          if (born) revealUntil = Math.max(revealUntil, born + 325);
          const tint = ((i * 13) % 37) / 36 - 0.5;
          // Cool the compressed highlights on grass, retain the flowers'
          // individual petal ramps. Dark branches are partly self-shaded.
          const light = kind === 1 ? 0.61 : kind === 2 ? 1 : 0.92;
          mesh.instanceColor.setXYZ(
            slot,
            (1 + 0.32 * tint) * light * (kind ? 1 : 0.86),
            (1 + 0.22 * tint) * light,
            (1 - 0.07 * tint) * light * (kind ? 1 : 0.75),
          );
        }
      }
    }
    for (let j = 0; j < used; j++) pool[j].tile = null;
    if (revealUntil > now) invalidate();
    for (const { mesh } of batches) {
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      for (const attr of [
        mesh.instanceMatrix,
        mesh.instanceColor,
        mesh.geometry.attributes.plantedAt,
      ]) {
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, mesh.count * attr.itemSize);
        attr.needsUpdate = true;
      }
    }
  }
  function dispose() {
    destroyed = true;
    assets.abort();
    for (const c of pending.values()) c.abort();
    cache.clear();
  }
  function counts() {
    const visible = [0, 0, 0];
    for (const { kind, mesh, layer } of batches)
      if (!layer && mesh.visible) visible[kind] += mesh.count;
    return visible;
  }
  return { material, update, dispose, counts, warm };
}
