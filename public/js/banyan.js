// One landmark tree, with progressively denser leaves on its original boughs.
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Mesh,
  MeshLambertMaterial,
  MeshDepthMaterial,
  RGBADepthPacking,
  Vector3,
  Frustum,
  Matrix4,
} from '../vendor/three.js';

import { finishPlant, preparePlant, vertexNormals, warmVegetation } from './foliage-floor.js';

export function decodeBanyan(buffer) {
  return finishPlant(banyanData(buffer));
}

function* banyanData(buffer, normals = false) {
  const src = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
  if (src.length < 40 || view.getUint32(0, false) !== 0x53424e31)
    throw Error('Invalid banyan header');
  const origin = [4, 8, 12].map((i) => view.getFloat32(i, true));
  if (!origin.every(Number.isFinite)) throw Error('Invalid banyan origin');
  let offset = 16;
  function* section(foliage) {
    const n = view.getUint32(offset, true),
      length = view.getUint32(offset + 4, true),
      count = view.getUint32(offset + 8, true);
    offset += 12;
    if (!n && !length && !count && !foliage) return null;
    if (
      !n ||
      !length ||
      length % 3 ||
      offset + 9 * n + length * 4 + count > src.length ||
      foliage !== !!count
    )
      throw Error('Invalid banyan section');
    const positions = new Float32Array(3 * n);
    const colors = new Float32Array(3 * n);
    const indices = n < 65535 ? new Uint16Array(length) : new Uint32Array(length);
    for (let c = 0; c < 3; c++) {
      let value = 0;
      for (let i = 0; i < n; i++) {
        value = (value + src[offset + i] + (src[offset + i + n] << 8)) & 65535;
        positions[i * 3 + c] = origin[c] + ((value << 16) >> 16) * 0.001;
        if ((i & 16383) === 16383) yield;
      }
      offset += 2 * n;
    }
    for (let c = 0; c < 3; c++) {
      for (let i = 0; i < n; i++) {
        colors[i * 3 + c] = (src[offset + i] / 255) ** 2;
        if ((i & 16383) === 16383) yield;
      }
      offset += n;
    }
    let v = 0;
    for (let i = 0; i < length; i++) {
      const p = offset + i;
      v +=
        src[p] | (src[p + length] << 8) | (src[p + 2 * length] << 16) | (src[p + 3 * length] << 24);
      if (v < 0 || v >= n) throw Error('Invalid banyan index');
      indices[i] = v;
      if ((i & 16383) === 16383) yield;
    }
    offset += length * 4;
    const anchors = foliage ? new Float32Array(3 * n) : null;
    const veins = foliage ? new Float32Array(2 * n) : null;
    if (foliage) {
      const uv = [0, 0, -1, 0.39, 0, 1, 1, 0.39, -0.77, 0.71, 0.77, 0.71];
      let start = 0;
      for (let i = 0; i < count; i++) {
        const size = src[offset++];
        if ((size !== 4 && size !== 6) || start + size > n) throw Error('Invalid banyan leaf');
        // Vertex 0 is the petiole and 2 is the tip. Keep the petiole fixed.
        for (let j = 0; j < size * 2; j++) veins[start * 2 + j] = uv[j];
        for (let c = 0; c < 3; c++) {
          const p = start * 3 + c;
          const a = positions[p];
          for (let j = 0; j < size; j++) anchors[p + j * 3] = a;
        }
        start += size;
        if ((i & 2047) === 2047) yield;
      }
      if (start !== n) throw Error('Incomplete banyan leaves');
    }
    const data = { positions, colors, indices, anchors, count, veins };
    if (normals) data.normals = yield* vertexNormals(positions, indices);
    return data;
  }
  const wood = yield* section(false);
  const leaves = yield* section(true);
  if (offset !== src.length) throw Error('Trailing banyan data');
  return { wood, leaves };
}

export function createBanyan({
  world,
  compact,
  surfaceDetail,
  uniforms,
  invalidate,
  shadows,
  prewarm,
}) {
  const center = new Vector3(-439, 39, 407);
  const ctrl = new AbortController();
  const view = new Frustum(),
    clip = new Matrix4(),
    extent = { center, radius: 20 };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const stats = { level: 0, leaves: 0, triangles: 0, errors: 0, shadowLeaves: 0 };
  // Keep the cached shadow at the visible botanical level. Wind is omitted
  // from the depth pass so a breeze never invalidates the whole shadow map.
  const depth = compact ? null : new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  const shadowSize = { value: 1 };
  if (depth) {
    depth.customProgramCacheKey = () => 'fig:canopy-depth';
    depth.onBeforeCompile = (shader) => {
      shader.uniforms.shadowSize = shadowSize;
      shader.vertexShader =
        'attribute vec3 anchor; uniform float shadowSize;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          'vec3 transformed=anchor+(position-anchor)*shadowSize;',
        );
    };
  }
  const woodMat = new MeshLambertMaterial({
    name: 'fig-wood',
    vertexColors: true,
    side: DoubleSide,
  });
  surfaceDetail(woodMat, 'timber', uniforms);
  const trunkSurface = woodMat.onBeforeCompile;
  woodMat.customProgramCacheKey = () => 'fig-bark';
  woodMat.onBeforeCompile = (shader, renderer) => {
    trunkSurface(shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace(
      'outgoingLight=displayRGB(',
      `vec2 barkUV=vec2(dot(vSite.xz,vec2(.71,.84)),vSite.y);
       barkUV.x+=.072*grain(barkUV*vec2(1.7,.53));
       float ridges=grain(barkUV*vec2(24.,1.13));
       float pits=grain(barkUV*vec2(104.,7.));
       float cracks=grain(barkUV*vec2(98.,10.)+ridges*3.1);
       outgoingLight*=vec3(.93,1.19,1.26)*(.44+.53*ridges+.24*pits+.27*cracks);
       outgoingLight=displayRGB(`,
    );
  };
  const tiers = ['base', 'mid', 'near', 'fine', 'full'].map((name, i) => ({
    name,
    amount: i ? 0 : 1,
    growth: { value: 1 },
    attempts: 0,
  }));
  function leafMaterial(tier) {
    const mat = new MeshLambertMaterial({
      name: 'fig-leaves',
      vertexColors: true,
      side: DoubleSide,
    });
    surfaceDetail(mat, 'plain', uniforms);
    const inherited = mat.onBeforeCompile;
    mat.customProgramCacheKey = () => 'fig-leaves';
    mat.onBeforeCompile = (shader, renderer) => {
      inherited(shader, renderer);
      shader.uniforms.crownScale = tier.growth;
      shader.uniforms.figWind = { value: reduced.matches ? 0 : 1 };
      shader.vertexShader =
        'varying vec2 leafUV; attribute vec3 anchor; uniform float crownScale, uClock, figWind;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
            leafUV=uv;
            vec3 blade=position-anchor;
            transformed=anchor+blade*crownScale;
            float wave=sin(dot(anchor,vec3(.83,.72,.52))+uClock*1.72);
            transformed.xz += vec2(.135,.077)*wave*length(blade)*figWind;
          `,
        );
      shader.fragmentShader =
        'varying vec2 leafUV;\n' +
        shader.fragmentShader.replace(
          'outgoingLight=displayRGB(',
          `float rib=abs(leafUV.x), tip=leafUV.y;
          float size=length(fwidth(leafUV));
          if(dist<38.){
            float side=abs(fract((tip-.24*rib)*8.)-.5);
            float edge=max(.013,size*.5);
            float vein=1.-smoothstep(.009,.019+edge,rib);
            vein+=.45*(1.-smoothstep(.025,.068+edge,side));
            float leafTex=grain(leafUV*vec2(32.,78.));
            float pattern=.8+.36*leafTex+.52*vein;
            outgoingLight*=mix(pattern,1.,smoothstep(.025,.16,size));
          }
          // Dappled transmitted light gathers at the exposed outer crown.
          // The mass of overlapping leaf clusters shades the inner boughs.
          vec3 crown=(vSite-vec3(-439.,41.6,407.))/vec3(12.,6.,11.);
          float sunny=smoothstep(-.52,.88,dot(crown,sunDir));
          float sky=smoothstep(-.48,.64,crown.y);
          float rim=sunny*.56+sky*.44;
          outgoingLight*=mix(vec3(1.),vec3(1.24,1.42,.35)*(.36+1.52*rim),1.-lamps);
          outgoingLight+=diffuseColor.rgb*vec3(1.38,1.45,.27)*
            (.005+rim*rim*rim*(.40+.11*pow(max(0.,dot(eye,sunDir)),3.)))*(1.-lamps);
          if(lamps>0.){
            vec2 lightUV=siteUV(vSite.xz);
            vec4 spill=textureLod(lampField,lightUV,1.).rgba;
            outgoingLight+=diffuseColor.rgb*(spill.rgb*.77+vec3(1.6,1.08,.48)*spill.a)*lamps*edgeFade(lightUV);
          }
          outgoingLight=displayRGB(`,
        );
    };
    return mat;
  }
  // The permanent base tier owns the shader shared by all five levels.
  // Later leaf materials have different growth uniforms, not new programs.
  const baseLeaves = leafMaterial(tiers[0]);
  const ready = Promise.all([
    warmVegetation(prewarm, woodMat, false),
    warmVegetation(prewarm, baseLeaves, false),
  ]);
  let previous = 0;
  function add(data, tier) {
    const geo = new BufferGeometry();
    // All tiers share the measured crown extent including the wind margin.
    geo.computeBoundingSphere();
    geo.boundingSphere.set(center, extent.radius);
    geo.setIndex(new BufferAttribute(data.indices, 1));
    geo.setAttribute('position', new BufferAttribute(data.positions, 3));
    geo.setAttribute('color', new BufferAttribute(data.colors, 3));
    geo.setAttribute('normal', new BufferAttribute(data.normals, 3));
    let mat = woodMat;
    if (data.anchors) {
      geo.setAttribute('uv', new BufferAttribute(data.veins, 2));
      geo.setAttribute('anchor', new BufferAttribute(data.anchors, 3));
      mat = tier === tiers[0] ? baseLeaves : leafMaterial(tier);
      tier.count = data.count;
    }
    const mesh = new Mesh(geo, mat);
    mesh.name = 'banyan/' + tier.name + (data.anchors ? '/leaves' : '/wood');
    mesh.visible = false;
    mesh.receiveShadow = true;
    if (depth && data.anchors) mesh.customDepthMaterial = depth;
    world.add(mesh);
    return mesh;
  }
  async function request(tier) {
    if (tier.busy || tier.leaves) return;
    tier.busy = true;
    const task = (tier.task = new AbortController());
    try {
      const url = new URL('../assets/banyan-' + tier.name + '.bin?v=1', import.meta.url);
      const r = await fetch(url, {
        signal: task.signal,
        priority: tier.name === 'base' ? 'auto' : 'low',
      });
      if (!r.ok) throw Error('Missing banyan data');
      const bytes = await new Response(
        r.body.pipeThrough(new DecompressionStream('gzip')),
      ).arrayBuffer();
      if (task.signal.aborted) return;
      const { wood, leaves } = await preparePlant(banyanData(bytes, true), task.signal);
      await ready;
      if (task.signal.aborted) return;
      tier.leaves = add(leaves, tier);
      tier.lastVisible = performance.now();
      tier.attempts = 0;
      if (wood) tier.wood = add(wood, tier);
      if (depth && wood && shadows && uniforms.shadowRange.value > 0) shadows();
      else invalidate();
    } catch (e) {
      if (task.signal.aborted) return;
      stats.errors++;
      if (tier.attempts < 2)
        tier.timer = setTimeout(
          () => {
            tier.busy = false;
            invalidate();
          },
          2000 * 2 ** tier.attempts++,
        );
      console.warn('Banyan detail unavailable', tier.name, e);
    }
  }
  function castCrown(local) {
    if (!depth) return;
    let count = 0;
    for (const t of tiers) {
      if (!t.leaves) continue;
      const enabled = local && t.leaves.visible;
      t.leaves.castShadow = enabled;
      if (t.wood) t.wood.castShadow = enabled;
      if (enabled) count += t.count;
    }
    shadowSize.value = count ? Math.sqrt(0.14 + (0.86 * 172800) / count) : 1;
    stats.shadowLeaves = count;
  }
  function update(camera, quality) {
    if (ctrl.signal.aborted) return;
    const now = performance.now();
    const step = reduced.matches ? 1 : Math.min(0.35, (now - previous) / 270);
    previous = now;
    const d =
      (camera.position.distanceTo(center) * Math.min(1.4, camera.fov / 54)) /
      (0.75 + 0.25 * quality);
    // A close desktop view adds all 172,800 original leaves. Lower quality
    // levels and touch devices can shed the smallest, costliest groups.
    const ranges = compact
      ? [Infinity, 94, quality >= 0.55 ? 39 : 0, quality >= 0.82 ? 21 : 0, 0]
      : [Infinity, 168, 66, quality >= 0.55 ? 51 : 0, quality >= 0.72 ? 40 : 0];
    view.setFromProjectionMatrix(
      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const inView = view.intersectsSphere(extent);
    stats.inView = inView;
    let projected = 0;
    stats.triangles = stats.leaves = stats.level = 0;
    for (const [i, t] of tiers.entries()) {
      // A cheap trunk/crown still casts its nearby shadow if the tree is
      // just behind the viewer. Extra leaf tiers never load behind the eye.
      const wanted = (!i ? inView || d < 70 : inView) && d < ranges[i] * (t.amount ? 1.12 : 1);
      if (!wanted && t.busy && !t.leaves) {
        clearTimeout(t.timer);
        t.task?.abort();
        t.busy = false;
        t.attempts = 0;
      }
      if (wanted && (!i || tiers[i - 1].leaves)) void request(t);
      if (!t.leaves) continue;
      if (!i) t.amount = +wanted;
      // A quality change may zero the radius. Continue fading any visible
      // leaves instead of dropping a whole crown tier on that frame.
      else if (!inView || (ranges[i] && d > ranges[i] * 1.7)) t.amount = 0;
      if (i && t.amount !== +wanted) {
        t.amount = Math.min(1, Math.max(0, t.amount + (wanted ? step : -step)));
        invalidate();
      }
      t.leaves.visible = t.amount > 0;
      if (t.wood) t.wood.visible = t.leaves.visible;
      if (!t.leaves.visible) {
        // Reclaim the high-detail buffers on long flights across campus.
        if (i && (d > 175 || now - t.lastVisible > (compact ? 450 : 1000))) {
          if (t.wood) {
            t.wood.removeFromParent();
            t.wood.geometry.dispose();
            t.wood = null;
          }
          t.leaves.removeFromParent();
          t.leaves.geometry.dispose();
          t.leaves.material.dispose();
          t.leaves = null;
          t.busy = false;
        } else if (i && !t.expire) {
          t.expire = setTimeout(
            () => {
              t.expire = null;
              invalidate();
            },
            compact ? 475 : 1030,
          );
        }
        continue;
      }
      if (t.expire) {
        clearTimeout(t.expire);
        t.expire = null;
      }
      t.lastVisible = now;
      projected += t.count * t.amount * t.amount;
      stats.level = i + 1;
      stats.leaves += t.count;
      stats.triangles += (t.leaves.geometry.index.count + (t.wood?.geometry.index.count || 0)) / 3;
    }
    // Change projected leaf area continuously as complete leaf groups enter
    // and leave. Trunk and aerial roots are never scaled or replaced.
    const density = projected / 172800;
    const scale = density ? Math.sqrt((0.86 + 0.14 * density) / density) : 1;
    for (const t of tiers) t.growth.value = t.amount * scale;
    // Only refresh after the handoff, so the full near shadow uses native
    // unscaled leaves while an in-flight transition remains inexpensive.
    if (
      depth &&
      shadows &&
      uniforms.shadowRange.value > 0 &&
      stats.shadowLeaves !== stats.leaves &&
      tiers.every((t) => !t.leaves || t.amount === 0 || t.amount === 1)
    )
      shadows();
  }
  function dispose() {
    ctrl.abort();
    depth?.dispose();
    for (const t of tiers) {
      t.task?.abort();
      clearTimeout(t.expire);
      clearTimeout(t.timer);
      for (const m of [t.leaves, t.wood])
        if (m) {
          m.removeFromParent();
          m.geometry.dispose();
        }
      t.leaves?.material.dispose();
    }
    if (!tiers[0].leaves) baseLeaves.dispose();
    woodMat.dispose();
  }
  return { stats, update, dispose, castCrown };
}
