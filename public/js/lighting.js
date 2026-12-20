// Match Blender's world lighting in scene-linear space. The GPU never samples
// campus photographs or a camera plate. Only the distant sky is directional.
import {
  Data3DTexture,
  DataTexture,
  RedFormat,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix3,
  Matrix4,
  Quaternion,
  Vector3,
  RepeatWrapping,
  SRGBColorSpace,
  TextureLoader,
  CanvasTexture,
} from '../vendor/three.js';
import { atlasWidth, atlasHeight } from './grid.js?v=42.1';

export async function unpack(url) {
  const res = await fetch('./assets/' + url);
  if (!res.ok) throw Error('Missing ' + url);
  return new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
function textureFromBytes(bytes, volume) {
  const n = volume ? 32 ** 3 * 4 : atlasWidth * atlasHeight;
  if (bytes.byteLength !== n) throw Error('Unexpected lighting table size');
  const pixels = new Uint8Array(bytes);
  const texture = volume
    ? new Data3DTexture(pixels, 32, 32, 32)
    : new DataTexture(pixels, atlasWidth, atlasHeight, RedFormat);
  texture.generateMipmaps = !volume;
  texture.minFilter = volume ? LinearFilter : LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// Film finishing curves in display RGB, after AgX. Average the daylight cuts
// instead of changing grade when the drone crosses a viewpoint. The blue-hour
// grade keeps the chroma of the street lights. Bake both into the same 32³
// lattice as the view transform so the fragment shader still has one lookup.
function filmGrade(bytes, night) {
  const knots = [0, 15, 39, 83, 125, 174, 221, 245, 255];
  const curves = night
    ? [
        [1, 16, 47, 96, 141, 190, 228, 244, 251],
        [4, 18, 49, 97, 141, 189, 227, 243, 250],
        [6, 21, 51, 97, 141, 187, 224, 240, 247],
      ]
    : [
        [2, 15, 40, 90, 139, 188, 227, 245, 253],
        [5, 17, 41, 89, 136, 184, 223, 240, 249],
        [7, 19, 41, 86, 130, 176, 214, 231, 240],
      ];
  const matrix = night
    ? [
        [0.965, 0.049, -0.014],
        [0.019, 0.964, 0.017],
        [-0.016, 0.071, 0.945],
      ]
    : [
        [0.9508, 0.0619, -0.0127],
        [0.0228, 0.9589, 0.0183],
        [-0.0122, 0.0839, 0.9283],
      ];
  const [red, green, blue] = curves.map((values) => {
    const table = new Float32Array(256);
    for (let k = 1; k < knots.length; k++) {
      const a = knots[k - 1],
        b = knots[k];
      for (let v = a; v <= b; v++)
        table[v] = values[k - 1] + ((v - a) / (b - a)) * (values[k] - values[k - 1]);
    }
    return table;
  });
  const out = new Uint8ClampedArray(bytes.slice(0));
  for (let i = 0; i < out.length; i += 4) {
    const r = red[out[i]],
      g = green[out[i + 1]],
      b = blue[out[i + 2]];
    for (let c = 0; c < 3; c++) out[i + c] = matrix[c][0] * r + matrix[c][1] * g + matrix[c][2] * b;
  }
  return textureFromBytes(out.buffer, true);
}

// Morning and noon use the daylight HDR. Rotate the sun with the entire sky
// so that direct light, glass highlights and water always agree.
const presets = [
  {
    source: 1,
    direction: [0.94, 0.115, 0.32],
    energy: 2.95,
    color: [1, 0.592, 0.336],
    fill: 0.44,
    exposure: 1.13,
    sky: [0.85, 0.74, 0.77],
    fog: [0.53, 0.53, 0.6],
    haze: 0.000265,
    lamps: 0.1,
  },
  {
    source: 0,
    direction: [0.83, 0.51, 0.21],
    energy: 4.8,
    color: [1, 0.907, 0.81],
    fill: 0.78,
    exposure: 1.15,
    sky: [0.91, 1.05, 1.48],
    fog: [0.62, 0.7, 0.82],
    haze: 0.0002,
    lamps: 0,
  },
  {
    source: 0,
    direction: [-0.1, 0.93, 0.35],
    energy: 6.5,
    color: [1, 0.98, 0.91],
    fill: 0.91,
    exposure: 0.88,
    sky: [0.72, 1.24, 1.71],
    fog: [0.73, 0.84, 0.95],
    haze: 0.000177,
    lamps: 0,
  },
  {
    source: 0,
    // The model's authored afternoon sun, environment and exposure.
    fill: 0.588,
    sky: [0.985, 1.019, 1.09],
    fog: [0.347, 0.429, 0.557],
    haze: 0.000131,
    lamps: 0,
  },
  {
    source: 2,
    fill: 0.445,
    sky: [0.76, 0.65, 0.58],
    fog: [0.018, 0.048, 0.09],
    haze: 0.000177,
    lamps: 1,
  },
];

// Reuse one light and one shadow texture. A low flight needs roughly 10 cm
// texels around the observer, whereas an aerial pass needs the entire campus.
// Do not invalidate the depth pass while turning, hovering or flying within
// the cache margin. Only snap along the two axes of the light's texel grid.
const shadowCache = new WeakMap();
export function shadowWindow(light, camera, compact = false) {
  const state = shadowCache.get(light);
  if (!state) return false;
  const position = camera.position;
  const local = position.y < (state.local ? 138 : 110);
  const changed = local !== state.local || state.compact !== compact;
  const margin = compact ? 83 : 26;
  const center = light.target.position;
  if (!changed && (!local || center.distanceToSquared(position) < margin * margin)) return false;

  const shadow = light.shadow;
  const half = local ? (compact ? 236 : 124) : 1350;
  const texel = (2 * half) / shadow.mapSize.x;
  const direction = state.direction;
  if (local) {
    center.copy(position);
    const right = new Vector3(direction.z, 0, -direction.x).normalize();
    const up = new Vector3().crossVectors(direction, right);
    for (const axis of [right, up]) {
      const u = center.dot(axis);
      center.addScaledVector(axis, Math.round(u / texel) * texel - u);
    }
  } else center.set(0, 0, 0);
  light.position.copy(center).addScaledVector(direction, 2350);
  light.target.updateMatrixWorld(true);
  light.updateMatrixWorld(true);
  if (changed) {
    Object.assign(shadow.camera, {
      left: -half,
      right: half,
      top: half,
      bottom: -half,
      near: local ? 1300 : 5,
      far: local ? 3400 : 4700,
    });
    shadow.camera.updateProjectionMatrix();
    shadow.normalBias = local ? 0.85 * texel : 0.56;
    shadow.bias = local ? (-0.9 * texel) / 2100 : -0.00013;
    state.range.value = local ? half - margin - 5 : 0;
  }
  state.local = local;
  state.compact = compact;
  return true;
}

export async function lighting(compact = matchMedia('(pointer:coarse)').matches) {
  const loader = new TextureLoader();
  const load = async (name) => {
    const url = './assets/' + name + '.webp' + (name === 'sunset' ? '?v=11' : '');
    if (typeof createImageBitmap === 'function') {
      const response = await fetch(url);
      if (!response.ok) throw Error('Missing ' + name);
      try {
        const sky = /^(afternoon|night|sunset)/.test(name);
        const bitmap = await createImageBitmap(await response.blob(), {
          imageOrientation: sky ? 'flipY' : 'none',
          premultiplyAlpha: 'none',
          colorSpaceConversion: 'none',
        });
        return new CanvasTexture(bitmap);
      } catch {
        /* Retain HTMLImageElement for older image decoders. */
      }
    }
    return loader.loadAsync(url);
  };
  const skyOrWindows = (name) =>
    compact || navigator.connection?.saveData
      ? load(name + '-mobile').catch(() => load(name))
      : load(name).catch(() => load(name + '-mobile'));
  function solid(rgb) {
    const map = new DataTexture(new Uint8Array([...rgb, 255]), 1, 1);
    map.needsUpdate = true;
    return map;
  }
  const [worlds, clouds, materials, lut, ao, cladding, windows] = await Promise.all([
    fetch('./assets/lighting.json?v=11').then((r) => r.json()),
    Promise.all(
      ['afternoon', 'sunset', 'night'].map((name) => skyOrWindows(name).catch(() => null)),
    ),
    load('materials'),
    unpack('agx.bin'),
    unpack('occlusion.bin?v=42.1'),
    load('cladding'),
    skyOrWindows('luminance').catch(() => solid([0, 0, 0])),
  ]);
  // A missing sky or window texture should never block a working campus.
  const fallback = clouds.find(Boolean) || solid([132, 165, 194]);
  clouds.forEach((map, i) => {
    clouds[i] = map || (i === 2 ? solid([18, 24, 41]) : fallback);
    clouds[i].wrapS = RepeatWrapping;
  });
  for (const map of [cladding, windows]) {
    map.flipY = false;
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = compact ? 2 : 4;
  }
  materials.flipY = false;
  materials.anisotropy = compact ? 2 : 4;
  const dayGrade = filmGrade(lut, false),
    nightGrade = filmGrade(lut, true),
    masterGrade = textureFromBytes(lut, true);
  const uniforms = {
    displayLUT: { value: dayGrade },
    occlusion: { value: textureFromBytes(ao, false) },
    detailAtlas: { value: materials },
    surfaceAtlas: { value: materials },
    surfaceBlend: { value: 0 },
    // Reuse the base map as a placeholder for both samplers
    // until a low pass warrants the optional roughness and relief textures.
    reliefAtlas: { value: materials },
    wallBase: { value: materials },
    reliefBlend: { value: 0 },
    compactMode: { value: compact ? 1 : 0 },
    shadowRange: { value: 0 },
    cladding: { value: cladding },
    windowLights: { value: windows },
    cloudMap: { value: null },
    sunDir: { value: new Vector3() },
    skySpin: { value: new Matrix3() },
    skyTint: { value: new Vector3() },
    hazeTint: { value: new Vector3() },
    hazeDensity: { value: 0 },
    exposureScale: { value: 1 },
    lamps: { value: 0 },
    lightMode: { value: 0 },
  };
  // Reserve full-size maps for sustained views with enough texel demand.
  // The campus and all ordinary texture tiers remain usable on an HTTP miss.
  const tiers = {
    relief: 0,
    surfaces: 0,
    cladding: cladding.image.width,
    luminance: windows.image.width,
  };
  const tried = new Set();
  let nextMap,
    timer,
    loading = false;
  function refineHD(rig, lite, invalidate, frame) {
    const { city, quality = 1, maxSize = 0, stats } = frame;
    if (stats) stats.textureTiers = tiers;
    if (
      lite ||
      compact ||
      quality < 0.75 ||
      maxSize < 4096 ||
      navigator.deviceMemory < 6 ||
      /2g|3g/.test(navigator.connection?.effectiveType)
    ) {
      nextMap = undefined;
      clearTimeout(timer);
      return;
    }
    const heading = (rig.yaw * Math.PI) / 180;
    const zoom = Math.max(1, 50 / rig.fov);
    const lookX = rig.x + Math.sin(heading) * 230 * zoom;
    const lookZ = rig.z - Math.cos(heading) * 230 * zoom;
    const skyline =
      city &&
      rig.pitch > -43 &&
      (Math.abs(lookX) > 660 ||
        Math.abs(lookZ) > 785 ||
        rig.y > 285 ||
        (rig.y > 130 && (rig.fov < 40 || rig.light === 4)));
    const needs = [];
    if (rig.y < 96 * Math.min(zoom, 1.55)) needs.push('surfaces');
    if (skyline) {
      if (rig.light === 4) needs.push('luminance');
      needs.push('cladding');
    }
    const choice = needs.find((key) => !tried.has(key));
    if (loading || choice === nextMap) return;
    clearTimeout(timer);
    nextMap = choice;
    if (!choice) return;
    // One large upload at a time, after nearer geometry has had a head start.
    timer = setTimeout(async () => {
      loading = true;
      tried.add(choice);
      try {
        const texture = await load(choice + '-hd');
        texture.flipY = false;
        texture.anisotropy = 8;
        if (choice === 'surfaces') {
          texture.format = RedFormat;
          await frame.prewarmTexture?.(texture);
          uniforms.surfaceAtlas.value = texture;
          blend(uniforms.surfaceBlend, invalidate);
        } else {
          texture.colorSpace = SRGBColorSpace;
          await frame.prewarmTexture?.(texture);
          const slot = choice === 'cladding' ? uniforms.cladding : uniforms.windowLights;
          slot.value.dispose();
          slot.value = texture;
        }
        tiers[choice] = texture.image.width;
      } catch {
        // Retain the current mip chain on a failed optional texture request.
      } finally {
        loading = false;
        nextMap = undefined;
        invalidate();
      }
    }, 480);
  }
  function blend(slot, invalidate) {
    const start = performance.now();
    function fade() {
      const a = Math.min(1, (performance.now() - start) / 260);
      slot.value = a * a * (3 - 2 * a);
      invalidate();
      if (a < 1) setTimeout(fade, 32);
    }
    fade();
  }
  let requested = false;
  function refine(rig, lowMemory = compact, invalidate = () => {}, frame = {}) {
    uniforms.compactMode.value = lowMemory ? 1 : 0;
    // Keep a single tier resident, including after a later quality change.
    // Mobile and data-saver start with the same base map as the desktop.
    const lite = lowMemory || navigator.connection?.saveData;
    refineHD(rig, lite, invalidate, frame);
    if (requested || rig.y > (lite ? 110 : 155)) return;
    requested = true;
    const detail = lite ? load('relief-mobile') : load('relief').catch(() => load('relief-mobile'));
    Promise.allSettled([detail, unpack('wallbase.bin')]).then(async ([atlas, heights]) => {
      if (atlas.status !== 'fulfilled') return;
      const relief = atlas.value;
      relief.flipY = false;
      relief.anisotropy = lite ? 2 : 4;
      await frame.prewarmTexture?.(relief);
      uniforms.reliefAtlas.value = relief;
      tiers.relief = relief.image.width;
      if (
        heights.status === 'fulfilled' &&
        heights.value.byteLength === (atlasWidth * atlasHeight) / 4
      ) {
        const tex = new DataTexture(
          new Uint8Array(heights.value),
          atlasWidth / 2,
          atlasHeight / 2,
          RedFormat,
        );
        tex.magFilter = tex.minFilter = LinearFilter;
        tex.needsUpdate = true;
        uniforms.wallBase.value = tex;
      } else uniforms.wallBase.value = null;
      blend(uniforms.reliefBlend, invalidate);
    });
  }
  function apply(id, light, ambient) {
    const p = presets[id],
      w = worlds[p.source],
      dir = uniforms.sunDir.value;
    dir.fromArray(p.direction || w.direction).normalize();
    const azimuth = p.source === 1 ? 2.656 : 2.516;
    const alt = p.source === 1 ? 0.04 : 0.352;
    const peak = new Vector3(
      Math.cos(azimuth) * Math.cos(alt),
      Math.sin(alt),
      Math.sin(azimuth) * Math.cos(alt),
    );
    const rotation = new Quaternion().setFromUnitVectors(dir, peak);
    // Preserve an upright horizon when the sun crosses to the east.
    if (dir.x > 0) {
      const yaw = new Quaternion().setFromAxisAngle(
        new Vector3(0, 1, 0),
        Math.atan2(dir.z, dir.x) - azimuth,
      );
      rotation.setFromUnitVectors(dir.clone().applyQuaternion(yaw), peak).multiply(yaw);
    }
    if (!p.direction) rotation.identity();
    uniforms.displayLUT.value = id === 4 ? nightGrade : id === 3 ? masterGrade : dayGrade;
    uniforms.skySpin.value.setFromMatrix4(new Matrix4().makeRotationFromQuaternion(rotation));
    uniforms.lightMode.value = id === 4 ? 2 : id === 0 ? 1 : 0;
    uniforms.cloudMap.value = clouds[p.source];
    uniforms.exposureScale.value = p.exposure ?? w.exposure;
    uniforms.lamps.value = p.lamps;
    uniforms.skyTint.value.fromArray(p.sky);
    uniforms.hazeTint.value.fromArray(p.fog);
    uniforms.hazeDensity.value = p.haze;
    light.position.copy(dir).multiplyScalar(2350);
    light.target.position.set(0, 0, 0);
    light.target.updateMatrixWorld(true);
    const previous = shadowCache.get(light);
    shadowCache.set(light, {
      direction: dir.clone(),
      range: uniforms.shadowRange,
      local: previous?.local,
    });
    light.color.fromArray(p.color || w.color);
    light.intensity = p.energy ?? w.energy;
    ambient.intensity = Math.PI * p.fill;
    ambient.color.fromArray(w.ambient);
    ambient.groundColor.fromArray(w.ambient).multiplyScalar(0.27);
    ambient.groundColor.r *= 1.38;
    ambient.groundColor.b *= 0.73;
  }
  return { uniforms, apply, refine };
}
export const atmosphere = /* glsl */ `
  uniform sampler2D cloudMap;
  uniform highp sampler3D displayLUT;
  uniform mat3 skySpin;
  uniform vec3 skyTint, sunDir, hazeTint;
  uniform float lightMode, lamps, exposureScale, hazeDensity;
  uniform float captureView;
  vec3 displayRGB(vec3 rgb) {
    // The mirror pass stores compressed scene-linear radiance in RGBA8.
    // Grade only the final view, so the Low-E tint and Fresnel act on light.
    if(captureView>.5){
      vec3 radiance=max(vec3(0.),rgb);
      return radiance/(radiance+.5);
    }
    vec3 logRGB=log2(1.+128.*exposureScale*max(rgb,vec3(0.)))/12.;
    return texture(displayLUT,(logRGB*31.+.5)/32.).rgb;
  }
  vec3 skyFiltered(vec3 d,float mip) {
    vec3 p=skySpin*d;
    float facing=max(0.,dot(sunDir,d));
    // Limit the pitch correction to the sunward half of the sky so the
    // opposite horizon retains the original cloud pattern.
    float height=mix(clamp(.07+.89*d.y,-1.,1.),p.y,smoothstep(.14,.94,facing));
    vec2 uv=vec2(atan(p.z,p.x)*.15915494+.5,asin(clamp(height,-1.,1.))*.31830989+.5);
    vec3 hdr=(exp2(textureLod(cloudMap,uv,mip).rgb*10.)-1.)/64.;
    float horizon=1.-smoothstep(-.13,.22,d.y);
    // The source environment includes ground below its own horizon.
    // Soften it into haze and keep the solar reflection out of the air.
    vec3 sky=hdr*skyTint;
    if(lightMode>.5 && lightMode<1.5){
      // Barely sunlit haze opposite the rising sun.
      sky=mix(sky,vec3(1.14,.641,.502),.57*exp(-abs(d.y-.025)*7.)*(1.-facing));
    }
    float glow=pow(facing,35.);
    if(lightMode<1.5){
      vec3 sun=vec3(1.,.62,.31);
      sky+=sun*(glow*.14+pow(facing,500.)*.48+smoothstep(.999934,.999979,facing)*10.);
      sky*=mix(vec3(1.),vec3(1.04,.97,.924),glow);
      sky=mix(sky,hazeTint+glow*sun*.44,horizon*.27*(1.-smoothstep(.91,1.,facing)));
    }
    return mix(hazeTint,sky,smoothstep(-.32,.015,d.y));
  }
  vec3 skyAt(vec3 d){ return skyFiltered(d,0.); }
  vec3 aerial(vec3 color,vec3 eye,float metres){
    // Match the onset of the distant city scatter in the source material.
    float depth=max(metres-65.,0.);
    float slope=mix(.134,.28,lamps);
    float fog=1.-exp(-(slope*depth+(1.-slope)*max(0.,depth-920.))*hazeDensity);
    float forward=pow(max(0.,dot(sunDir,eye)),9.);
    vec3 hue=hazeTint+(1.-lamps)*vec3(.10,.063,.065)*forward;
    return mix(color,hue,fog);
  }
`;
