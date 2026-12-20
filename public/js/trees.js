// Vegetation from SUSTech-Surface.blend. Full campus placement is ~250 KiB,
// independent of the coarse occluders used by the lighting/clearance pass.
import {
  Group,
  Box3,
  Frustum,
  Matrix4,
  BufferGeometry,
  BufferAttribute,
  InstancedMesh,
  InstancedBufferAttribute,
  DynamicDrawUsage,
  MeshLambertMaterial,
  MeshDepthMaterial,
  RGBADepthPacking,
  TextureLoader,
  CanvasTexture,
  DoubleSide,
  SRGBColorSpace,
  Object3D,
  Vector3,
} from '../vendor/three.js';
import { floorPlants, finishPlant, preparePlant, warmVegetation } from './foliage-floor.js';

const path = (file) => {
  const version = 'surface42';
  return new URL('../assets/trees/' + file + '?v=' + version, import.meta.url);
};
const clamp = (t) => Math.max(0, Math.min(1, t));
const tau = Math.PI * 2;
const densities = [1, 0.89, 0.86, 0.96, 0.92, 0.82, 1, 0.84];

async function fetchAsset(file, signal) {
  // The campus and close-up branch library have priority over the much
  // larger individual species. Let the main view finish on slow connections.
  const optional = /^(specimen-|variant-|mountains|understory-hd)/.test(file);
  const response = await fetch(path(file), { signal, priority: optional ? 'low' : 'auto' });
  if (!response.ok) throw Error('Missing ' + file);
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

async function atlas(file, signal) {
  const url = path(file);
  let t, blob;
  if (typeof createImageBitmap === 'function') {
    const response = await fetch(url, {
      signal,
      priority: file === 'canopies.webp' ? 'auto' : 'low',
    });
    if (!response.ok) throw Error('Missing tree texture ' + file);
    blob = await response.blob();
    try {
      // WebGL ignores UNPACK_FLIP_Y_WEBGL for ImageBitmap. Decode with
      // the same vertical flip and straight alpha as TextureLoader.
      const bitmap = await createImageBitmap(blob, {
        imageOrientation: 'flipY',
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'none',
      });
      t = new CanvasTexture(bitmap);
      t.flipY = false;
      // Keep the bitmap available for context restoration until disposal.
      t.addEventListener('dispose', () => bitmap.close());
    } catch {
      // Some mobile browsers cannot decode WebP through ImageBitmap.
    }
  }
  if (!t) {
    signal.throwIfAborted();
    const src = blob ? URL.createObjectURL(blob) : url.href;
    try {
      t = await new TextureLoader().loadAsync(src);
    } finally {
      if (blob) URL.revokeObjectURL(src);
    }
  }
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 2;
  return t;
}

// Shared with surfaceDetail so the same haze, AgX transform and path lights
// reach both the baked projections and the actual branch geometry.
export function softenTrees(shader) {
  shader.vertexShader =
    'attribute vec4 planting; varying float treeFade, treeDetail;\n' +
    shader.vertexShader.replace(
      '#include <uv_vertex>',
      `
      #include <uv_vertex>
      treeFade = planting.w;
      treeDetail = planting.z;
      #ifndef TREE_BRANCH
        vMapUv += planting.xy;
      #endif
    `,
    );
  shader.fragmentShader =
    'varying float treeFade, treeDetail;\n' +
    shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `
        #ifdef TREE_BRANCH
          // Zero UV identifies the tapered, solid stem and root segments.
          vec4 leaf = texture2D(map, vMapUv);
          if (vMapUv.y > .001) diffuseColor *= leaf;
          else {
            float bark=grain(vec2((vSite.x+vSite.z)*105., vSite.y*18.));
            diffuseColor.rgb *= 1.68 + (bark-.5)*.54;
          }
        #else
          #include <map_fragment>
          // Oblique aerial views see a continuous sunlit canopy, including
          // the upper surfaces of the trees behind the first row of cards.
          vec3 ray = normalize(cameraPosition - vSite);
          float sunny = smoothstep(-.65,.55,dot(ray,sunDir));
          float above = smoothstep(.07,.54,ray.y);
          float open = mix(sunny,1.,above);
          float high = vMapUv.y < .5 ? .82 : smoothstep(.27,.96,fract(vMapUv.y*4.));
          vec3 tint=vec3(.44+.89*open,.52+1.02*open,.33+.30*open)*(.59+.66*high);
          // Outside the core the terrain does not store canopy occlusion.
          // Match the diffuse response of overlapping ridge crowns to the
          // smaller on-campus stands, for both the dense and sparse LODs.
          if(treeDetail>.2&&treeDetail<.3)
            tint*=vec3(.47,.525,.85)+vec3(.125,.105,.04)*smoothstep(.46,.98,sunDir.y);
          else if(treeDetail>.1&&treeDetail<.2)
            tint*=vec3(.76,.84,1.08);
          diffuseColor.rgb*=mix(vec3(1.),tint,1.-lamps);
        #endif
      `,
      )
      .replace(
        '#include <alphatest_fragment>',
        `
        // Opposite sides of the same threshold switch ownership of a
        // pixel. Fading both LODs with MSAA alpha would leave the same
        // samples uncovered in both, showing sky through solid crowns.
        #if defined(ALPHA_TO_COVERAGE) && !defined(TREE_SINGLE_SAMPLE)
          float feather = clamp(fwidth(diffuseColor.a), .12, .51);
        #endif
        float cut = fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
        float weight = 1.;
        #ifndef TREE_BRANCH
          // Complementary masks retain the skyline while the dense forest
          // replaces the sparse one. Ordinary campus trees use neither mask.
          if (cut >= treeFade || (treeDetail>.1 && treeDetail<.2 && cut<forestBlend)) discard;
          float elevation = normalize(cameraPosition - vSite).y;
          weight *= vMapUv.y < .5 ? smoothstep(.18, .65, elevation)
                                   : 1. - smoothstep(.78, .987, elevation);
        #else
          // Source geometry owns the high end of the same mask.
          if (cut < 1.-treeFade || cut >= 1.-treeDetail) discard;
        #endif
        #if defined(ALPHA_TO_COVERAGE) && !defined(TREE_SINGLE_SAMPLE)
          diffuseColor.a = weight * smoothstep(alphaTest, alphaTest + feather, diffuseColor.a);
          if (diffuseColor.a < .035) discard;
        #else
          // Single-sample displays cannot resolve fractional coverage.
          if (diffuseColor.a < alphaTest || weight <= cut) discard;
        #endif
      `,
      )
      .replace(
        '#include <normal_fragment_begin>',
        '#include <normal_fragment_begin>\nnormal = normalize(vNormal);',
      );
}

// UVs follow the original blade fold. Surface textures fade to their mean
// before individual veins become smaller than a pixel.
function shadeSpecimen(shader) {
  const vary = 'varying float treeFade, plantingScale; varying vec2 bladeUV, crownLight;\n';
  shader.vertexShader =
    'attribute vec4 planting; uniform vec3 sunDir;\n' +
    vary +
    shader.vertexShader.replace(
      '#include <uv_vertex>',
      `#include <uv_vertex>
      bladeUV = uv;
      treeFade = planting.w;
      plantingScale = planting.y;
      vec3 shell=vec3(position.x,position.y-planting.x,position.z)*planting.y;
      vec3 facing=mat3(instanceMatrix)*shell;
      crownLight=vec2(dot(sunDir,facing)/max(.28,length(facing)),shell.y);
      `,
    );
  shader.fragmentShader =
    vary +
    shader.fragmentShader
      .replace(
        '#include <alphatest_fragment>',
        `
        float cut=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
        if(cut<1.-treeFade)discard;
        float height=0.;
        if(bladeUV.y<0.){
          vec2 p=vec2(dot(vSite.xz,vec2(.69,.85)),vSite.y);
          p.x+=.08*grain(p*vec2(2.3,.75));
          float bark=grain(p*vec2(31.,2.4)), fine=grain(p*vec2(134.,16.));
          float pits=grain(vSite.xz*47.+vSite.y*26.);
          float split=smoothstep(.21,.47,bark*.63+fine*.37);
          height=.006*bark+.002*fine+.0025*split+.001*pits;
          diffuseColor.rgb*=vec3(1.02,1.05,1.15)*(.47+.47*split+.16*fine+.25*pits);
        }else{
          float rib=abs(bladeUV.x);
          float veins=abs(fract((bladeUV.y-.19*rib)*8.)-.5);
          float span=length(fwidth(bladeUV));
          float vein=1.-smoothstep(.01,.03+span,rib);
          vein+=.46*(1.-smoothstep(.03,.09+span,veins));
          float speckle=grain(bladeUV*vec2(28.,70.));
          if(span>.0001)diffuseColor.rgb*=mix(.83+.31*speckle+.48*vein,1.,smoothstep(.02,.17,span));
        }
      `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if(bladeUV.y<0.){
          vec3 tx=-dFdx(vViewPosition),ty=-dFdy(vViewPosition);
          vec3 ax=cross(ty,normal),ay=cross(normal,tx);
          float det=dot(tx,ax);
          vec3 slope=dFdx(height)*ax+dFdy(height)*ay;
          normal=normalize(normal-sign(det)*slope/max(1.e-7,abs(det)));
        }`,
      )
      .replace(
        'outgoingLight=displayRGB(',
        `
        if(bladeUV.y>=0.){
          // The depth map cannot resolve every overlapping twig. Suppress
          // ambient light under each crown and only transmit on its lit rim.
          float sunFace=smoothstep(-.42,.65,crownLight.x);
          float skyShare=smoothstep(-.73,.81,crownLight.y);
          float exposed=.07+.65*sunFace+.28*skyShare;
          float back=pow(max(0.,dot(eye,sunDir)),2.);
          float shrub=step(.95,plantingScale);
          vec3 tint=mix(vec3(1.35,1.26,.86),vec3(.86,.84,.78),shrub);
          outgoingLight*=mix(vec3(1.),tint*(.15+1.15*exposed)*(1.-.44*back),1.-lamps);
          outgoingLight+=diffuseColor.rgb*vec3(1.12,1.10,.61)*(.022+.106*sunFace)*skyShare*(1.-lamps);
        }else{
          outgoingLight+=diffuseColor.rgb*vec3(.066,.064,.07)*(1.-lamps);
        }
        if(lamps>0.){
          vec2 lightUV=siteUV(vSite.xz);
          vec4 spill=texture2D(lampField,lightUV);
          outgoingLight+=diffuseColor.rgb*(spill.rgb*.78+vec3(2.,1.1,.48)*spill.a)*lamps*edgeFade(lightUV);
        }
        outgoingLight=displayRGB(`,
      );
}

function animate(material, surfaceDetail, uniforms, clock, range, kind, forestBlend) {
  const specimen = kind === 'specimen';
  surfaceDetail(material, kind === 'floor' || specimen ? 'plain' : 'foliage', uniforms);
  const parent = material.onBeforeCompile;
  material.customProgramCacheKey = () => 'surface:plant:' + kind;
  material.onBeforeCompile = (shader, renderer) => {
    parent(shader, renderer);
    if (specimen) shadeSpecimen(shader);
    else if (kind !== 'floor' && !renderer.getContext().getContextAttributes()?.antialias)
      shader.fragmentShader = '#define TREE_SINGLE_SAMPLE\n' + shader.fragmentShader;
    shader.uniforms.treeClock = clock;
    shader.uniforms.woodRange = range;
    if (kind === 'canopy') {
      shader.uniforms.forestBlend = forestBlend;
      shader.fragmentShader = 'uniform float forestBlend;\n' + shader.fragmentShader;
      shader.vertexShader = 'uniform float forestBlend;\n' + shader.vertexShader;
    }
    const drive =
      kind === 'floor'
        ? `
      float sprout=plantedAt<=0.||treeClock<=0.?1.:smoothstep(0.,.24,treeClock-plantedAt);
      transformed*=sprout;
      float tip=clamp(transformed.y*8.,0.,1.);
      transformed.xz += tip*vec2(.017,.009)*sin(treeClock*2. + dot(origin.xz,vec2(.38,.51))+dot(position.xz,vec2(2.9,-1.8)));
    `
        : `
      vec3 separation = cameraPosition-origin;
      float meters = length(separation);
      ${
        kind === 'canopy'
          ? `
        // A subset of the woodland expands gently as its neighbouring
        // stems fade out. This keeps distant coverage through the handoff.
        if(planting.z>.2&&planting.z<.3)treeFade*=forestBlend;
        float outer = smoothstep(.52,1.,meters/woodRange);
        if (planting.z > .5) {
          transformed.xz *= 1.+.44*outer;
          transformed.y *= 1.+.12*outer;
        } else if (planting.z < -.5) {
          treeFade *= 1.-outer;
        }
      `
          : ''
      }
      float tip=clamp(position.y*.126,0.,1.);
      float wave=sin(treeClock*1.48+dot(origin.xz,vec2(.36,.23))+position.y*.32);
      ${kind === 'branch' || specimen ? 'wave += .43*sin(treeClock*3.4 + dot(position, vec3(4.2,1.4,2.8)));' : ''}
      transformed.xz += vec2(.076,.043) * wave*tip*tip*(1.-smoothstep(40.,110.,meters));
      ${specimen ? 'transformed.xz+=vec2(.012,.008)*max(0.,bladeUV.y)*sin(treeClock*4.1+dot(position,vec3(7.,6.,8.)));' : ''}
      if (treeFade <= 0.) transformed = vec3(0.);
    `;
    shader.vertexShader =
      'uniform float treeClock,woodRange;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvec3 origin=instanceMatrix[3].xyz;\n' + drive,
      );
    if (kind === 'floor') {
      shader.vertexShader = 'attribute float plantedAt;\n' + shader.vertexShader;
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <normal_fragment_begin>',
          '#include <normal_fragment_begin>\nnormal = normalize(vNormal);',
        )
        .replace(
          'outgoingLight=displayRGB(aerial(',
          `
          if (lamps>0.) {
            vec2 uvGrass=siteUV(vSite.xz);
            outgoingLight+=diffuseColor.rgb*texture2D(lampField,uvGrass).rgb*lamps*edgeFade(uvGrass)*.68;
          }
          outgoingLight=displayRGB(aerial(`,
        );
    }
  };
}

function hash(x, z) {
  let i = Math.imul(Math.round(x * 128), 0x9e3779b1) ^ Math.imul(Math.round(z * 128), 0x85ebca6b);
  i ^= i >>> 16;
  i = Math.imul(i, 0x7feb352d);
  i ^= i >>> 15;
  return (i >>> 0) / 4294967296;
}

function* roots(buf, outer = false, start = 0, end = Infinity) {
  const n = new DataView(buf).getUint32(4, true);
  if (
    buf.byteLength !== 8 + 10 * n ||
    new TextDecoder().decode(new Uint8Array(buf, 0, 4)) !== (outer ? 'MNT1' : 'RT02')
  )
    throw Error('Invalid vegetation records');
  const pos = new Uint16Array(buf, 8, n * 3);
  const a = new Uint8Array(buf, 8 + n * 6);
  const list = [],
    reserve = new Set();
  for (let i = start; i < Math.min(n, end); i++) {
    const x = (pos[i] - 32768) / (outer ? 4 : 32),
      z = (pos[n + i] - 32768) / (outer ? 4 : 32),
      y = pos[n * 2 + i] / (outer ? 64 : 100);
    const kind = a[n * 3 + i] & 15;
    let layer = 0;
    if (kind === 8) layer = -2;
    if (a[n * 3 + i] & 16) {
      const key = Math.floor(x / 11) * 1024 + Math.floor(z / 11);
      layer = reserve.has(key) ? -1 : 1;
      reserve.add(key);
    }
    list.push({
      row: i,
      x,
      y,
      z,
      kind: kind === 8 ? 4 : kind,
      angle: (a[n * 2 + i] * tau) / 256,
      width: a[i] / (outer ? 8 : 64),
      height: a[n + i] / (outer ? 32 : 64),
      layer,
    });
    if ((i & 2047) === 2047) yield;
  }
  return list;
}

function cityRoots(city) {
  const list = [];
  city.traverse((mesh) => {
    if (!mesh.isMesh || !/^city_(leaf|wood|grove)$/.test(mesh.material.name)) return;
    const { index, attributes } = mesh.geometry;
    const xyz = attributes.position.array;
    for (let i = 0; i + 23 < index.count; i += 3) {
      if (index.array[i] !== index.array[i + 9] || index.array[i + 12] !== index.array[i + 21])
        continue;
      const base = 3 * index.array[i],
        tip = 3 * index.array[i + 12],
        rim = 3 * index.array[i + 1];
      const x = xyz[base],
        z = xyz[base + 2],
        height = (xyz[tip + 1] - xyz[base + 1]) / 1.15;
      if (xyz[tip] !== x || xyz[tip + 2] !== z || height <= 0) continue;
      i += 21;
      const radius = Math.min(height * 0.92, Math.hypot(xyz[rim] - x, xyz[rim + 2] - z));
      list.push({
        x,
        y: xyz[tip + 1] - height,
        z,
        width: radius / 3.66,
        height: height / 8.94,
        angle: hash(z, x) * tau,
        kind: Math.floor(hash(x, z) * 6),
        layer: 0,
      });
    }
  });
  return list;
}

// Two upright views and an aerial projection. Both LODs share local metre
// coordinates, and foliage normals approximate the outside of the crown.
function cards() {
  const g = new BufferGeometry();
  const p = [],
    n = [],
    uv = [],
    indices = [];
  for (let i = 0; i < 3; i++) {
    const base = p.length / 3;
    for (const a of [-1, 1])
      for (const b of [-1, 1]) {
        const x = i === 0 ? 0 : a * 5.78;
        const z = i === 1 ? 0 : (i === 2 ? -b : a) * 5.78;
        p.push(x, i === 2 ? 6.26 : 4.5 + b * 5.78, z);
        n.push(x * 0.14, i === 2 ? 1.85 : 0.74 + b * 0.26, z * 0.14);
        uv.push(0.125 + (a * 5.78) / 48, 0.875 + (b * 5.78) / 48 - (i === 2 ? 0.5 : 0));
      }
    indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  }
  g.setIndex(indices);
  for (const [key, values, width] of [
    ['position', p, 3],
    ['normal', n, 3],
    ['uv', uv, 2],
  ])
    g.setAttribute(key, new BufferAttribute(new Float32Array(values), width));
  g.normalizeNormals();
  return g;
}

function* batches(group, plants, material, tiles, outside = false, ring = null) {
  const stride = outside ? 1320 : 228;
  const chunks = new Map();
  for (const t of plants) {
    const key =
      Math.floor(t.x / stride) * 2048 + Math.floor(t.z / stride) + (t.layer < 0 ? 1048576 : 0);
    if (!chunks.has(key)) chunks.set(key, []);
    chunks.get(key).push(t);
    if ((t.row & 4095) === 4095) yield;
  }
  const transform = new Object3D();
  for (const rows of chunks.values()) {
    const g = cards(),
      count = rows.length;
    const mesh = new InstancedMesh(g, material, count);
    const attr = new InstancedBufferAttribute(new Float32Array(count * 4), 4);
    if (!outside) attr.setUsage(DynamicDrawUsage);
    g.setAttribute('planting', attr);
    for (let i = 0; i < count; i++) {
      const t = rows[i],
        dark = hash(t.x, t.z);
      transform.position.set(t.x, t.y, t.z);
      transform.rotation.y = t.angle;
      const w = t.width * (ring ? 1.12 : Math.abs(t.layer) === 1 ? 1.1 : 1);
      transform.scale.set(w, t.height, w);
      transform.updateMatrix();
      mesh.setMatrixAt(i, transform.matrix);
      if (!mesh.instanceColor) mesh.setColorAt(0, material.color);
      const f = (ring ? 1.04 : outside ? 0.71 : 0.89) * (0.82 + 0.18 * dark) * densities[t.kind];
      mesh.instanceColor.setXYZ(i, f * (0.86 + 0.14 * dark), f, f * 0.9);
      attr.setXYZW(
        i,
        (t.kind % 4) * 0.25,
        -Math.floor(t.kind / 4) * 0.25,
        ring ? 0.25 : outside ? 0.125 : t.layer,
        1,
      );
      if (!outside) {
        t.mesh = mesh;
        t.index = i;
      }
    }
    mesh.name = outside ? '城市林带' : '校园植栽';
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    mesh.boundingSphere.radius += 9;
    group.add(mesh);
    if (ring) {
      mesh.visible = false;
      ring.push(mesh);
    }
    if (!outside) tiles.push({ mesh, rows, local: rows[0].layer < 0 });
    yield;
  }
}

export function decodeSpecimen(buffer) {
  const { height, extent, ...data } = finishPlant(specimenData(buffer));
  return data;
}

function* specimenData(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 24) throw Error('Invalid tree specimen');
  const version = dv.getUint32(0) - 0x54524930;
  if (version < 1 || version > 3) throw Error('Invalid tree specimen');
  const royal = version === 2;
  const width = version === 3 ? 5 : 8;
  const n = dv.getUint32(4, true);
  const m = dv.getUint32(8, true);
  const first = dv.getUint32(12, true);
  const end = dv.getUint32(16, true);
  const kind = dv.getUint32(20, true);
  if (
    kind >= 8 ||
    !m ||
    m % 3 ||
    (royal
      ? kind !== 7 || first || end || !n || n >= 65535 || bytes.length !== 24 + n * 13 + m * 2
      : !first ||
        first >= end ||
        end > n ||
        (end - first) % width ||
        (n - end) % 5 ||
        bytes.length !== 24 + n * 12 + m)
  )
    throw Error('Invalid specimen dimensions');
  let height = 0,
    extent = 0;
  const positions = new Float32Array(n * 3);
  const normals = new Int8Array(n * 3);
  const colors = new Uint8Array(n * 3);
  for (let c = 0; c < 3; c++) {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const j = i * 3 + c,
        p = 24 + c * n + i;
      v = (v + bytes[p] + (bytes[p + 3 * n] << 8)) & 65535;
      positions[j] = (royal ? dv.getInt16(24 + 2 * (c * n + i), true) : (v << 16) >> 16) / 2048;
      normals[j] = bytes[p + 6 * n];
      colors[j] = bytes[p + 9 * n];
      if (c === 1) height = Math.max(height, positions[j]);
      extent = Math.max(extent, Math.abs(positions[j]));
      if ((i & 16383) === 16383) yield;
    }
  }
  const uv = new Int8Array(n * 2);
  const blade = [0, 0, -127, 41, 0, 41, 127, 41, -91, 89, 0, 89, 91, 89, 0, 127];
  const petal = [0, 0, -127, 66, 0, 66, 127, 66, 0, 127];
  if (royal) {
    // Individually modelled royal palms have irregular fronds and supports.
    // Mark the stem separately, without projecting a broad leaf onto a frond.
    for (let i = 0; i < n; i++) {
      uv[i * 2 + 1] = bytes[24 + n * 12 + i] ? 0 : -127;
      if ((i & 16383) === 16383) yield;
    }
  } else {
    for (let i = 0; i < first; i++) uv[i * 2 + 1] = -127;
    for (let i = first; i < end; i += width) {
      uv.set(width === 5 ? petal : blade, i * 2);
      if ((i - first) % (width * 2048) === 0) yield;
    }
    for (let i = end; i < n; i += 5) uv.set(petal, i * 2);
  }
  const indices = n < 65535 ? new Uint16Array(m) : new Uint32Array(m);
  const delta = new Int8Array(bytes.buffer, bytes.byteOffset + 24 + 12 * n, m);
  let v = 0;
  for (let i = 0; i < m; i++) {
    if (royal) v = dv.getUint16(24 + 13 * n + i * 2, true);
    else v += delta[i];
    if (v < 0 || v >= n) throw Error('Invalid specimen index');
    indices[i] = v;
    if ((i & 32767) === 32767) yield;
  }
  return {
    height,
    extent,
    kind,
    positions,
    normals,
    colors,
    uv,
    indices,
    royal,
    leaves: (end - first) / width,
    petals: royal ? 0 : (n - end) / 5,
  };
}

// Refinements follow the exact RT02 row order. Keep the typed arrays intact
// and assemble an instance transform only for visible near-field specimens.
export function decodeVariants(buffer, rows) {
  const data = new DataView(buffer);
  const count = data.getUint32(4, true),
    size = data.getUint32(8, true);
  if (
    data.getUint32(0) !== 0x54525631 ||
    count !== rows ||
    size < 8 ||
    size > 256 ||
    data.byteLength !== 12 + count * 15
  )
    throw Error('Invalid tree variant index');
  const ids = new Uint8Array(buffer, 12, count);
  if (ids.some((i) => i >= size)) throw Error('Invalid tree variant id');
  const read = (c, i) => data.getInt16(12 + count + 2 * (c * count + i), true);
  return {
    ids,
    size,
    place(o, t) {
      const i = t.row;
      o.position.set(t.x + read(0, i) / 65536, t.y + read(2, i) / 65536, t.z + read(1, i) / 65536);
      o.rotation.y = (read(6, i) * Math.PI) / 32767;
      o.scale.set(read(3, i) / 8192, read(5, i) / 8192, read(4, i) / 8192);
      o.updateMatrix();
    },
  };
}

function treeBatch(g, material, limit, name) {
  g.setAttribute('planting', new InstancedBufferAttribute(new Float32Array(limit * 4), 4));
  const mesh = new InstancedMesh(g, material, limit);
  mesh.name = name;
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.visible = false;
  mesh.count = 0;
  return mesh;
}

function* branchShapes(buf, group, material, limit) {
  if (new TextDecoder().decode(new Uint8Array(buf, 0, 4)) !== 'BR02')
    throw Error('Invalid tree library');
  const dv = new DataView(buf);
  let ptr = 4;
  const out = [];
  for (let i = 0; i < 8; i++) {
    const n = dv.getUint32(ptr, true),
      m = dv.getUint32(ptr + 4, true);
    ptr += 8;
    const g = new BufferGeometry();
    const xyz = new Int16Array(buf, ptr, n * 3);
    const p = new Float32Array(xyz.length);
    for (let j = 0; j < p.length; ++j) p[j] = xyz[j] / 2048;
    g.setAttribute('position', new BufferAttribute(p, 3));
    g.setAttribute('normal', new BufferAttribute(new Int8Array(buf, ptr + n * 6, n * 3), 3, true));
    g.setAttribute('color', new BufferAttribute(new Uint8Array(buf, ptr + n * 9, n * 3), 3, true));
    g.setAttribute('uv', new BufferAttribute(new Uint16Array(buf, ptr + n * 12, n * 2), 2, true));
    g.setIndex(new BufferAttribute(new Uint16Array(buf, ptr + n * 16, m), 1));
    ptr += n * 16 + m * 2;
    const mesh = treeBatch(g, material, limit, '枝组近景 ' + i);
    group.add(mesh);
    out.push(mesh);
    yield;
  }
  return out;
}

function specimenShape(data, material, limit) {
  const g = new BufferGeometry();
  // Reuse a conservative sphere derived during decompression. Three's
  // first render would otherwise traverse this large vertex array twice.
  g.computeBoundingSphere();
  g.boundingSphere.radius = data.extent * Math.sqrt(3);
  for (const [name, values] of [
    ['position', data.positions],
    ['normal', data.normals],
    ['color', data.colors],
    ['uv', data.uv],
  ])
    g.setAttribute(name, new BufferAttribute(values, name === 'uv' ? 2 : 3, name !== 'position'));
  g.setIndex(new BufferAttribute(data.indices, 1));
  const mesh = treeBatch(g, material, limit, '原株 ' + data.kind);
  const height = data.height;
  mesh.userData.crownY = height * (data.kind === 7 ? 0.85 : 0.71);
  mesh.userData.invRadius = 1 / (height * (data.kind === 7 ? 0.23 : 0.33));
  return mesh;
}

// The cached local shadow follows the original tree position and species.
// A negative planting.w hands shadow ownership to a full specimen. Ordinary
// branch transitions and wind do not need to refresh the shadow map.
function crownDepth() {
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  depth.customProgramCacheKey = () => 'tree:canopy-depth';
  depth.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'attribute vec4 planting;\n' +
      shader.vertexShader
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv+=planting.xy;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nif(planting.w<0.)transformed=vec3(0.);',
        );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', 'diffuseColor.a=texture2D(map,vMapUv,-.6).a;')
      .replace('#include <alphatest_fragment>', 'if(diffuseColor.a<.48)discard;');
  };
  return depth;
}

export function createTrees(campus, surround, options = {}) {
  const {
    mobile = matchMedia('(pointer:coarse)').matches,
    invalidate = () => {},
    shadows,
    prewarm,
    prewarmTexture,
  } = options;
  const group = new Group(),
    tiles = [];
  group.name = '校园树冠';
  const base = { side: DoubleSide, vertexColors: true, alphaTest: 0.19, alphaToCoverage: true };
  const crowns = new MeshLambertMaterial({ ...base, vertexColors: false, name: '树冠与枝干' });
  const depth = mobile ? null : crownDepth();
  const detail = new MeshLambertMaterial({ ...base, name: '枝组与叶幕', alphaTest: 0.25 });
  detail.defines = { ...detail.defines, TREE_BRANCH: 1 };
  const source = new MeshLambertMaterial({
    name: '生长型原株',
    side: DoubleSide,
    vertexColors: true,
  });
  const floor = floorPlants({ group, mobile, invalidate, fetchAsset });
  const forestBlend = { value: 0 };
  const range = { value: mobile ? 180 : 310 },
    clock = { value: 0 };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const transform = new Object3D(),
    front = new Vector3();
  const frustum = new Frustum(),
    projection = new Matrix4(),
    bounds = new Box3(),
    crown = { center: new Vector3(), radius: 0 };
  const cap = mobile ? 16 : 48;
  const sourceCap = mobile ? 1 : 24;
  const specimens = new Map(),
    pending = new Map(),
    retry = new Map();
  const stats = {
    roots: 0,
    city: 0,
    hinterland: 0,
    near: 0,
    atlas: 0,
    specimens: 0,
    specimenTriangles: 0,
    specimenErrors: 0,
    cachedSpecimens: 0,
    cancelled: 0,
    variants: 0,
    pendingSpecimens: 0,
    shrubs: 0,
    royalPalms: 0,
  };
  const active = new Map(),
    controller = new AbortController();
  let near = [],
    requesting = false,
    fetchingHD = false,
    disposed = false;
  let lastPosition,
    lastHeading,
    lastQuality,
    lastView,
    candidates = [],
    dirty = true;
  let variants,
    shadowTimer,
    shrinkTimer,
    waitTimer,
    lastFrame = 0;
  let indexReady = mobile;
  const eligible = new Map();
  const variant = (t) => (variants ? variants.ids[t.row] : t.kind);
  function refreshDepth() {
    if (mobile || !shadows || shadowTimer) return;
    // Batch trees that arrive during the same short flight into one pass.
    shadowTimer = setTimeout(() => {
      shadowTimer = undefined;
      if (!disposed) shadows();
    }, 140);
  }
  const cities = new WeakSet();
  const cityPreview = [],
    forest = [];
  let requestedForest = false,
    forestActive = false,
    forestBytes,
    index = 0;

  function addCity(city) {
    if (!city || cities.has(city) || disposed) return;
    cities.add(city);
    const outside = cityRoots(city);
    stats.city += outside.length;
    const first = group.children.length;
    finishPlant(batches(group, outside, crowns, tiles, true));
    cityPreview.push(...group.children.slice(first));
  }
  function updateForest(eye, q, elapsed) {
    if (mobile || !cityPreview.length) return;
    if (!requestedForest && q >= 0.75 && eye.y > 55 && !navigator.connection?.saveData) {
      requestedForest = true;
      fetchAsset('mountains.bin', controller.signal)
        .then((buffer) => {
          if (disposed) return;
          // Validate before replacing any of the initial, sparse crowns.
          finishPlant(roots(buffer, true, 0, 0));
          forestBytes = buffer;
          invalidate();
        })
        .catch(() => {});
    }
    if (forestBytes) {
      // Spread CPU preparation and matrix uploads across consecutive frames.
      const rows = finishPlant(roots(forestBytes, true, index, index + 3072));
      finishPlant(batches(group, rows, crowns, tiles, true, forest));
      index += rows.length;
      if (index === new DataView(forestBytes).getUint32(4, true)) {
        forestBytes = null;
        stats.hinterland = index;
      } else invalidate();
    }
    const high = !!stats.hinterland && q >= (forestActive ? 0.6 : 0.75);
    forestActive = high;
    if (forestBlend.value !== Number(high)) {
      const delta = reduced.matches ? 1 : Math.min(0.32, elapsed / 325);
      forestBlend.value = clamp(forestBlend.value + (high ? delta : -delta));
      for (const mesh of cityPreview) mesh.visible = forestBlend.value < 1;
      for (const mesh of forest) mesh.visible = forestBlend.value > 0;
      if (forestBlend.value !== Number(high)) invalidate();
    }
  }
  function castCrowns(local) {
    const enabled = !!(local && depth && crowns.map && tiles.length && !disposed);
    if (depth) for (const { mesh } of tiles) mesh.castShadow = enabled;
    for (const mesh of specimens.values()) mesh.castShadow = enabled && mesh.visible;
    stats.crownShadows = enabled;
    return enabled;
  }
  let specimenReady;
  function style(surfaceDetail, uniforms) {
    animate(crowns, surfaceDetail, uniforms, clock, range, 'canopy', forestBlend);
    animate(detail, surfaceDetail, uniforms, clock, range, 'branch');
    animate(source, surfaceDetail, uniforms, clock, range, 'specimen');
    animate(floor.material, surfaceDetail, uniforms, clock, range, 'floor');
    // The initial crown map is already in the very first frame. Never block
    // that frame waiting for background work queued after it.
    if (!navigator.connection?.saveData) {
      floor.warm(prewarm);
      specimenReady = warmVegetation(prewarm, source);
    }
  }
  async function upgrade() {
    fetchingHD = true;
    let hd;
    try {
      hd = await atlas('canopies-hd.webp', controller.signal);
      if (!disposed) await prewarmTexture?.(hd);
      if (disposed) return;
      const previous = crowns.map;
      crowns.map = hd;
      previous?.dispose();
      stats.atlas = hd.image.width;
      invalidate();
    } catch {
      // Keep the already visible low-resolution mip chain.
    } finally {
      if (hd && crowns.map !== hd) hd.dispose();
    }
  }
  async function requestBranches() {
    requesting = true;
    try {
      // Let the branch mesh appear as soon as its own texture is ready.
      // Only the most detailed specimens require the extra placement data.
      if (!mobile)
        fetchAsset('variants.bin', controller.signal)
          .then((data) => decodeVariants(data, stats.roots))
          .catch(() => null)
          .then((index) => {
            if (disposed) return;
            indexReady = true;
            variants = index;
            stats.variants = variants?.size ?? 8;
            lastPosition = null;
            invalidate();
          });
      const loadLeaves = async () => {
        const texture = mobile
          ? await atlas('leaves.webp', controller.signal)
          : await atlas('leaves-hd.webp', controller.signal).catch(() =>
              atlas('leaves.webp', controller.signal),
            );
        if (disposed) return texture.dispose();
        // Set the actual map before compilation so USE_MAP, UV and
        // instance-colour defines match all eight branch species.
        detail.map = texture;
        detail.needsUpdate = true;
        await Promise.all([warmVegetation(prewarm, detail), prewarmTexture?.(texture)]);
      };
      const [library] = await Promise.all([
        fetchAsset('branches.bin', controller.signal),
        loadLeaves(),
      ]);
      if (disposed) return;
      if (indexReady) stats.variants = variants?.size ?? 8;
      near = await preparePlant(branchShapes(library, group, detail, cap), controller.signal);
      if (disposed) return;
      lastPosition = null;
      invalidate();
    } catch {
      // Projections stay complete when the optional close-up assets fail.
    }
  }
  async function requestSpecimen(id, kind) {
    const task = new AbortController();
    pending.set(id, task);
    try {
      const bytes = await fetchAsset(
        (id < 8 ? 'specimen-' : 'variant-') + id + '.bin',
        task.signal,
      );
      if (disposed || task.signal.aborted || !candidates.some((c) => c.fine && variant(c.t) === id))
        return;
      const data = await preparePlant(specimenData(bytes), task.signal);
      await specimenReady;
      if (disposed || task.signal.aborted || !candidates.some((c) => c.fine && variant(c.t) === id))
        return;
      if (data.kind !== kind) throw Error('Mismatched tree species');
      const mesh = specimenShape(data, source, sourceCap);
      group.add(mesh);
      specimens.set(id, mesh);
    } catch (e) {
      if (!disposed && !task.signal.aborted) {
        ++stats.specimenErrors;
        retry.set(id, performance.now() + 30000);
        console.warn('Tree specimen unavailable', id, e);
      }
    } finally {
      if (pending.get(id) !== task) return;
      pending.delete(id);
      if (!disposed) {
        lastPosition = null;
        invalidate();
      }
    }
  }
  function collect(camera, q) {
    const x = camera.position;
    const fov = Math.tan((Math.PI * camera.fov) / 360);
    const cone = 1 / Math.sqrt(1 + fov * fov * (1 + camera.aspect ** 2));
    const radius = (mobile ? 34 : 78) * (0.72 + 0.28 * q);
    const close = [];
    frustum.setFromProjectionMatrix(
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    for (const { mesh, rows, local } of tiles) {
      const d = mesh.boundingSphere.distanceToPoint(x);
      mesh.visible = !local || d < range.value;
      if (d > radius * 1.08 || x.y > 154 || q < 0.18) continue;
      for (const t of rows) {
        const dx = t.x - x.x,
          dz = t.z - x.z,
          dy = t.y + t.height * 4.8 - x.y;
        const d2 = dx * dx + dz * dz + dy * dy;
        const r = radius * (t.layer === -2 ? 0.44 : 1);
        if (d2 > r * r * 1.1664) continue;
        // Hysteresis in both distance and rank keeps slow flights from
        // oscillating between representations at the range or slot limit.
        const held = active.has(t);
        if (!held && d2 > r * r) continue;
        const length = Math.sqrt(d2);
        const facing = dx * front.x + dy * front.y + dz * front.z;
        if (facing < length * cone - 7.2 * t.height) continue;
        // Only rank crowns which can contribute pixels. A circular cone
        // around a portrait viewport otherwise lets both side streets win.
        crown.center.set(t.x, t.y + 4.8 * t.height, t.z);
        crown.radius = Math.max(5.5 * t.height, 5 * t.width);
        if (!frustum.intersectsSphere(crown)) continue;
        // Rank only visible foreground trees, with a small advantage for
        // the current occupants so grazing a slot boundary stays stable.
        const central = Math.max(0, facing / Math.max(0.01, length));
        const holding = active.get(t)?.fine > 0 || pending.has(variant(t));
        close.push({
          t,
          score: length * (t.layer === -2 ? 1.48 : 1) * (held ? 0.91 : 1),
          distance:
            (length * (holding ? 0.83 : 1) * (1.28 - 0.28 * central)) /
            (mobile ? 1 : Math.max(0.9, Math.min(1.38, 0.46 + 0.54 * t.height))),
        });
      }
    }
    close.sort((a, b) => a.score - b.score);
    close.length = Math.min(close.length, Math.ceil(cap * (0.68 + 0.32 * q)));
    if (close.length && !requesting && !navigator.connection?.saveData) requestBranches();
    if (indexReady && near.length && !navigator.connection?.saveData) {
      // One unit covers a full broadleaf. A smaller palm or shrub need not
      // consume that much room, especially in continuous beds at doorways.
      let remaining = mobile ? +(q >= 0.55) : q >= 0.95 ? 7 : q >= 0.75 ? 4 : q >= 0.55 ? 2 : 1;
      const reach = (mobile ? 14 : 46) * (0.48 + 0.52 * q) * Math.min(1.3, 54 / camera.fov);
      const chosen = close
        .filter(({ t, distance }) => {
          if (distance >= reach || (t.layer === -2 && (!variants || distance >= reach * 0.47)))
            return false;
          // The wide corners of one enclosing box can touch the camera
          // even when the actual canopy is entirely behind the viewer.
          // Test the crown and a narrow trunk independently.
          crown.center.set(t.x, t.y + t.height * (t.kind === 7 ? 8 : 6.3), t.z);
          crown.radius = Math.max((t.kind === 3 ? 3.4 : 4.85) * t.width, 3 * t.height);
          if (frustum.intersectsSphere(crown)) return true;
          const width = 0.85 * t.width;
          bounds.min.set(t.x - width, t.y - 0.25, t.z - width);
          bounds.max.set(t.x + width, t.y + 9.7 * t.height, t.z + width);
          return frustum.intersectsBox(bounds);
        })
        .sort((a, b) => a.distance - b.distance)
        .slice(0, sourceCap);
      const nextIds = new Set();
      for (const c of chosen) {
        const k = variant(c.t);
        const cost = mobile
          ? 1
          : k >= 8 && k < 14
            ? 0.09
            : c.t.layer === -2 || c.t.kind === 7
              ? 0.3
              : 1;
        if (cost > remaining + 0.001) continue;
        remaining -= cost;
        c.fine = true;
        nextIds.add(k);
      }
      for (const [id, task] of pending)
        if (!nextIds.has(id)) {
          task.abort();
          pending.delete(id);
          stats.cancelled++;
        }
      // Avoid issuing a megabyte request for every tree crossing the rim
      // in a fast turn. The branch layer stays visible throughout the wait.
      const net = navigator.connection;
      const slow =
        net?.downlink <= 2.5 ||
        net?.rtt >= 250 ||
        ['slow-2g', '2g', '3g'].includes(net?.effectiveType);
      const delay = slow ? 330 : mobile ? 165 : 105;
      const now = performance.now();
      let wake = Infinity;
      clearTimeout(waitTimer);
      for (const id of eligible.keys()) if (!nextIds.has(id)) eligible.delete(id);
      for (const c of chosen) {
        if (!c.fine) continue;
        const k = variant(c.t);
        if (specimens.has(k) || pending.has(k)) continue;
        if (!eligible.has(k)) eligible.set(k, now + delay);
        const due = Math.max(eligible.get(k), retry.get(k) || 0);
        if (now < due) {
          wake = Math.min(wake, due);
          continue;
        }
        if (pending.size >= (mobile || slow ? 1 : 3)) continue;
        void requestSpecimen(k, c.t.kind);
      }
      if (Number.isFinite(wake))
        waitTimer = setTimeout(
          () => {
            if (disposed) return;
            lastPosition = null;
            invalidate();
          },
          Math.ceil(wake - now) + 1,
        );
    }
    if (
      crowns.map &&
      !mobile &&
      q > 0.68 &&
      x.y < 184 &&
      !fetchingHD &&
      !navigator.connection?.saveData
    )
      upgrade();
    // Large teleports should not reserve all available slots at the old
    // viewpoint. The off-screen old instance has no visible transition.
    if (active.size) {
      for (const [t, s] of active)
        if (
          Math.hypot(t.x - x.x, t.y - x.y, t.z - x.z) > radius + 17 ||
          frustum.planes.some(
            (p) =>
              p.normal.x * t.x +
                p.normal.y * (t.y + 4.8 * t.height) +
                p.normal.z * t.z +
                p.constant <
              -Math.max(5.5 * t.height, 5 * t.width),
          )
        ) {
          s.goal = s.opacity = 0;
          const attr = t.mesh.geometry.attributes.planting;
          attr.setW(t.index, 1);
          attr.addUpdateRange(t.index * 4 + 3, 1);
          attr.needsUpdate = true;
          if (s.fine) refreshDepth();
          active.delete(t);
        }
    }
    candidates = close;
    dirty = true;
  }

  function placeBranches(elapsed) {
    if (!near.length || !dirty) return;
    // Cross-fade under a hard per-frame instance cap. Outgoing stems release
    // their slots before the next group takes over at a dense forest edge.
    const amount = reduced.matches ? 1 : Math.min(0.3, elapsed / 158);
    const detailAmount = reduced.matches ? 1 : Math.min(0.24, elapsed / 224);
    let occupied = 0;
    for (const s of active.values()) {
      s.goal = s.want = 0;
      if (s.fine) occupied++;
    }
    for (const { t, fine } of candidates) {
      if (!active.has(t)) {
        if (active.size >= cap) continue;
        active.set(t, { opacity: 0, fine: 0, want: 0, goal: 1 });
      }
      const s = active.get(t);
      s.goal = 1;
      if (fine && specimens.has(variant(t))) s.want = 1;
    }
    let changing = false;
    for (const mesh of near) mesh.count = 0;
    for (const mesh of specimens.values()) mesh.count = 0;
    stats.specimens = stats.specimenTriangles = stats.shrubs = stats.royalPalms = 0;
    for (const [t, s] of active) {
      const delta = s.goal - s.opacity;
      const fade = (s.opacity =
        Math.abs(delta) <= amount ? s.goal : s.opacity + Math.sign(delta) * amount);
      if (fade !== s.goal) changing = true;
      const attr = t.mesh.geometry.attributes.planting;
      if (s.want !== s.fine) {
        if (!s.want || s.fine || occupied < sourceCap) {
          if (!s.fine) ++occupied;
          const change = s.want - s.fine;
          s.fine =
            Math.abs(change) <= detailAmount ? s.want : s.fine + detailAmount * Math.sign(change);
          s.fine = Math.min(s.fine, fade);
        }
        if (s.want !== s.fine) changing = true;
      }
      const mask = depth && fade === 1 && s.fine ? -1 : 1 - fade;
      const previous = attr.getW(t.index);
      if (mask !== previous) {
        if (mask < 0 !== previous < 0) refreshDepth();
        attr.setW(t.index, mask);
        attr.addUpdateRange(t.index * 4 + 3, 1);
        attr.needsUpdate = true;
      }
      if (!fade) {
        active.delete(t);
        continue;
      }
      transform.position.set(t.x, t.y, t.z);
      transform.rotation.y = t.angle;
      transform.scale.set(t.width, t.height, t.width);
      transform.updateMatrix();
      const rgb = t.mesh.instanceColor;
      const put = (shape, amount, upper) => {
        const i = shape.count++;
        shape.setMatrixAt(i, transform.matrix);
        if (!shape.instanceColor) shape.setColorAt(0, detail.color);
        shape.instanceColor.setXYZ(i, rgb.getX(t.index), rgb.getY(t.index), rgb.getZ(t.index));
        shape.geometry.attributes.planting.setXYZW(
          i,
          shape.userData.crownY || 0,
          shape.userData.invRadius || 0,
          upper,
          amount,
        );
      };
      if (s.fine < fade) put(near[t.kind], fade, s.fine);
      if (s.fine) {
        const id = variant(t);
        const mesh = specimens.get(id);
        if (variants) variants.place(transform, t);
        put(mesh, s.fine, 0);
        mesh.userData.lastUsed = performance.now();
        ++stats.specimens;
        if (t.layer === -2) ++stats.shrubs;
        if (id >= 8 && id < 14) ++stats.royalPalms;
        stats.specimenTriangles += mesh.geometry.index.count / 3;
      }
    }
    // Limit the warm pool independently of on-screen tree instances. The
    // final timer also runs after the pilot stops and no more frames arrive.
    const now = performance.now();
    const idle = [...specimens]
      .filter(([, m]) => !m.count && now - (m.userData.lastUsed || 0) > 0)
      .sort((a, b) => (b[1].userData.lastUsed || 0) - (a[1].userData.lastUsed || 0));
    const spare = mobile ? 1 : 3;
    let wake = Infinity;
    for (const [i, [id, m]] of idle.entries()) {
      if (candidates.some((c) => c.fine && variant(c.t) === id)) continue;
      const expires = (m.userData.lastUsed || 0) + (mobile ? 530 : 1080);
      if (i < spare && now < expires) {
        wake = Math.min(wake, expires);
        continue;
      }
      m.removeFromParent();
      m.geometry.dispose();
      m.dispose();
      specimens.delete(id);
    }
    stats.cachedSpecimens = specimens.size;
    clearTimeout(shrinkTimer);
    if (Number.isFinite(wake))
      shrinkTimer = setTimeout(
        () => {
          if (!disposed) {
            dirty = true;
            invalidate();
          }
        },
        Math.ceil(wake - now) + 1,
      );
    for (const mesh of [...near, ...specimens.values()]) {
      mesh.visible = mesh.count > 0;
      if (mesh.visible) {
        mesh.geometry.attributes.planting.needsUpdate = true;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
      }
    }
    stats.near = active.size;
    dirty = changing || candidates.some(({ t }) => !active.has(t));
    if (dirty) invalidate();
  }

  function update(camera, quality = 1, hedges = true) {
    if (disposed) return;
    const q = clamp(quality);
    const now = performance.now(),
      elapsed = lastFrame ? Math.max(1, now - lastFrame) : 16;
    lastFrame = now;
    updateForest(camera.position, q, elapsed);
    clock.value = reduced.matches ? 0 : performance.now() * 0.001;
    camera.getWorldDirection(front);
    const view = camera.aspect * camera.fov;
    if (
      !lastPosition ||
      Math.abs(view - lastView) > 1 ||
      lastPosition.distanceToSquared(camera.position) > 0.09 ||
      lastHeading.dot(front) < 0.9999 ||
      Math.abs(lastQuality - q) > 0.07
    ) {
      lastPosition = camera.position.clone();
      lastHeading = front.clone();
      lastQuality = q;
      lastView = view;
      range.value = (mobile ? 192 : 628) * (0.57 + 0.43 * q);
      collect(camera, q);
    }
    placeBranches(elapsed);
    stats.pendingSpecimens = pending.size;
    floor.update(camera, q, hedges);
    stats.ground = floor.counts();
  }

  function dispose() {
    disposed = true;
    clearTimeout(shadowTimer);
    clearTimeout(waitTimer);
    controller.abort();
    clearTimeout(shrinkTimer);
    for (const t of pending.values()) t.abort();
    depth?.dispose();
    floor.dispose();
    for (const m of group.children) {
      m.geometry.dispose();
      m.dispose();
    }
    for (const mat of [crowns, detail, source, floor.material]) {
      mat.map?.dispose();
      mat.dispose();
    }
    group.clear();
    tiles.length = 0;
    active.clear();
    specimens.clear();
  }
  group.userData = { stats, style, update, dispose, addCity, castCrowns };
  group.userData.ready = Promise.all([
    atlas('canopies.webp', controller.signal),
    fetchAsset('roots.bin', controller.signal),
  ]).then(async ([texture, bytes]) => {
    if (disposed) return texture.dispose();
    crowns.map = texture;
    stats.atlas = texture.image.width;
    crowns.needsUpdate = true;
    const plants = await preparePlant(roots(bytes), controller.signal);
    stats.roots = plants.length;
    await preparePlant(batches(group, plants, crowns, tiles), controller.signal);
    if (depth) for (const { mesh } of tiles) mesh.customDepthMaterial = depth;
    lastPosition = null;
    addCity(surround);
  });
  return group;
}
