import {
  Box3,
  Frustum,
  Matrix4,
  Vector3,
  Mesh,
  BufferAttribute,
  BufferGeometry,
} from '../vendor/three.js';

// Count actual attribute bytes (float xyz/uv/reveal, int8 normals, normalized
// uint16 RGB, uint8 finish), plus the shortest usable index type.
export function detailBytes(vertices, tris) {
  return vertices * 34 + tris * (vertices > 65534 ? 12 : 6);
}

export function detailLimits(compact, saving) {
  return {
    capacity: (saving ? 10 : compact ? 28 : 112) * 1048576,
    nearRadius: saving ? 12 : compact ? 22 : 52,
    plantingRadius: compact || saving ? 0 : 27,
    nearBudget: saving ? 280000 : compact ? 420000 : 1800000,
    regular: saving ? 125000 : compact ? 235000 : 1150000,
  };
}

// The coarse shell is never evicted. Each cell contributes disjoint, additional
// faces. A miss, a cancelled flight or an out-of-date reply cannot make a hole.
export function streamDetails({
  world,
  link = {},
  material,
  decode,
  compact,
  invalidate,
  shadows,
  regions = null,
}) {
  const root = new URL(regions ? '../assets/regions/' : '../assets/tiles/', import.meta.url);
  const pending = new Map(),
    cache = new Map(),
    loaded = new Map();
  const view = new Frustum(),
    clip = new Matrix4(),
    lead = new Vector3();
  const eye = new Vector3(Infinity, 0, 0),
    facing = new Vector3(),
    forward = new Vector3();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const stats = {
    ready: false,
    selected: 0,
    active: 0,
    nearRadius: 0,
    nearby: 0,
    nearbyActive: 0,
    nearbySkipped: 0,
    cached: 0,
    pending: 0,
    triangles: 0,
    bytes: 0,
    evictions: 0,
    cancelled: 0,
    errors: 0,
    visibleBytes: 0,
    retiredBytes: 0,
    demotions: 0,
    offscreen: 0,
    outOfRange: 0,
    deferred: 0,
    tiers: [0, 0, 0, 0],
  };
  const saving = !!navigator.connection?.saveData || !!link.software;
  // A return flight may reuse compressed bytes, never off-screen GPU meshes.
  const archive = new Map(),
    fading = new Set();
  const archiveLimit = (saving ? 0.8 : compact ? 2.5 : 5) * 1048576;
  Object.assign(stats, { packedBytes: 0, reused: 0, fadingOut: 0, fading: 0 });
  function remember(t, data) {
    if (data.size > archiveLimit || disposed) return;
    if (archive.has(t)) stats.packedBytes -= archive.get(t).size;
    archive.delete(t);
    archive.set(t, data);
    stats.packedBytes += data.size;
    while (stats.packedBytes > archiveLimit) {
      const [old, blob] = archive.entries().next().value;
      stats.packedBytes -= blob.size;
      archive.delete(old);
    }
  }
  function transition(t, mesh, now, out) {
    if (reduced.matches) return false;
    // Reversing a transition keeps the coverage already on screen.
    const k = Math.min(1, Math.max(0, (now - (t.since ?? -Infinity)) / (out ? 260 : 180)));
    const duration = out ? 180 : 260;
    const since = now - (1 - k) * duration;
    let applied = false;
    mesh.traverse((m) => {
      const a = m.geometry?.attributes.appear;
      if (!a) return;
      a.array.fill(Math.max(0.001, since / 1000) * (out ? -1 : 1));
      a.needsUpdate = true;
      applied = true;
    });
    if (applied) {
      t.since = since;
      t.end = since + duration;
      until = Math.max(until, t.end + 18);
      if (out) fading.add(t);
      else fading.delete(t);
    }
    return applied;
  }
  const concurrent = saving ? 1 : link.slow ? (regions ? 1 : 2) : compact ? 2 : regions ? 3 : 4;
  // Only in-view data may reserve space. A brief turn can reuse recently
  // hidden meshes, but a long flight or a stationary camera retires them.
  const grace = saving ? 140 : compact ? 420 : 800;
  const spare = (saving ? 0.35 : compact ? 2 : 8) * 1048576;
  let retireTimer,
    retireAt = Infinity;
  const layerBudget = saving ? 100000 : compact ? 245000 : 660000;
  const { capacity, nearRadius, plantingRadius, nearBudget, regular } = regions
    ? {
        capacity: (saving ? 9 : compact ? 19 : 48) * 1048576,
        nearRadius: 0,
        plantingRadius: 0,
        nearBudget: layerBudget,
        regular: layerBudget,
      }
    : detailLimits(compact, saving);
  stats.nearRadius = nearRadius;
  stats.plantingRadius = plantingRadius;
  let all = [],
    selected = new Set(),
    queue = [],
    shown = new Set(),
    until = 0;
  let disposed = false,
    rescan = true,
    lastAspect = 0,
    lastFov = 0,
    lastHeight = 0,
    lastRange = 0,
    retryTimer,
    shadowTimer;
  let resident = 0,
    indexFailed = false;
  const index = new AbortController();
  async function start() {
    try {
      const r = await fetch(new URL('index.json?v=42.1', root), { signal: index.signal });
      if (!r.ok) throw Error('Missing index');
      const manifest = await r.json();
      if (manifest.version !== (regions ? 1 : 3)) throw Error('Unsupported index');
      all = manifest.tiles
        .filter(([, level]) => level !== 2 || plantingRadius)
        .map(([id, tier, x, y, z, a, b, c, vertices, tris, size]) => ({
          id,
          tier,
          tris,
          size,
          bytes: regions ? 48 * vertices + 12 * tris : detailBytes(vertices, tris),
          center: new Vector3((x + a) * 0.5, (y + b) * 0.5, (z + c) * 0.5),
          radius: 0.5 * Math.hypot(a - x, b - y, c - z),
          box: new Box3(new Vector3(x, y, z), new Vector3(a, b, c)),
          retry: 0,
          attempts: 0,
        }));
      stats.ready = true;
      rescan = true;
      invalidate();
    } catch (e) {
      if (!disposed) {
        stats.errors++;
        indexFailed = true;
        invalidate();
        console.warn('Using resident campus only', e);
      }
    }
  }
  function changed() {
    if (compact || shadowTimer) return;
    shadowTimer = setTimeout(() => {
      shadowTimer = null;
      if (!disposed) shadows();
    }, 205);
  }
  function drop(t) {
    const mesh = cache.get(t);
    if (!mesh) return;
    if (mesh.visible) changed();
    mesh.removeFromParent();
    if (regions) regions.remove(mesh);
    else mesh.geometry.dispose();
    fading.delete(t);
    resident -= t.bytes;
    cache.delete(t);
    stats.evictions++;
  }
  function prune(now) {
    let remaining = 0,
      deadline = Infinity;
    // Oldest nonvisible resources go first, even with no network traffic.
    for (const t of cache.keys()) if (!selected.has(t)) remaining += t.bytes;
    for (const t of cache.keys()) {
      if (selected.has(t)) continue;
      if (t.expiry <= now || (remaining > spare && !fading.has(t))) {
        remaining -= t.bytes;
        drop(t);
      } else deadline = Math.min(deadline, t.expiry);
    }
    if (deadline !== retireAt) {
      clearTimeout(retireTimer);
      retireAt = deadline;
      if (isFinite(deadline))
        retireTimer = setTimeout(
          () => {
            retireAt = 0;
            if (!disposed) invalidate();
          },
          Math.max(1, Math.ceil(deadline - now)),
        );
    }
  }
  function retrySoonest() {
    clearTimeout(retryTimer);
    let due = Infinity;
    for (const t of selected) {
      if (t.attempts && t.attempts <= 2 && !pending.has(t) && !queue.includes(t))
        due = Math.min(due, t.retry);
    }
    if (Number.isFinite(due))
      retryTimer = setTimeout(
        () => {
          if (!disposed) {
            rescan = true;
            invalidate();
          }
        },
        Math.max(1, Math.ceil(due - performance.now())),
      );
  }
  function request(t) {
    const ctrl = new AbortController();
    pending.set(t, ctrl);
    let timeoutExpired = false;
    const timeout = setTimeout(() => {
      timeoutExpired = true;
      ctrl.abort();
    }, 15000);
    (async () => {
      let packed = archive.get(t);
      if (packed) stats.reused++;
      else {
        const r = await fetch(new URL(t.id + (regions ? '.geo?v=42.1' : '.bin?v=42.1'), root), {
          signal: ctrl.signal,
          priority:
            t.near || (regions && t.distance < 70) ? 'high' : t.tier && !regions ? 'low' : 'auto',
        });
        if (!r.ok) throw Error('HTTP ' + r.status);
        packed = await r.blob();
      }
      if (ctrl.signal.aborted || !selected.has(t)) return;
      const bytes = await new Response(
        packed.stream().pipeThrough(new DecompressionStream('gzip')),
      ).arrayBuffer();
      if (ctrl.signal.aborted || !selected.has(t)) return;
      const data = regions ? await regions.parse(bytes) : await decode(bytes, true);
      if (!ctrl.signal.aborted && selected.has(t) && !disposed) {
        remember(t, packed);
        loaded.set(t, data);
        t.attempts = 0;
      } else if (regions) regions.remove(data);
    })()
      .catch(() => {
        if (disposed || !selected.has(t) || (ctrl.signal.aborted && !timeoutExpired)) return;
        stats.errors++;
        // Retry transient failures with backoff, without a redraw loop.
        t.retry = performance.now() + Math.min(60000, 2000 * 2 ** t.attempts++);
      })
      .finally(() => {
        clearTimeout(timeout);
        if (pending.get(t) !== ctrl) return;
        pending.delete(t);
        if (ctrl.signal.aborted && selected.has(t)) rescan = true;
        if (!disposed) {
          pump();
          retrySoonest();
          invalidate();
        }
      });
  }
  function pump() {
    while (pending.size < concurrent && loaded.size < concurrent && queue.length) {
      const t = queue.shift();
      if (
        selected.has(t) &&
        !cache.has(t) &&
        !pending.has(t) &&
        !loaded.has(t) &&
        t.retry <= performance.now()
      )
        request(t);
    }
    stats.pending = pending.size + loaded.size + queue.length;
  }
  function attach(t, arrays, now) {
    for (const old of cache.keys()) {
      if (resident + t.bytes <= capacity) break;
      if (!selected.has(old)) drop(old);
    }
    if (regions) {
      regions.add(arrays);
      transition(t, arrays, now, false);
      world.add(arrays);
      cache.set(t, arrays);
      resident += t.bytes;
      changed();
      return;
    }
    const geo = new BufferGeometry();
    const { positions, indices, colors, kind, uv } = arrays;
    const appear = new Float32Array(kind.length);
    if (!reduced.matches) {
      appear.fill(now / 1000);
      t.since = now;
      t.end = now + 260;
      until = Math.max(until, now + 285);
    }
    geo.setIndex(new BufferAttribute(indices, 1));
    geo.setAttribute('position', new BufferAttribute(positions, 3));
    geo.setAttribute('color', new BufferAttribute(colors, 3, true));
    geo.setAttribute('uv', new BufferAttribute(uv, 2));
    geo.setAttribute('finishId', new BufferAttribute(kind, 1));
    geo.setAttribute('appear', new BufferAttribute(appear, 1));
    geo.setAttribute('normal', new BufferAttribute(arrays.normal, 3, true));
    geo.boundingBox = t.box;
    geo.computeBoundingSphere();
    const mesh = new Mesh(geo, material);
    mesh.receiveShadow = true;
    mesh.castShadow = !compact;
    mesh.name = ['mid/', 'close/', 'beds/'][t.tier] + t.id;
    world.add(mesh);
    cache.set(t, mesh);
    resident += t.bytes;
    changed();
  }
  let previewOnly = false;
  function scan(camera, rig, quality, now) {
    rescan = false;
    const p = camera.position;
    eye.copy(p);
    facing.copy(forward);
    lastRange = quality;
    lastAspect = camera.aspect;
    lastFov = camera.fov;
    lastHeight = camera.userData.drawHeight;
    view.setFromProjectionMatrix(
      clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    // Allow for request latency during a dive while retaining current near detail.
    lead
      .set(rig.vx || 0, rig.vy || 0, rig.vz || 0)
      .multiplyScalar(link.slow ? 1.15 : compact ? 0.83 : 0.62)
      .add(p);
    const candidates = [];
    // Screen demand is the projected size of the characteristic feature
    // of each layer. A zoomed or high-resolution view can justify a longer
    // range. Protect the nearest entrance even on a costly mobile frame.
    const f = Math.tan((camera.fov * Math.PI) / 360);
    const zoom = Math.max(0.72, Math.min(1.95, 0.5095 / f));
    const pixels = Math.min(
      1.28,
      Math.max(0.84, Math.sqrt((camera.userData.drawHeight || 900) / (compact ? 1180 : 900))),
    );
    const scale = zoom * pixels * (0.66 + 0.34 * quality) * (saving ? 0.76 : 1);
    const motion = Math.min(1, p.distanceTo(lead) / 21);
    const pressure = link.software
      ? 0.75
      : link.slow
        ? 0.38
        : link.laptop
          ? 0.29
          : compact
            ? 0.15
            : 0;
    const budget = Math.round(regular * (0.5 + 0.5 * quality) * (1 - pressure * motion));
    stats.nearby = stats.nearbySkipped = stats.offscreen = stats.outOfRange = stats.deferred = 0;
    const air = Math.max(0, Math.min(1, (p.y - 44) / 80)) * quality;
    const vertical = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    const side = new Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const delta = new Vector3();
    const thresholds = compact
      ? [140 + 48 * air, 63 + 42 * air, 0, 285 + 135 * air]
      : [270 + 132 * air, 146 + 115 * air, 46, 440 + 270 * air];
    const rush = Math.min(1, p.distanceTo(lead) / 21);
    for (const t of all) {
      // An old choice outside the current viewport receives *no* priority,
      // request, triangles or shadow. Predict motion only within this frustum.
      if (!view.intersectsBox(t.box)) {
        stats.offscreen++;
        continue;
      }
      const d = t.box.distanceToPoint(p);
      t.distance = d;
      t.near = !regions && d <= (t.tier === 2 ? plantingRadius : nearRadius);
      delta.subVectors(t.center, p);
      const depth = Math.max(0.01, delta.dot(forward));
      const edge = Math.max(
        (Math.abs(delta.dot(side)) - t.radius * 0.6) / (depth * f * camera.aspect),
        (Math.abs(delta.dot(vertical)) - t.radius * 0.6) / (depth * f),
        0,
      );
      const peripheral = Math.min(1, edge * edge);
      const dist = Math.min(d, t.box.distanceToPoint(lead) + 2);
      const demand =
        scale * thresholds[t.tier] * (1 - peripheral * (compact ? 0.21 : 0.12)) * (1 - 0.18 * rush);
      const held = selected.has(t);
      const threshold = previewOnly ? Math.min(demand, compact ? 48 : 96) : demand;
      if (!t.near && dist > threshold * (held ? 1.18 : 1)) {
        stats.outOfRange++;
        continue;
      }
      if (t.near) stats.nearby++;
      const bias = !regions && t.tier ? (t.tier === 2 ? 8 : 17) : 0;
      const cost = link.slow && !held && !archive.has(t) ? Math.min(14, t.size / 12000) : 0;
      t.score = dist * (1 + 0.58 * peripheral) + bias + cost - (held ? 5 : 0);
      candidates.push(t);
    }
    candidates.sort(
      (a, b) => Number(b.near) - Number(a.near) || a.score - b.score || a.size - b.size,
    );
    selected = new Set();
    queue = [];
    let triangles = 0,
      memory = 0;
    for (const t of candidates) {
      if (memory + t.bytes > capacity || triangles + t.tris > (t.near ? nearBudget : budget)) {
        if (t.near) stats.nearbySkipped++;
        stats.deferred++;
        continue;
      }
      memory += t.bytes;
      triangles += t.tris;
      selected.add(t);
      if (cache.has(t)) {
        const mesh = cache.get(t);
        cache.delete(t);
        cache.set(t, mesh);
        if (fading.has(t)) transition(t, mesh, now, false);
        if (!mesh.visible) {
          mesh.visible = true;
          changed();
        }
      } else if (!loaded.has(t) && !pending.has(t) && t.retry <= now) queue.push(t);
    }
    for (const t of shown)
      if (!selected.has(t)) {
        if (regions && loaded.has(t)) regions.remove(loaded.get(t));
        loaded.delete(t);
        if (cache.has(t)) {
          const mesh = cache.get(t);
          if (!view.intersectsBox(t.box) || !transition(t, mesh, now, true)) mesh.visible = false;
          t.expiry = now + grace;
          stats.demotions++;
          changed();
        }
        if (pending.has(t)) {
          pending.get(t).abort();
          pending.delete(t);
          stats.cancelled++;
        }
      }
    shown = selected;
    prune(now);
    pump();
    retrySoonest();
  }
  function update(camera, rig, quality, now, preview = false) {
    if (previewOnly !== preview) {
      rescan = true;
      previewOnly = preview;
    }
    camera.getWorldDirection(forward);
    if (
      rescan ||
      eye.distanceToSquared(camera.position) > 0.025 ||
      facing.dot(forward) < 0.999985 ||
      Math.abs(lastRange - quality) > 0.08 ||
      lastAspect !== camera.aspect ||
      lastFov !== camera.fov ||
      lastHeight !== camera.userData.drawHeight ||
      (shown.size && !rig.vx && !rig.vy && !rig.vz && lead.distanceToSquared(eye) > 0.001)
    )
      scan(camera, rig, quality, now);
    for (const t of fading) {
      if (now < t.end && view.intersectsBox(t.box)) continue;
      cache.get(t).visible = false;
      fading.delete(t);
      changed();
    }
    if (now >= retireAt || (retireAt === Infinity && cache.size > selected.size)) prune(now);
    const begin = performance.now();
    let n = 0;
    for (const [tile, data] of loaded) {
      loaded.delete(tile);
      if (!selected.has(tile)) continue;
      attach(tile, data, now);
      if (++n >= (compact ? 1 : 2) || performance.now() - begin > 2.5) break;
    }
    pump();
    if (loaded.size || now < until) invalidate();
    stats.fadingOut = fading.size;
    stats.backlog = loaded.size;
    stats.fading = 0;
    stats.selected = selected.size;
    stats.active = stats.nearbyActive = 0;
    stats.triangles = stats.bedTriangles = stats.visibleBytes = 0;
    stats.tiers.fill(0);
    stats.cached = cache.size;
    stats.bytes = resident;
    for (const t of selected)
      if (cache.has(t)) {
        if (t.end > now) stats.fading++;
        stats.active++;
        stats.visibleBytes += t.bytes;
        stats.tiers[t.tier]++;
        if (t.near) stats.nearbyActive++;
        stats.triangles += t.tris;
        if (t.tier === 2) stats.bedTriangles += t.tris;
      }
    stats.retiredBytes = resident - stats.visibleBytes;
    if (globalThis.campusStats)
      stats.activeIds = [...selected].filter((t) => cache.has(t)).map((t) => t.id);
    return (
      indexFailed ||
      (all.length > 0 &&
        [...selected].every(
          (t) => cache.has(t) || t.tier === 2 || (t.tier && !t.near) || t.attempts,
        ))
    );
  }
  function dispose() {
    disposed = true;
    archive.clear();
    stats.packedBytes = 0;
    index.abort();
    for (const c of pending.values()) c.abort();
    for (const t of cache.keys()) drop(t);
    clearTimeout(retryTimer);
    clearTimeout(shadowTimer);
    clearTimeout(retireTimer);
    if (regions) for (const data of loaded.values()) regions.remove(data);
    loaded.clear();
  }
  return { start, update, stats, dispose };
}
