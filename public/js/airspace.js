import { campusScene } from './scene-buffer.js';
import { indexFins } from './folds.js';
import { waterReflections } from './water.js?v=42.1';
// One real-time scene for all viewpoints and controls.
import { atmosphere, lighting, unpack, shadowWindow } from './lighting.js';
import { loadGeometry } from './geometry.js';
import { WebGLRenderer, PCFSoftShadowMap } from '../vendor/three.js';
import {
  Scene,
  InstancedMesh,
  BufferGeometry,
  LinearSRGBColorSpace,
  BufferAttribute,
  HemisphereLight,
  DirectionalLight,
  PerspectiveCamera,
  CanvasTexture,
  ShaderMaterial,
  SphereGeometry,
  BackSide,
  MeshLambertMaterial,
  MeshBasicMaterial,
  Mesh,
  DoubleSide,
  Vector3,
} from '../vendor/three.js';
import { streetLights } from './lamps.js';
import { createBanyan } from './banyan.js';
import { createPeople } from './people.js';
import { createVehicles } from './vehicles.js';
import { createTrees } from './trees.js';
import { projection, atlasWidth, atlasHeight, atlasIndex, terrainFloor } from './grid.js?v=42.1';
import { decoder } from './decoder.js';
import { qualityProfile } from './quality.js';
import { streamDetails } from './stream.js';
import { shading, surfaceDetail } from './finishes.js?v=42.1';
import { createLawn } from './lawn.js';
import { facadeReflections } from './reflections.js';
import { visibility } from './visibility.js';

const vegetation = new Set(['grove', 'avenue', 'fig', 'flower']);
const rad = Math.PI / 180;
// Reuse the flight height grid for contact shadows and reflections.
// Each 2.5 m texel stores height and surface group.
function surfaceTables(bytes) {
  const cells = atlasWidth * atlasHeight;
  if (bytes.byteLength !== cells * 2) throw Error('Invalid surface grid');
  const top = new Uint8Array(bytes, 0, cells);
  const classes = new Uint8Array(bytes, cells);
  const canvas = document.createElement('canvas');
  const w = (canvas.width = atlasWidth / 2),
    h = (canvas.height = atlasHeight / 2);
  const context = canvas.getContext('2d');
  const pixels = context.createImageData(w, h);
  const data = pixels.data;
  const categories = [40, 45, 12, 133, 59, 94, 249];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = 2 * (y * atlasWidth + x),
        dst = 4 * (y * w + x);
      const group = classes[i];
      data[dst] = top[i];
      data[dst + 1] = categories[group];
      data[dst + 3] = 255;
    }
  }
  context.putImageData(pixels, 0, 0);
  const field = new CanvasTexture(canvas);
  field.flipY = false;
  // A tiny seeded grain texture avoids unstable subpixel procedural noise.
  const tile = document.createElement('canvas');
  tile.width = tile.height = 256;
  const ctx = tile.getContext('2d'),
    texels = ctx.createImageData(256, 256);
  let n = 8191;
  for (let i = 0; i < texels.data.length; i += 4) {
    n ^= n << 13;
    n ^= n >>> 17;
    n ^= n << 5;
    texels.data[i] = n & 255;
    texels.data[i + 1] = (n >>> 8) & 255;
    texels.data[i + 2] = (n >>> 16) & 255;
    texels.data[i + 3] = 255;
  }
  ctx.putImageData(texels, 0, 0);
  return { top, classes, field, noise: new CanvasTexture(tile) };
}

// Estimate the fraction of sky blocked by nearby roofs. Interpolate between
// fixed metering sites to avoid changes when rotating or crossing a map texel.
// No framebuffer readback or per-camera exposure settings.
const horizon = Array.from({ length: 16 }, (_, i) => {
  const a = (Math.PI * i) / 8;
  return [Math.sin(a), Math.cos(a)];
});
function skyCompensation(top, { x, y, z }) {
  if (y >= 280) return 1;
  function sample(east, south) {
    let shade = 0,
      ground = Infinity;
    for (const [dx, dz] of horizon) {
      let rise = 0;
      for (const r of [8, 16, 28, 46, 72]) {
        const h = top[atlasIndex(Math.max(projection.west, east + dx * r), south + dz * r)] ?? 0;
        ground = Math.min(ground, h);
        rise = Math.max(rise, (h - y - 2) / r);
      }
      shade += (rise * rise) / (1 + rise * rise);
    }
    const low = Math.max(0, Math.min(1, (ground + 20 - y) / 18));
    // Only open up strongly inside enclosed courtyards. The canopy of
    // one tree should not lift the whole view of an otherwise open plaza.
    const blocked = shade / horizon.length;
    return 1 + Math.min(0.75, 0.115 * low + 1.8 * blocked * blocked);
  }
  const u = Math.floor(x / 12) * 12,
    v = Math.floor(z / 12) * 12;
  const mix = (a, b, t) => a + (b - a) * t;
  const row = (s) => mix(sample(u, s), sample(u + 12, s), (x - u) / 12);
  return mix(row(v), row(v + 12), (z - v) / 12);
}

function skyDome(uniforms) {
  const dome = new Mesh(
    new SphereGeometry(1, 32, 20),
    new ShaderMaterial({
      uniforms,
      side: BackSide,
      depthWrite: false,
      vertexShader: `
      varying vec3 direction;
      void main(){
        direction = position;
        gl_Position = (projectionMatrix * vec4(mat3(viewMatrix)*position,1.)).xyww;
      }
    `,
      fragmentShader: `
      varying vec3 direction;
      ${atmosphere}
      void main(){
        gl_FragColor=vec4(displayRGB(skyAt(normalize(direction))*mix(.89,1.,lamps)),1.);
      }
    `,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = 100; // depth test rejects sky pixels covered by buildings
  return dome;
}

export async function openScene(canvas, rig, progress, queue) {
  const small = qualityProfile();
  const opts = {
    alpha: false,
    antialias: !small.constrained,
    powerPreference: small.compact ? 'default' : 'high-performance',
  };
  const context = canvas.getContext('webgl2', opts);
  if (!window.DecompressionStream || !context) throw Error('WebGL 2 and gzip streams required');
  const debug = context.getExtension('WEBGL_debug_renderer_info');
  const profile = qualityProfile(debug ? context.getParameter(debug.UNMASKED_RENDERER_WEBGL) : '');
  const { compact, laptop, software } = profile;
  const economical = compact || laptop;
  const renderer = new WebGLRenderer({ canvas, context, ...opts, logarithmicDepthBuffer: true });
  // All passes already call displayRGB. Match the reflection targets so
  // the first glass facade does not recompile every visible shader variant.
  renderer.outputColorSpace = LinearSRGBColorSpace;
  const sectors = visibility(),
    meta = new WeakMap();
  const world = new Scene(),
    worker = decoder();
  const camera = new PerspectiveCamera(rig.fov, 1, 0.24, 8800);
  const light = new DirectionalLight(),
    ambient = new HemisphereLight();
  const point = new Vector3();
  const stats = { laptop, software, stage: 'loading', compact, city: false, frames: 0 };
  let dirty = true,
    mode,
    baseExposure,
    refineTimer,
    disposed = false,
    expanded = false,
    windTimer;
  const invalidate = () => {
    if (!disposed) {
      dirty = true;
      queue();
    }
  };
  function shadows() {
    renderer.shadowMap.needsUpdate = true;
    invalidate();
  }
  // Submit one GPU warmup per frame. Never force a driver fence to check
  // the link status of a new shader on the same frame as a flight input.
  const jobs = [];
  let scheduled = false;
  function work() {
    scheduled = false;
    const next = jobs.shift();
    if (next) next();
    schedule();
  }
  function schedule() {
    if (!stats.frames || scheduled || !jobs.length) return;
    scheduled = true;
    requestAnimationFrame(() => setTimeout(work, 0));
  }
  function prepare(task) {
    return new Promise((resolve) => {
      jobs.push(async () => {
        try {
          if (!disposed && !lost) await task();
        } catch (e) {
          console.warn('Deferred GPU preparation failed', e);
        } finally {
          resolve();
        }
      });
      schedule();
    });
  }
  const prewarm = (mesh) => prepare(() => renderer.compileAsync(mesh, camera, world));
  const prewarmTexture = (texture) => prepare(() => renderer.initTexture(texture));
  const trees = createTrees(null, null, {
    mobile: compact,
    invalidate,
    shadows,
    prewarm,
    prewarmTexture,
  });
  async function mesh(name, report) {
    const bytes = await loadGeometry(name, report, (b) => worker.decode(b, false, name));
    const parsed = campusScene(bytes);
    meta.set(parsed.scene, { parsed, groups: worker.groups.get(bytes) });
    return parsed.scene;
  }
  // The resident shell and streamed regions also cover a missing preview.
  // Keep the current scene visible while retrying a transient shell failure.
  async function loadShell() {
    const delays = [500, 1800];
    for (let attempt = 0; ; attempt++) {
      if (disposed) throw new Error('Scene disposed');
      try {
        return await mesh('regions/shell');
      } catch (error) {
        if (attempt >= delays.length || disposed) throw error;
        await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
      }
    }
  }
  const preview = mesh('preview', (p) => progress(Math.round(p * 0.88))).catch(async () => {
    const campus = await loadShell();
    expanded = true;
    return campus;
  });
  const [tables, env, first, lampBytes] = await Promise.all([
    unpack('surface.bin?v=42.1').then(surfaceTables),
    lighting(economical),
    preview,
    unpack('lamps.bin?v=42.1'),
    trees.userData.ready.catch((e) => {
      console.warn('Canopy data unavailable', e);
      trees.visible = false;
    }),
  ]);
  const uniforms = {
    ...env.uniforms,
    campusField: { value: tables.field },
    siteNoise: { value: tables.noise },
    uClock: { value: 0 },
  };
  const mirrors = facadeReflections({ renderer, world, uniforms, profile, invalidate });
  stats.reflections = mirrors.stats;
  const water = waterReflections({ renderer, world, uniforms, profile, tables, invalidate });
  stats.water = water.stats;
  renderer.shadowMap.enabled = !software;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  light.castShadow = !software;
  light.shadow.mapSize.setScalar(
    Math.min(
      renderer.capabilities.maxTextureSize,
      profile.constrained ? 1024 : economical ? 2048 : 4096,
    ),
  );
  Object.assign(light.shadow.camera, {
    left: -1350,
    right: 1350,
    top: 1350,
    bottom: -1350,
    near: 5,
    far: 4700,
  });
  light.shadow.camera.updateProjectionMatrix();
  light.shadow.normalBias = 0.56;
  light.shadow.bias = -0.00013;
  const fixtures = streetLights(lampBytes, uniforms);
  const shadowOnly = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  const shadowTrees = new Set();
  const surfaces = new Map();
  function style(root) {
    const triangles = (g) => ({ position: g.attributes.position.array, indices: g.index.array });
    const ceramic = [];
    root.traverse((m) => {
      if (m.isMesh && m.material.name === 'tilewall') ceramic.push(triangles(m.geometry));
    });
    const match = ceramic.length ? indexFins(ceramic) : null;
    root.traverse((m) => {
      if (!m.isMesh) return;
      const name = m.material.name;
      m.castShadow = ![
        'balustrade',
        'city_terrain',
        'city_road',
        'city_river',
        'city_grove',
      ].includes(name);
      if (vegetation.has(name) || ['city_wood', 'city_leaf', 'city_grove'].includes(name)) {
        m.userData.campusVegetation = vegetation.has(name);
        m.material = shadowOnly;
        shadowTrees.add(m);
        return;
      }
      m.receiveShadow = true;
      if (name === 'regionTrim') {
        const g = m.geometry;
        g.setAttribute('finishId', g.attributes._finish);
        g.deleteAttribute('_finish');
        g.setAttribute(
          'appear',
          new BufferAttribute(new Float32Array(g.attributes.position.count), 1),
        );
        m.material = detail;
        return;
      }
      const fold = match && name === 'glass' && match(triangles(m.geometry));
      const folded = !!fold;
      if (folded) m.geometry.setAttribute('_fold', new BufferAttribute(fold, 4));
      const key =
        name +
        ':' +
        folded +
        ':' +
        !!m.geometry.attributes.color +
        ':' +
        m.material.color.getHexString();
      if (!surfaces.has(key)) {
        const mat = new MeshLambertMaterial({
          name,
          color: m.material.color,
          vertexColors: !!m.geometry.attributes.color,
          flatShading: true,
          side: DoubleSide,
        });
        if (folded) mat.defines = { FOLDED_GLAZING: 1 };
        surfaceDetail(mat, shading.get(name) || 'plain', uniforms);
        surfaces.set(key, mat);
      }
      m.material = surfaces.get(key);
    });
    const record = meta.get(root);
    water.add(root);
    sectors.add(record.parsed, record.groups);
    meta.delete(root);
  }
  style(first);
  const detail = new MeshLambertMaterial({
    name: 'detail',
    vertexColors: true,
    flatShading: true,
    side: DoubleSide,
  });
  surfaceDetail(detail, 'detail', uniforms);
  // Actual transfer duration includes contention with the other startup files.
  // The Network Information API often reports a fixed 10 Mbit/s on slow links.
  const sample = performance
    .getEntriesByType('resource')
    .find((e) => e.name.includes('/preview.geo'));
  const mbps =
    sample?.transferSize && sample.duration > 150
      ? (sample.encodedBodySize * 0.008) / sample.duration
      : 0;
  const slow =
    navigator.connection?.saveData ||
    (mbps ? mbps < 3.2 : /2g|3g/.test(navigator.connection?.effectiveType || ''));
  const link = (stats.connection = {
    mode: slow ? 'limited' : 'normal',
    mbps,
    slow: !!slow,
    laptop,
    software,
  });
  const cells = streamDetails({
    world,
    link,
    material: detail,
    decode: worker.decode,
    compact,
    invalidate,
    shadows,
  });
  const regions = streamDetails({
    world,
    link,
    compact,
    invalidate,
    shadows,
    regions: {
      async parse(buffer) {
        const bytes = await worker.decode(buffer, false, 'region');
        const parsed = campusScene(bytes);
        const root = parsed.scene;
        meta.set(root, { parsed, groups: worker.groups.get(bytes) });
        return root;
      },
      add: style,
      remove(root) {
        sectors.remove(root);
        root.traverse((m) => m.geometry?.dispose());
        root.clear();
        meta.delete(root);
      },
    },
  });
  stats.regions = regions.stats;
  const actors = {
    world,
    compact: economical,
    prewarm,
    prewarmTexture,
    surfaceDetail,
    uniforms,
    invalidate,
    shadows,
  };
  const people = createPeople(actors),
    vehicles = createVehicles(actors);
  const lawn = createLawn({ ...actors, constrained: profile.constrained });
  stats.lawn = lawn.stats;
  const banyan = createBanyan(actors);
  stats.banyan = banyan.stats;
  stats.people = people.stats;
  stats.vehicles = vehicles.stats;
  trees.userData.style(surfaceDetail, uniforms);
  world.add(first, light, light.target, ambient, skyDome(uniforms), fixtures, trees);
  Object.assign(stats, {
    stage: expanded ? 'campus' : 'preview',
    tiles: cells.stats,
    trees: trees.userData.stats,
  });
  progress(100);
  let booted = false,
    lost = false;
  async function upgrade() {
    if (disposed) return;
    schedule();
    void prewarm(new Mesh(new BufferGeometry(), detail));
    for (const material of [vehicles.material, people.material])
      void prewarm(new InstancedMesh(new BufferGeometry(), material, 1));
    const city = async () => {
      try {
        const district = await mesh('surround');
        if (disposed) return;
        trees.userData.addCity(district);
        style(district);
        district.visible = false;
        await prewarm(district);
        if (disposed) return;
        district.visible = true;
        world.add(district);
        stats.city = true;
        shadows();
      } catch (e) {
        console.warn('Surroundings unavailable', e);
      }
    };
    const laterCity = link.slow || (compact && rig.y <= 115);
    if (!laterCity) void city();
    void cells.start();
    if (!expanded) {
      try {
        const campus = await loadShell();
        if (disposed) return;
        style(campus);
        campus.visible = false;
        await prewarm(campus);
        if (disposed) return;
        campus.visible = true;
        world.add(campus);
        world.remove(first);
        sectors.remove(first);
        first.traverse((o) => {
          shadowTrees.delete(o);
          o.geometry?.dispose();
        });
        first.clear();
        expanded = true;
        stats.stage = 'campus';
        performance.mark('campus-full');
        shadows();
      } catch (e) {
        stats.stage = 'fallback';
        console.warn('Keeping flight overview', e);
      }
    }
    if (laterCity) void city();
    if (expanded) void regions.start();
  }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function render(moving = false) {
    if (lost || disposed) return;
    const now = performance.now();
    if (profile.sample(now, moving)) resize();
    if (moving && refineTimer) {
      clearTimeout(refineTimer);
      refineTimer = null;
    } else if (!moving && !refineTimer && profile.canRefine) {
      refineTimer = setTimeout(() => {
        refineTimer = null;
        if (disposed || lost) return;
        profile.refineStill();
        resize();
        invalidate();
      }, 925);
    }
    if (
      !dirty &&
      mode === rig.light &&
      camera.fov === rig.fov &&
      camera.position.x === rig.x &&
      camera.position.y === rig.y &&
      camera.position.z === rig.z &&
      camera.rotation.x === rig.pitch * rad &&
      camera.rotation.y === -rig.yaw * rad
    )
      return;
    dirty = false;
    if (camera.fov !== rig.fov) {
      camera.fov = rig.fov;
      camera.updateProjectionMatrix();
    }
    if (mode !== rig.light) {
      mode = rig.light;
      env.apply(mode, light, ambient);
      baseExposure = uniforms.exposureScale.value;
      fixtures.visible = uniforms.lamps.value > 0;
      renderer.shadowMap.needsUpdate = true;
    }
    camera.position.set(rig.x, rig.y, rig.z);
    camera.rotation.set(rig.pitch * rad, -rig.yaw * rad, 0, 'YXZ');
    camera.updateMatrixWorld();
    if (shadowWindow(light, camera, economical)) renderer.shadowMap.needsUpdate = true;
    uniforms.uClock.value = now / 1000;
    const compensation = skyCompensation(tables.top, rig);
    // In deeply enclosed arcades the former film compensation could wash
    // out wall recesses. The master retains one exposure through the trace.
    uniforms.exposureScale.value =
      baseExposure * (mode === 3 ? 1.12 + 0.28 * (compensation - 1) : compensation);
    if (expanded)
      env.refine(rig, economical, invalidate, {
        prewarmTexture,
        city: stats.city,
        quality: profile.value,
        maxSize: renderer.capabilities.maxTextureSize,
        stats,
      });
    if (expanded) regions.update(camera, rig, profile.value, now);
    const garden = cells.update(camera, rig, profile.value, now, !expanded);
    if (trees.visible) trees.userData.update(camera, profile.value, garden);
    if (expanded) {
      lawn.update(camera, profile.value);
      people.update(camera, profile.value);
      vehicles.update(camera, profile.value);
      banyan.update(camera, profile.value);
    }
    const capture =
      expanded &&
      mirrors.update(
        camera,
        moving,
        mode,
        now,
        cells.stats.triangles +
          regions.stats.triangles +
          (stats.textureTiers?.surfaces || 0) +
          (stats.trees.specimenTriangles || 0) +
          stats.banyan.triangles +
          stats.people.triangles +
          stats.vehicles.triangles +
          Number(stats.city),
      );
    const cast = !software && renderer.shadowMap.needsUpdate;
    const wet =
      expanded &&
      water.update(
        camera,
        moving,
        mode,
        now,
        cells.stats.triangles + regions.stats.triangles + Number(stats.city),
        !!capture,
      );
    if (cast) {
      light.updateMatrixWorld(true);
      light.shadow.updateMatrices(light);
    }
    sectors.update(camera, cast ? light.shadow.camera : null, capture || wet);
    stats.culling = sectors.stats;
    if (cast) {
      const local = expanded && uniforms.shadowRange.value > 0;
      const crowns = trees.userData.castCrowns(local && trees.visible);
      banyan.castCrown(local);
      // The city has its own sparse shadow meshes. A campus tree always
      // has exactly one depth representation, even during a visual fade.
      for (const m of shadowTrees) {
        m.visible = trees.visible && (!crowns || !m.userData.campusVegetation);
      }
    }
    if (capture) mirrors.draw();
    if (wet) water.draw();
    renderer.render(world, camera);
    if (cast) for (const m of shadowTrees) m.visible = false;
    ++stats.frames;
    stats.quality = profile.value;
    stats.draws = renderer.info.render.calls;
    stats.triangles = renderer.info.render.triangles;
    stats.geometries = renderer.info.memory.geometries;
    stats.textures = renderer.info.memory.textures;
    if (!booted) {
      booted = true;
      performance.mark('campus-first-frame');
      requestAnimationFrame(() => setTimeout(upgrade, 0));
    }
    // Idle flight reuses the framebuffer. Near moving foliage is the only
    // exception and uses a slower cadence than active piloting.
    clearTimeout(windTimer);
    if (
      !moving &&
      !document.hidden &&
      !reduced.matches &&
      !profile.constrained &&
      (trees.userData.stats.near > 0 || stats.banyan.level >= 2 || stats.lawn.blades > 0)
    )
      windTimer = setTimeout(invalidate, compact ? 130 : 75);
  }
  function project(x, north, y) {
    point.set(x, y, -north).project(camera);
    if (point.z < -1 || point.z > 1) return;
    const dx = x - rig.x,
      dz = -north - rig.z;
    const n = Math.ceil(Math.hypot(dx, dz) / 9);
    for (let i = 1; i < n - 1; i++) {
      const f = i / n;
      if (tables.top[atlasIndex(rig.x + f * dx, rig.z + f * dz)] > rig.y + (y - rig.y) * f + 3)
        return;
    }
    return [((point.x + 1) * innerWidth) / 2, ((1 - point.y) * innerHeight) / 2];
  }
  function resize() {
    dirty = true;
    camera.aspect = innerWidth / innerHeight;
    renderer.setDrawingBufferSize(innerWidth, innerHeight, profile.ratio(innerWidth, innerHeight));
    camera.userData.drawHeight = canvas.height;
    camera.updateProjectionMatrix();
  }
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    lost = true;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    lost = false;
    mirrors.reset();
    water.reset();
    mode = undefined;
    resize();
    shadows();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) invalidate();
  });
  function dispose() {
    disposed = true;
    clearTimeout(refineTimer);
    clearTimeout(windTimer);
    lawn.dispose();
    mirrors.dispose();
    water.dispose();
    worker.stop();
    cells.dispose();
    regions.dispose();
    banyan.dispose();
    people.dispose();
    vehicles.dispose();
    trees.userData.dispose();
    renderer.dispose();
  }
  return { floor: terrainFloor(tables.top), render, project, resize, stats, dispose };
}
