// A single reusable planar reflection for the most prominent nearby glazing.
// The capture is reprojected in world space between refreshes. Its texture
// never participates in its own draw. Secondary panes keep the sky/height ray.
import {
  Box3,
  Frustum,
  LinearMipmapLinearFilter,
  Matrix4,
  PerspectiveCamera,
  Plane,
  Vector3,
  Vector4,
  WebGLRenderTarget,
} from '../vendor/three.js';
import { unpack } from './lighting.js';

export function facadeReflections({ renderer, world, uniforms, profile, invalidate }) {
  const { compact, constrained } = profile;
  const stats = { captures: 0, groups: 0, errors: 0, active: false, width: 0, height: 0 };
  const normal = new Vector3(),
    front = new Vector3(),
    center = new Vector3();
  const plane = new Plane(),
    clip = new Vector4(),
    corner = new Vector4();
  const view = new Frustum(),
    box = new Box3(),
    v = new PerspectiveCamera(),
    project = new Matrix4();
  const lastEye = new Vector3(),
    lastDirection = new Vector3();
  const captureMatrix = new Matrix4();
  const u = {
    captureView: { value: 0 },
    facadeImage: { value: null },
    facadePlane: { value: new Vector4() },
    facadeCamera: { value: captureMatrix },
    facadeMix: { value: 0 },
  };
  Object.assign(uniforms, u);
  let data,
    loading = false,
    disposed = false,
    target,
    last = 0,
    lastMove = 0,
    timer,
    previous,
    lastMode;
  let lastFov, lastAspect, lastDetail, lastExposure;
  let amount = 0,
    blendTime = 0,
    fading = false;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  // Sample the view before choosing a mirror. A large window behind a
  // nearer wing should not win just because its bounding box spans a wide
  // angle. This tiny depth grid is reused, with no readback from WebGL.
  const columns = compact ? 14 : 26,
    rows = compact ? 10 : 18,
    count = columns * rows;
  const ray = new Float32Array(3 * count),
    depth = new Float32Array(count),
    gain = new Float32Array(count),
    weight = new Float32Array(count),
    owner = new Int32Array(count);
  function load() {
    if (loading || disposed) return;
    loading = true;
    unpack('panes.bin?v=42.1')
      .then((buf) => {
        if (disposed) return;
        data = new Float32Array(buf);
        if (!data.length || data.length % 10) throw Error('Invalid window index');
        stats.groups = data.length / 10;
        invalidate();
      })
      .catch((e) => {
        data = null;
        stats.errors++;
        console.warn('Using sky reflections', e);
      });
  }
  function choose(camera) {
    const p = camera.position;
    view.setFromProjectionMatrix(
      project.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const scores = new Map();
    let best = null,
      top = 0.009;
    const range = compact ? 48 : 100;
    const scale = Math.tan((camera.fov * Math.PI) / 360);
    const basis = camera.matrixWorld.elements;
    depth.fill(range);
    weight.fill(0);
    for (let i = 0; i < count; ++i) {
      const x = (2 * ((i % columns) + 0.5)) / columns - 1;
      const y = (2 * (Math.floor(i / columns) + 0.5)) / rows - 1;
      gain[i] = (0.4 + 1.3 * Math.max(0, 1 - x * x - y * y)) / count;
      for (let axis = 0; axis < 3; ++axis)
        ray[3 * i + axis] =
          scale * (x * camera.aspect * basis[axis] + y * basis[axis + 4]) - basis[axis + 8];
    }
    for (let i = 0; i < data.length; i += 10) {
      if (
        data[i + 4] > p.x + range ||
        data[i + 7] < p.x - range ||
        data[i + 6] > p.z + range ||
        data[i + 9] < p.z - range
      )
        continue;
      const x = data[i],
        z = data[i + 1],
        d = data[i + 2],
        side = x * p.x + z * p.z - d;
      if (Math.abs(side) < 0.45 || Math.abs(side) > range) continue;
      box.min.fromArray(data, i + 4);
      box.max.fromArray(data, i + 7);
      if (!view.intersectsBox(box)) continue;
      box.getCenter(center).sub(p);
      const len = Math.max(2, center.length()),
        facing = center.dot(front) / len;
      if (facing < -0.25 || len > range + 12) continue;
      const incidence = Math.min(1, Math.abs(side) / len);
      const score =
        (Math.min(data[i + 3], 170) * incidence * (0.35 + 0.65 * Math.max(0, facing) ** 3)) /
        (len * len + 18);
      const key = Math.round(Math.atan2(z, x) * 1000) * 16384 + d * 4;
      let a = scores.get(key);
      if (!a) {
        a = { key, x, z, d, side, score: 0, coverage: 0 };
        scores.set(key, a);
      }
      a.score += score;
      const width = Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z);
      const area = Math.max(1, width * (box.max.y - box.min.y));
      const density = Math.min(1, Math.sqrt(data[i + 3] / area));
      for (let k = 0; k < count; ++k) {
        const rx = ray[3 * k],
          ry = ray[3 * k + 1],
          rz = ray[3 * k + 2];
        const t = -side / (rx * x + rz * z);
        if (t <= 0 || t > depth[k]) continue;
        const hitY = p.y + t * ry;
        if (hitY < box.min.y || hitY > box.max.y) continue;
        // The search planes are rounded to 25 cm in the window index.
        const hitX = p.x + t * rx;
        if (hitX < box.min.x - 0.17 || hitX > box.max.x + 0.17) continue;
        const hitZ = p.z + t * rz;
        if (hitZ < box.min.z - 0.17 || hitZ > box.max.z + 0.17) continue;
        owner[k] = key;
        depth[k] = t;
        weight[k] = density * gain[k];
      }
    }
    for (let i = 0; i < count; ++i) if (weight[i] > 0) scores.get(owner[i]).coverage += weight[i];
    for (const a of scores.values()) {
      // Retain a small continuous term for lites between sample rays.
      a.score = 0.08 * Math.min(0.48, a.score) + a.coverage;
      const ranked = a.score * (previous?.key === a.key ? 1.38 : 1);
      if (ranked > top) {
        best = a;
        top = ranked;
      }
    }
    // A stepped facade can share the same projection, but its upper storey
    // might otherwise reflect the back of its own spandrel.
    if (best) {
      best.clearance = 0.48;
      for (const a of scores.values()) {
        const step = Math.abs(best.side) - Math.abs(a.side);
        if (a.coverage < 0.012 || step < 0.5 || step > 3) continue;
        if (best.x * a.x + best.z * a.z > 0.99998)
          best.clearance = Math.max(best.clearance, step + 0.42);
      }
    }
    return best;
  }
  function aim(camera, patch) {
    const sign = Math.sign(patch.side);
    normal.set(patch.x * sign, 0, patch.z * sign);
    const dist = patch.d * sign;
    u.facadePlane.value.set(normal.x, 0, normal.z, -dist);
    v.position.copy(camera.position).addScaledVector(normal, -2 * Math.abs(patch.side));
    center.copy(front).reflect(normal).add(v.position);
    v.lookAt(center);
    v.fov = camera.fov;
    v.aspect = camera.aspect;
    v.near = camera.near;
    v.far = camera.far;
    // Guard band for reprojection and slightly bowed panes.
    v.zoom = 0.86;
    v.updateMatrixWorld();
    v.updateProjectionMatrix();
    // Oblique near plane clips the rooms behind the glass. Unlike a
    // material discard this also rejects occluders in the mirror frustum.
    plane
      .set(normal, -dist - Math.min(patch.clearance, Math.abs(patch.side) * 0.22))
      .applyMatrix4(v.matrixWorldInverse);
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const e = v.projectionMatrix.elements;
    corner.set(
      (Math.sign(clip.x) + e[8]) / e[0],
      (Math.sign(clip.y) + e[9]) / e[5],
      -1,
      (1 + e[10]) / e[14],
    );
    const denom = clip.dot(corner);
    if (denom < 0.05) return false;
    clip.multiplyScalar(2 / denom);
    e[2] = clip.x;
    e[6] = clip.y;
    e[10] = clip.z + 1;
    e[14] = clip.w;
    v.projectionMatrixInverse.copy(v.projectionMatrix).invert();
    captureMatrix.multiplyMatrices(v.projectionMatrix, v.matrixWorldInverse);
    return true;
  }
  // A pilot can start and stop repeatedly at a window. Fade the cached
  // projection into the cheaper ray trace instead of switching abruptly.
  function blend(value, now) {
    const step = reduce.matches ? 1 : Math.max(0.035, Math.min(0.32, (now - blendTime) / 205));
    blendTime = now;
    amount += Math.sign(value - amount) * Math.min(step, Math.abs(value - amount));
    u.facadeMix.value = (compact ? 0.78 : 1) * amount * amount * (3 - 2 * amount);
    fading = Math.abs(amount - value) > 0.0001;
    if (fading) later(18);
  }
  function off() {
    amount = 0;
    fading = false;
    u.facadeMix.value = 0;
    stats.active = false;
    previous = null;
  }
  function later(ms) {
    if (timer || disposed) return;
    timer = setTimeout(() => {
      timer = null;
      invalidate();
    }, Math.ceil(ms));
  }
  function update(camera, moving, mode, now, detail) {
    const p = camera.position;
    if (
      disposed ||
      constrained ||
      p.y > (compact ? 78 : 132) ||
      profile.value < (compact ? 0.72 : 0.58)
    ) {
      off();
      return;
    }
    // On touch devices capture once after the view has settled. No extra
    // rendering passes or large attachments during joystick navigation.
    if (moving) lastMove = now;
    if (compact && now - lastMove < 320) {
      blend(0, now);
      if (!fading) {
        off();
        lastMode = undefined;
        later(325);
      }
      return;
    }
    if (!data) {
      load();
      return;
    }
    camera.getWorldDirection(front);
    if (fading && previous) blend(1, now);
    const changed =
      mode !== lastMode ||
      lastAspect !== camera.aspect ||
      lastFov !== camera.fov ||
      lastEye.distanceToSquared(p) > 0.0004 ||
      front.dot(lastDirection) < 0.999997;
    const newDetail =
      lastDetail !== detail || Math.abs(lastExposure - uniforms.exposureScale.value) > 0.01;
    const delta = now - last;
    if (!changed && !newDetail && (!previous || compact || delta < 880)) return;
    const period = compact ? 460 : moving ? 82 : 160;
    if (
      mode === lastMode &&
      lastAspect === camera.aspect &&
      delta < period &&
      lastEye.distanceToSquared(p) < 16
    ) {
      later(period - delta + 1);
      return;
    }
    const patch = choose(camera);
    last = now;
    lastMode = mode;
    lastDetail = detail;
    lastFov = camera.fov;
    lastAspect = camera.aspect;
    lastEye.copy(p);
    lastDirection.copy(front);
    lastExposure = uniforms.exposureScale.value;
    if (!patch || !aim(camera, patch)) {
      off();
      return;
    }
    const max = compact ? 512 : profile.value >= 0.8 ? 1280 : 832;
    const w = Math.round(max * Math.min(1, camera.aspect)),
      h = Math.round(max * Math.min(1, 1 / camera.aspect));
    if (!target) {
      target = new WebGLRenderTarget(w, h, {
        generateMipmaps: true,
        minFilter: LinearMipmapLinearFilter,
      });
      target.texture.name = 'Dominant curtain wall';
    } else if (target.width !== w || target.height !== h) target.setSize(w, h);
    stats.width = w;
    stats.height = h;
    if (
      !previous ||
      previous.x * patch.x + previous.z * patch.z < 0.99995 ||
      Math.abs(previous.d - patch.d) > 0.5
    ) {
      amount = 0;
      blendTime = now - 16;
    }
    previous = patch;
    blend(1, now);
    return v;
  }
  function draw() {
    const current = renderer.getRenderTarget();
    u.facadeImage.value = null;
    u.captureView.value = 1;
    const mix = u.facadeMix.value;
    u.facadeMix.value = 0;
    try {
      renderer.setRenderTarget(target);
      renderer.render(world, v);
      stats.captures++;
      stats.active = true;
      u.facadeImage.value = target.texture;
    } finally {
      u.facadeMix.value = mix;
      renderer.setRenderTarget(current);
      u.captureView.value = 0;
    }
  }
  function dispose() {
    disposed = true;
    clearTimeout(timer);
    target?.dispose();
  }
  return {
    stats,
    update,
    draw,
    dispose,
    reset: () => {
      lastMode = undefined;
      off();
    },
  };
}
