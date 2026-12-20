// Packs the model's street and footpath lights into one ground irradiance
// field plus one depth-tested draw for the visible lamps.
import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  ShaderMaterial,
} from '../vendor/three.js';
import { projection, atlasWidth, atlasHeight } from './grid.js?v=42.1';
import { atmosphere } from './lighting.js';

const campus = [
  [1, 0.341, 0.106],
  [1, 0.52, 0.214],
  [1, 0.696, 0.492],
  [0.767, 0.864, 1],
];
const streets = [
  [1, 0.454, 0.206],
  [0.98, 0.714, 0.39],
  [0.5, 0.78, 1],
  [1, 0.827, 0.659],
  [0.956, 0.18, 0.062],
  [0.826, 0.929, 1],
];

export function streetLights(bytes, uniforms) {
  if (bytes.byteLength % 8) throw Error('Invalid lamp data');
  const view = new DataView(bytes);
  const w = atlasWidth / 2,
    h = atlasHeight / 2,
    scale = projection.scale / 2;
  const data = new Uint8ClampedArray(w * h * 4);
  const positions = [],
    tones = [],
    indices = [],
    corners = [];
  const metres = (i) => (view.getUint16(i, true) - 32768) / 8;
  for (let i = 0; i < view.byteLength; i += 8) {
    const x = metres(i),
      y = metres(i + 2),
      z = metres(i + 4);
    const power = view.getUint8(i + 6) / 255,
      code = view.getUint8(i + 7),
      kind = code >> 4;
    const rgb = (kind === 3 ? streets : campus)[code & 15];
    if (!rgb || kind > 3) throw Error('Invalid lamp colour');
    if (kind !== 2) {
      const base = positions.length / 3;
      for (let j = 0; j < 4; j++) {
        positions.push(x, y, z);
        tones.push(...rgb, Math.sqrt(power));
        corners.push(j & 1 ? 1 : -1, j & 2 ? 1 : -1);
      }
      indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
    }
    if (kind === 3) continue;
    // Road and path fixtures project downward. Store back spill separately
    // for leaf cards so the halo can't bleach roofs or upper floors.
    const sx = (x - projection.west) * scale,
      sz = (z - projection.north) * scale;
    const radius = kind === 1 ? 4 : 9;
    const falloff = 1 / (radius * radius * scale * scale);
    const extent = Math.ceil(radius * scale * 2.4);
    for (let row = Math.max(0, Math.floor(sz) - extent); row <= Math.min(h - 1, sz + extent); row++) {
      for (let col = Math.max(0, Math.floor(sx) - extent); col <= Math.min(w - 1, sx + extent); col++) {
        const k = (row * w + col) * 4;
        const r2 = ((row - sz) ** 2 + (col - sx) ** 2) * falloff;
        const gain = 255 * power * Math.exp(-r2);
        if (kind === 2) data[k + 3] += gain * 4;
        else for (let c = 0; c < 3; c++) data[k + c] += gain * rgb[c] * (kind === 1 ? 2.3 : 1);
      }
    }
  }
  const field = new DataTexture(new Uint8Array(data.buffer), w, h);
  field.generateMipmaps = true;
  field.minFilter = LinearMipmapLinearFilter;
  field.magFilter = LinearFilter;
  field.needsUpdate = true;
  uniforms.lampField = { value: field };

  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  g.setAttribute('radiance', new BufferAttribute(new Float32Array(tones), 4));
  g.setAttribute('corner', new BufferAttribute(new Float32Array(corners), 2));
  g.setIndex(indices);
  const lights = new Mesh(
    g,
    new ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec4 radiance;
      attribute vec2 corner;
      varying vec4 lightColor;
      varying vec2 disc;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        // Preserve a small luminous core at aerial distances.
        float size=min(-p.z*.055,1.7+.0038*abs(p.z));
        p.xy+=corner*size*(.6+.65*radiance.a);
        disc=corner;
        lightColor=radiance;
        gl_Position=projectionMatrix*p;
        #include <logdepthbuf_vertex>
      }
    `,
      fragmentShader: `
      #include <logdepthbuf_pars_fragment>
      varying vec4 lightColor;
      varying vec2 disc;
      ${atmosphere}
      void main(){
        #include <logdepthbuf_fragment>
        float r2=dot(disc,disc);
        float opacity=(.52*exp(-5.*r2)+1.85*exp(-51.*r2))*lightColor.a*lamps;
        gl_FragColor=vec4(displayRGB(lightColor.rgb*3.8),min(1.,opacity));
      }
    `,
    }),
  );
  lights.renderOrder = 110;
  return lights;
}
