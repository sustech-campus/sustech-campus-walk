import { accepted } from './entry.js?v=42.1';
import { locator } from './locator.js';
import { applyLocale, t, language } from './locale.js';
import { Drone, clamp, viewPose, viewFov } from './drone.js';
import { createLandmarks } from './landmarks.js';
import { pilot } from './pilot.js';
import { icon } from './icons.js';
import { openScene } from './airspace.js';

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const base = './assets/';
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const times = ['dawn', 'morning', 'noon', 'afternoon', 'night'];
const setPressed = (button, state) => button.setAttribute('aria-pressed', String(state));
const locations = [];
let landmarks, customLens;
let mini, current, rig, controller, scene, noticeTimer;
let viewIndex = 0,
  pinMode = true,
  queued = false,
  lastWarning = 0,
  progress = 0,
  failed = false;
// Keep links to the retired courtyard viewpoints on their parent buildings.
const previousViews = new Map([
  ['lake', 'zhicheng'],
  ['night', 'sky'],
  ['science-court', 'science'],
  ['yidan-court', 'yidan'],
]);
for (const button of document.querySelectorAll('[data-icon]'))
  button.insertAdjacentHTML('afterbegin', icon(button.dataset.icon));
for (const button of document.querySelectorAll('button[aria-label]'))
  button.title = button.ariaLabel;
function label(id, text) {
  text = t(text);
  $(id).title = text;
  $(id).setAttribute('aria-label', text);
}
function notice(text) {
  $('notice').hidden = false;
  $('notice').textContent = t(text);
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($('notice').hidden = true), 2800);
}
function busy(text) {
  $('loading').hidden = !text;
  $('loading').textContent = t(text) || '';
}
function write(id, text) {
  text = t(text);
  const element = $(id);
  if (element.textContent !== text) element.textContent = text;
}
function refresh() {
  mini?.(rig);
  const yaw = Math.round(((rig.yaw % 360) + 360) % 360) % 360;
  write('heading', String(yaw).padStart(3, '0') + '°');
  write('altitude', String(Math.round(rig.y - 27.55)));
  write('velocity', rig.rate.toFixed(1));
  const gear = rig.pressed('ShiftLeft', 'ShiftRight') ? 2 : rig.gear;
  const gearName = t('切换慢速、标准、快速') + ' · ' + t(['慢速', '标准', '快速'][gear]);
  if ($('gear').title !== gearName) {
    label('gear', gearName);
    $('gear')
      .querySelector('.needle')
      .setAttribute('transform', 'rotate(' + (gear - 1) * 55 + ' 12 15)');
  }
  if (!current) {
    write('counter', '自由飞行');
    write('category', rig.atBoundary ? '已到边界' : '南方科技大学');
    write('name', '校园上空');
  } else {
    write('counter', pad(locations.indexOf(current) + 1) + ' / ' + pad(locations.length));
    write('category', current.category);
    write('name', current.name);
  }
}
function queue() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(draw);
}
function draw(time) {
  queued = false;
  refreshLoading();
  if (!scene) {
    refresh();
    return;
  }
  const active = rig.tick(time);
  scene.render(active);
  landmarks?.draw(pinMode, scene.project, rig, current?.id);
  if (rig.atBoundary && time - lastWarning > 2000) {
    notice('已到飞行边界，请转向校园');
    lastWarning = time;
  }
  refresh();
  if (active) queue();
}
function refreshLoading() {
  if (failed) {
    busy('无法载入三维校园，请检查网络和 WebGL 2 支持后刷新');
  } else if (!scene) {
    busy(t('正在加载校园') + (progress ? ' ' + progress + '%' : ''));
  } else if (!$('loading').hidden) busy();
}
function changeSelection() {
  for (const b of document.querySelectorAll('[data-place]'))
    b.setAttribute('aria-current', String(b.dataset.place === current?.id));
  const slide = $('slides').querySelector('[aria-current=true]');
  if (!slide || $('slides').hidden) return;
  const rail = $('slides');
  const x = slide.getBoundingClientRect().left - rail.getBoundingClientRect().left;
  if (x < 4 || x + slide.offsetWidth > rail.clientWidth - 16) {
    rail.scrollBy({
      left: x - (rail.clientWidth - slide.offsetWidth) / 2,
      behavior: reduced.matches ? 'instant' : 'smooth',
    });
  }
}
function zoom(factor) {
  clearRecommendation();
  rig.fov = clamp(rig.fov * factor, 23, 88);
  queue();
}

// A recommendation sets the pose once. Manual input never restores a previous pose.
function clearRecommendation() {
  if (current) {
    current = null;
    changeSelection();
  }
}
function visit(item, pose) {
  controller?.stop();
  viewIndex = locations.indexOf(item);
  current = item;
  customLens = !!pose;
  rig.reset(viewPose(item, innerWidth, innerHeight));
  rig.fov = viewFov(item, innerWidth, innerHeight);
  if (pose) {
    rig.yaw = rig.targetYaw = pose[0] % 360;
    rig.pitch = rig.targetPitch = clamp(pose[1], -89, 82);
    rig.fov = clamp(pose[2], 23, 88);
  }
  changeSelection();
  queue();
}
function showTime() {
  const periods = $('daylight').children;
  for (const period of periods) period.hidden = Number(period.dataset.time) !== rig.light;
  const currentName = t(periods[rig.light].dataset.name);
  const nextName = t(periods[(rig.light + 1) % times.length].dataset.name);
  label('daylight', currentName + ' · ' + t('切换至') + nextName);
}
function setTime(index, updateUrl = true) {
  rig.light = index;
  showTime();
  document.documentElement.dataset.time = times[index];
  if (updateUrl) {
    const url = new URL(location.href);
    url.searchParams.set('time', times[index]);
    history.replaceState(null, '', url);
  }
  queue();
}
function route() {
  const [id, ...params] = location.hash.slice(1).split(',');
  const linkedTime = times.indexOf(new URLSearchParams(location.search).get('time'));
  if (linkedTime >= 0 && linkedTime !== rig.light) setTime(linkedTime, false);
  const values = params.map(Number);
  const locationFor = (key) => {
    const target = previousViews.get(key) ?? key;
    return locations.find((item) => item.id === target) || locations[0];
  };
  if (id === 'fly' && values.length >= 5 && values.every(Number.isFinite)) {
    controller?.stop();
    if (!new URLSearchParams(location.search).has('time') && values.length > 5) {
      // Older shared positions encoded afternoon, sunset or night as 0, 1 or 2.
      setTime(values[5] === 2 ? 4 : 3, false);
    }
    rig.fov = clamp(values[6] ?? 56, 23, 88);
    rig.reset(values.slice(0, 5));
    current = null;
    changeSelection();
    queue();
    return;
  }
  // Older links to named places still use these IDs.
  const item = locationFor(id === 'fly' ? params[0] : id);
  visit(item, values.length === 3 && values.every(Number.isFinite) ? values : null);
}
function pick(id) {
  history.replaceState(null, '', '#' + id);
  route();
}
function step(d) {
  pick(locations[(viewIndex + d + locations.length) % locations.length].id);
}
// Browser lazy loading can fetch the entire horizontal strip on a fast link.
// Keep only the visible recommendations plus one swipe ahead in the queue.
const thumbs = new IntersectionObserver(
  (entries, observer) => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      target.src = base + 'thumbs/' + target.parentElement.dataset.place + '.webp?v=42.1';
      observer.unobserve(target);
    }
  },
  { root: $('slides'), rootMargin: '0px 190px' },
);

// Measure only visible captions. Both the card and its translated name can resize.
const captionSizes = new ResizeObserver((entries) => {
  const captions = new Set(entries.map(({ target }) => target.closest('span')));
  for (const caption of captions) {
    const text = caption.firstElementChild;
    const overflow = text.offsetWidth - caption.clientWidth;
    text.classList.toggle('scroll-name', overflow > 0);
    if (overflow > 0) {
      text.style.setProperty('--shift', -overflow + 'px');
      text.style.setProperty('--duration', Math.max(3.5, overflow / 19) + 's');
    }
  }
});
const visibleCaptions = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    const text = target.firstElementChild;
    if (isIntersecting) {
      captionSizes.observe(target);
      captionSizes.observe(text);
    } else {
      captionSizes.unobserve(target);
      captionSizes.unobserve(text);
      text.classList.remove('scroll-name');
    }
  }
}, { root: $('slides') });

function thumb(item) {
  const b = document.createElement('button');
  b.className = 'thumb';
  b.dataset.place = item.id;
  const img = new Image();
  img.fetchPriority = 'low';
  img.decoding = 'async';
  img.alt = '';
  const caption = document.createElement('span');
  caption.append(document.createElement('bdi'));
  b.append(img, caption);
  visibleCaptions.observe(caption);
  b.onclick = () => pick(item.id);
  return b;
}
function buildNavigation() {
  for (const item of locations) {
    $('slides').append(thumb(item));
  }
  landmarks = createLandmarks($('spots'), locations, pick);
  $('slides').onwheel = (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      $('slides').scrollLeft += e.deltaY;
    }
  };
}
function controls() {
  $('daylight').onclick = () => setTime((rig.light + 1) % times.length);
  $('locator').onclick = () => {
    const open = $('locator').ariaExpanded !== 'true';
    $('locator').ariaExpanded = String(open);
    label('locator', open ? '缩小小地图' : '放大小地图');
    queue();
  };
  $('language').onclick = () => {
    applyLocale(true);
    localize();
    $('notice').hidden = true;
    refreshLoading();
  };
  $('prev').onclick = () => step(-1);
  $('next').onclick = () => step(1);
  $('pins').onclick = () => {
    pinMode = !pinMode;
    label('pins', pinMode ? '隐藏地标名称' : '显示地标名称');
    setPressed($('pins'), pinMode);
    queue();
  };
  $('fold').onclick = () => {
    const hidden = document.body.classList.toggle('folded');
    $('fold').setAttribute('aria-expanded', String(!hidden));
    label('fold', hidden ? '展开机位栏' : '收起机位栏');
    $('slides').hidden = $('steps').hidden = hidden;
    if (!hidden) changeSelection();
    queue();
  };
  $('guide').onclick = () => {
    controller?.stop();
    $('info').showModal();
    $('info').querySelector('article').scrollTop = 0;
  };
  {
    const dialog = $('info');
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.addEventListener('click', (e) => {
      if (e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        dialog.close();
    });
  }
  $('share').onclick = async () => {
    const url = new URL(location.href);
    // Share the public address from old bookmarks. Keep local previews local.
    if (url.hostname === 'sustech-campus-walk.pages.dev') {
      const canonical = new URL(document.querySelector('link[rel="canonical"]').href);
      url.protocol = canonical.protocol;
      url.host = canonical.host;
    }
    if (language === 'en' || url.searchParams.has('lang')) url.searchParams.set('lang', language);
    url.searchParams.set('time', times[rig.light]);
    const numbers = [...rig.pose, rig.light, rig.fov];
    url.hash = ['fly', ...numbers.map((n) => n.toFixed(3))].join(',');
    if (navigator.share) {
      try {
        const title = document.querySelector('meta[property="og:title"]').content;
        await navigator.share({ title, url: url.href });
        return;
      } catch (error) {
        if (error.name === 'AbortError') return;
      }
    }
    try {
      await navigator.clipboard.writeText(url.href);
      notice('已复制当前视角链接');
    } catch {
      prompt(t('复制当前视角链接'), url.href);
    }
  };
  let tall = innerWidth < innerHeight;
  window.addEventListener('resize', () => {
    const wasTall = tall;
    tall = innerWidth < innerHeight;
    scene?.resize();
    // Only recompose a selected recommendation. A manual move, zoom or
    // shared #fly link owns its exact pose, even across a phone rotation.
    if (current && !customLens) {
      if (wasTall !== tall && current.portrait) rig.reset(viewPose(current, innerWidth, innerHeight));
      rig.fov = viewFov(current, innerWidth, innerHeight);
    }
    queue();
  });
}
function localize() {
  showTime();
  for (const b of $('slides').children) {
    const item = locations.find((v) => v.id === b.dataset.place);
    b.ariaLabel = b.title = b.querySelector('bdi').textContent = t(item.name);
  }
  landmarks?.localize();
  if (current) changeSelection();
  label('fold', $('slides').hidden ? '展开机位栏' : '收起机位栏');
  label('locator', $('locator').ariaExpanded === 'true' ? '缩小小地图' : '放大小地图');
  label('pins', pinMode ? '隐藏地标名称' : '显示地标名称');
  queue();
}
async function init() {
  refreshLoading();
  const data = await fetch(base + 'views.json?v=43');
  if (!data.ok) throw Error('Viewpoints unavailable');
  locations.push(...(await data.json()));
  rig = new Drone(() => 0);
  const time = times.indexOf(new URLSearchParams(location.search).get('time'));
  setTime(time >= 0 ? time : location.hash.startsWith('#night') ? 4 : 3, false);
  mini = locator($('locator'), queue);
  buildNavigation();
  localize();
  controls();
  const initialHash = location.hash;
  route();
  accepted.then(() => {
    controller = pilot(rig, { queue, clearRecommendation, zoom });
    window.addEventListener('hashchange', route);
    if (location.hash !== initialHash) route();
    localize();
    refreshLoading();
  });
  scene = await openScene(
    $('model'),
    rig,
    (percent) => {
      progress = percent;
      refreshLoading();
    },
    queue,
  );
  scene.resize();
  rig.floor = scene.floor;
  rig.y = Math.max(rig.y, scene.floor(rig.x, rig.z, rig.y));
  rig.last = 0;
  queue();
  requestAnimationFrame(() =>
    document.querySelectorAll('[data-place] img').forEach((img) => thumbs.observe(img)),
  );
}
init().catch((e) => {
  console.error(e);
  failed = true;
  $('loading').classList.add('failed');
  refreshLoading();
});
