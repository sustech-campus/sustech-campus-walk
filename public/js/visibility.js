import { BufferAttribute, DynamicDrawUsage, Frustum, Matrix4, Vector3 } from '../vendor/three.js';

// One compact index range per material. Expand the frustum by the maximum
// movement and angular error until the next scan. Extra views only retain cells needed by the reflected or light camera.
export function visibility() {
  const batches = [];
  const stats = { tested: 0, visible: 0, additional: 0, culled: 0 };
  const frustum = new Frustum(),
    reflected = new Frustum(),
    sun = new Frustum(),
    clip = new Matrix4(),
    eye = new Vector3(),
    front = new Vector3(),
    dir = new Vector3();
  let reset = true,
    lastFov,
    lastAspect;
  function add(gltf, clusters) {
    let i = 0;
    const byMesh =
      clusters && gltf.parser.json.meshes.map((m) => m.primitives.map(() => clusters[i++]));
    gltf.scene.traverse((m) => {
      if (!m.isMesh || !m.visible || !m.material.colorWrite) return;
      const ref = byMesh && gltf.parser.associations.get(m);
      const cell = byMesh?.[ref?.meshes]?.[ref?.primitives ?? 0];
      const geo = m.geometry;
      // Match GLTFLoader's primitive index, never the traversal order. A
      // small mesh can have normals even when it needs no spatial clusters.
      if (!geo.attributes.normal) {
        if (cell?.normal?.length === geo.attributes.position.count * 3)
          geo.setAttribute('normal', new BufferAttribute(cell.normal, 3));
        else geo.computeVertexNormals();
      }
      if (!cell?.sorted || cell.sorted.length !== geo.index?.count) return;
      geo.index.setUsage(DynamicDrawUsage);
      const mask = new Uint8Array(cell.bounds.length / 6);
      mask.fill(2);
      batches.push({ bounds: cell.bounds, sorted: cell.sorted, geo, mask, root: gltf.scene });
    });
    reset = true;
  }
  function update(camera, shadowPass, mirror) {
    if (shadowPass)
      sun.setFromProjectionMatrix(
        clip.multiplyMatrices(shadowPass.projectionMatrix, shadowPass.matrixWorldInverse),
      );
    const pos = camera.position;
    camera.getWorldDirection(dir);
    if (
      !shadowPass &&
      !mirror &&
      !reset &&
      camera.aspect === lastAspect &&
      camera.fov === lastFov &&
      eye.distanceToSquared(pos) < 1 &&
      dir.dot(front) > 0.99997
    )
      return;
    reset = !!shadowPass || !!mirror;
    eye.copy(pos);
    front.copy(dir);
    lastFov = camera.fov;
    lastAspect = camera.aspect;
    frustum.setFromProjectionMatrix(
      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    if (mirror)
      reflected.setFromProjectionMatrix(
        clip.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse),
      );
    stats.tested = stats.visible = stats.additional = stats.culled = 0;
    for (const { bounds: b, sorted, geo, mask, root } of batches) {
      if (!root.visible) continue;
      let first = -1,
        prefix = 0;
      for (let j = 0, k = 0; j < b.length; j += 6, k++) {
        let visible = 1;
        ++stats.tested;
        {
          const x = b[j + 2],
            y = b[j + 3],
            z = b[j + 4],
            dx = x - pos.x,
            dy = y - pos.y,
            dz = z - pos.z;
          const radius = b[j + 5] + 1.1 + 0.008 * Math.sqrt(dx * dx + dy * dy + dz * dz);
          for (const p of frustum.planes) {
            const n = p.normal;
            if (n.x * x + n.y * y + n.z * z + p.constant < -radius) {
              visible = 0;
              break;
            }
          }
          stats.visible += visible;
          if (!visible && shadowPass) {
            visible = 1;
            for (const p of sun.planes) {
              const n = p.normal;
              if (n.x * x + n.y * y + n.z * z + p.constant < -b[j + 5]) {
                visible = 0;
                break;
              }
            }
          }
          // Include the far side of the street only on capture frames.
          if (!visible && mirror) {
            visible = 1;
            for (const p of reflected.planes) {
              const n = p.normal;
              if (n.x * x + n.y * y + n.z * z + p.constant < -b[j + 5]) {
                visible = 0;
                break;
              }
            }
          }
        }
        if (!visible) stats.culled++;
        if (mask[k] !== visible) {
          mask[k] = visible;
          if (first === -1) first = k;
        } else if (visible && first < 0) prefix += b[j + 1];
      }
      if (first < 0) continue;
      // Until the first changed cluster the packed index list is identical.
      // Copy adjacent visible clusters together instead of making one
      // temporary typed-array view per cluster on every camera turn.
      const target = geo.index;
      let count = prefix;
      for (let k = first; k < mask.length; ) {
        if (!mask[k]) {
          k++;
          continue;
        }
        const start = b[6 * k];
        do {
          k++;
        } while (mask[k]);
        const end = k === mask.length ? sorted.length : b[6 * k];
        target.array.set(sorted.subarray(start, end), count);
        count += end - start;
      }
      geo.setDrawRange(0, count);
      if (count > prefix) {
        // Three may have culled this draw before consuming a previous range.
        // Preserve any dirty prefix in that case, including after re-entry.
        const offset = Math.min(prefix, target.updateRanges[0]?.start ?? prefix);
        target.clearUpdateRanges();
        target.addUpdateRange(offset, count - offset);
        target.needsUpdate = true;
      }
    }
    stats.additional = stats.tested - stats.visible - stats.culled;
  }
  function remove(root) {
    for (let i = batches.length - 1; i >= 0; i--)
      if (batches[i].root === root) batches.splice(i, 1);
  }
  return { add, remove, update, stats };
}
