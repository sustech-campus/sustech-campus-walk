// Close-cut grass between the source tufts. One instanced, sloped patch
// per valid quarter metre, using the height of the uppermost exposed turf.
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  DynamicDrawUsage,
  InstancedMesh,
  InstancedBufferAttribute,
  MeshLambertMaterial,
  Frustum,
  Matrix4,
  Vector3,
} from '../vendor/three.js';
import { warmVegetation } from './foliage-floor.js';

function blades(count, seed, curved) {
  const p = [],
    rgb = [],
    normals = [],
    faces = [];
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  let x, z;
  for (let i = 0; i < count; i++) {
    // Two leaves can share a tiller. Their tangent, height and curl differ.
    if (!(i % 2) || !curved || rand() < 0.35) {
      x = rand() * 0.25 - 0.125;
      z = rand() * 0.25 - 0.125;
    }
    const a = rand() * Math.PI * 2,
      c = Math.cos(a),
      s = Math.sin(a);
    const width = 0.0023 + rand() * 0.003;
    const h = 0.028 + 0.047 * rand(),
      lean = h * (0.25 + 0.85 * rand());
    const shade = 0.72 + rand() * 0.57;
    const k = p.length / 3;
    for (const side of [-1, 1]) {
      p.push(x + side * width * c, -0.008, z + side * width * s);
      normals.push(-0.4 * s, 0.91, 0.4 * c);
      rgb.push(0.55 * shade, 0.6 * shade, 0.47 * shade);
    }
    if (curved) {
      const twist = a + 0.42 * rand();
      for (const side of [-1, 1]) {
        p.push(
          x - 0.26 * s * lean + side * width * 0.7 * Math.cos(twist),
          h * 0.62,
          z + 0.26 * c * lean + side * width * 0.7 * Math.sin(twist),
        );
        normals.push(-0.37 * s + side * 0.15 * c, 0.92, 0.37 * c + side * 0.15 * s);
        rgb.push(1.36 * shade, 1.31 * shade, 0.91 * shade);
      }
      faces.push(k, k + 1, k + 3, k, k + 3, k + 2, k + 2, k + 3, k + 4);
    } else faces.push(k, k + 1, k + 2);
    p.push(x - s * lean, h, z + c * lean);
    normals.push(-0.24 * s, 0.97, 0.24 * c);
    rgb.push(2.12 * shade, 1.73 * shade, 1.24 * shade);
  }
  const g = new BufferGeometry();
  for (const [name, v] of [
    ['position', p],
    ['color', rgb],
    ['normal', normals],
  ])
    g.setAttribute(name, new BufferAttribute(new Float32Array(v), 3));
  g.setIndex(faces);
  return g;
}

export function createLawn({
  world,
  compact,
  uniforms,
  surfaceDetail,
  invalidate,
  constrained,
  prewarm,
}) {
  const stats = { patches: 0, blades: 0, cached: 0, errors: 0 };
  if (constrained) return { stats, update() {}, dispose() {} };
  const groups = [],
    cache = new Map(),
    pending = new Map(),
    failed = new Map();
  let wake = Infinity,
    retryTimer,
    revealUntil = 0;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const clip = new Matrix4(),
    frustum = new Frustum(),
    last = new Vector3(Infinity, 0, 0),
    dir = new Vector3(),
    heading = new Vector3();
  let ranges,
    index,
    busy = false,
    disposed = false,
    dirty = true,
    lastFov,
    lastQuality;
  const path = new URL('../assets/lawn/', import.meta.url);
  function retry(key) {
    const attempts = (failed.get(key)?.attempts ?? 0) + 1;
    const due = performance.now() + Math.min(30000, 1500 * 2 ** (attempts - 1));
    failed.set(key, { attempts, due });
    stats.errors++;
  }
  function schedule(due) {
    if (due >= wake) return;
    clearTimeout(retryTimer);
    wake = due;
    retryTimer = setTimeout(
      () => {
        wake = Infinity;
        if (disposed) return;
        dirty = true;
        invalidate();
      },
      Math.max(1, Math.ceil(due - performance.now())),
    );
  }
  function grassMaterial() {
    const mat = new MeshLambertMaterial({
      name: 'Lawn blades',
      vertexColors: true,
      side: DoubleSide,
    });
    surfaceDetail(mat, 'plain', uniforms);
    const surface = mat.onBeforeCompile,
      radius = { value: 0 };
    mat.customProgramCacheKey = () => 'turf blades';
    mat.onBeforeCompile = (shader, renderer) => {
      surface(shader, renderer);
      shader.uniforms.cutRadius = radius;
      shader.uniforms.breeze = { value: reduced.matches ? 0 : 1 };
      shader.vertexShader =
        'attribute float plantedAt; uniform float uClock,cutRadius,breeze;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec3 root=instanceMatrix[3].xyz;
          vec3 off=cameraPosition-root;
          float falloff=1.-smoothstep(.55,1.,length(off)/cutRadius);
          if(transformed.y>0.){
            // Grow a delayed network tile over several frames. Stagger the
            // individual patches to hide the 96 m tile boundaries.
            float emerge=plantedAt<=0.?1.:smoothstep(0.,.23,uClock-plantedAt);
            transformed.y*=falloff*emerge;
            // Bend into the same world wind even on a mirrored patch.
            vec2 stem=root.xz+transformed.xz*vec2(instanceMatrix[0].x,instanceMatrix[2].z);
            float gust=sin(2.45*uClock+stem.x*.93+stem.y*.64);
            transformed.x+=transformed.y*.17*breeze*gust*instanceMatrix[0].x;
          }`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          'outgoingLight=displayRGB(aerial(',
          `
          if(lamps>0.){
            vec2 uvGrass=siteUV(vSite.xz);
            outgoingLight+=diffuseColor.rgb*texture2D(lampField,uvGrass).rgb*lamps*edgeFade(uvGrass)*.62;
          }
          outgoingLight=displayRGB(aerial(`,
        )
        .replace(
          '#include <normal_fragment_begin>',
          '#include <normal_fragment_begin>\n normal=normalize(vNormal);',
        );
    };
    return { mat, radius };
  }
  // Both blade tiers use the same program. Build the tiny material up
  // front but defer the several thousand placement slots until low flight.
  const base = grassMaterial();
  const ready = warmVegetation(prewarm, base.mat);
  function init() {
    // The extra near blades are additive. The longer-distance layer extends
    // underneath them and each blade shrinks before its patch is released.
    for (const [n, capacity, seed, curved] of compact
      ? [
          [7, 2100, 750],
          [24, 610, 1121],
        ]
      : [
          [18, 5400, 750],
          [76, 1580, 1121, true],
        ]) {
      const { mat, radius } = groups.length ? grassMaterial() : base;
      const mesh = new InstancedMesh(blades(n, seed, curved), mat, capacity);
      const born = new InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(
        DynamicDrawUsage,
      );
      mesh.geometry.setAttribute('plantedAt', born);
      mesh.name = '草坪 · 近地细叶';
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.setColorAt(0, mat.color);
      mesh.instanceColor.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.visible = false;
      mesh.receiveShadow = true;
      world.add(mesh);
      groups.push({ mesh, radius, capacity, n });
    }
  }
  async function start() {
    busy = true;
    try {
      const r = await fetch(new URL('index.json?v=42.1', path), { priority: 'low' });
      if (!r.ok) throw Error('Lawn index');
      const info = await r.json();
      await ready;
      if (disposed) return;
      if (info.side !== 384 || !info.palette.length) throw Error('Lawn grid');
      index = info;
      index.zones = new Set(info.zones);
      init();
      invalidate();
    } catch {
      if (disposed) return;
      busy = false;
      retry('index');
      if (failed.get('index').attempts <= 2) schedule(failed.get('index').due);
    }
  }
  async function request(key) {
    const controller = new AbortController();
    pending.set(key, controller);
    try {
      const r = await fetch(new URL(key + '.bin?v=42.1', path), {
        signal: controller.signal,
        priority: 'low',
      });
      if (!r.ok) throw Error('Missing lawn tile');
      const bytes = new Uint8Array(
        await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(),
      );
      if (bytes.length !== 5 * 384 * 384) throw Error('Lawn tile');
      if (disposed || controller.signal.aborted) return;
      failed.delete(key);
      cache.set(key, { bytes, born: reduced.matches ? 0 : performance.now() * 0.001 });
      dirty = true;
      invalidate();
    } catch {
      if (!controller.signal.aborted) {
        retry(key);
        if (failed.get(key).attempts <= 2) schedule(failed.get(key).due);
      }
    } finally {
      if (pending.get(key) === controller) pending.delete(key);
    }
  }
  function update(camera, quality) {
    const eye = camera.position;
    if (eye.y > 115) {
      for (const c of pending.values()) c.abort();
      pending.clear();
      cache.clear();
      stats.cached = 0;
      for (const { mesh } of groups) mesh.visible = false;
      stats.patches = stats.blades = 0;
      dirty = true;
      return;
    }
    if (!index) {
      if (!busy && !(failed.get('index')?.due > performance.now())) void start();
      return;
    }
    const now = performance.now();
    if (now < revealUntil) invalidate();
    camera.getWorldDirection(dir);
    const fov = camera.aspect * camera.fov;
    if (
      !dirty &&
      last.distanceToSquared(eye) < 0.045 &&
      dir.dot(heading) > 0.9999 &&
      fov === lastFov &&
      quality === lastQuality
    )
      return;
    dirty = false;
    last.copy(eye);
    heading.copy(dir);
    lastFov = fov;
    lastQuality = quality;
    const range = (compact ? 7.7 : 13.4) * (0.62 + 0.38 * quality);
    ranges = [range, range * 0.52];
    for (const [i, g] of groups.entries()) {
      g.radius.value = ranges[i];
      g.mesh.count = 0;
    }
    frustum.setFromProjectionMatrix(
      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const span = index.side / 4,
      n = index.side ** 2;
    const wanted = new Set();
    // A square of radius < 14 m intersects at most four 96 m cells.
    for (
      let tx = Math.floor((eye.x - range) / span);
      tx <= Math.floor((eye.x + range) / span);
      tx++
    )
      for (
        let tz = Math.floor((eye.z - range) / span);
        tz <= Math.floor((eye.z + range) / span);
        tz++
      ) {
        const key = tx + '_' + tz;
        if (!index.zones.has(key)) continue;
        // Intersect the 96 m asset cell with the tiny local grass volume.
        const xLo = Math.max(eye.x - range, tx * span),
          xHi = Math.min(eye.x + range, (tx + 1) * span);
        const zLo = Math.max(eye.z - range, tz * span),
          zHi = Math.min(eye.z + range, (tz + 1) * span);
        if (
          frustum.planes.some(
            (p) =>
              p.normal.x * (p.normal.x > 0 ? xHi : xLo) +
                p.normal.z * (p.normal.z > 0 ? zHi : zLo) +
                p.normal.y * eye.y +
                Math.abs(p.normal.y) * range +
                p.constant <
              -0.2,
          )
        )
          continue;
        wanted.add(key);
        const tile = cache.get(key);
        if (!tile) {
          const cooldown = failed.get(key);
          if (cooldown?.due > now) {
            if (cooldown.attempts <= 2) schedule(cooldown.due);
          } else if (!pending.has(key)) void request(key);
          continue;
        }
        cache.delete(key);
        cache.set(key, tile);
        const { bytes: data, born } = tile;
        const x0 = tx * span,
          z0 = tz * span;
        const xmin = Math.max(0, Math.floor(4 * (eye.x - range - x0))),
          xmax = Math.min(index.side, Math.ceil(4 * (eye.x + range - x0)));
        const zmin = Math.max(0, Math.floor(4 * (eye.z - range - z0))),
          zmax = Math.min(index.side, Math.ceil(4 * (eye.z + range - z0)));
        for (let j = zmin; j < zmax; ++j)
          for (let i = xmin; i < xmax; ++i) {
            const k = i + j * index.side;
            if (!data[k + 4 * n]) continue;
            const x = x0 + i * 0.25 + 0.125,
              z = z0 + j * 0.25 + 0.125,
              y = (data[k] + 256 * data[k + n]) * 0.002;
            const d2 = (x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2;
            if (d2 > range * range) continue;
            let visible = true;
            for (const f of frustum.planes) {
              const m = f.normal;
              if (m.x * x + m.y * y + m.z * z + f.constant < -0.68) {
                visible = false;
                break;
              }
            }
            if (!visible) continue;
            const slopeX = ((data[k + n * 2] << 24) >> 24) * 0.008,
              slopeZ = ((data[k + n * 3] << 24) >> 24) * 0.008;
            // Hash world grid coordinates, not the low bits of the local
            // indices, so adjacent cells don't repeat a tiny checkerboard.
            let seed =
              Math.imul(Math.floor(x * 4), 0x7feb352d) ^ Math.imul(Math.floor(z * 4), 0x846ca68b);
            seed = Math.imul(seed ^ (seed >>> 16), 0x9e3779b1);
            const sign = seed & 0x20000000 ? -1 : 1,
              other = seed & 0x40000000 ? -1 : 1;
            const growth =
              0.87 +
              0.18 * Math.sin(x * 3.41 + z * 0.61) +
              0.11 * Math.cos(x * 2.37 - z * 4.3) +
              0.28 * ((seed >>> 16) / 65536 - 0.5);
            const shade = 0.81 + 0.21 * growth + 0.09 * ((seed & 255) / 255 - 0.5);
            const color = index.palette[data[k + 4 * n] - 1];
            for (let level = 0; level < groups.length; level++) {
              const { mesh, capacity } = groups[level];
              if (d2 > ranges[level] ** 2 || mesh.count >= capacity) continue;
              const t = mesh.count++,
                a = mesh.instanceMatrix.array,
                b = t * 16;
              mesh.geometry.attributes.plantedAt.setX(
                t,
                born ? born + 0.07 * ((seed & 255) / 255) : 0,
              );
              if (born && born * 1000 + 310 > revealUntil) revealUntil = born * 1000 + 310;
              a[b] = sign;
              a[b + 1] = slopeX * sign;
              a[b + 5] = growth;
              a[b + 9] = slopeZ * other;
              a[b + 10] = other;
              a[b + 12] = x;
              a[b + 13] = y;
              a[b + 14] = z;
              mesh.instanceColor.setXYZ(
                t,
                color[0] * shade * 0.76,
                color[1] * shade * 0.85,
                color[2] * shade * 0.94,
              );
            }
          }
      }
    for (const [key, c] of pending)
      if (!wanted.has(key)) {
        c.abort();
        pending.delete(key);
      }
    while (cache.size > (compact ? 4 : 8)) cache.delete(cache.keys().next().value);
    if (now < revealUntil) invalidate();
    stats.cached = cache.size;
    stats.patches = stats.blades = 0;
    for (const { mesh, n } of groups) {
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      stats.patches = Math.max(mesh.count, stats.patches);
      stats.blades += n * mesh.count;
      for (const attr of [
        mesh.instanceColor,
        mesh.instanceMatrix,
        mesh.geometry.attributes.plantedAt,
      ]) {
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, mesh.count * attr.itemSize);
        attr.needsUpdate = true;
      }
    }
  }
  function dispose() {
    disposed = true;
    clearTimeout(retryTimer);
    for (const ctrl of pending.values()) ctrl.abort();
    cache.clear();
    if (!groups.length) base.mat.dispose();
    for (const { mesh } of groups) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
  }
  return { stats, update, dispose };
}
