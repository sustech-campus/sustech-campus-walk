// Pair the 770 mm glass returns with the adjacent ceramic fins in the model.
// A mirror camera at the main facade cannot see the panel inside each fold.
// Work in the pane's own tangent frame, with all lengths in metres.

export function indexFins(parts) {
  const fins = new Map();
  const key = (x, y, z) => [x, y, z].map((v) => Math.round(v * 250)).join('/');
  function visit({ position: p, indices }, glass, fn) {
    for (let j = 0; j < indices.length; j += 3) {
      let a = 3 * indices[j],
        b = 3 * indices[j + 1],
        c = 3 * indices[j + 2];
      // Just the triangle that contains the full bottom edge of a panel.
      if (p[b + 1] > p[a + 1]) [a, b, c] = [c, a, b];
      else if (p[a + 1] > p[c + 1]) [a, b, c] = [b, c, a];
      if (p[b + 1] !== p[a + 1] || p[c + 1] - p[a + 1] < 6) continue;
      const dx = p[b] - p[a],
        dz = p[b + 2] - p[a + 2];
      const len2 = dx * dx + dz * dz;
      if (glass ? Math.abs(len2 - 0.77 * 0.77) > 0.0006 : len2 < 1.21 || len2 > 10) continue;
      fn(p[a], p[a + 1], p[a + 2], dx, dz, p[c + 1]);
    }
  }
  for (const g of parts)
    visit(g, false, (x, y, z, dx, dz, top) => {
      fins.set(key(x, y, z), { dx, dz, top, x, z });
    });
  return function assign(g) {
    const pairs = new Map();
    const inset = 0.13;
    visit(g, true, (x, y, z, dx, dz, top) => {
      const ux = dx / 0.77,
        uz = dz / 0.77;
      // The base of the neighbouring tile lies 130 mm from the inside corner.
      const sx = x + inset * ux,
        sz = z + inset * uz;
      let fin = fins.get(key(sx, y, sz));
      // Quantisation may put two matching endpoints in adjacent buckets.
      for (let i = -1; !fin && i <= 1; ++i) {
        for (let j = -1; !fin && j <= 1; ++j)
          fin = fins.get(key(sx + 0.004 * i, y, sz + 0.004 * j));
      }
      if (!fin || Math.hypot(sx - fin.x, sz - fin.z) > 0.001) return;
      const du = ux * fin.dx + uz * fin.dz,
        dn = uz * fin.dx - ux * fin.dz;
      if (dn < 1 || Math.abs(du - 0.64) > 0.01) return;
      const row = [du, dn, Math.min(top, fin.top)];
      for (const h of [y, top]) {
        pairs.set(key(x, h, z), [-inset, ...row]);
        pairs.set(key(x + dx, h, z + dz), [0.77 - inset, ...row]);
      }
    });
    if (!pairs.size) return null;
    const p = g.position;
    const param = new Float32Array((4 * p.length) / 3);
    for (let j = 0; j < p.length; j += 3) {
      const values = pairs.get(key(p[j], p[j + 1], p[j + 2]));
      if (values) param.set(values, (4 * j) / 3);
    }
    return param;
  };
}
