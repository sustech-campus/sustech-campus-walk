import { flightKeys, clamp } from './drone.js';

const $ = (id) => document.getElementById(id);

export function pilot(rig, { queue, clearRecommendation, zoom }) {
  const stage = $('stage');
  const pointers = new Map();
  const cleanups = [];
  function stop() {
    pointers.clear();
    for (const cleanup of cleanups) cleanup();
    rig.clear();
    queue();
  }
  window.addEventListener('keydown', (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey || document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape') return stop();
    if (['+', '=', '-', '_'].includes(e.key)) {
      e.preventDefault();
      zoom('=+'.includes(e.key) ? 0.85 : 1 / 0.85);
      return;
    }
    if (!flightKeys.has(e.code)) return;
    if (e.code === 'Space' && e.target.closest('button') && e.target.matches(':focus-visible')) return;
    e.preventDefault();
    if (e.repeat) return;
    clearRecommendation();
    rig.keys.add(e.code);
    queue();
  });
  window.addEventListener('keyup', (e) => rig.keys.delete(e.code));
  window.addEventListener('blur', stop);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
  });
  function span() {
    const [a, b] = pointers.values();
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  }
  stage.onpointerdown = (e) => {
    if (e.button !== 0) return;
    clearRecommendation();
    queue();
    stage.focus({ preventScroll: true });
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, e);
  };
  stage.onpointermove = (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const radius = pointers.size === 2 ? span() : 0;
    pointers.set(e.pointerId, e);
    if (pointers.size === 1) {
      const scale = rig.fov / Math.max(300, innerHeight);
      rig.aim((e.clientX - prev.clientX) * scale, (prev.clientY - e.clientY) * scale);
      queue();
    } else if (radius > 4 && span() > 4) zoom(radius / span());
  };
  stage.onpointerup =
    stage.onpointercancel =
    stage.onlostpointercapture =
      (e) => pointers.delete(e.pointerId);
  stage.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoom(Math.exp(clamp(e.deltaY * (e.deltaMode ? 16 : 1) * 0.0015, -0.35, 0.35)));
    },
    { passive: false },
  );

  function stick(id, h, v) {
    let active = null;
    const node = $(id),
      handle = node.querySelector('i');
    const reset = () => {
      active = null;
      handle.style.transform = '';
      rig[h] = rig[v] = 0;
    };
    cleanups.push(reset);
    function drag(e) {
      if (active !== e.pointerId) return;
      const rect = node.getBoundingClientRect(),
        r = rect.width * 0.31;
      const x = e.clientX - rect.x - rect.width / 2,
        y = e.clientY - rect.y - rect.height / 2;
      const norm = Math.max(r, Math.hypot(x, y));
      const axis = (value) => (Math.abs(value / norm) < 0.09 ? 0 : value / norm);
      rig[h] = axis(x);
      rig[v] = -axis(y);
      handle.style.transform = 'translate(' + (x * r) / norm + 'px,' + (y * r) / norm + 'px)';
      queue();
    }
    node.onpointerdown = (e) => {
      if (active !== null) return;
      clearRecommendation();
      active = e.pointerId;
      node.setPointerCapture(active);
      drag(e);
    };
    node.onpointermove = drag;
    node.onpointercancel =
      node.onpointerup =
      node.onlostpointercapture =
        (e) => {
          if (e.pointerId === active) reset();
        };
  }
  stick('leftStick', 'turn', 'lift');
  stick('rightStick', 'strafe', 'forward');
  $('gear').onclick = () => {
    rig.gear = (rig.gear + 1) % 3;
    queue();
  };
  return { stop };
}
