// Reuse the campus height/class grid for visibility. The actual water levels
// come from the horizontal lake, canal and pond meshes, including the narrow
// reflecting pools that sit a little above their surrounding landscape.
import {
  LinearMipmapLinearFilter,
  Matrix4,
  PerspectiveCamera,
  Plane,
  Vector3,
  Vector4,
  WebGLRenderTarget,
} from '../vendor/three.js';
import { atlasIndex } from './grid.js?v=42.1';

export const waterUniforms = /* glsl */ `
  uniform sampler2D waterImage;
  uniform mat4 waterCamera;
  uniform float waterY,waterMix,waterTime,waterPool;
`;

// Meeting Centre weir, same local axes as dasha37.Frame(1506997104).
// Drive both the lip and the receiving pool with the water clock so the
// reduced-motion and low-power paths can leave the surface still.
export const spillway = /* glsl */ `
    if(abs(vSite.y-24.39)<.34 && abs(vSite.x+524.)<24. && abs(vSite.z-734.)<12.){
      vec2 en=vec2(vSite.x+540.8384,744.75084-vSite.z);
      vec2 along=vec2(.943718,.330751);
      float s=dot(en,along), t=dot(en,vec2(-along.y,along.x));
      if(s>-.8 && s<39.45 && t>2.94 && t<6.45){
        float cell=floor((s+.77)/.96);
        float crest=4.18+.134*sin(cell*1.761);
        float d=t-crest;
        float elapsed=waterTime*.84;
        float flow=grain(vec2(s*4.5,d*3.2-elapsed*2.4));
        float broken=grain(vec2(s*16.,d*12.-elapsed*6.8)+flow*2.);
        float mist=grain(vec2(s*55.,d*43.-elapsed*20.)+broken*2.);
        float nearLip=1.-smoothstep(16.,47.,dist);
        float churn=mix(flow,.44*flow+.36*broken+.20*mist,nearLip);
        vec3 white=mix(vec3(.39,.57,.73),vec3(.92,1.16,1.29),mist)*(1.-.92*lamps);
        #ifdef WEIR_POOL
          // Leave the spillway aprons dry between sets of wet slots.
          bool wet=(cell>=2. && cell<=5.) || cell==9. || (cell>=11. && cell<=18.)
            || (cell>=21. && cell<=27.) || cell==29. || cell==30. || (cell>=33. && cell<=37.);
          if(wet && d>-.1){
            float froth=smoothstep(.32,.69,churn-.39*abs(d-.21));
            outgoingLight=mix(outgoingLight,white,froth*.71);
          }
        #else
          // Filter individual spray tips against the continuous receiving
          // pool. The adjacent granite has a warm diffuse colour.
          if(diffuseColor.b>diffuseColor.r*1.13 && d>-.23){
            if(vSite.y<24.264 && d>.025 && churn<.68)discard;
            float stream=grain(vec2(s*56.+.64*flow,8.*vSite.y+elapsed*8.));
            float froth=smoothstep(.22,.92,.6*stream+.4*mist+.14*(1.-smoothstep(24.23,24.46,vSite.y)));
            outgoingLight=mix(outgoingLight*.35+vec3(.022,.058,.087)*(1.-lamps),white,froth*.50);
          }
        #endif
      }
    }
`;

export const waterSurface = /* glsl */ `
    float ripple=grain(vSite.xz*vec2(.45,1.7))-.5;
    vec2 wind=vSite.xz+vec2(vSite.z*.31,vSite.x*.136);
    float wave=grain(wind*vec2(1.49,8.4)+vec2(.17,.76)*waterTime)-.5;
    ripple+=wave*.95;
    vec3 surfN=normalize(vec3(.062*ripple,1.,.061*(grain(vSite.xz*vec2(.71,.36))-.5)));
    vec3 ray=reflect(eye,surfN);
    float f=.032+.93*pow(1.-clamp(abs(dot(eye,surfN)),0.,1.),4.);
    vec3 reflected=skyFiltered(ray,1.4);
    if(compactMode<.5)reflected=bounceAt(ray,210.,reflected);
    reflected=bounceAt(ray,154.,reflected);
    if(compactMode<.5)reflected=bounceAt(ray,115.,reflected);
    reflected=bounceAt(ray,80.,reflected);
    reflected=bounceAt(ray,39.,reflected);
    reflected=bounceAt(ray,7.,reflected);
    reflected*=mix(.44,.81,smoothstep(0.,.51,abs(ray.y)));
    float live=0.;
    if(captureView<.5 && waterMix>0. && abs(vSite.y-waterY)<.14){
      vec4 q=waterCamera*vec4(vSite,1.);
      vec2 uv=.5+.5*q.xy/max(q.w,.01);
      vec2 edge=min(uv,1.-uv);
      live=waterMix*smoothstep(.01,.077,min(edge.x,edge.y))*step(.01,q.w);
      // Short wave crests broaden the vertical highlights more than the
      // shoreline. The far bank stays sharp, the foreground breaks up.
      float closeWave=1.-smoothstep(11.,94.,dist);
      vec2 chop=vSite.xz-vec2(vSite.z*.39,vSite.x*.18);
      float ripples=grain(chop*vec2(5.9,15.1)+vec2(-.35,1.3)*waterTime+.8*ripple)-.5;
      // Sheltered reflection basins have a much shorter wind fetch than
      // open water. Convolve vertically to spread bright columns without
      // smearing neighbouring banks into one another.
      float strength=mix(1.,.16,waterPool)*(.42+.58*closeWave);
      uv+=vec2((ripple+.51*ripples)*.009,(wave+.68*ripples)*.057+ripple*.018)*strength;
      float lod=mix(2.85+.71*closeWave,1.48+1.51*closeWave,waterPool);
      vec2 spread=vec2(0.,mix(.025+.019*closeWave,.006+.005*closeWave,waterPool));
      vec3 value=.34*textureLod(waterImage,uv,lod).rgb
        +.22*(textureLod(waterImage,uv+spread,lod).rgb+textureLod(waterImage,uv-spread,lod).rgb)
        +.11*(textureLod(waterImage,uv+2.*spread,lod).rgb+textureLod(waterImage,uv-2.*spread,lod).rgb);
      vec3 light=.5*value/max(vec3(.016),1.-value);
      reflected=mix(reflected,light*(.85+strength*(.35*wave+.49*ripples)),live);
      // A thin, shared scattering layer across differently triangulated
      // patches. Preserve some of the bank shadows in the diffuse term.
      vec3 scatter=hazeTint*vec3(.042,.089,.121);
      outgoingLight=mix(outgoingLight,scatter,.83*live);
    }
    if(lightMode<1.5)reflected+=pow(max(0.,dot(ray,sunDir)),130.)*vec3(.82,.77,.69)*(1.-lamps);
    float brightness=dot(reflected,vec3(.2126,.7152,.0722));
    vec3 blueReflection=mix(brightness*vec3(.43,.81,1.45),reflected,.12+.7*live);
    outgoingLight=mix(outgoingLight*(.93+.09*ripple),blueReflection,mix(.12+.74*f,.17+.76*f,live));
`;

export function waterReflections({ renderer, world, uniforms, profile, tables, invalidate }) {
  const stats = { active: false, level: null, captures: 0, coverage: 0, errors: 0 };
  const u = {
    waterImage: { value: null },
    waterCamera: { value: new Matrix4() },
    waterY: { value: 0 },
    waterTime: { value: 0 },
    waterPool: { value: 0 },
    waterMix: { value: 0 },
  };
  Object.assign(uniforms, u);
  if (profile.compact || profile.constrained)
    return { stats, add() {}, update() {}, draw() {}, reset() {}, dispose() {} };

  const levels = new Map();
  const v = new PerspectiveCamera();
  const clip = new Plane(),
    n = new Vector3(0, 1, 0);
  const row = new Vector4(),
    corner = new Vector4();
  const eye = new Vector3(),
    heading = new Vector3(),
    dir = new Vector3();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let lastMode, lastDetail, fov, aspect, target, timer, release;
  let last = -Infinity,
    start = -Infinity,
    disposed = false;

  function add(root) {
    if (levels.size) return;
    const meshes = [];
    root.traverse((m) => {
      if (m.isMesh && ['lagoon', 'pool', 'river'].includes(m.material.name)) meshes.push(m);
    });
    if (!meshes.some((m) => m.material.name === 'pool')) return; // Skip combined preview.
    for (const m of meshes) {
      const p = m.geometry.attributes.position.array,
        index = m.geometry.index.array;
      for (let i = 0; i < index.length; i += 3) {
        const a = index[i] * 3,
          b = index[i + 1] * 3,
          c = index[i + 2] * 3;
        const y = p[a + 1];
        if (Math.abs(y - p[b + 1]) > 0.01 || Math.abs(y - p[c + 1]) > 0.01) continue;
        const area =
          Math.abs((p[b] - p[a]) * (p[c + 2] - p[a + 2]) - (p[b + 2] - p[a + 2]) * (p[c] - p[a])) *
          0.5;
        if (area < 0.001) continue;
        const id = Math.round(y * 5);
        if (!levels.has(id))
          levels.set(id, {
            y,
            left: Infinity,
            right: -Infinity,
            near: Infinity,
            far: -Infinity,
            area: 0,
            pool: 0,
          });
        const l = levels.get(id);
        l.y += ((y - l.y) * area) / (l.area + area);
        l.left = Math.min(l.left, p[a], p[b], p[c]);
        l.right = Math.max(l.right, p[a], p[b], p[c]);
        l.near = Math.min(l.near, p[a + 2], p[b + 2], p[c + 2]);
        l.far = Math.max(l.far, p[a + 2], p[b + 2], p[c + 2]);
        l.area += area;
        if (m.material.name === 'pool') l.pool += area;
      }
    }
  }
  function choose(camera) {
    const p = camera.position,
      basis = camera.matrixWorld.elements;
    const scale = Math.tan((camera.fov * Math.PI) / 360);
    const cols = 28,
      rows = 20;
    let winner = null,
      best = 0,
      samples = 0;
    for (const l of levels.values()) {
      const y = l.y,
        h = p.y - y;
      if (
        h < 0.22 ||
        h > 65 ||
        p.x < l.left - 130 ||
        p.x > l.right + 130 ||
        p.z < l.near - 130 ||
        p.z > l.far + 130
      )
        continue;
      let count = 0;
      for (let j = 0; j < rows; ++j) {
        const up = scale * ((2 * (j + 0.5)) / rows - 1);
        const dy = up * basis[5] - basis[9];
        if (dy >= -0.005) continue;
        const d = -h / dy;
        if (d > 130) continue;
        for (let i = 0; i < cols; ++i) {
          const side = scale * camera.aspect * ((2 * (i + 0.5)) / cols - 1);
          const dx = d * (side * basis[0] + up * basis[4] - basis[8]),
            dz = d * (side * basis[2] + up * basis[6] - basis[10]);
          const x = p.x + dx,
            z = p.z + dz;
          if (x < l.left || x > l.right || z < l.near || z > l.far) continue;
          const id = atlasIndex(x, z);
          if (tables.classes[id] !== 2 || tables.top[id] !== Math.ceil(y)) continue;
          // Don't pick a lake through a wall, plaza or raised bridge.
          let blocked = false;
          for (let t = 3 / d; t < 1; t += 4 / d) {
            const ix = atlasIndex(p.x + dx * t, p.z + dz * t);
            const kind = tables.classes[ix];
            if ((kind === 1 || kind === 3 || kind === 6) && tables.top[ix] > p.y - h * t + 1.3) {
              blocked = true;
              break;
            }
          }
          if (!blocked) count++;
        }
      }
      const score = count * (stats.level === y ? 1.24 : 1);
      if (score > best) {
        winner = l;
        best = score;
        samples = count;
      }
    }
    stats.coverage = samples / (cols * rows);
    return best > 18 ? winner : null;
  }

  function aim(camera, y) {
    v.position.copy(camera.position);
    v.position.y = 2 * y - camera.position.y;
    v.rotation.copy(camera.rotation);
    v.rotation.x *= -1;
    v.fov = camera.fov;
    v.aspect = camera.aspect;
    v.near = camera.near;
    v.far = camera.far;
    v.zoom = 0.84;
    v.updateProjectionMatrix();
    v.updateMatrixWorld();
    // The submerged camera can only see above the selected water line.
    clip.set(n, -y - 0.075).applyMatrix4(v.matrixWorldInverse);
    row.set(clip.normal.x, clip.normal.y, clip.normal.z, clip.constant);
    const e = v.projectionMatrix.elements;
    corner.set(Math.sign(row.x) / e[0], Math.sign(row.y) / e[5], -1, (1 + e[10]) / e[14]);
    const den = row.dot(corner);
    if (den < 0.04) return false;
    row.multiplyScalar(2 / den);
    e[2] = row.x;
    e[6] = row.y;
    e[10] = row.z + 1;
    e[14] = row.w;
    v.projectionMatrixInverse.copy(v.projectionMatrix).invert();
    u.waterCamera.value.multiplyMatrices(v.projectionMatrix, v.matrixWorldInverse);
    return true;
  }

  function later(ms) {
    if (!timer && !disposed)
      timer = setTimeout(() => {
        timer = null;
        invalidate();
      }, ms);
  }
  function off() {
    stats.active = false;
    stats.level = null;
    u.waterMix.value = 0;
    u.waterImage.value = null;
    // Keep the attachment through brief turns near the bank, but give
    // the memory back once the pilot leaves the water behind.
    if (target && !release)
      release = setTimeout(() => {
        target.dispose();
        target = release = null;
      }, 5000);
  }
  function reset() {
    lastMode = undefined;
    stats.coverage = 0;
    off();
  }
  function blend(now) {
    const t = reduce.matches ? 1 : Math.min(1, (now - start) / 210);
    const coverage = Math.max(0, Math.min(1, (stats.coverage - 0.027) * 19));
    u.waterMix.value = t * t * (3 - 2 * t) * coverage;
    if (t < 1) later(17);
  }
  function update(camera, moving, mode, now, detail, other) {
    if (disposed || !levels.size || profile.value < 0.76 || camera.position.y > 128) {
      if (stats.level !== null) reset();
      return;
    }
    u.waterTime.value = reduce.matches ? 0 : now / 1000;
    if (stats.active) blend(now);
    camera.getWorldDirection(dir);
    const delta = now - last;
    const relocated =
      eye.distanceToSquared(camera.position) > 16 || mode !== lastMode || aspect !== camera.aspect;
    if (!relocated) {
      const unchanged =
        lastDetail === detail &&
        fov === camera.fov &&
        eye.distanceToSquared(camera.position) < 0.0004 &&
        dir.dot(heading) > 0.999997;
      if (unchanged && (!stats.active || delta < 960)) return;
      const period = moving ? 105 : 180;
      if (delta < period) {
        later(period - delta + 1);
        return;
      }
    }
    // Alternate with glazing. Only a single mirror frustum is submitted
    // per frame so simultaneous views never pay for two extra scene draws.
    const patch = choose(camera);
    if (other && patch) {
      later(17);
      return;
    }
    last = now;
    lastMode = mode;
    lastDetail = detail;
    fov = camera.fov;
    aspect = camera.aspect;
    eye.copy(camera.position);
    heading.copy(dir);
    if (!patch || !aim(camera, patch.y)) {
      off();
      return;
    }
    clearTimeout(release);
    release = null;
    const size = profile.value > 0.95 ? 1152 : 768;
    const w = Math.round(size * Math.min(1, aspect)),
      h = Math.round(size * Math.min(1, 1 / aspect));
    if (!target)
      target = new WebGLRenderTarget(w, h, {
        generateMipmaps: true,
        minFilter: LinearMipmapLinearFilter,
      });
    else if (target.width !== w || target.height !== h) target.setSize(w, h);
    if (stats.level !== patch.y) start = now - 16;
    stats.level = u.waterY.value = patch.y;
    u.waterPool.value = patch.pool / patch.area;
    blend(now);
    return v;
  }
  function draw() {
    const previous = renderer.getRenderTarget();
    uniforms.captureView.value = 1;
    const mix = uniforms.facadeMix.value;
    uniforms.facadeMix.value = 0;
    u.waterImage.value = null;
    try {
      renderer.setRenderTarget(target);
      renderer.render(world, v);
      u.waterImage.value = target.texture;
      stats.captures++;
      stats.active = true;
    } catch (error) {
      stats.errors++;
      off();
      console.warn('Using sky and shoreline reflections', error);
    } finally {
      uniforms.facadeMix.value = mix;
      renderer.setRenderTarget(previous);
      uniforms.captureView.value = 0;
    }
  }
  function dispose() {
    disposed = true;
    clearTimeout(timer);
    clearTimeout(release);
    target?.dispose();
    levels.clear();
  }
  return { stats, add, update, draw, reset, dispose };
}
