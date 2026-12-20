// The body and both axles share one instance matrix and a single LOD decision.
// VHC1 stores three template pairs, plus one road-space pose per vehicle.
import {
  Box3,
  BufferGeometry,
  BufferAttribute,
  DoubleSide,
  DynamicDrawUsage,
  Frustum,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Vector3,
} from '../vendor/three.js';

export function decodeVehicles(buffer) {
  const data = new DataView(buffer);
  let offset = 0;
  function uint() {
    offset += 4;
    return data.getUint32(offset - 4, true);
  }
  if (uint() !== 0x31434856) throw Error('Invalid fleet');
  const models = uint(),
    total = uint();
  if (!total || !models || models > total || total > 4096) throw Error('Invalid fleet counts');
  function mesh() {
    const count = uint(),
      length = uint();
    if (!count || !length || length % 3 || offset + count * 14 + length * 4 > buffer.byteLength)
      throw Error('Invalid vehicle dimensions');
    const position = new Float32Array(count * 3);
    const coords = new Int16Array(buffer, offset, count * 3);
    offset += 6 * count;
    const normal = new Int8Array(buffer, offset, count * 3).slice();
    offset += 3 * count;
    const color = new Float32Array(count * 3);
    const rgb = new Uint8Array(buffer, offset, count * 3);
    offset += 3 * count;
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < count; i++) {
        position[3 * i + k] = coords[count * k + i] * 0.0005;
        color[3 * i + k] = (rgb[count * k + i] / 255) ** 2;
      }
    }
    const finishId = new Uint8Array(buffer, offset, count).slice();
    const bodyPaint = new Uint8Array(buffer, offset + count, count).slice();
    offset += 2 * count;
    const b = new Uint8Array(buffer, offset, 4 * length);
    offset += 4 * length;
    offset = (offset + 3) & ~3;
    const indices = count > 65534 ? new Uint32Array(length) : new Uint16Array(length);
    let index = 0;
    for (let i = 0; i < length; i++) {
      const v = b[i] | (b[length + i] << 8) | (b[2 * length + i] << 16) | (b[3 * length + i] << 24);
      index += (v >>> 1) ^ -(v & 1);
      if (index < 0 || index >= count) throw Error('Invalid vehicle index');
      indices[i] = index;
    }
    return { position, normal, color, finishId, bodyPaint, indices };
  }
  const groups = [];
  let n = 0;
  for (let i = 0; i < models; i++) {
    const bus = !!uint(),
      count = uint();
    n += count;
    if (!count || n > total) throw Error('Invalid vehicle group');
    const rows = new Float32Array(buffer, offset, count * 15).slice();
    offset += count * 60;
    if (!rows.every(Number.isFinite)) throw Error('Invalid vehicle pose');
    groups.push({ bus, count, rows, mid: mesh(), near: mesh() });
  }
  if (total !== n || offset !== buffer.byteLength) throw Error('Incorrect fleet length');
  return groups;
}

export function createVehicles({ world, compact, surfaceDetail, uniforms, invalidate, shadows }) {
  const material = new MeshLambertMaterial({
    name: 'vehicle',
    vertexColors: true,
    side: DoubleSide,
  });
  surfaceDetail(material, 'vehicle', uniforms);
  const lighting = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    lighting(shader, renderer);
    shader.vertexShader =
      'attribute float bodyPaint; attribute vec3 vehiclePaint;\n' +
      shader.vertexShader.replace(
        '#include <color_vertex>',
        `#include <color_vertex>
         if(bodyPaint>.5) vColor.rgb=vehiclePaint;`,
      );
  };
  material.customProgramCacheKey = () => 'vehicle-instanced';
  const stats = { total: 0, visible: 0, near: 0, triangles: 0, errors: 0 };
  const fleet = [],
    batches = [];
  const controller = new AbortController();
  const view = new Frustum(),
    clip = new Matrix4(),
    front = new Vector3(),
    direction = new Vector3();
  const eye = new Vector3(Infinity, 0, 0);
  let disposed = false,
    requested = false,
    previousView = 0,
    lastQuality = 0,
    shadowTimer;
  function batch(source, count) {
    const geo = new BufferGeometry();
    geo.setIndex(new BufferAttribute(source.indices, 1));
    geo.setAttribute('position', new BufferAttribute(source.position, 3));
    geo.setAttribute('normal', new BufferAttribute(source.normal, 3, true));
    geo.setAttribute('color', new BufferAttribute(source.color, 3));
    geo.setAttribute('finishId', new BufferAttribute(source.finishId, 1));
    geo.setAttribute('bodyPaint', new BufferAttribute(source.bodyPaint, 1));
    const paint = new InstancedBufferAttribute(new Float32Array(count * 3), 3).setUsage(
      DynamicDrawUsage,
    );
    geo.setAttribute('vehiclePaint', paint);
    const mesh = new InstancedMesh(geo, material, count);
    mesh.name = '校园车辆';
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.count = 0;
    batches.push(mesh);
    world.add(mesh);
    return mesh;
  }
  async function start() {
    requested = true;
    try {
      const response = await fetch(new URL('../assets/vehicles.bin?v=42.1', import.meta.url), {
        signal: controller.signal,
        priority: 'low',
      });
      if (!response.ok) throw Error('Fleet unavailable');
      const bytes = await new Response(
        response.body.pipeThrough(new DecompressionStream('gzip')),
      ).arrayBuffer();
      if (disposed) return;
      for (const { bus, count, rows, mid, near } of decodeVehicles(bytes)) {
        const lo = batch(mid, count),
          hi = batch(near, count);
        hi.geometry.computeBoundingBox();
        for (let i = 0; i < rows.length; i += 15) {
          const transform = new Matrix4().set(...rows.subarray(i, i + 12), 0, 0, 0, 1);
          const box = new Box3().copy(hi.geometry.boundingBox).applyMatrix4(transform);
          fleet.push({
            bus,
            box,
            transform,
            paint: rows.subarray(i + 12, i + 15),
            lo,
            hi,
            selected: null,
          });
        }
      }
      stats.total = fleet.length;
      invalidate();
    } catch (error) {
      if (!disposed) {
        stats.errors++;
        console.warn('Vehicle load failed', error);
      }
    }
  }
  function update(camera, quality = 1) {
    if (disposed) return;
    const pos = camera.position;
    if (!requested && pos.y < (compact ? 140 : 190)) void start();
    if (!fleet.length) return;
    camera.getWorldDirection(direction);
    const zoom = camera.aspect * camera.fov;
    if (
      eye.distanceToSquared(pos) < 1 &&
      direction.dot(front) > 0.998 &&
      Math.abs(quality - lastQuality) < 0.05 &&
      Math.abs(zoom - previousView) < 0.25
    )
      return;
    eye.copy(pos);
    front.copy(direction);
    lastQuality = quality;
    previousView = zoom;
    view.setFromProjectionMatrix(
      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const scale = (0.63 + 0.37 * quality) * Math.min(1.5, Math.max(0.84, 54 / camera.fov));
    const range = (compact ? 96 : 168) * scale;
    // Camera motion can cover one metre and ~3.6 degrees between scans.
    // Include a guard band so wheels at screen edges do not pop in and out.
    for (const plane of view.planes) plane.constant += 1.05 + 0.065 * range;
    let dirty = false;
    const targets = [];
    for (const item of fleet) {
      const distance = item.box.distanceToPoint(pos);
      const inView = view.intersectsBox(item.box);
      if (distance > range * (item.selected ? 1.1 : 1) || (!inView && distance > 15)) {
        if (item.selected) dirty = true;
        item.selected = null;
        continue;
      }
      // Prioritize the nearest complete vehicles over scattered fine parts.
      targets.push({
        item,
        distance,
        score: distance + (inView ? 0 : 15) - (item.selected === item.hi ? 2 : 0),
      });
    }
    targets.sort((a, b) => a.score - b.score);
    for (const m of batches) m.count = 0;
    stats.triangles = stats.near = 0;
    const cap = (compact ? 145000 : 335000) * (0.66 + 0.34 * quality);
    for (const { item, distance } of targets) {
      const nearRange = (compact ? 20 : 32) * Math.max(1, scale) * (item.bus ? 1.35 : 1);
      const useHi =
        distance < nearRange * (item.selected === item.hi ? 1.18 : 1) &&
        (stats.triangles + item.hi.geometry.index.count / 3 <= cap || !stats.triangles);
      const mesh = useHi ? item.hi : item.lo;
      if (stats.triangles >= cap && distance > 24) {
        if (item.selected) dirty = true;
        item.selected = null;
        continue;
      }
      if (item.selected !== mesh) dirty = true;
      item.selected = mesh;
      if (useHi) stats.near++;
      stats.triangles += mesh.geometry.index.count / 3;
      mesh.setMatrixAt(mesh.count, item.transform);
      mesh.geometry.attributes.vehiclePaint.setXYZ(mesh.count, ...item.paint);
      mesh.count++;
    }
    stats.visible = 0;
    for (const m of batches) {
      m.visible = m.count > 0;
      if (m.visible) {
        m.instanceMatrix.needsUpdate = true;
        m.geometry.attributes.vehiclePaint.needsUpdate = true;
        stats.visible += m.count;
      }
    }
    if (dirty && !shadowTimer)
      shadowTimer = setTimeout(() => {
        shadowTimer = null;
        if (!disposed) shadows();
      }, 180);
  }
  function dispose() {
    disposed = true;
    controller.abort();
    clearTimeout(shadowTimer);
    for (const m of batches) {
      m.removeFromParent();
      m.geometry.dispose();
      m.dispose();
    }
    material.dispose();
    fleet.length = batches.length = 0;
  }
  return { material, stats, update, dispose };
}
