import { language, t } from './locale.js';

// East, north, elevation in metres, like the Blender camera manifests.
// Place the pin itself on the roof or forecourt, not at the drone position.
const places = {
  'main-gate': [-88, -687, 33],
  square: [-265, -548, 32],
  banyan: [-440, -408, 46],
  gate: [-296, -841, 35],
  stone: [-339.4, -755.29, 30.3],
  lynn: [-425, -558, 48],
  admin: [-449, -632, 49],
  teaching: [-531, -462, 54],
  boguan: [-578, -605, 46],
  research: [-603, -416, 60],
  'research-two': [-659, -477, 55],
  biology: [-681, -540, 55],
  taizhou: [-686, -603, 55],
  science: [-340, -672, 79],
  business: [-185, -497, 55],
  zhihua: [-257, -443, 55],
  center: [-495, -322, 60],
  yidan: [-437, -295, 60],
  'sports-field': [-260, -85, 48],
  zhicheng: [-394, -51, 66],
  halls: [-308, 191, 90],
  nexus: [-566, 157, 55],
  eng: [-656, 40, 88],
  'research-north': [-692, 338, 108],
  liyuan: [-269, 516, 84],
  chuangyuan: [-123, 435, 82],
  huiyuan: [76, 455, 79],
  xinyuan: [-27, 902, 83],
  stadium: [80, 164, 46],
  runyang: [177, 186, 69],
  training: [172, 118, 67],
  faculty: [5, -59, 80],
  experts: [37, -158, 79],
  baseball: [54, -276, 34],
  medical: [450, -123, 79],
  office: [-98, -200, 57],
  humanities: [-54, -293, 54],
  hospital: [243, -405, 54],
  convention: [-580, -824, 60],
};

// Numbered anchors use the campus building locations and local roof height grid.
// There are gaps in the confirmed numbers. Never infer a number from array order.
const buildings = {
  zhicheng: [
    [1, -402.5, -109.5, 63],
    [2, -394.4, -51.3, 66],
    [3, -419.8, 10.2, 64],
    [4, -375.1, 56.1, 66],
    [5, -329.8, 91.1, 75],
    [6, -301.2, 58.5, 69],
  ],
  halls: [
    [7, -529, 174.5, 107],
    [8, -529, 119.4, 84],
    [9, -468.2, 165.9, 112],
    [10, -427.5, 211.6, 130],
    [11, -336.5, 221.2, 108],
    [12, -284.3, 271.9, 113],
    [13, -303.6, 158.8, 78],
    [14, -252.1, 183.8, 81],
    [15, -216.3, 225.3, 81],
    [16, -169.3, 251.7, 84],
    [17, -159.9, 301.8, 92],
  ],
  liyuan: [
    [1, -252.7, 435.8, 82],
    [2, -244, 468.5, 82],
    [3, -234.4, 504.3, 82],
    [4, -300.7, 484, 80],
    [6, -300.3, 521.7, 82],
    [7, -297.2, 572, 86],
    [8, -262.8, 584, 86],
    [9, -237.7, 557.8, 85],
  ],
  chuangyuan: [
    [1, -4.8, 383, 79],
    [2, -12.7, 359.1, 90],
    [4, -63.7, 380.6, 76],
    [5, -108.9, 471.2, 79],
    [6, -118.5, 435.3, 81],
    [7, -127.2, 402.7, 79],
    [8, -170.5, 487.4, 82],
    [9, -180, 451.6, 82],
    [10, -188.8, 418.9, 81],
  ],
  huiyuan: [
    [1, 106.3, 437.1, 78],
    [2, 119.6, 531.2, 78],
    [3, 73.9, 442.6, 78],
    [4, 83.2, 512.7, 78],
    [5, 42.4, 446.9, 78],
    [6, 50.6, 514.5, 78],
    [7, 44.7, 355, 76],
  ],
  xinyuan: [
    [1, 20.4, 872.6, 79],
    [2, -3.1, 895, 79],
    [3, -27.4, 914.8, 79],
    [4, -50.7, 941.3, 79],
    [5, -47.4, 859.8, 84],
  ],
};

function camera([east, north, roof]) {
  // Use an ordinary shareable free-flight pose. Leave room for the taller
  // blocks between this camera and the selected roof.
  return [
    'fly',
    +(east + 25).toFixed(1),
    roof + 106,
    +(63 - north).toFixed(1),
    -21.64,
    -57.4,
    3,
    62,
  ].join(',');
}

function distanceTo(rig, [east, north, elevation]) {
  return Math.hypot(east - rig.x, north + rig.z, elevation - rig.y);
}

function onScreen(p) {
  return p && p[0] >= 10 && p[0] <= innerWidth - 10 && p[1] >= 10 && p[1] <= innerHeight - 10;
}

function projectBuilding(project, rig, [east, north, roof]) {
  const p = project(east, north, roof);
  if (onScreen(p) || rig.y >= roof) return p;
  // At street level the roof can be above the frame or occluded by its
  // own parapet. Probe to the first edge of this block on the camera side,
  // then let the scene's normal line-of-sight test reject intervening roofs.
  const dx = rig.x - east,
    dn = -rig.z - north;
  const range = Math.hypot(dx, dn);
  if (range > 140) return;
  for (let i = 2; i < Math.min(range - 2, 55); i += 1.5) {
    const x = east + (dx * i) / range,
      n = north + (dn * i) / range;
    const h = rig.floor(x, -n);
    if (h < roof - 12) return project(x, n, Math.min(roof - 3, Math.max(h + 3, rig.y + 4)));
  }
}

function clear(left, top, right, bottom, occupied) {
  return (
    left >= 5 &&
    right <= innerWidth - 5 &&
    top >= 5 &&
    bottom <= innerHeight - 5 &&
    !occupied.some(
      (r) => left < r.right + 5 && right > r.left - 5 && top < r.bottom + 5 && bottom > r.top - 5,
    )
  );
}

// Test the actual text and stem independently. Shift only the glass caption
// or reverse its stem, so the dot never drifts off the projected landmark.
function place(pin, occupied, pending) {
  const { x, y, width, height, stem, marker, button } = pin;
  const half = width / 2;
  const reach = half - 13;
  let best;
  // Keep room for adjacent anchors. A greedy centred bubble would routinely
  // hide both of the neighbouring towers in a tightly packed courtyard.
  for (const below of [false, true]) {
    const stemTop = below ? y - 4 : y + 4 - stem;
    if (!clear(x - 17, stemTop, x + 17, stemTop + stem, occupied)) continue;
    const top = below ? stemTop + stem : stemTop - height;
    const centered = Math.max(6 + half, Math.min(innerWidth - half - 6, x)) - x;
    for (const shift of [centered, -reach * 0.5, reach * 0.5, -reach, reach]) {
      if (Math.abs(shift) > reach) continue;
      const left = x + shift - half;
      if (!clear(left, top, left + width, top + height, occupied)) continue;
      let cost = Math.abs(shift) + (below ? 20 : 0);
      for (const next of pending) {
        if (next === pin || next.show || (next.id === pin.id && !next.number)) continue;
        if (
          next.y > top - 12 &&
          next.y < top + height + 12 &&
          next.x > left - 22 &&
          next.x < left + width + 22
        )
          cost += 200;
      }
      if (!best || cost < best.cost) best = { cost, below, shift, top, stemTop, left };
      if (cost === 0) break;
    }
    if (best?.cost === 0) break;
  }
  if (!best) return false;
  const { below, shift, top, stemTop, left } = best;
  // Keep the entire label box on screen. An offscreen invisible parent
  // would let keyboard focus scroll the whole stage sideways on phones.
  marker.style.transform = 'translate3d(' + left + 'px,' + Math.min(stemTop, top) + 'px,0)';
  marker.style.flexDirection = below ? 'column-reverse' : '';
  button.style.transform = 'translateX(' + -shift + 'px)' + (below ? ' rotate(180deg)' : '');
  occupied.push({ left, top, right: left + width, bottom: top + height });
  occupied.push({ left: x - 17, top: stemTop, right: x + 17, bottom: stemTop + stem });
  return true;
}

export function createLandmarks(container, locations, pick) {
  const pins = [];
  const hud = [
    ...document.querySelectorAll('#locator, #instruments, .utility, .stick, .rail, #fold, #commands'),
  ];
  let measuredWidth = 0;
  function add(item, point, number) {
    const marker = document.createElement('label');
    const caption = document.createElement('span');
    const button = document.createElement('button');
    const { id, name } = item;
    const dorm = id === 'zhicheng' || id === 'halls';
    const destination = number ? camera(point) : id;
    marker.hidden = true;
    marker.className = 'marker';
    marker.dataset.landmark = number ? id + '-' + number : id;
    caption.className = 'frosted';
    button.onclick = () => pick(destination);
    marker.append(caption, button);
    container.append(marker);
    pins.push({ id, name, number, dorm, point, marker, caption, button });
  }
  for (const item of locations) {
    if (!places[item.id]) continue;
    add(item, places[item.id]);
    for (const [number, ...point] of buildings[item.id] || []) add(item, point, number);
  }

  function localize() {
    for (const { name, number, dorm, caption, button } of pins) {
      let text = t(name);
      if (number) {
        if (dorm) text = language === 'en' ? 'Dorm' : '宿舍';
        text += language === 'en' ? ' ' + number : number + '栋';
      }
      button.ariaLabel = text;
      caption.replaceChildren();
      for (const part of text.split(/(\d+)/)) {
        if (!/^\d+$/.test(part)) caption.append(part);
        else {
          const digits = document.createElement('bdi');
          digits.className = 'number';
          digits.textContent = part;
          caption.append(digits);
        }
      }
    }
    measuredWidth = 0;
  }

  function draw(enabled, project, rig, selected) {
    if (!enabled) {
      if (!container.hidden) container.hidden = true;
      return;
    }
    container.hidden = false;
    if (innerWidth !== measuredWidth) {
      // Batch measurements. In particular, English names have variable
      // widths and should not be clipped to the old fixed-width grid.
      for (const { marker } of pins) marker.hidden = false;
      for (const pin of pins) {
        pin.width = pin.caption.offsetWidth;
        pin.height = pin.caption.offsetHeight;
        pin.stem = pin.button.offsetHeight;
      }
      measuredWidth = innerWidth;
    }
    const occupied = hud.map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
    const candidates = [];
    const detailed = new Set();
    const zoom = Math.max(0.39, Math.tan((rig.fov * Math.PI) / 360));
    for (const pin of pins) {
      const { id, point, number, dorm } = pin;
      const distance = distanceTo(rig, point);
      pin.show = false;
      if (number) {
        // Decide by camera position and zoom even in free flight. Keep the
        // full dorm row eligible when approaching either end of the block.
        const range = dorm
          ? Math.min(distance * zoom, distanceTo(rig, places[id]) * 0.42)
          : distance * zoom;
        const limit = dorm ? 225 : 112;
        pin.near = range < limit * (pin.near ? 1.1 : 1);
        if (!pin.near) continue;
      }
      const p = number ? projectBuilding(project, rig, point) : project(...point);
      if (!onScreen(p)) continue;
      pin.x = Math.round(p[0]);
      pin.y = Math.round(p[1]);
      const offset = Math.hypot(pin.x - innerWidth / 2, pin.y - innerHeight / 2);
      pin.score = distance * 0.45 + offset - (number ? 150 : 0) - (selected === id ? 500 : 0);
      if (number) detailed.add(id);
      candidates.push(pin);
    }
    for (const pin of candidates) if (!pin.number && detailed.has(pin.id)) pin.score += 1200;
    // Fall back to the district pin only when no individual caption fits.
    const expanded = new Set();
    candidates.sort((a, b) => a.score - b.score);
    for (const pin of candidates) {
      if (!pin.number && expanded.has(pin.id)) continue;
      pin.show = place(pin, occupied, candidates);
      if (pin.show && pin.number) expanded.add(pin.id);
    }
    for (const { marker, show } of pins) if (marker.hidden === show) marker.hidden = !show;
  }
  return { draw, localize };
}
